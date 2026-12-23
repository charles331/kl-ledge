import { execFile } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DaemonInfo, ServerMessage } from '@ledge/protocol';
import { runFile } from '../tmux.js';
import { overlayEnv, userEnv } from '../shell-path.js';
import { log } from '../log.js';
import { restartAtRisk, SERVICE } from './guard.js';
import { NETWORK_VARS } from '../cli/setup.js';

export const PACKAGE = '@paradow/ledge';
const NPM_TIMEOUT_MS = 3 * 60_000;
const SETUP_TIMEOUT_MS = 60_000;
const CHECK_TIMEOUT_MS = 30_000;
const RESTART_COMMAND = 'systemctl --user restart ledge-daemon';
/** What the person runs in WSL when the update's own setup failed. */
export const SETUP_COMMAND = 'ledge setup';

/**
 * The npm of the node running the daemon: under nvm, the one on PATH may be another node's (and need sudo).
 * `--prefer-online` makes npm ask the registry again: it otherwise trusts its cached list of versions for some minutes, and
 * a version published since the last update fails with ETARGET, « No matching version found ».
 */
export const npmCommand = (execPath: string, version: string) => ({ file: join(dirname(execPath), 'npm'), args: ['i', '-g', '--prefer-online', `${PACKAGE}@${version}`] });
/** A word as a POSIX shell reads it back: as is when plain, else single-quoted (a path with a space, a quote). */
export const shellWord = (w: string) => /^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`;
/**
 * A command for the person's shell, run with the daemon's node first on PATH as the updater runs npm (npmEnv), every word
 * quoted: npm's bin is `#!/usr/bin/env node`, so without it the node first on the person's PATH (another nvm version) runs it.
 */
export const withNode = (execPath: string, cmd: { file: string; args: string[] }) => `PATH=${shellWord(dirname(execPath))}:"$PATH" ${[cmd.file, ...cmd.args].map(shellWord).join(' ')}`;
/** The last non-empty line of `output`, trimmed: what a `--version` said. */
const lastLine = (output: string): string | undefined => output.split('\n').map(l => l.trim()).filter(Boolean).at(-1);
export const lastLines = (output: string, n = 3) => output.split('\n').map(l => l.trimEnd()).filter(Boolean).slice(-n).join('\n');

/**
 * The setup of the version npm just installed, under the npm's global root, run by the daemon's node: not the running
 * daemon's code, nor whatever `ledge` comes first on PATH. `--from-update` keeps the unit's network lines, leaves the
 * restart to the update and skips the wsl.exe check (setup.ts).
 */
export const setupCommand = (execPath: string, npmRoot: string) => ({ file: execPath, args: [join(npmRoot, PACKAGE, 'dist', 'cli', 'index.js'), 'setup', '--from-update'] });

/**
 * The version npm just installed, run once as the service will run it (the daemon's node, that copy's script) before anything
 * points at it (#82): `--version` loads the whole CLI bundle, the daemon included, so a version that cannot load fails here
 * instead of in a restart loop under systemd. It prints its version, which must be the one asked for.
 */
export const checkCommand = (execPath: string, npmRoot: string) => ({ file: execPath, args: [join(npmRoot, PACKAGE, 'dist', 'cli', 'index.js'), '--version'] });

/**
 * The line of setup's output that says what went wrong: its own `ledge: …` message, else the error Node printed when it
 * crashed (Node ends with its version and the stack, neither of which says why), else the last line.
 */
export function errorLine(output: string): string {
  const lines = output.split('\n').map(l => l.trim()).filter(Boolean);
  return lines.findLast(l => l.startsWith('ledge: ')) ?? lines.findLast(l => /^([A-Za-z]*Error|Error)\b/.test(l))
    ?? lines.findLast(l => !/^Node\.js v\d/.test(l) && !l.startsWith('at ')) ?? '';
}

/**
 * The global `node_modules` folders where npm may have put the package: the one npm names, then the one the running
 * daemon comes from. npm 11 prints a path with any part shaped like a token (a UUID) as `***`, so its answer is a
 * candidate only when whole; each candidate is kept only if it holds the version asked for.
 */
