import { describe, it, expect } from 'vitest';
import { WebSocketServer } from 'ws';
import { runTask, taskArgs, taskOnClient } from '../src/cli/task.js';

const T0 = '2026-12-02T10:00:00.000Z';
const task = { id: 't1a2b3c', title: 'Relis !118', giver: 'ext:gw', giverName: 'gw (hors Ledge)', owner: 'a', ownerName: 'Pim', state: 'open', at: T0, updatedAt: T0, log: [] };

/** A daemon that answers every `task.cmd` with `result`, and keeps what it received. */
async function fakeDaemon(result: Record<string, unknown>) {
  const got: Array<Record<string, unknown>> = [];
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await new Promise(r => wss.once('listening', r));
  wss.on('connection', ws => {
    ws.send(JSON.stringify({ type: 'snapshot', sessions: [] }));
    ws.on('message', d => { const m = JSON.parse(String(d)); got.push(m); if (m.type === 'task.cmd') ws.send(JSON.stringify({ type: 'task.result', rid: m.rid, ...result })); });
  });
  return { got, port: (wss.address() as { port: number }).port, close: () => wss.close() };
}

describe('ledge task from a program (--from)', () => {
  it('give sends as ext:<name> without a key, and prints the id alone on its first line', async () => {
    const d = await fakeDaemon({ task });
    try {
      const r = await runTask(['give', 'Pim', 'Relis !118', 'Joffrey a commenté', '--from', 'gw'], { port: d.port, env: { LEDGE_SESSION_KEY: 'k' } });
      expect(r.code).toBe(0);
      expect(r.line.split('\n')[0]).toBe('tâche t1a2b3c');
      expect(r.line).toContain('ledge task show t1a2b3c --from gw');
      expect(d.got[0]).toMatchObject({ type: 'task.cmd', by: 'ext:gw', external: 'gw', op: 'give', to: 'Pim', title: 'Relis !118', text: 'Joffrey a commenté' });
      expect(d.got[0]).not.toHaveProperty('key');
    } finally { d.close(); }
  });
  it('show and cancel follow and withdraw it', async () => {
    const d = await fakeDaemon({ task: { ...task, state: 'refused' } });
    try {
      expect((await runTask(['cancel', 't1a2b3c', 'plus besoin', '--from', 'gw'], { port: d.port, env: {} })).line).toBe('tâche t1a2b3c annulée ; Ledge prévient Pim');
      expect((await runTask(['--from', 'gw', 'show', 't1a2b3c'], { port: d.port, env: {} })).line).toContain('t1a2b3c · refusée · de gw (hors Ledge) à Pim');
      expect(d.got.map(m => [m.op, m.by, m.text])).toEqual([['cancel', 'ext:gw', 'plus besoin'], ['show', 'ext:gw', undefined]]);
    } finally { d.close(); }
  });
  it('refused inside a session, with a bad name, or with neither', async () => {
    expect(await runTask(['give', 'Pim', 't', '--from', 'gw'], { port: 1, env: { LEDGE_SESSION: 'a' } })).toEqual({ line: 'dans une session, tu écris en ton nom : retire --from', code: 1 });
    expect(await runTask(['give', 'Pim', 't', '--from', 'GW'], { port: 1, env: {} })).toEqual({ line: '--from : un nom en minuscules, chiffres et tirets (32 caractères au plus)', code: 1 });
    expect(await runTask(['give', 'Pim', 't'], { port: 1, env: {} })).toEqual({ line: 'ledge task ne marche que dans une session lancée par Ledge, ou avec --from <nom> depuis un programme', code: 1 });
    expect(await taskOnClient({} as never, ['give', 'Pim', 't', '--from', 'gw'], 'a', 100)).toEqual({ line: 'dans une session, tu écris en ton nom : retire --from', code: 1 });
  });
  it('cancel parses with or without a reason', () => {
    expect(taskArgs(['cancel', 't1a2b3c'])).toEqual({ op: 'cancel', task: 't1a2b3c' });
    expect(taskArgs(['cancel', 't1a2b3c', 'plus besoin'])).toEqual({ op: 'cancel', task: 't1a2b3c', text: 'plus besoin' });
    expect(taskArgs(['cancel'])).toBeUndefined();
  });
});

describe('ledge task give to an OpenRig seat', () => {
  it('prints the queue row to follow with rig', async () => {
    const d = await fakeDaemon({ qitem: 'qitem-20261202-abc' });
    try { expect(await runTask(['give', 'operator-agent@kernel', 'Relis', '--from', 'gw'], { port: d.port, env: {} })).toEqual({ line: 'ligne OpenRig qitem-20261202-abc : suis-la avec rig queue show qitem-20261202-abc', code: 0 }); } finally { d.close(); }
  });
  it('past the wait: handed on, its id not known yet', async () => {
    const d = await fakeDaemon({ forwarded: true });
    try { expect((await runTask(['give', 'Max', 'Relis'], { port: d.port, env: { LEDGE_SESSION: 'a' } })).line).toBe("tâche transmise à OpenRig pour Max ; son id n'est pas encore connu : Ledge te prévient seulement si elle échoue"); } finally { d.close(); }
  });
});

describe('ledge task give --id', () => {
  it('sends the program\'s key as the rid, and every give says it reads seat rows', async () => {
    const d = await fakeDaemon({ qitem: 'qitem-ledge-task-abc' });
    try {
      await runTask(['give', 'Max', 'Relis', '--from', 'gw', '--id', 'mr118'], { port: d.port, env: {} });
      expect(d.got[0]).toMatchObject({ rid: 'ext:gw:mr118', seatRows: true, by: 'ext:gw' });
      expect(await runTask(['give', 'Max', 'Relis', '--id', 'mr118'], { port: 1, env: {} })).toMatchObject({ code: 1, line: '--id va avec --from : seul un programme hors Ledge en a besoin' });
    } finally { d.close(); }
  });
});
