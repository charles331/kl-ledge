import { existsSync } from 'node:fs';
import { access, chmod, constants, cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, relative } from 'node:path';
import { log } from '../log.js';
import { systemdAvailable } from '../tmux.js';
import { errorLine, lastLines, npmEnv, redactNetwork, withNode } from '../update/run-update.js';
import { cleanRigEnv, execFileRun, type Exec, type ExecResult } from './openrigService.js';

/**
 * OpenRig's npm package (#164, spec 2026-12-22 openrig-update §6): where it is installed, the registry's latest version, and
 * the two ways it changes: npm installing a version, and the copy kept before the update put back without npm or network.
 * Nothing here starts or stops OpenRig; every command is a list of arguments, run with the Node and the npm that own `rig`.
 */

export const OPENRIG_PACKAGE = '@openrig/cli';
/** The script `rig` links to, in the package. */
const RIG_SCRIPT = join('dist', 'bin-wrapper.js');
const PACKAGE_PATH = join('lib', 'node_modules', OPENRIG_PACKAGE);

const LATEST_MS = 45_000, PREPARE_MS = 10 * 60_000, INSTALL_MS = 5 * 60_000, TRIAL_MS = 30_000;
/** Longer than the 90 s systemd leaves a scope before it kills what remains. */
const END_SCOPE_MS = 100_000;

export interface OpenRigInstall { version: string; packageDir: string; prefix: string; node: string; npm: string }
export type InstallRefusal = 'not_installed' | 'not_npm' | 'not_writable' | 'windows';
/** `output`: the last of what the commands printed, without the proxy's address, for the Journal. */
type Done = { ok: true; output?: string } | { ok: false; detail: string; output?: string };
const OUTPUT_LINES = 200;
export interface OpenRigPackage {
  /** The install `rig` leads to by its real path. `command`: what to run by hand when Ledge cannot. */
  locate(): Promise<OpenRigInstall | { refused: InstallRefusal; version?: string; command?: string }>;
  /** The registry's `latest`; null when npm did not answer. */
  latest(at: OpenRigInstall): Promise<string | null>;
  /** Installs `version` in `dir`, runs its `--version`, copies the current package to `<dir>/previous`. */
  prepare(at: OpenRigInstall, version: string, dir: string): Promise<Done>;
  /** Installs `version` in place from what `prepare` cached, in its own systemd scope named `scope` when systemd answers. */
  install(at: OpenRigInstall, version: string, scope: string): Promise<Done>;
  /**
   * Replaces the package folder by a copy of `<dir>/previous`, which stays: a return cut in the middle can be done again.
   * Checks `rig --version`. Without `previous`, the current package stays in place.
   */
  putBack(at: OpenRigInstall, dir: string): Promise<Done>;
  /** Ends an npm left by a dead Ledge. */
  endScope(scope: string): Promise<void>;
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Whether `latest` is to be offered over `installed`: a strictly newer release, never a pre-release. */
export function isNewer(latest: string | null, installed: string): boolean {
  const a = VERSION.exec(latest ?? ''), b = VERSION.exec(installed);
  if (!a || !b || a[4]) return false;
  for (const i of [1, 2, 3]) { const d = Number(a[i]) - Number(b[i]); if (d !== 0) return d > 0; }
  // The same numbers: a release comes after its own pre-releases.
  return !!b[4];
}

/** `text` without the proxy's address, in any of the forms npm prints it: the variable's value, its host, or the IP it resolved to. */
function redact(text: string, env: NodeJS.ProcessEnv): string {
  const full = { ...process.env, ...env };
  let t = redactNetwork(text, full);
  for (const k of ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY', 'all_proxy', 'ALL_PROXY']) {
    const v = full[k]?.trim();
    if (!v) continue;
    let url: URL;
    try { url = new URL(v.includes('://') ? v : `http://${v}`); } catch { continue; }
    if (url.hostname.length < 4) continue;
    if (url.port) t = t.split(`${url.hostname}:${url.port}`).join(`<${k}>`);
    t = t.split(url.hostname).join(`<${k}>`);
  }
  // A proxy set in .npmrc is in no variable: credentials in a URL and bare IP addresses go whatever they belong to.
  return t.replace(/\/\/[^\s/@]+@/g, '//').replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '<address>');
}

