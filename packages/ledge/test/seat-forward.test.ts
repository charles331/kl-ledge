// Messages and tasks for OpenRig seats (external senders spec §5.5): the exact `rig` calls, and how the server routes and answers.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { styledCodex } from './helpers/codex-box.js';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OpenRigState, Session } from '@ledge/protocol';
import { Store } from '../src/daemon/store.js';
import { startServer } from '../src/daemon/server.js';
import { History } from '../src/daemon/history.js';
import { connect } from '../src/client.js';
import { sessionKey } from '../src/auth.js';
import { createSeatForwarder, forwardEnv, rowId, sourceSlug, FORWARD_MS, type SeatForwarder } from '../src/daemon/seatForward.js';
import type { RigRun } from '../src/daemon/openrig.js';
import type { Tmux } from '../src/tmux.js';
import { until } from './helpers.js';

type Out = { code: number | null; stdout: string; stderr: string };
const fakeRun = (out: Out | ((args: string[]) => Out)): RigRun & { calls: Array<[string[], number]> } => {
  const calls: Array<[string[], number]> = [];
  const run = (async (args: string[], ms: number) => { calls.push([args, ms]); return typeof out === 'function' ? out(args) : out; }) as RigRun & { calls: typeof calls };
  run.calls = calls;
  return run;
};

