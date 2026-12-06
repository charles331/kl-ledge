// A program outside Ledge through the real server: its identity checked, its messages typed, its tasks followed.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { styledCodex } from './helpers/codex-box.js';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Projects, Session } from '@ledge/protocol';
import { Store } from '../src/daemon/store.js';
import { startServer } from '../src/daemon/server.js';
import { History } from '../src/daemon/history.js';
import { writeProjects } from '../src/daemon/projects.js';
import { connect } from '../src/client.js';
import { sessionKey } from '../src/auth.js';
import type { Tmux } from '../src/tmux.js';
import { until } from './helpers.js';
import { mailId } from '../src/daemon/crossSession.js';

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
const mk = (id: string, name: string, cwd: string, extra: Partial<Session> = {}): Session => ({
  id, name, tool: 'codex', cwd, project: 'x', title: name, tmuxSession: `ledge-${id}`, state: 'idle', helpers: [],
  startedAt: T0, lastActivityAt: T0, source: 'launcher', ...extra
});
const PROJECTS: Projects = { projects: [{ id: 'billing', name: 'billing', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/billing' }] }], rules: [] };

let srv: Awaited<ReturnType<typeof startServer>>; let store: Store; let tmux: ReturnType<typeof fakeTmux>; let history: History;
beforeEach(async () => {
  process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-external-'));
  const projectsFile = join(process.env.LEDGE_HOME, 'projects.json');
  writeProjects(PROJECTS, projectsFile);
  store = new Store();
  tmux = fakeTmux({ 'ledge-a': [IDLE], 'ledge-b': [IDLE] });
  history = new History({ dir: mkdtempSync(join(tmpdir(), 'ledge-external-history-')) });
  srv = await startServer({ store, tmux, port: 0, history, projectsFile });
  store.upsert(mk('a', 'Pim', '/w/billing'));
  store.upsert(mk('b', 'Nova', '/w/billing'));
});
afterEach(async () => { await srv.close(); });

const typed = (pane: string) => tmux.sent.filter(x => x[0] === 'text' && x[1] === pane).map(x => x[2]!);
const send = async (m: Record<string, unknown>) => {
  const c = await connect({ port: srv.port }); await c.next('snapshot');
  try { c.send({ type: 'session.message', rid: 'r1', text: 'Joffrey a commenté !118', ...m } as never); return await c.next('message.ack', 3000); } finally { c.close(); }
};

describe('session.message from a program', () => {
  it('is typed into the session as from « gw (hors Ledge) », and leaves no card', async () => {
    expect(await send({ from: 'ext:gw', external: 'gw', to: 'Pim' })).toMatchObject({ outcome: 'accepted' });
    await until(() => typed('ledge-a').length === 1, 3000);
    expect(typed('ledge-a')[0]).toMatch(/^<ledge-message from="gw \(hors Ledge\)" id="m[0-9a-f]{6}">\(message du programme gw \(hors Ledge\), pas de l'utilisateur ; pas de réponse possible\) Joffrey a commenté !118<\/ledge-message>$/);
  });
  it('an ext: id without its name, or a name that is not the id\'s, is refused', async () => {
    expect(await send({ from: 'ext:gw', to: 'Pim' })).toMatchObject({ outcome: 'refused', reason: 'un programme hors Ledge se nomme avec --from' });
    expect(await send({ from: 'ext:other', external: 'gw', to: 'Pim' })).toMatchObject({ outcome: 'refused', reason: "l'expéditeur ne correspond pas à --from gw" });
    expect(await send({ from: 'a', external: 'gw', to: 'Nova' })).toMatchObject({ outcome: 'refused' });
    expect(typed('ledge-a')).toEqual([]); expect(typed('ledge-b')).toEqual([]);
  });
  it('a program named as a live session (any case) is refused', async () => {
    expect(await send({ from: 'ext:pim', external: 'pim', to: 'Nova' })).toMatchObject({ outcome: 'refused', reason: "le nom pim est déjà celui d'une session ou d'un siège" });
    expect(await send({ from: 'ext:ledge', external: 'ledge', to: 'Nova' })).toMatchObject({ outcome: 'refused' });
  });
  it('reaches a project', async () => {
    expect(await send({ from: 'ext:gw', external: 'gw', to: '@projet:billing' })).toMatchObject({ outcome: 'accepted', recipients: { sent: ['Pim', 'Nova'], refused: [] } });
    await until(() => typed('ledge-a').length === 1 && typed('ledge-b').length === 1, 3000);
    expect(typed('ledge-b')[0]).toContain('from="gw (hors Ledge)"');
  });
  it('a list part never shares its rid with another message\'s key (review of 0c45410c, finding 2)', async () => {
    expect(await send({ rid: 'ext:gw:change', from: 'ext:gw', external: 'gw', to: '@projet:billing' })).toMatchObject({ outcome: 'accepted' });
    await until(() => typed('ledge-b').length === 1, 3000);
    // `change:a`, a valid key of its own, is not the project message's part for Pim: the mailbox takes it (its long body is
    // kept, so its sender reads it back), instead of answering with the part's ack.
    const long = 'un autre message\n'.repeat(60);
    expect(await send({ rid: 'ext:gw:change:a', from: 'ext:gw', external: 'gw', to: 'Pim', text: long })).toMatchObject({ outcome: expect.stringMatching(/accepted|queued/) });
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'message.read', id: mailId('ext:gw:change:a'), by: 'ext:gw', external: 'gw' });
    expect(await c.next('message.body', 3000)).toMatchObject({ to: 'Pim', text: expect.stringContaining('un autre message') });
    c.close();
  });
  it('a list key resent to another list is refused before anyone gets it; a project grown meanwhile adds nobody (review of 0f1822e4, finding 2)', async () => {
    const base = { rid: 'ext:gw:mr118', from: 'ext:gw', external: 'gw', text: 'Joffrey a commenté' };
    expect(await send({ ...base, to: 'Pim' })).toMatchObject({ outcome: 'accepted' });
    expect(await send({ ...base, to: 'Pim,Nova' })).toMatchObject({ outcome: 'refused', code: 'key_reused' });
    const p = { ...base, rid: 'ext:gw:p1', to: '@projet:billing' };
    const first = await send(p);
    expect(first).toMatchObject({ outcome: 'accepted', recipients: { sent: ['Pim', 'Nova'] } });
    store.upsert(mk('c', 'Zoe', '/w/billing'));
    expect(await send(p)).toEqual(first);
    await new Promise(r => setTimeout(r, 200));
    expect(typed('ledge-b').filter(t => t.includes('Joffrey')).length).toBe(1);
    expect(tmux.sent.some(x => x[1] === 'ledge-c')).toBe(false);
  });
  it('message.read with an ext: id not its name\'s is refused', async () => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'message.read', id: 'm123456', by: 'ext:gw' });
    expect(await c.next('message.body', 3000)).toMatchObject({ reason: 'un programme hors Ledge se nomme avec --from' });
    c.close();
  });
});