/** The line of npm's output that says what failed: its own summary, not the codes before it nor the log's path after it. */
function npmLine(output: string): string {
  const said = output.split('\n').flatMap(l => { const m = /^npm (?:error|ERR!)\s?(.*)$/.exec(l.trim()); return m ? [m[1]!.replace(/[╔╗╚╝═║]/g, '').trim()] : []; })
    .filter(l => l && !/^(?:(?:code|errno|syscall|path|dest|command)\b|at |A complete log of this run)/.test(l));
  return said.find(l => /^[A-Za-z]*Error\b/.test(l)) ?? said[0] ?? errorLine(output);
}

/** The version a package folder's `package.json` gives, or null. */
async function versionIn(dir: string): Promise<string | null> {
  try { const v = (JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as { version?: unknown } | null)?.version; return typeof v === 'string' ? v : null; } catch { return null; }
}

const writable = (p: string): Promise<boolean> => access(p, constants.W_OK | constants.X_OK).then(() => true, () => false);
const messageOf = (e: unknown): string => e instanceof Error ? e.message : String(e);
/** The version a `--version` printed: its last line. */
const printed = (r: ExecResult): string => r.stdout.trim().split('\n').at(-1)!.trim();
/** What a run printed, as `Done` gives it: nothing when it printed nothing. */
const outputOf = (r: ExecResult, env: NodeJS.ProcessEnv): { output?: string } => { const output = lastLines(redact(`${r.stdout}\n${r.stderr}`, env), OUTPUT_LINES); return output ? { output } : {}; };
/** `env` with the folder where the user's systemd answers, which a daemon's own environment may lack. */
const withRuntimeDir = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => env.XDG_RUNTIME_DIR || typeof process.getuid !== 'function' ? env : { ...env, XDG_RUNTIME_DIR: `/run/user/${process.getuid()}` };
const unitOf = (scope: string): string => scope.endsWith('.scope') ? scope : `${scope}.scope`;

/** What to run by hand for a `rig` npm did not install: the tool that did, when its path tells. */
function commandFor(path: string): string {
  if (/[/\\](?:\.?pnpm)[/\\]/.test(path)) return `pnpm add -g ${OPENRIG_PACKAGE}@latest`;
  if (/[/\\]\.?volta[/\\]/.test(path)) return `volta install ${OPENRIG_PACKAGE}@latest`;
  return `npm i -g ${OPENRIG_PACKAGE}@latest`;
}

