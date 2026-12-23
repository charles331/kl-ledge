import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access, chmod, constants, cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { log } from '../log.js';
import { systemdAvailable } from '../tmux.js';
import { errorLine, lastLines, npmEnv, redactNetwork, withNode } from '../update/run-update.js';
import { cleanRigEnv, type Exec, type ExecResult } from './openrigService.js';

/**
 * OpenRig's npm package (#164, spec 2026-12-22 openrig-update §6): where it is installed, the registry's latest version, and
 * the two ways it changes: npm installing a version, and the copy kept before the update put back without npm or network.
 * Nothing here starts or stops OpenRig; every command is a list of arguments, run with the Node and the npm that own `rig`.
 */

export const OPENRIG_PACKAGE = '@openrig/cli';
/** The script `rig` links to, in the package. */
const RIG_SCRIPT = join('dist', 'bin-wrapper.js');
const PACKAGE_PATH = join('lib', 'node_modules', OPENRIG_PACKAGE);

/**
 * How long each command may take. `endScopeMs` is longer than the 90 s systemd leaves a scope before it kills what remains;
 * `graceMs` is what a command past its limit gets between SIGTERM (npm then puts back what it moved) and SIGKILL, then to be gone.
 */
const LIMITS = { latestMs: 45_000, prepareMs: 10 * 60_000, installMs: 5 * 60_000, trialMs: 30_000, endScopeMs: 100_000, graceMs: 20_000 };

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
  /**
   * Installs `version` in place from what `prepare` cached, in its own systemd scope named `scope` when systemd answers.
   * Rejects when npm passed its limit and could not be ended: the package must not be touched beside it.
   */
  install(at: OpenRigInstall, version: string, scope: string): Promise<Done>;
  /**
   * Replaces the package folder by a copy of `<dir>/previous`, which stays: a return cut in the middle can be done again.
   * When it cannot be copied (a full disk), `previous` itself goes in, and a later call answers for the package it finds in
   * place. Checks `rig --version`. Whatever fails, a whole package that was in place stays there, as it does without
   * `previous`; one that an npm killed midway left half written may be removed to make room.
   */
  putBack(at: OpenRigInstall, dir: string): Promise<Done>;
  /** Ends an npm left by a dead Ledge, and waits until it is gone. Rejects when it still lives: nothing may then touch the package. */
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
  // A proxy set in .npmrc is in no variable: credentials in a URL go whatever they hold (an @ or a / too), and so does any
  // address that is not the registry's (the host npm says it sent its request to).
  t = t.replace(/\/\/[^\s/:@]+:(?!\d+(?:\/|\s|$))\S*@/g, '//').replace(/\/\/[^\s/]*@/g, '//');
  const registries = new Set(['registry.npmjs.org', ...[...t.matchAll(/(?:request to|GET) https?:\/\/([^\s/:]+)/g)].map(m => m[1]!)]);
  return t.replace(/\b(ENOTFOUND|EAI_AGAIN) ([^\s:<>]+)(?::\d+)?/g, (all, code: string, host: string) => registries.has(host) ? all : `${code} <address>`)
    .replace(/\bvia (?:\w+:\/\/)?([^\s/:<>]+)(:\d+)?/g, (all, host: string, port?: string) => registries.has(host) || !(port || host.includes('.') || all.includes('://')) ? all : 'via <address>')
    .replace(/\b(connect E[A-Z]+) [^\s<>]+/g, '$1 <address>')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '<address>');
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
const lastOut = (r: ExecResult): string => r.stdout.trim().split('\n').at(-1)!.trim();
/** The version `rig --version` printed, `0.8.3 (bc6a56ac)`: the first word of its last line. */
const printed = (r: ExecResult): string => lastOut(r).split(/\s+/)[0]!;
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

/**
 * What `npm view` is given so that it says nothing of the person to npmjs, which serves this package to anyone: every form of
 * sign-in their `.npmrc` may hold for it is emptied (a user name alone is not sent), and npm does not ask for its own latest
 * version. Another registry, a company's, may need its sign-in and keeps it.
 */
const NOBODY = [...['/', ''].flatMap(end => ['_authToken', '_auth', '_password', 'certfile'].map(k => `--//registry.npmjs.org${end}:${k}=`)), '--no-update-notifier'];

/** npm's settings that would send an install elsewhere, or make it do nothing, whatever its arguments say. */
const NPM_MISLEADING = /^npm_config_(?:global|location|dry[-_]run)$/i;
/** What every npm install is given: the same settings, should an `.npmrc` hold them. */
const REALLY = '--dry-run=false';

/** `exec`'s options, with `end`: how to end a command past its limit before its process group is ended. */
type BoundedOpts = Parameters<Exec>[2] & { graceMs: number; end?: () => Promise<void> };
type Bounded = ExecResult & { timedOut?: boolean };
const MAX_OUTPUT = 4 * 1024 * 1024;