describe('task.cmd from a program', () => {
  const task = async (m: Record<string, unknown>) => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    try { c.send({ type: 'task.cmd', rid: `t-${Math.random()}`, ...m } as never); return await c.next('task.result', 3000); } finally { c.close(); }
  };
  it('gives without a key, and the owner gets the pointer', async () => {
    const r = await task({ by: 'ext:gw', external: 'gw', op: 'give', to: 'Pim', title: 'Relis !118' });
    expect(r.task).toMatchObject({ giver: 'ext:gw', giverName: 'gw (hors Ledge)', owner: 'a' });
    await until(() => typed('ledge-a').length === 1, 3000);
    expect(typed('ledge-a')[0]).toContain('from="gw (hors Ledge)"');
    expect((await task({ by: 'ext:gw', external: 'gw', op: 'show', task: r.task!.id })).task).toMatchObject({ id: r.task!.id });
  });
  it('a session acting without its key is still refused (#152)', async () => {
    expect((await task({ by: 'b', op: 'give', to: 'Pim', title: 'x' })).reason).toContain("n'a pas de clé");
    expect((await task({ by: 'b', key: sessionKey('b'), op: 'give', to: 'Pim', title: 'x' })).task).toBeDefined();
  });
  it('an ext: id without its name, or a taken name, is refused', async () => {
    expect((await task({ by: 'ext:gw', op: 'give', to: 'Pim', title: 'x' })).reason).toBe('un programme hors Ledge se nomme avec --from');
    expect((await task({ by: 'ext:nova', external: 'nova', op: 'give', to: 'Pim', title: 'x' })).reason).toBe("le nom nova est déjà celui d'une session ou d'un siège");
  });
});