describe('createSeatForwarder', () => {
  it('a message: rig send with who it comes from, 30 s', async () => {
    const run = fakeRun({ code: 0, stdout: 'Sent to operator-agent@kernel', stderr: '' });
    expect(await createSeatForwarder(run).message('operator-agent@kernel', 'gw (hors Ledge)', 'Joffrey a commenté')).toEqual({ ok: true });
    expect(run.calls).toEqual([[['send', 'operator-agent@kernel', 'gw (hors Ledge) via Ledge : Joffrey a commenté'], FORWARD_MS]]);
    expect(FORWARD_MS).toBe(30_000);
  });
  it('« Retained, not delivered » is accepted: OpenRig keeps it', async () => {
    expect(await createSeatForwarder(fakeRun({ code: 0, stdout: 'Retained, not delivered: the seat is busy', stderr: '' })).message('s@r', 'Eli', 'x')).toEqual({ ok: true, retained: true });
    expect(await createSeatForwarder(fakeRun({ code: 1, stdout: '', stderr: 'Retained, not delivered' })).message('s@r', 'Eli', 'x')).toEqual({ ok: true, retained: true });
  });
  it('rig missing, its daemon down, or a refusal: said plainly', async () => {
    expect(await createSeatForwarder(fakeRun({ code: null, stdout: '', stderr: 'rig: command not found' })).message('s@r', 'Eli', 'x')).toEqual({ ok: false, reason: "OpenRig n'est pas joignable (rig introuvable)" });
    expect(await createSeatForwarder(fakeRun({ code: 1, stdout: '', stderr: 'connect ECONNREFUSED 127.0.0.1:7433' })).message('s@r', 'Eli', 'x')).toEqual({ ok: false, reason: "OpenRig n'est pas joignable (son daemon ne répond pas)" });
    expect(await createSeatForwarder(fakeRun({ code: 2, stdout: '', stderr: 'unknown_destination: s@r\nmore' })).task('s@r', { name: 'Eli', source: 'Eli' }, 't', undefined, 'qitem-x')).toEqual({ ok: false, reason: 'OpenRig a refusé : unknown_destination: s@r' });
  });
  it('a task: a queue row from <sender>@external, its id read from the JSON', async () => {
    const run = fakeRun({ code: 0, stdout: 'qitem printed before sending\n{ "qitemId": "q-123", "state": "pending" }', stderr: '' });
    expect(await createSeatForwarder(run).task('operator-agent@kernel', { name: 'gw (hors Ledge)', source: 'gw' }, 'Relis !118', 'Joffrey a commenté', 'qitem-ledge-task-1')).toEqual({ ok: true, qitem: 'q-123' });
    expect(run.calls).toEqual([[['queue', 'create', '--source', 'gw@external', '--destination', 'operator-agent@kernel', '--id', 'qitem-ledge-task-1', '--summary', 'Relis !118',
      '--body', 'Relis !118\n\nJoffrey a commenté\n\n(confiée via Ledge par gw (hors Ledge))', '--json'], FORWARD_MS]]);
  });
  it('the row OpenRig already holds for the same give is that row; for another seat or body, the key was reused (review of 0c45410c, finding 1)', async () => {
    const give = (out: Out) => createSeatForwarder(fakeRun(out)).task('s@r', { name: 'Eli', source: 'Eli' }, 't', undefined, 'qitem-ledge-task-1');
    // An idempotent retry: OpenRig returns the stored row, as a success.
    expect(await give({ code: 0, stdout: JSON.stringify({ qitemId: 'qitem-ledge-task-1' }), stderr: '' })).toEqual({ ok: true, qitem: 'qitem-ledge-task-1' });
    // The id held for another destination or source (OpenRig's QueueRepositoryError), or kept with another body.
    expect(await give({ code: 1, stdout: '', stderr: 'qitem_id_reuse: qitem qitem-ledge-task-1 already exists with a different destination/source' })).toMatchObject({ ok: false, reused: true });
    expect(await give({ code: 0, stdout: JSON.stringify({ qitemId: 'qitem-ledge-task-1', createWarning: { code: 'qitem_body_not_saved', message: 'x' } }), stderr: '' })).toMatchObject({ ok: false, reused: true });
    expect(await give({ code: 0, stdout: 'qitem-ledge-task-1', stderr: 'Warning: qitem qitem-ledge-task-1 already exists with a different body. The supplied body was not saved' })).toMatchObject({ ok: false, reused: true });
  });
  it('a refusal is OpenRig\'s JSON error, never the request note rig prints first (the real answer on ledge-scratch, 2026-12-02)', async () => {
    const NOTE = "Queue create request ID: q-1 (not proof of persistence). At the same endpoint and OPENRIG_HOME, run: rig queue show 'q-1' --full --json.";
    const give = (out: Out) => createSeatForwarder(fakeRun(out)).task('s@r', { name: 'Eli', source: 'Eli' }, 't', undefined, 'q-1');
    expect(await give({ code: 1, stdout: JSON.stringify({ error: 'unknown_destination', message: 'no seat s@r' }), stderr: NOTE })).toEqual({ ok: false, reason: 'OpenRig a refusé : no seat s@r' });
    expect(await give({ code: 1, stdout: '', stderr: `${NOTE}\nError: daemon refused` })).toEqual({ ok: false, reason: 'OpenRig a refusé : Error: daemon refused' });
    // The id reuse as OpenRig printed it: the key's refusal, not a failure.
    expect(await give({ code: 1, stdout: JSON.stringify({ error: 'qitem_id_reuse', message: 'qitem q-1 already exists with a different destination/source — id reuse is a caller bug, not an idempotent retry' }), stderr: NOTE })).toMatchObject({ ok: false, reused: true });
  });
  it('the row id is stable per giver and rid, and a qitem OpenRig takes', () => {
    expect(rowId('ext:gw', 'ext:gw:mr118')).toBe(rowId('ext:gw', 'ext:gw:mr118'));
    expect(rowId('ext:gw', 'ext:gw:mr118')).not.toBe(rowId('ext:other', 'ext:gw:mr118'));
    expect(rowId('a', 'r')).toMatch(/^qitem-ledge-task-[0-9a-f]{24}$/);
  });
  it('the declared source is a slug, never the user\'s ledge', () => {
    expect(sourceSlug('Eli')).toBe('eli');
    expect(sourceSlug('Hot Folder!')).toBe('hot-folder');
    expect(sourceSlug('Ledge')).toBe('ledge-session');
    expect(sourceSlug('!!')).toBe('ledge-session');
  });
  it('rig runs without the proxy nor a seat\'s identity', () => {
    const env = forwardEnv({ PATH: '/bin', http_proxy: 'http://p', https_proxy: 'http://p', HTTP_PROXY: 'http://p', HTTPS_PROXY: 'http://p', OPENRIG_SESSION_NAME: 'x@y', HOME: '/h' });
    expect(env).toEqual({ PATH: '/bin', HOME: '/h' });
  });
});