/** Ends a process group, SIGTERM then SIGKILL; whether it is gone. */
async function endGroup(pid: number, graceMs: number): Promise<boolean> {
  const signal = (s: NodeJS.Signals | 0): boolean => { try { process.kill(-pid, s); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
  for (const s of ['SIGTERM', 'SIGKILL'] as const) {
    if (!signal(s)) return true;
    for (const until = Date.now() + graceMs; Date.now() < until;) { await sleep(50); if (!signal(0)) return true; }
  }
  return false;
}

/**
 * Runs `file args` without a shell, in a process group of its own; `code` null when it could not start. `execFile`'s own limit
 * sends one SIGTERM to one process and waits for it, and npm holds SIGTERM while it moves files: past `timeoutMs`, this ends
 * the whole group (after `end`), then settles whatever still holds the output. Rejects only when the command outlives that.
 */
const runBounded = (file: string, args: string[], o: BoundedOpts): Promise<Bounded> => new Promise((resolve, reject) => {
  const child = spawn(file, args, { env: o.env, cwd: o.cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = { stdout: '', stderr: '' };
  let timedOut = false, exit: number | null = null;
  for (const k of ['stdout', 'stderr'] as const) child[k].setEncoding('utf8').on('data', (t: string) => { out[k] = (out[k] + t).slice(-MAX_OUTPUT); });
  const limit = setTimeout(() => {
    timedOut = true;
    void (async () => {
      let left: unknown;
      try { await o.end?.(); } catch (e) { left = e; }
      if (child.pid !== undefined && !await endGroup(child.pid, o.graceMs)) left ??= new Error(`${file} is still running`);
      child.stdout.destroy(); child.stderr.destroy();
      if (left) reject(left instanceof Error ? left : new Error(String(left)));
      else resolve({ code: exit ?? 1, ...out, timedOut });
    })();
  }, o.timeoutMs);
  child.once('exit', code => { exit = code; });
  child.once('error', e => { clearTimeout(limit); resolve({ code: (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 1, stdout: '', stderr: e.message }); });
  child.once('close', code => { if (timedOut) return; clearTimeout(limit); resolve({ code: code ?? 1, ...out }); });
});

export function createOpenRigPackage(deps: { env(): Promise<NodeJS.ProcessEnv>; findRig(env: NodeJS.ProcessEnv): string | null; exec?: Exec; platform?: NodeJS.Platform; /** For tests. */ limits?: Partial<typeof LIMITS> }): OpenRigPackage {
  const exec: (file: string, args: string[], opts: BoundedOpts) => Promise<Bounded> = deps.exec ?? runBounded;
  const limits = { ...LIMITS, ...deps.limits }, platform = deps.platform ?? process.platform;

  /** The person's environment (their proxy and registry with it), rig's folder then its Node's first on the PATH. */
  const envFor = async (at: OpenRigInstall): Promise<NodeJS.ProcessEnv> => {
    const env = npmEnv(at.node, cleanRigEnv(await deps.env(), join(at.prefix, 'bin')));
    return Object.fromEntries(Object.entries(env).filter(([k]) => !NPM_MISLEADING.test(k)));
  };

  /** Runs a command from the home folder, where no project's `.npmrc` applies. */
  const run = (file: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, end?: () => Promise<void>): Promise<Bounded> =>
    exec(file, args, { env, cwd: env.HOME ?? homedir(), timeoutMs, graceMs: limits.graceMs, end });

  const npmFailure = (r: Bounded, env: NodeJS.ProcessEnv, timeoutMs: number): Done => {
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

  /** The scopes asked for whose npm ran without one, systemd not answering: there is nothing to end, nor anyone to ask. */
  const unscoped = new Set<string>();

  const endScope = async (scope: string): Promise<void> => {
    if (unscoped.has(unitOf(scope))) return;
    const env = withRuntimeDir(await deps.env()), unit = unitOf(scope);
    if (!systemdAvailable(env)) return;
    const ctl = (args: string[]) => run('systemctl', ['--user', ...args], env, limits.trialMs);
    // What `stop` exits with says little (a scope that is gone is an error too): only the unit's state counts.
    const gone = async () => { const r = await ctl(['show', '--property=ActiveState', '--value', unit]); return r.code === 0 && ['inactive', 'failed'].includes(r.stdout.trim()); };
    // SIGTERM first: npm then puts back what it moved.
    await run('systemctl', ['--user', 'stop', unit], env, limits.endScopeMs);
    if (await gone()) return;
    log(`openrig: ${unit} did not stop, killed`);
    await ctl(['kill', '--signal=SIGKILL', unit]);
    for (const until = Date.now() + limits.graceMs; ; await sleep(100)) {
      if (await gone()) return;
      if (Date.now() >= until) throw new Error(`${unit} is still running`);
    }
  };

  /** A package folder that has both its description and its script. */
  const whole = async (dir: string) => await versionIn(dir) !== null && existsSync(join(dir, RIG_SCRIPT));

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
        if (!version) { const r = await run(join(rigDir, 'rig'), ['--version'], cleanRigEnv(env, rigDir), limits.trialMs); if (r.code === 0 && VERSION.test(printed(r))) version = printed(r); }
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
        const r = await run(at.npm, ['view', `${OPENRIG_PACKAGE}@latest`, 'version', ...NOBODY, '--cache', cache, '--fetch-retries=1', '--fetch-retry-mintimeout=1000', '--fetch-timeout=15000'], env, limits.latestMs);
        const said = lastOut(r);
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
        const r = await run(at.npm, ['install', '--global=false', '--location=project', REALLY, '--prefix', next, '--no-audit', '--no-fund', `${OPENRIG_PACKAGE}@${version}`], env, limits.prepareMs);
        if (r.code !== 0) return npmFailure(r, env, limits.prepareMs);
        // OpenRig's compile cache would be written in its home: the trial leaves nothing there.
        const trial = await run(at.node, [join(next, 'node_modules', OPENRIG_PACKAGE, RIG_SCRIPT), '--version'], { ...env, NODE_DISABLE_COMPILE_CACHE: '1' }, limits.trialMs);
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
      const env = withRuntimeDir(await envFor(at));
      const args = ['i', '-g', REALLY, '--prefer-offline', '--no-audit', '--no-fund', '--prefix', at.prefix, `${OPENRIG_PACKAGE}@${version}`];
      const scoped = systemdAvailable(env);
      unscoped.delete(unitOf(scope));
      let r = scoped ? await run('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=${unitOf(scope)}`, '--', at.npm, ...args], env, limits.installMs, () => endScope(scope)) : null;
      // Only when npm never ran: a scope refused because its name is taken means another npm may still be at work.
      if (!r || r.code === null || (r.code !== 0 && !r.timedOut && /^Failed to connect to /m.test(r.stderr))) {
        unscoped.add(unitOf(scope));
        r = await run(at.npm, args, env, limits.installMs);
      }
      if (r.code !== 0) return npmFailure(r, env, limits.installMs);
      const there = await versionIn(at.packageDir);
      return there === version ? { ok: true, ...outputOf(r, env) } : { ok: false, detail: `${OPENRIG_PACKAGE}@${version} not found where npm installs it (${there ?? 'nothing'})` };
    },

    async putBack(at, dir) {
      const previous = join(dir, 'previous'), parent = dirname(at.packageDir);
      // Beside the package, under names npm skips: a rename cannot cross file systems, and `dir` may be on another one.
      const fresh = join(parent, '.cli-ledge-in'), aside = join(parent, '.cli-ledge-aside');
      let version: string | null;
      try {
        // A return cut between its two renames left no package, and the one it replaced aside.
        if (!await lstat(at.packageDir).catch(() => null) && await whole(aside)) await rename(aside, at.packageDir);
        version = await versionIn(previous);
        if (!version) {
          // Moved in by a former call, which could not copy it: the return is made, only its links and its check are left.
          if (await versionIn(at.packageDir) !== at.version || !await whole(at.packageDir)) throw new Error(`no package kept in ${previous}`);
          version = at.version;
        } else {
          await rm(fresh, { recursive: true, force: true });
          const copied = () => copy(previous, fresh).then(() => true, async e => {
            log(`openrig: the former package cannot be copied (${messageOf(e)})`);
            await rm(fresh, { recursive: true, force: true });
            return false;
          });
          let from = await copied() ? fresh : previous;
          // What a killed npm left half written is of no use to anyone, and its room may be what the copy lacks.
          if (from === previous && existsSync(at.packageDir) && !await whole(at.packageDir)) {
            await rm(at.packageDir, { recursive: true, force: true });
            if (await copied()) from = fresh;
          }
          await rm(aside, { recursive: true, force: true });
          const moved = await rename(at.packageDir, aside).then(() => true, e => { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; });
          try { await rename(from, at.packageDir); } catch (e) { if (moved) await rename(aside, at.packageDir); throw e; }
        }
        await relink(at);
      } catch (e) {
        await rm(fresh, { recursive: true, force: true }).catch(() => undefined);
        // The package that stays must be reachable: the cut may have taken its links.
        if (await whole(at.packageDir)) await relink(at).catch(err => log(`openrig: rig not linked again: ${messageOf(err)}`));
        return { ok: false, detail: messageOf(e) };
      }
      // The aside, and the folder an npm killed midway retired: npm would fail to rename over it at the next install.
      for (const name of await readdir(parent).catch(() => [])) {
        if (name.startsWith('.cli-')) await rm(join(parent, name), { recursive: true, force: true }).catch(e => log(`openrig: ${name} not removed: ${messageOf(e)}`));
      }
      const env = await envFor(at);
      const trial = await run(join(at.prefix, 'bin', 'rig'), ['--version'], env, limits.trialMs);
      const wrong = versionFailure(trial, version, env);
      return wrong ? { ok: false, detail: wrong, ...outputOf(trial, env) } : { ok: true };
    },

    endScope
  };
}