export async function installedRoot(candidates: Array<string | null | undefined>, version: string, read: (path: string) => Promise<string> = p => readFile(p, 'utf8')): Promise<string | null> {
  for (const root of candidates) {
    if (!root || root.includes('***')) continue;
    // An unreadable or malformed candidate is skipped, not fatal: the next one may hold the version.
    const pkg = await read(join(root, PACKAGE, 'package.json')).then(t => { try { return JSON.parse(t) as { version?: unknown } | null; } catch { return null; } }, () => null);
    if (pkg?.version === version) return root;
  }
  return null;
}

/** The global `node_modules` folder an npm-installed script runs from, or null. */
export const rootOf = (script: string): string | null => {
  const at = script.lastIndexOf(`/node_modules/${PACKAGE}/`);
  return at < 0 ? null : script.slice(0, at + '/node_modules'.length);
};

/** Replaces the value of every network variable set in `env` by its name: a proxy URL can carry a password. */
export const redactNetwork = (text: string, env: NodeJS.ProcessEnv): string =>
  NETWORK_VARS.reduce((t, k) => { const v = env[k]?.trim(); return v && v.length >= 4 ? t.split(v).join(`<${k}>`) : t; }, text);

/** npm's bin is `#!/usr/bin/env node`: the service PATH has no nvm, so put the daemon's own node first. */
export const npmEnv = (execPath: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({ ...env, PATH: `${dirname(execPath)}:${env.PATH ?? ''}` });

/** `--no-block`: this systemctl runs inside the cgroup being stopped; the job must not depend on it staying alive. */
export const restartCommand = { file: 'systemctl', args: ['--user', 'restart', '--no-block', SERVICE] };
/**
 * Asks for the restart and returns its exit code. systemd stops the service by a SIGTERM to its whole cgroup, this
 * systemctl included, often before it has exited: ended by that signal, the restart is under way, not refused.
 */
export const requestRestart = (cmd: { file: string; args: string[] } = restartCommand): Promise<number> => new Promise(resolve => {
  execFile(cmd.file, cmd.args, err => resolve(!err || err.signal === 'SIGTERM' ? 0 : typeof err.code === 'number' ? err.code : 1));
});

export interface UpdaterDeps {
  info: () => DaemonInfo;
  atRisk: () => Promise<boolean>;
  /** Whether OpenRig is being updated or put back (#164): Ledge does that work, so it neither updates nor restarts itself meanwhile. */
  openrigUpdating?: () => boolean;
  npm: (cmd: { file: string; args: string[] }) => Promise<{ code: number; output: string }>;
  /**
   * The global `node_modules` folder npm itself reports (`npm root -g`), when it holds `version` of the package; null when
   * it does not. Throws when npm could not answer: an EACCES or a timeout is not « not found ».
   */
  npmRoot: (npm: string, version: string) => Promise<string | null>;
  /**
   * The folder the running daemon comes from, when it holds `version`: where npm 11 masks part of its answer as `***`.
   * Good enough to run and set up a copy, never proof of where npm installs, so never named in a command to retype.
   */
  ownRoot?: (version: string) => Promise<string | null>;
  /** Runs the new version's setup; its output has no network value. */
  setup: (cmd: { file: string; args: string[] }) => Promise<{ code: number; output: string }>;
  /**
   * Runs an installed copy once (`checkCommand`): `stdout` alone carries the version it says, since a Node warning on stderr
   * is not an answer; `output` (both streams) carries the error of a copy that does not load. Neither has a network value.
   */
  check: (cmd: { file: string; args: string[] }) => Promise<{ code: number; stdout: string; output: string }>;
  /** The exit code of the restart request. */
  restart: () => Promise<number>;
  save: () => Promise<void>;
  execPath?: string;
}

/**
 * Spec 2026-10-12 auto-update §6: every refusal leaves the install untouched; the restart comes only after npm succeeded.
 * Then the new version's `ledge setup` rewrites the hooks and the unit (new node or script path, proxy lines kept). When it
 * fails (reported as `no-systemd` with `setup`, see SetupFailedSchema), the daemon is not restarted: npm's files are on disk, but a setup that fails can mean a broken install, and the
 * running daemon is the one that can still report it and take another update; the person is told to run `ledge setup`.
 * Before the setup, the new version is run once (`checkCommand`, #82): when it does not load, nothing points at it, the
 * running daemon is not restarted, npm puts the running version back and its own setup puts back the unit, the hooks and
 * the launcher (~/.local/bin/ledge, which npm's install may have replaced by its link). The failure is a failed install
 * (`npm-failed`, the new version's error line in `detail`), as the clients already show it: nothing changed. The copy put
 * back is run once too: should putting it back fail anywhere, `detail` says where after the first error and `command` is
 * the whole way back (npm, then setup), since the service's path may then hold a copy that does not load.
 */
export function createDaemonUpdater(deps: UpdaterDeps) {
  let busy = false; let restarting = false;
  /** Saves the journal, then asks systemd for the restart; when systemctl refuses, this process keeps running and says so. */
  const restartService = async (version: string, send: (m: ServerMessage) => void): Promise<void> => {
    send({ type: 'update.progress', version, step: 'restarting' });
    await deps.save();
    const code = await deps.restart();
    if (code !== 0) { log(`update: systemctl restart failed (${code})`); return send({ type: 'update.failed', version, reason: 'no-systemd', command: RESTART_COMMAND }); }
    // Once the restart is requested, stay busy: the process is about to be stopped, a second request must not start another npm.
    restarting = true;
  };
  return {
    running: () => busy,
    /** `reply` reaches only the asking client: a busy refusal must not fail the flow other overlays are following. */
    async update(version: string, send: (m: ServerMessage) => void, reply: (m: ServerMessage) => void = send): Promise<void> {
      if (busy || deps.openrigUpdating?.()) return reply({ type: 'update.failed', version, reason: 'busy' });
      const info = deps.info();
      const cmd = npmCommand(deps.execPath ?? process.execPath, version);
      const shown = withNode(deps.execPath ?? process.execPath, cmd);
      if (info.install !== 'npm') return send({ type: 'update.failed', version, reason: 'git-install', ...(info.manual ? { command: info.manual } : {}) });
      if (!info.systemd) return send({ type: 'update.failed', version, reason: 'no-systemd', command: shown });
      busy = true;
      /** The version is on disk, its setup did not finish: the reason an older client already shows with its command, plus `setup`. */
      const setupFailed = (detail: string) => send({ type: 'update.failed', version, reason: 'no-systemd', setup: true, detail, command: SETUP_COMMAND });
      // Where a throw lands: before npm succeeded nothing changed; after, the version is installed and only what is left is reported.
      let phase: 'install' | 'check' | 'setup' | 'restart' = 'install';
      const previous = npmCommand(deps.execPath ?? process.execPath, info.version);
      /**
       * Where npm put the running version back, as npm itself reported it in the way back: the only folder whose setup the
       * command to retype may name, since only npm's own answer says where its install lands.
       */
      let knownRoot: string | null = null;
      /**
       * The whole way back by hand when the updater could not take it: the running version's files, then its setup, run by
       * the daemon's node from the root npm reported, as the updater runs it, never a `ledge` found on the person's PATH.
       * When npm reported no root, only npm's half is given and `detail` says why the setup's half is not.
       */
      const recovery = (detail: string): { detail: string; command: string } => {
        const npmHalf = withNode(deps.execPath ?? process.execPath, previous);
        if (!knownRoot) return { detail: `${detail}; npm's global root is unknown, its setup cannot be given`, command: npmHalf };
        const setup = setupCommand(deps.execPath ?? process.execPath, knownRoot);
        return { detail, command: `${npmHalf} && ${withNode(setup.file, { file: setup.file, args: setup.args.filter(a => a !== '--from-update') })}` };
      };
      /**
       * npm's root for `version` after `npm`, else the daemon's own folder when it holds the version (`reported` says which),
       * or why neither could be had: npm's own error when it failed to answer.
       */
      const findRoot = async (npm: string, v: string): Promise<{ root: string; reported: boolean } | { error: string }> => {
        try {
          const root = await deps.npmRoot(npm, v);
          if (root) return { root, reported: true };
        } catch (e) { return { error: `npm root failed: ${e instanceof Error ? e.message : String(e)}` }; }
        const own = await deps.ownRoot?.(v).catch(() => null);
        return own ? { root: own, reported: false } : { error: `${PACKAGE}@${v} not found where npm installs it` };
      };
      /** A step of the way back that throws is a failed step: the way back always ends with a report. */
      const attempt = async (step: () => Promise<{ code: number; stdout?: string; output: string }>) => {
        try { return await step(); } catch (e) { return { code: -1, stdout: '', output: e instanceof Error ? e.message : String(e) }; }
      };
      /**
       * Puts the running version back: npm installs it again, the copy is run once as the service will run it, then its
       * setup puts back the unit, the hooks and the launcher. Null when all of it worked, else what failed.
       */
      const putBack = async (): Promise<string | null> => {
        const execPath = deps.execPath ?? process.execPath;
        const back = await attempt(() => deps.npm(previous));
        if (back.code !== 0) return `npm failed (${back.code}): ${errorLine(back.output)}`;
        const found = await findRoot(previous.file, info.version);
        if ('error' in found) return found.error;
        const root = found.root; if (found.reported) knownRoot = root;
        const c = await attempt(() => deps.check(checkCommand(execPath, root)));
        const said = lastLine(c.stdout ?? '');
        if (c.code !== 0 || said !== info.version) return c.code !== 0 ? errorLine(c.output) : `${PACKAGE}@${info.version} runs as ${said ?? 'nothing'}`;
        const s = await attempt(() => deps.setup(setupCommand(execPath, root)));
        if (s.code !== 0) return `setup failed (${s.code}): ${errorLine(s.output)}`;
        return null;
      };
      /**
       * The new version does not load (#82): the running one is put back and the update reported failed with `detail`.
       * When putting it back fails too, the service's path may hold a copy that does not load: `detail` says so after the
       * first error, and the command given is the whole way back.
       */
      const rollBack = async (detail: string): Promise<void> => {
        log(`update: ${version} does not load (${detail}): putting ${info.version} back`);
        const failed = await putBack();
        if (!failed) {
          log(`update: ${info.version} put back`);
          // Nothing is left to run by hand: the running version is back, so no command is offered.
          return send({ type: 'update.failed', version, reason: 'npm-failed', detail });
        }
        log(`update: ${info.version} not put back: ${failed}`);
        send({ type: 'update.failed', version, reason: 'npm-failed', ...recovery(`${detail}; ${info.version} not put back: ${failed}`) });
      };
      try {
        if (await deps.atRisk()) return send({ type: 'update.failed', version, reason: 'sessions-at-risk' });
        send({ type: 'update.progress', version, step: 'installing' });
        log(`update: ${shown}`);
        const r = await deps.npm(cmd);
        if (r.code !== 0) { log(`update: npm failed (${r.code})\n${r.output}`); return send({ type: 'update.failed', version, reason: 'npm-failed', detail: lastLines(r.output), command: shown }); }
        phase = 'check';
        // npm succeeded, so the files the service runs may already be the new ones: a new copy that cannot be found is put
        // back like one that does not load.
        const found = await findRoot(cmd.file, version);
        if ('error' in found) return await rollBack(found.error);
        const root = found.root;
        // A check that throws proves nothing about the new copy, which npm already put in place: it is put back as well.
        const c = await attempt(() => deps.check(checkCommand(deps.execPath ?? process.execPath, root)));
        const said = lastLine(c.stdout ?? '');
        if (c.code !== 0 || said !== version) return await rollBack(c.code !== 0 ? errorLine(c.output) : `${PACKAGE}@${version} runs as ${said ?? 'nothing'}`);
        phase = 'setup';
        const setup = setupCommand(deps.execPath ?? process.execPath, root);
        log(`update: ${setup.file} ${setup.args.join(' ')}`);
        const s = await deps.setup(setup);
        log(`update: ledge setup ${s.code === 0 ? 'done' : `failed (${s.code})`}\n${s.output}`);
        if (s.code !== 0) return setupFailed(errorLine(s.output));
        // The new version is installed and set up: if systemd refuses, this one keeps running and the person is told how to restart it.
        phase = 'restart';
        await restartService(version, send);
      } catch (e) {
        // Every flow ends with a reason (spec §2): an unexpected throw must not leave the overlay waiting.
        log(`update: ${(e as Error).stack ?? String(e)}`);
        const detail = e instanceof Error ? e.message : String(e);
        if (phase === 'install') send({ type: 'update.failed', version, reason: 'npm-failed', detail });
        // The check or the putting back threw: the new version may be on disk, the way back is the whole command given.
        else if (phase === 'check') send({ type: 'update.failed', version, reason: 'npm-failed', ...recovery(detail) });
        else if (phase === 'setup') setupFailed(detail);
        else send({ type: 'update.failed', version, reason: 'no-systemd', detail, command: RESTART_COMMAND });
      } finally { if (!restarting) busy = false; }
    },
    /** The restart alone, for the phone (spec 2026-10-28 mobile daemon update): the update's guards but npm, then the same restart. */
    async restart(send: (m: ServerMessage) => void, reply: (m: ServerMessage) => void = send): Promise<void> {
      const version = deps.info().version;
      if (busy || deps.openrigUpdating?.()) return reply({ type: 'update.failed', version, reason: 'busy' });
      if (!deps.info().systemd) return send({ type: 'update.failed', version, reason: 'no-systemd', command: RESTART_COMMAND });
      busy = true;
      try {
        if (await deps.atRisk()) return send({ type: 'update.failed', version, reason: 'sessions-at-risk' });
        await restartService(version, send);
      } catch (e) {
        log(`restart: ${(e as Error).stack ?? String(e)}`);
        send({ type: 'update.failed', version, reason: 'no-systemd', command: RESTART_COMMAND });
      } finally { if (!restarting) busy = false; }
    }
  };
}

export function realUpdaterDeps(opts: { info: DaemonInfo; save: () => Promise<void>; /** OMP processes the daemon itself owns: restarting it would end each of them (spec 2026-10-20 §6). */ ownedLive?: () => number; openrigUpdating?: () => boolean }): UpdaterDeps {
  const env = async () => npmEnv(process.execPath, overlayEnv(process.env, await userEnv()));
  return {
    info: () => opts.info,
    ...(opts.openrigUpdating ? { openrigUpdating: opts.openrigUpdating } : {}),
    atRisk: async () => (opts.ownedLive?.() ?? 0) > 0 || await restartAtRisk(),
    npm: async cmd => {
      const r = await runFile(cmd.file, cmd.args, await env(), { timeoutMs: NPM_TIMEOUT_MS });
      const output = `${r.stdout}\n${r.stderr}`;
      return r.code === 124 ? { code: 124, output: `npm timed out after 3 minutes\n${output}` } : { code: r.code, output };
    },
    // npm's failure is kept with its own line: an EACCES or a timeout must not read as « not found ».
    npmRoot: async (npm, version) => {
      const e = await env();
      const r = await runFile(npm, ['root', '-g'], e, { timeoutMs: NPM_TIMEOUT_MS });
      if (r.code !== 0) throw new Error(redactNetwork(r.code === 124 ? 'npm root -g timed out after 3 minutes' : `npm root -g exited ${r.code}: ${errorLine(r.stderr) || errorLine(r.stdout)}`, { ...process.env, ...e }));
      return installedRoot([lastLine(r.stdout)], version);
    },
    ownRoot: async version => installedRoot([rootOf(await realpath(process.argv[1] ?? '').catch(() => process.argv[1] ?? ''))], version),
    // The daemon's environment plus the login shell's: setup reads HOME, CODEX_HOME, LEDGE_HOME there; the unit's network lines it keeps itself.
    setup: async cmd => {
      const e = await env();
      const r = await runFile(cmd.file, cmd.args, e, { timeoutMs: SETUP_TIMEOUT_MS });
      const output = redactNetwork(`${r.stdout}\n${r.stderr}`, { ...process.env, ...e });
      return r.code === 124 ? { code: 124, output: `${output}\nledge setup timed out after 1 minute` } : { code: r.code, output };
    },
    check: async cmd => {
      const e = await env();
      const r = await runFile(cmd.file, cmd.args, e, { timeoutMs: CHECK_TIMEOUT_MS });
      const output = redactNetwork(`${r.stdout}\n${r.stderr}`, { ...process.env, ...e });
      const stdout = redactNetwork(r.stdout, { ...process.env, ...e });
      return r.code === 124 ? { code: 124, stdout, output: `${output}\nledge --version timed out after 30 seconds` } : { code: r.code, stdout, output };
    },
    restart: () => requestRestart(),
    save: opts.save
  };
}
