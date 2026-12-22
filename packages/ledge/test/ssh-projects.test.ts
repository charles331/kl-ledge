import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WebSocket } from 'ws';
import { fleetProjectOf, sameRepository, type Projects, type ServerMessage, type Session } from '@ledge/protocol';
import { withProject, withRemoteBroughtIn, type Fleet } from '@ledge/fleet';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import { ensureLedgeDir, paths } from '../src/paths.js';
import { serveSsh } from '../src/transport/ssh.js';
import type { Tmux } from '../src/tmux.js';
import { createTuiFleet } from '../src/tui/fleet.js';
import { until } from './helpers.js';

// Issue #185 over SSH: two real daemons, each with its own LEDGE_HOME, joined by the real `serveSsh` and the real `ledge bridge`.
// Only ssh itself is replaced, by a local spawn of the bridge (fixtures/two-daemons). The front is a real fleet client.
const FIXTURES = resolve(__dirname, 'fixtures/two-daemons');
const ORIGIN = 'git@github.com:kl-ledge/api.git';
const T0 = '2026-12-22T08:00:00.000Z';
const nova: Session = { id: 'r1', name: 'Nova', tool: 'claude', cwd: '/work/api/src', project: 'api', title: 'Nova · api', tmuxSession: null,
  state: 'idle', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'hook_only' };
const theirs: Projects = { projects: [{ id: 'api', name: 'API', color: 'blue', description: '', repos: [{ machine: 'local', path: '/work/api', origin: ORIGIN }] }], rules: [] };
const mine: Projects = { projects: [{ id: 'ledge-api', name: 'Ledge API', color: 'green', description: '', repos: [{ machine: 'local', path: '/home/g/api', origin: ORIGIN }] }], rules: [] };

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