const T0 = '2026-12-02T10:00:00.000Z';
const IDLE = readFileSync(new URL('./fixtures/panes/codex-idle-after-turn.txt', import.meta.url), 'utf8');
function fakeTmux(panes: Record<string, string[]>): Tmux & { sent: string[][] } {
  const sent: string[][] = [];
  return {
    sent,
    async newSession(o) { panes[o.name] = ['']; }, async sendText(n, t) { sent.push(['text', n, t]); }, async sendKeys(n, k) { sent.push(['keys', n, ...k]); },
    async capture(n) { const q = panes[n] ?? ['']; return q.length > 1 ? q.shift()! : q[0]!; },
    // The Codex input box read with its colours (#85): what `capture` gives, its placeholder dim.
    async captureStyled(n, lines) { const p = await this.capture(n, lines); return p === null ? null : styledCodex(p); },
    async hasSession(n) { return n in panes; }, async listSessions() { return Object.keys(panes); },
    async setOption() {}, async killSession(n) { delete panes[n]; }, attachArgs: n => ['attach', n]
  };
}
const mk = (id: string, name: string, extra: Partial<Session> = {}): Session => ({
  id, name, tool: 'codex', cwd: '/w', project: 'x', title: name, tmuxSession: `ledge-${id}`, state: 'idle', helpers: [],
  startedAt: T0, lastActivityAt: T0, source: 'launcher', ...extra
});
const STATE: OpenRigState = { installed: true, daemon: { state: 'running', port: 7433 }, kernel: { state: 'ready' }, at: T0,
  rigs: [{ id: 'r1', name: 'kernel', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: null, snapshot: null,
    nodes: [{ logicalId: 'operator.agent', session: 'operator-agent@kernel', runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 }] }] };

/** A forwarder that records each call and answers what the test says, when it says (`gate`). */
function fakeForwarder() {
  const calls: unknown[][] = [];
  let message: Awaited<ReturnType<SeatForwarder['message']>> = { ok: true };
  let task: Awaited<ReturnType<SeatForwarder['task']>> = { ok: true, qitem: 'q-123' };
  let gate: Promise<void> = Promise.resolve();
  const f: SeatForwarder = {
    async message(...a) { calls.push(['message', ...a]); await gate; return message; },
    async task(...a) { calls.push(['task', ...a]); await gate; return task; }
  };
  return { f, calls, set: (x: { message?: typeof message; task?: typeof task; gate?: Promise<void> }) => { if (x.message) message = x.message; if (x.task) task = x.task; if (x.gate) gate = x.gate; } };
}

let srv: Awaited<ReturnType<typeof startServer>>; let store: Store; let tmux: ReturnType<typeof fakeTmux>; let fwd: ReturnType<typeof fakeForwarder>;
beforeEach(async () => {
  process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-seat-forward-'));
  store = new Store();
  tmux = fakeTmux({ 'ledge-a': [IDLE], 'ledge-c': [IDLE], 'dev-build@factory': [IDLE] });
  fwd = fakeForwarder();
  srv = await startServer({ store, tmux, port: 0, history: new History({ dir: mkdtempSync(join(tmpdir(), 'ledge-seat-forward-history-')) }), seatForward: fwd.f,
    openrig: { state: async () => STATE } as never });
  store.upsert(mk('a', 'Pim'));
  // Known by its hooks only: Ledge cannot type into it, OpenRig can.
  store.upsert(mk('o', 'Max', { source: 'hook_only', tmuxSession: null, tool: 'claude', rig: { seat: 'operator-agent@kernel', name: 'kernel' } }));
  // Adopted: Ledge types into its pane.
  store.upsert(mk('d', 'Dev', { source: 'rig', tmuxSession: 'dev-build@factory', rig: { seat: 'dev-build@factory', name: 'factory' } }));
});
afterEach(async () => { await srv.close(); });