export function createOpenRigPackage(deps: { env(): Promise<NodeJS.ProcessEnv>; findRig(env: NodeJS.ProcessEnv): string | null; exec?: Exec; platform?: NodeJS.Platform }): OpenRigPackage {
  const exec = deps.exec ?? execFileRun, platform = deps.platform ?? process.platform;

  /** The person's environment (their proxy and registry with it), rig's folder then its Node's first on the PATH. */
  const envFor = async (at: OpenRigInstall): Promise<NodeJS.ProcessEnv> => npmEnv(at.node, cleanRigEnv(await deps.env(), join(at.prefix, 'bin')));

  /** Runs a command from the home folder, where no project's `.npmrc` applies; a run that reached its limit says so. */
  const run = async (file: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<ExecResult & { timedOut: boolean }> => {
    const from = Date.now();
    const r = await exec(file, args, { env, cwd: env.HOME ?? homedir(), timeoutMs });
    return { ...r, timedOut: r.code !== 0 && Date.now() - from >= timeoutMs };
  };

  const npmFailure = (r: ExecResult & { timedOut: boolean }, env: NodeJS.ProcessEnv, timeoutMs: number): Done => {
    const output = redact(`${r.stdout}\n${r.stderr}`, env);
    log(`openrig: npm failed (${r.code})\n${lastLines(output, 20)}`);
    return { ok: false, detail: r.timedOut ? `npm did not finish within ${timeoutMs / 60_000} minutes` : npmLine(output) || `npm failed (${r.code})`, ...outputOf(r, env) };
  };

  /** Why a `--version` is not the answer `version`, or null when it is. */
  const versionFailure = (r: ExecResult, version: string, env: NodeJS.ProcessEnv): string | null => {
    if (r.code !== 0) return errorLine(redact(`${r.stdout}\n${r.stderr}`, env)) || `${OPENRIG_PACKAGE}@${version} does not run (${r.code})`;
    const said = printed(r);
    return said === version ? null : `${OPENRIG_PACKAGE}@${version} runs as ${redact(said, env) || 'nothing'}`;
  };

  /** Copies a package as it is: npm's links in `.bin` are relative and must stay so. */
  const copy = (from: string, to: string) => cp(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });

  /** The links npm makes in `<prefix>/bin`, made again when one is gone or leads elsewhere: an npm killed midway removes them. */
  const relink = async (at: OpenRigInstall): Promise<void> => {
    const pkg = JSON.parse(await readFile(join(at.packageDir, 'package.json'), 'utf8')) as { bin?: unknown };
    const bin = pkg.bin && typeof pkg.bin === 'object' ? pkg.bin as Record<string, unknown> : { rig: RIG_SCRIPT };
    for (const [name, script] of Object.entries(bin)) {
      if (typeof script !== 'string' || !/^[\w.-]+$/.test(name)) continue;
      const link = join(at.prefix, 'bin', name), target = join(at.packageDir, script);
      if (await realpath(link).catch(() => null) === target) continue;
      const there = await lstat(link).catch(() => null);
      // A file that is no link is not npm's: left alone.
      if (there && !there.isSymbolicLink()) continue;
      const fresh = join(at.prefix, 'bin', `.${name}-ledge`);
      await rm(fresh, { force: true });
      await symlink(relative(dirname(link), target), fresh);
      await rename(fresh, link);
    }
  };

  const endScope = async (scope: string): Promise<void> => {
    const env = withRuntimeDir(await deps.env()), unit = unitOf(scope);
    // SIGTERM first: npm then puts back what it moved. A scope that is gone answers « not loaded ».
    const r = await run('systemctl', ['--user', 'stop', unit], env, END_SCOPE_MS);
    if (r.code === 0 || r.code === null || /not loaded/i.test(r.stderr)) return;
    log(`openrig: ${unit} did not stop (${r.code}), killed`);
    await run('systemctl', ['--user', 'kill', '--signal=SIGKILL', unit], env, TRIAL_MS);
  };

  return {
    async locate() {
      if (platform === 'win32') return { refused: 'windows' };
      const env = await deps.env(), rigDir = deps.findRig(env);
      const rig = rigDir && await realpath(join(rigDir, 'rig')).catch(() => null);
      if (!rigDir || !rig) return { refused: 'not_installed' };
      const tail = join('/', PACKAGE_PATH, RIG_SCRIPT);
      const prefix = rig.endsWith(tail) ? rig.slice(0, -tail.length) || '/' : null;
      const packageDir = dirname(dirname(rig));
      let version = await versionIn(packageDir);
      // npm's own link must lead there too: elsewhere (volta's image), `npm i -g` with this prefix would not change this rig.
      if (!prefix || !version || await realpath(join(prefix, 'bin', 'rig')).catch(() => null) !== rig) {
        if (!version) { const r = await run(join(rigDir, 'rig'), ['--version'], cleanRigEnv(env, rigDir), TRIAL_MS); if (r.code === 0 && VERSION.test(printed(r))) version = printed(r); }
        return { refused: 'not_npm', ...(version ? { version } : {}), command: commandFor(rig) };
      }
      const path = [join(prefix, 'bin'), ...(env.PATH ?? '').split(delimiter)].filter(Boolean);
      const node = path.map(d => join(d, 'node')).find(p => existsSync(p));
      const npm = node && [dirname(node), ...path].map(d => join(d, 'npm')).find(p => existsSync(p));
      if (!node || !npm) return { refused: 'not_npm', version, command: commandFor(rig) };
      // What an install changes: the package, the folder it is renamed in, and the links.
      const may = await Promise.all([packageDir, dirname(packageDir), join(prefix, 'bin')].map(writable));
      if (may.includes(false)) return { refused: 'not_writable', version, command: `sudo env ${withNode(node, { file: npm, args: ['i', '-g', '--prefix', prefix, `${OPENRIG_PACKAGE}@latest`] })}` };
      return { version, packageDir, prefix, node, npm };
    },

    async latest(at) {
      // An empty cache: with its own, npm answers from an old copy, and exits 0, when the registry cannot be reached.
      const cache = await mkdtemp(join(tmpdir(), 'ledge-npm-view-')).catch(() => null);
      if (!cache) return null;
      try {
        const env = await envFor(at);
        const r = await run(at.npm, ['view', `${OPENRIG_PACKAGE}@latest`, 'version', '--cache', cache, '--fetch-retries=1', '--fetch-retry-mintimeout=1000', '--fetch-timeout=15000'], env, LATEST_MS);
        const said = printed(r);
        if (r.code === 0 && VERSION.test(said)) return said;
        log(`openrig: latest version unknown (${r.code}): ${npmLine(redact(r.stderr, env))}`);
        return null;
      } finally { await rm(cache, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined); }
    },

    async prepare(at, version, dir) {
      if (!VERSION.test(version)) return { ok: false, detail: 'not a version' };
      const next = join(dir, 'next'), previous = join(dir, 'previous'), part = join(dir, 'previous.part');
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await chmod(dir, 0o700);
        await rm(next, { recursive: true, force: true });
        await mkdir(next);
        const env = await envFor(at);
        const r = await run(at.npm, ['install', '--prefix', next, '--no-audit', '--no-fund', `${OPENRIG_PACKAGE}@${version}`], env, PREPARE_MS);
        if (r.code !== 0) return npmFailure(r, env, PREPARE_MS);
        // OpenRig's compile cache would be written in its home: the trial leaves nothing there.
        const trial = await run(at.node, [join(next, 'node_modules', OPENRIG_PACKAGE, RIG_SCRIPT), '--version'], { ...env, NODE_DISABLE_COMPILE_CACHE: '1' }, TRIAL_MS);
        const wrong = versionFailure(trial, version, env);
        if (wrong) return { ok: false, detail: wrong, ...outputOf(trial, env) };
        // `previous` is only ever a whole copy: an interrupted one keeps its other name.
        await rm(part, { recursive: true, force: true });
        await copy(at.packageDir, part);
        const kept = await versionIn(part);
        if (kept !== at.version) return { ok: false, detail: `${OPENRIG_PACKAGE} changed meanwhile (${kept ?? 'unreadable'})` };
        await rm(previous, { recursive: true, force: true });
        await rename(part, previous);
        return { ok: true, ...outputOf(r, env) };
      } catch (e) {
        return { ok: false, detail: messageOf(e) };
      } finally {
        for (const d of [next, part]) await rm(d, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
      }
    },

    async install(at, version, scope) {
      if (!VERSION.test(version)) return { ok: false, detail: 'not a version' };
      try {
        const env = withRuntimeDir(await envFor(at));
        const args = ['i', '-g', '--prefer-offline', '--no-audit', '--no-fund', '--prefix', at.prefix, `${OPENRIG_PACKAGE}@${version}`];
        const scoped = systemdAvailable(env);
        let r = scoped ? await run('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=${unitOf(scope)}`, '--', at.npm, ...args], env, INSTALL_MS) : null;
        // Only when npm never ran: a scope refused because its name is taken means another npm may still be at work.
        if (!r || r.code === null || (r.code !== 0 && /^Failed to connect to /m.test(r.stderr))) r = await run(at.npm, args, env, INSTALL_MS);
        // The limit ends npm alone: what it started goes with the scope.
        if (r.timedOut && scoped) await endScope(scope);
        if (r.code !== 0) return npmFailure(r, env, INSTALL_MS);
        const there = await versionIn(at.packageDir);
        return there === version ? { ok: true, ...outputOf(r, env) } : { ok: false, detail: `${OPENRIG_PACKAGE}@${version} not found where npm installs it (${there ?? 'nothing'})` };
      } catch (e) { return { ok: false, detail: messageOf(e) }; }
    },

    async putBack(at, dir) {
      const previous = join(dir, 'previous'), parent = dirname(at.packageDir);
      const version = await versionIn(previous);
      if (!version) return { ok: false, detail: `no package kept in ${previous}` };
      // Beside the package, under names npm skips: a rename cannot cross file systems, and `dir` may be on another one.
      const fresh = join(parent, '.cli-ledge-in'), aside = join(parent, '.cli-ledge-aside');
      try {
        await rm(fresh, { recursive: true, force: true });
        await copy(previous, fresh);
        await rm(aside, { recursive: true, force: true });
        const moved = await rename(at.packageDir, aside).then(() => true, e => { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; });
        try { await rename(fresh, at.packageDir); } catch (e) { if (moved) await rename(aside, at.packageDir); throw e; }
        await relink(at);
      } catch (e) {
        await rm(fresh, { recursive: true, force: true }).catch(() => undefined);
        return { ok: false, detail: messageOf(e) };
      }
      // The aside, and the folder an npm killed midway retired: npm would fail to rename over it at the next install.
      for (const name of await readdir(parent).catch(() => [])) {
        if (name.startsWith('.cli-')) await rm(join(parent, name), { recursive: true, force: true }).catch(e => log(`openrig: ${name} not removed: ${messageOf(e)}`));
      }
      const env = await envFor(at);
      const trial = await run(join(at.prefix, 'bin', 'rig'), ['--version'], env, TRIAL_MS);
      const wrong = versionFailure(trial, version, env);
      return wrong ? { ok: false, detail: wrong, ...outputOf(trial, env) } : { ok: true };
    },

    endScope
  };
}