const node = (args: string[], env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams => {
  const child = spawn(process.execPath, ['--import', 'tsx', ...args], { stdio: 'pipe', env });
  cleanup.push(() => { child.kill('SIGKILL'); });
  return child;
};

/** The other machine: its daemon in its own process and LEDGE_HOME, its projects and its session seeded. */
async function otherMachine(): Promise<{ home: string; env: NodeJS.ProcessEnv; port: number }> {
  const home = mkdtempSync(join(tmpdir(), 'ledge-remote-')), fakeHome = mkdtempSync(join(tmpdir(), 'ledge-remote-home-'));
  writeFileSync(join(home, 'projects.json'), JSON.stringify(theirs));
  const env = { ...process.env, LEDGE_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome, SEED_SESSIONS: JSON.stringify([nova]) };
  const child = node([join(FIXTURES, 'remote-daemon.ts')], env);
  let out = '', err = '';
  child.stdout.on('data', b => { out += String(b); }); child.stderr.on('data', b => { err += String(b); });
  await until(() => /PORT \d+/.test(out), 20_000).catch(() => { throw new Error(`the other daemon did not start: ${err}`); });
  return { home, env, port: Number(/PORT (\d+)/.exec(out)![1]) };
}

/** This PC: its daemon in the test's LEDGE_HOME, listing the other machine as `bx` over SSH, and the front's fleet on it. */
async function thisPc(remote: { env: NodeJS.ProcessEnv; port: number }, greeting?: string): Promise<{ fleet: Fleet; sessions: () => Session[] }> {
  await ensureLedgeDir();
  writeFileSync(paths().machines, JSON.stringify([{ id: 'local', label: 'Local' }, { id: 'vm', label: 'vm-dev', ssh: 'vm' }]));
  writeFileSync(paths().projects, JSON.stringify(mine));
  const tmux = { setOption: async () => {} } as unknown as Tmux;
  const ssh: typeof serveSsh = (ws, alias, o) => serveSsh(ws, alias, { ...o, spawn: () => node([join(FIXTURES, 'ssh-bridge.ts'), String(remote.port)], { ...remote.env, ...(greeting ? { GREETING: greeting } : {}) }) });
  const srv = await startServer({ store: new Store(), tmux, port: 0, ssh, daemon: { version: '0.0.0-pc', install: 'npm', systemd: false } });
  cleanup.push(() => srv.close());
  const client = createTuiFleet({ port: srv.port });
  cleanup.push(() => client.close());
  // The sessions as the front gets them: qualified, each with its machine.
  let sessions: Session[] = [];
  cleanup.push(client.onMessage(m => { if (m.type === 'snapshot') sessions = m.sessions; else if (m.type === 'session.updated') sessions = [...sessions.filter(s => s.id !== m.session.id), m.session]; }));
  client.connect();
  return { fleet: client.fleet!, sessions: () => sessions };
}

const remoteFile = (home: string): Projects => JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')) as Projects;
const remoteOf = (fleet: Fleet) => fleet.remoteProjects().get('vm');

describe('another machine\'s projects over SSH (#185), two real daemons', () => {
  it('shows them, saves an edit there, reports a refusal, keeps an edit made there, and links them with this PC\'s', async () => {
    const remote = await otherMachine();
    const { fleet, sessions } = await thisPc(remote);

    // See: the other machine's projects reach the front, online (v0.82.0: `outdated`, « Ledge trop ancien »).
    await until(() => remoteOf(fleet)?.status !== undefined && remoteOf(fleet)?.status !== 'unknown', 20_000);
    expect(remoteOf(fleet)?.status).toBe('online');
    expect(remoteOf(fleet)?.projects?.projects.map(p => p.name)).toEqual(['API']);

    // Edit: written in the other machine's projects file, and back on the front.
    const seen = remoteOf(fleet)!.projects!;
    fleet.setRemoteProjects('vm', withProject(seen, { ...seen.projects[0]!, name: 'API v2' }));
    await until(() => remoteFile(remote.home).projects[0]?.name === 'API v2', 10_000);
    await until(() => remoteOf(fleet)?.projects?.projects[0]?.name === 'API v2');

    // Refused there: the refusal reaches the front by name, and nothing was written.
    const errors: Extract<ServerMessage, { type: 'error' }>[] = [];
    cleanup.push(fleet.onMachineMessage((machine, m) => { if (machine === 'vm' && m.type === 'error') errors.push(m); }));
    const now = remoteOf(fleet)!.projects!;
    fleet.setRemoteProjects('vm', withProject(now, { ...now.projects[0]!, repos: [] }));
    await until(() => errors.length > 0, 10_000);
    expect(errors[0]).toMatchObject({ request: 'projects.set', code: 'last_folder' });
    expect(remoteFile(remote.home).projects[0]?.repos).toHaveLength(1);

    // Two editors: a project added on the other machine by its own front reaches this PC, and this PC's next save keeps it.
    const before = remoteOf(fleet)!.projects!;
    const token = readFileSync(join(remote.home, 'token'), 'utf8').trim();
    const there = new WebSocket(`ws://127.0.0.1:${remote.port}`, { headers: { authorization: `Bearer ${token}` } });
    cleanup.push(() => there.terminate());
    await new Promise<void>((ok, ko) => { there.once('open', () => ok()); there.once('error', ko); });
    const docs = { id: 'docs', name: 'Docs', color: 'red', description: '', repos: [{ machine: 'local', path: '/work/docs' }] };
    there.send(JSON.stringify({ type: 'projects.set', projects: { ...remoteFile(remote.home), projects: [...remoteFile(remote.home).projects, docs] } }));
    await until(() => !!remoteOf(fleet)?.projects?.projects.some(p => p.id === 'docs'), 10_000);
    // A save built on the set from before that edit (still in flight when the editor saved) is refused `stale`, never undoing it.
    errors.length = 0;
    fleet.setRemoteProjects('vm', withProject(before, { ...before.projects[0]!, name: 'API stale' }), { from: before });
    await until(() => errors.length > 0, 10_000);
    expect(errors[0]).toMatchObject({ request: 'projects.set', code: 'stale' });
    expect(remoteFile(remote.home).projects.map(p => p.id).sort()).toEqual(['api', 'docs']);
    // Applied again on the newer set, as the editor does: accepted, and both edits are there.
    const latest = remoteOf(fleet)!.projects!;
    fleet.setRemoteProjects('vm', withProject(latest, { ...latest.projects.find(p => p.id === 'api')!, name: 'API v3' }), { from: latest });
    await until(() => remoteFile(remote.home).projects.some(p => p.name === 'API v3'), 10_000);
    expect(remoteFile(remote.home).projects.map(p => p.id).sort()).toEqual(['api', 'docs']);

    // Link: « Réunir » is offered for the same Git origin, and once done the other machine's session is filed in this PC's project.
    await until(() => sessions().some(s => s.machineId === 'vm'), 10_000);
    const session = sessions().find(s => s.machineId === 'vm')!;
    const remotes = () => new Map([['vm', remoteOf(fleet)?.projects ?? null]]);
    expect(fleetProjectOf(session, fleet.projects(), remotes())).toEqual({ machine: 'vm', project: 'api' });
    const api = remoteOf(fleet)!.projects!.projects.find(p => p.id === 'api')!;
    const target = sameRepository(fleet.projects(), 'vm', api);
    expect(target).toBe('ledge-api');
    fleet.setProjects(withRemoteBroughtIn(fleet.projects()!, 'vm', api, target!)!);
    await until(() => fleetProjectOf(session, fleet.projects(), remotes())?.project === 'ledge-api', 10_000);
    expect(fleetProjectOf(session, fleet.projects(), remotes())).toEqual({ machine: 'local', project: 'ledge-api' });
    // « Réunir » writes only this PC's projects: the other machine keeps its own.
    expect(remoteFile(remote.home).projects.map(p => p.id).sort()).toEqual(['api', 'docs']);
  }, 90_000);

  it('adds the machine although its login shell prints a line before `ledge bridge` starts (fish, nvm)', async () => {
    const remote = await otherMachine();
    const { fleet } = await thisPc(remote, 'Now using Node v24.20.0');
    await until(() => remoteOf(fleet)?.status !== undefined && remoteOf(fleet)?.status !== 'unknown', 20_000);
    expect(remoteOf(fleet)?.status).toBe('online');
    expect(fleet.machines().find(m => m.id === 'vm')?.status).toBe('open');
  }, 60_000);
});