const typed = (pane: string) => tmux.sent.filter(x => x[0] === 'text' && x[1] === pane).map(x => x[2]!);
async function ask<T extends 'message.ack' | 'task.result'>(m: Record<string, unknown>, answer: T) {
  const c = await connect({ port: srv.port }); await c.next('snapshot');
  try { c.send(m as never); return await c.next(answer, 5000); } finally { c.close(); }
}
const extMsg = (to: string, rid = 'r1') => ({ type: 'session.message', rid, from: 'ext:gw', external: 'gw', to, text: 'Joffrey a commenté' });

describe('a message to a seat', () => {
  it('a program to a seat Ledge cannot type into: rig send, and OpenRig\'s answer', async () => {
    expect(await ask(extMsg('operator-agent@kernel'), 'message.ack')).toMatchObject({ outcome: 'accepted' });
    expect(fwd.calls).toEqual([['message', 'operator-agent@kernel', 'gw (hors Ledge)', 'Joffrey a commenté']]);
    expect(await ask(extMsg('Max', 'r2'), 'message.ack')).toMatchObject({ outcome: 'accepted' });
    expect(fwd.calls).toHaveLength(2);
  });
  it('a seat OpenRig knows and Ledge does not follow is found by its session name', async () => {
    store.remove('o');
    expect(await ask(extMsg('operator-agent@kernel'), 'message.ack')).toMatchObject({ outcome: 'accepted' });
    expect(fwd.calls[0]!.slice(0, 2)).toEqual(['message', 'operator-agent@kernel']);
  });
  it('the same rid retried is forwarded once', async () => {
    await ask(extMsg('Max'), 'message.ack'); await ask(extMsg('Max'), 'message.ack');
    expect(fwd.calls).toHaveLength(1);
  });
  it('a seat whose pane Ledge adopted keeps the mailbox, by its name or its seat', async () => {
    expect(await ask(extMsg('dev-build@factory'), 'message.ack')).toMatchObject({ outcome: 'accepted' });
    await until(() => typed('dev-build@factory').length === 1, 3000);
    expect(typed('dev-build@factory')[0]).toContain('from="gw (hors Ledge)"');
    expect(fwd.calls).toEqual([]);
  });
  it('OpenRig unreachable: a program is refused plainly', async () => {
    fwd.set({ message: { ok: false, reason: "OpenRig n'est pas joignable (rig introuvable)" } });
    expect(await ask(extMsg('Max'), 'message.ack')).toEqual({ type: 'message.ack', rid: 'r1', outcome: 'refused', reason: "OpenRig n'est pas joignable (rig introuvable)" });
  });
  it('a session is answered queued at once; a failure comes back as the refused-delivery notice (Review Focus 4)', async () => {
    let open!: () => void; fwd.set({ gate: new Promise(r => { open = r; }), message: { ok: false, reason: 'OpenRig a refusé : unknown_destination' } });
    expect(await ask({ type: 'session.message', rid: 'r9', from: 'a', to: 'Max', text: 'Salut' }, 'message.ack')).toMatchObject({ outcome: 'queued' });
    expect(typed('ledge-a')).toEqual([]);
    open();
    await until(() => typed('ledge-a').length === 1, 3000);
    expect(typed('ledge-a')[0]).toMatch(/^<ledge-notice to="operator-agent@kernel">Ledge n'a pas pu remettre ton message à operator-agent@kernel .*OpenRig a refusé : unknown_destination<\/ledge-notice>$/);
  });
  it('a session\'s message that went is not typed back', async () => {
    expect(await ask({ type: 'session.message', rid: 'r8', from: 'a', to: 'Max', text: 'Salut' }, 'message.ack')).toMatchObject({ outcome: 'queued' });
    await until(() => fwd.calls.length === 1, 3000);
    await new Promise(r => setTimeout(r, 50));
    expect(typed('ledge-a')).toEqual([]);
  });
});

describe('a task to a seat', () => {
  it('a program: a queue row, its id in the answer', async () => {
    expect(await ask({ type: 'task.cmd', rid: 't1', by: 'ext:gw', external: 'gw', op: 'give', to: 'Max', title: 'Relis !118', text: 'détail', seatRows: true }, 'task.result'))
      .toEqual({ type: 'task.result', rid: 't1', qitem: 'q-123' });
    expect(fwd.calls).toEqual([['task', 'operator-agent@kernel', { name: 'gw (hors Ledge)', source: 'gw' }, 'Relis !118', 'détail', rowId('ext:gw', 't1')]]);
  });
  it('every task to a seat is a row, an adopted one too', async () => {
    expect(await ask({ type: 'task.cmd', rid: 't2', by: 'ext:gw', external: 'gw', op: 'give', to: 'dev-build@factory', title: 'x', seatRows: true }, 'task.result')).toMatchObject({ qitem: 'q-123' });
    expect(fwd.calls[0]!.slice(0, 2)).toEqual(['task', 'dev-build@factory']);
  });
  it('a session: the id when OpenRig answers within the wait, nothing typed', async () => {
    expect(await ask({ type: 'task.cmd', rid: 't3', by: 'a', key: sessionKey('a'), op: 'give', to: 'Max', title: 'x', seatRows: true }, 'task.result')).toEqual({ type: 'task.result', rid: 't3', qitem: 'q-123' });
    expect(fwd.calls[0]![2]).toEqual({ name: 'Pim', source: 'Pim' });
    expect(typed('ledge-a')).toEqual([]);
  });
  it('a session: OpenRig refusing within the wait is the answer', async () => {
    fwd.set({ task: { ok: false, reason: 'OpenRig a refusé : unknown_destination' } });
    expect(await ask({ type: 'task.cmd', rid: 't4', by: 'a', key: sessionKey('a'), op: 'give', to: 'Max', title: 'x', seatRows: true }, 'task.result')).toEqual({ type: 'task.result', rid: 't4', reason: 'OpenRig a refusé : unknown_destination' });
  });
  it('a session: past the wait, « forwarded », then only a failure is typed (Review Focus 4)', async () => {
    let open!: () => void; fwd.set({ gate: new Promise(r => { open = r; }), task: { ok: false, reason: 'OpenRig a refusé : unknown_destination' } });
    expect(await ask({ type: 'task.cmd', rid: 't5', by: 'a', key: sessionKey('a'), op: 'give', to: 'Max', title: 'Relis', seatRows: true }, 'task.result')).toEqual({ type: 'task.result', rid: 't5', forwarded: true });
    open();
    await until(() => typed('ledge-a').length === 1, 3000);
    expect(typed('ledge-a')[0]).toContain('OpenRig a refusé : unknown_destination</ledge-notice>');
  }, 10_000);
  it('a session without its key is still refused before anything is forwarded', async () => {
    expect((await ask({ type: 'task.cmd', rid: 't6', by: 'a', op: 'give', to: 'Max', title: 'x', seatRows: true }, 'task.result')).reason).toContain("n'a pas de clé");
    expect(fwd.calls).toEqual([]);
  });
});

describe('review of 75e688a2', () => {
  it('a forward that fails reaches an adopted seat that sent it, in its pane (finding 1)', async () => {
    let open!: () => void; fwd.set({ gate: new Promise(r => { open = r; }), message: { ok: false, reason: 'OpenRig a refusé : unknown_destination' } });
    expect(await ask({ type: 'session.message', rid: 'r1', from: 'd', to: 'Max', text: 'Salut' }, 'message.ack')).toMatchObject({ outcome: 'queued' });
    open();
    await until(() => typed('dev-build@factory').length === 1, 3000);
    expect(typed('dev-build@factory')[0]).toContain('OpenRig a refusé : unknown_destination</ledge-notice>');
  });
  it('a sender Ledge cannot type into waits for OpenRig instead of being promised a notice (finding 1)', async () => {
    store.upsert(mk('h', 'Hook', { source: 'hook_only', tmuxSession: null }));
    fwd.set({ message: { ok: false, reason: 'OpenRig a refusé : unknown_destination' } });
    expect(await ask({ type: 'session.message', rid: 'r2', from: 'h', to: 'Max', text: 'Salut' }, 'message.ack')).toMatchObject({ outcome: 'refused', reason: 'OpenRig a refusé : unknown_destination' });
  });
  it('an older CLI (no seatRows) is refused before any row is made (finding 2)', async () => {
    const r = await ask({ type: 'task.cmd', rid: 't1', by: 'a', key: sessionKey('a'), op: 'give', to: 'Max', title: 'x' }, 'task.result');
    expect(r.reason).toContain('mets à jour ledge');
    expect(r).not.toHaveProperty('qitem');
    expect(fwd.calls).toEqual([]);
  });
  it('the same give resent is forwarded once, and answered with the same row (finding 4)', async () => {
    const give = { type: 'task.cmd', rid: 'ext:gw:mr118', by: 'ext:gw', external: 'gw', op: 'give', to: 'Max', title: 'x', seatRows: true };
    expect(await ask(give, 'task.result')).toMatchObject({ qitem: 'q-123' });
    expect(await ask(give, 'task.result')).toMatchObject({ qitem: 'q-123' });
    expect(fwd.calls).toHaveLength(1);
    expect(fwd.calls[0]![5]).toBe(rowId('ext:gw', 'ext:gw:mr118'));
  });
  it('a key sent again to another seat, or with another text, is refused; the first send stands (review of 0c45410c, finding 1)', async () => {
    const msg = { type: 'session.message', rid: 'ext:gw:mr118', from: 'ext:gw', external: 'gw', to: 'Max', text: 'Joffrey a commenté' };
    expect(await ask(msg, 'message.ack')).toMatchObject({ outcome: 'accepted' });
    expect(await ask(msg, 'message.ack')).toMatchObject({ outcome: 'accepted' });
    expect(await ask({ ...msg, text: 'autre chose' }, 'message.ack')).toEqual({ type: 'message.ack', rid: 'ext:gw:mr118', outcome: 'refused', code: 'key_reused', reason: 'la clé --id mr118 a déjà servi pour un autre envoi (autre destinataire ou autre texte) ; le premier envoi reste : change de clé' });
    // A message's key given again as a task is another request too.
    expect(await ask({ type: 'task.cmd', rid: 'ext:gw:mr118', by: 'ext:gw', external: 'gw', op: 'give', to: 'Max', title: 'x', seatRows: true }, 'task.result')).toMatchObject({ code: 'key_reused' });
    expect(fwd.calls).toHaveLength(1);
    const give = { type: 'task.cmd', rid: 'ext:gw:t1', by: 'ext:gw', external: 'gw', op: 'give', to: 'Max', title: 'x', seatRows: true };
    expect(await ask(give, 'task.result')).toMatchObject({ qitem: 'q-123' });
    store.upsert(mk('o2', 'Ops', { source: 'hook_only', tmuxSession: null, tool: 'claude', rig: { seat: 'ops@kernel', name: 'kernel' } }));
    expect(await ask({ ...give, to: 'Ops' }, 'task.result')).toMatchObject({ code: 'key_reused' });
    expect(await ask({ ...give, title: 'y' }, 'task.result')).toMatchObject({ code: 'key_reused' });
    expect(fwd.calls).toHaveLength(2);
  });
  it('OpenRig holding the row id for another send (after a restart) is the key\'s refusal too, never a success (finding 1)', async () => {
    fwd.set({ task: { ok: false, reason: 'OpenRig garde la ligne', reused: true } });
    const give = { type: 'task.cmd', rid: 'ext:gw:mr118', by: 'ext:gw', external: 'gw', op: 'give', to: 'Max', title: 'x', seatRows: true };
    const r = await ask(give, 'task.result');
    expect(r).toMatchObject({ code: 'key_reused', reason: 'la clé --id mr118 a déjà servi pour un autre envoi (autre destinataire ou autre texte) ; le premier envoi reste : change de clé' });
    expect(r).not.toHaveProperty('qitem');
  });
  it('a refused give may be tried again', async () => {
    fwd.set({ task: { ok: false, reason: 'OpenRig a refusé : x' } });
    const give = { type: 'task.cmd', rid: 'ext:gw:k', by: 'ext:gw', external: 'gw', op: 'give', to: 'Max', title: 'x', seatRows: true };
    await ask(give, 'task.result'); fwd.set({ task: { ok: true, qitem: 'q-9' } });
    expect(await ask(give, 'task.result')).toMatchObject({ qitem: 'q-9' });
    expect(fwd.calls).toHaveLength(2);
  });
});

describe('review of 0f1822e4: one record per key, checked before any routing', () => {
  const REUSED = { code: 'key_reused', reason: 'la clé --id mr118 a déjà servi pour un autre envoi (autre destinataire ou autre texte) ; le premier envoi reste : change de clé' };
  it('a message key sent to a session, then to a seat, is refused before OpenRig is asked (finding 1)', async () => {
    const msg = { type: 'session.message', rid: 'ext:gw:mr118', from: 'ext:gw', external: 'gw', to: 'Pim', text: 'Joffrey a commenté' };
    expect(await ask(msg, 'message.ack')).toMatchObject({ outcome: expect.stringMatching(/accepted|queued/) });
    expect(await ask({ ...msg, to: 'Max' }, 'message.ack')).toMatchObject({ outcome: 'refused', ...REUSED });
    expect(fwd.calls).toEqual([]);
  });
  it('a task key that made a Ledge task, then aimed at a seat, makes no row (finding 1)', async () => {
    const give = { type: 'task.cmd', rid: 'ext:gw:mr118', by: 'ext:gw', external: 'gw', op: 'give', to: 'Pim', title: 'Relis !118', seatRows: true };
    const first = await ask(give, 'task.result');
    expect(first.task).toMatchObject({ owner: 'a' });
    expect(await ask({ ...give, to: 'Max' }, 'task.result')).toMatchObject(REUSED);
    expect(await ask(give, 'task.result')).toMatchObject({ task: { id: first.task!.id } });
    expect(fwd.calls).toEqual([]);
  });
  it('a newline moved from the title to the detail is another request (finding 3)', async () => {
    const give = { type: 'task.cmd', rid: 'ext:gw:mr118', by: 'ext:gw', external: 'gw', op: 'give', to: 'Max', title: 'A\nB', text: 'C', seatRows: true };
    expect(await ask(give, 'task.result')).toMatchObject({ qitem: 'q-123' });
    expect(await ask({ ...give, title: 'A', text: 'B\nC' }, 'task.result')).toMatchObject(REUSED);
    expect(fwd.calls).toHaveLength(1);
  });
  it('the record outlives a daemon restart: the key, first to a session, is refused to a seat after it', async () => {
    let saved: unknown;
    const keys = { load: () => saved as never, save: (s: unknown) => { saved = s; } };
    await srv.close();
    const start = () => startServer({ store, tmux, port: 0, history: new History({ dir: mkdtempSync(join(tmpdir(), 'ledge-seat-forward-history-')) }), seatForward: fwd.f, retryKeys: keys, openrig: { state: async () => STATE } as never });
    srv = await start();
    const msg = { type: 'session.message', rid: 'ext:gw:mr118', from: 'ext:gw', external: 'gw', to: 'Pim', text: 'Joffrey a commenté' };
    const first = await ask(msg, 'message.ack');
    await srv.close(); srv = await start();
    expect(await ask(msg, 'message.ack')).toEqual(first);
    expect(await ask({ ...msg, to: 'Max' }, 'message.ack')).toMatchObject({ outcome: 'refused', ...REUSED });
    expect(fwd.calls).toEqual([]);
  });
});

describe('a keyed send whose effect cannot be saved (review of 3447944b, finding 2)', () => {
  it('is refused with not_saved and the French reason; no key is recorded, so the same key goes through once the disk is back', async () => {
    let full = true; const keysSaved: unknown[] = [];
    await srv.close();
    srv = await startServer({ store, tmux, port: 0, history: new History({ dir: mkdtempSync(join(tmpdir(), 'ledge-seat-forward-history-')) }), seatForward: fwd.f,
      openrig: { state: async () => STATE } as never,
      mail: { load: () => undefined, save: () => {}, flush: async () => { if (full) throw new Error('ENOSPC'); } },
      retryKeys: { load: () => undefined, save: s => { keysSaved.push(s); } } });
    const msg = { type: 'session.message', rid: 'ext:gw:mr118', from: 'ext:gw', external: 'gw', to: 'Pim', text: 'Joffrey a commenté' };
    expect(await ask(msg, 'message.ack')).toEqual({ type: 'message.ack', rid: 'ext:gw:mr118', outcome: 'refused', code: 'not_saved',
      reason: "Ledge n'a pas pu enregistrer l'envoi sur disque (ENOSPC) : renvoie-le avec la même clé" });
    expect(keysSaved).toEqual([]);
    full = false;
    expect(await ask(msg, 'message.ack')).toMatchObject({ outcome: expect.stringMatching(/accepted|queued/) });
    expect(keysSaved).toHaveLength(1);
    expect(typed('ledge-a').filter(t => t.includes('Joffrey')).length).toBeLessThanOrEqual(1);
  });
});

describe('review of d82e74b7: a retry after a failed journal write saves it again', () => {
  it('real journals on a missing directory: not_saved, then the same retries once the disk is back are saved, without a second effect (finding 1)', async () => {
    const { mkdirSync, existsSync } = await import('node:fs');
    const { fileJournal } = await import('../src/daemon/mailbox.js');
    const { tasksJournal } = await import('../src/daemon/tasks.js');
    const { retryKeysJournal } = await import('../src/daemon/retryKeys.js');
    const dir = join(mkdtempSync(join(tmpdir(), 'ledge-disk-back-')), 'absent');
    await srv.close();
    srv = await startServer({ store, tmux, port: 0, history: new History({ dir: mkdtempSync(join(tmpdir(), 'ledge-seat-forward-history-')) }), seatForward: fwd.f,
      openrig: { state: async () => STATE } as never,
      mail: fileJournal(join(dir, 'mail.json')), tasks: tasksJournal(join(dir, 'tasks.json')), retryKeys: retryKeysJournal(join(dir, 'keys.json')) });
    const msg = { type: 'session.message', rid: 'ext:gw:mr118', from: 'ext:gw', external: 'gw', to: 'Pim', text: 'Joffrey a commenté' };
    const give = { type: 'task.cmd', rid: 'ext:gw:t118', by: 'ext:gw', external: 'gw', op: 'give', to: 'Pim', title: 'Relis !118' };
    expect(await ask(msg, 'message.ack')).toMatchObject({ outcome: 'refused', code: 'not_saved' });
    expect(await ask(give, 'task.result')).toMatchObject({ code: 'not_saved' });
    mkdirSync(dir);
    expect(await ask(msg, 'message.ack')).toMatchObject({ outcome: expect.stringMatching(/accepted|queued/) });
    expect((await ask(give, 'task.result')).task).toMatchObject({ title: 'Relis !118', key: 'ext:gw:t118' });
    expect(existsSync(join(dir, 'mail.json'))).toBe(true);
    expect((JSON.parse(readFileSync(join(dir, 'tasks.json'), 'utf8')) as Array<{ key?: string }>).filter(t => t.key === 'ext:gw:t118')).toHaveLength(1);
    expect((JSON.parse(readFileSync(join(dir, 'keys.json'), 'utf8')) as Array<{ rid: string }>).map(k => k.rid).sort()).toEqual(['ext:gw:mr118', 'ext:gw:t118']);
    expect(typed('ledge-a').filter(t => t.includes('Joffrey')).length).toBeLessThanOrEqual(1);
  });
});
