import { describe, it, expect } from 'vitest';
import { WebSocketServer } from 'ws';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Task } from '@ledge/protocol';
import { copyNews, formatTask, runTask, taskArgs, taskOnClient } from '../src/cli/task.js';
import { refusalLine } from '../src/cli/from.js';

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

describe('ledge task with another machine (#81 lot 2)', () => {
  const copy = { ...task, giver: 'a', giverName: 'Nova', owner: 'remote:out:vm:Otto', ownerName: 'VM:Otto', ownerMachine: { link: 'out:vm', name: 'VM' } };
  it('a give kept in the outbox says where it waits', async () => {
    const d = await fakeDaemon({ task: copy, held: { machine: 'VM', why: 'down' } });
    try { expect((await runTask(['give', 'VM:Otto', 'Relis'], { port: d.port, env: { LEDGE_SESSION: 'a', LANG: 'fr_FR.UTF-8' } })).line).toMatch(/^tâche t1a2b3c pour VM:Otto, en attente : .*VM/); } finally { d.close(); }
  });
  it('an open copy says since when its machine gave no news, and past 90 days that its result is likely lost', () => {
    const now = Date.parse(T0);
    expect(copyNews({ ...copy, seenAt: T0 } as Task, now + 30_000)).toBeUndefined();
    expect(copyNews({ ...copy, seenAt: T0 } as Task, now + 3600_000)).toBe('sans nouvelles de VM depuis le 2026-12-02 10:00');
    expect(copyNews({ ...copy, seenAt: T0 } as Task, now + 91 * 24 * 3600_000)).toBe('sans nouvelles de VM depuis le 2026-12-02 10:00 : résultat probablement perdu');
    expect(copyNews({ ...copy, state: 'done', seenAt: T0 } as Task, now + 3600_000)).toBeUndefined();
    expect(copyNews(task as Task, now + 3600_000)).toBeUndefined();
    expect(formatTask({ ...copy, seenAt: T0 } as Task, now + 3600_000).split('\n')[1]).toBe('sans nouvelles de VM depuis le 2026-12-02 10:00');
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

describe('a key sent again with another recipient or text (review of 0c45410c, finding 1)', () => {
  const FR = 'la clé --id mr118 a déjà servi pour un autre envoi (autre destinataire ou autre texte) ; le premier envoi reste : change de clé';
  const EN = 'key --id mr118 was already used for a different send (another recipient or text); the first send stands: use a new key';
  it('is said in the user\'s language, from the TUI\'s setting, else the locale', () => {
    const home = process.env.LEDGE_HOME;
    process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-key-reused-'));
    try {
      const r = { code: 'key_reused', reason: FR };
      expect(refusalLine(r, 'ext:gw', 'ext:gw:mr118', { LANG: 'fr_BE.UTF-8' })).toBe(FR);
      expect(refusalLine(r, 'ext:gw', 'ext:gw:mr118', { LANG: 'en_US.UTF-8' })).toBe(EN);
      writeFileSync(join(process.env.LEDGE_HOME, 'tui.json'), JSON.stringify({ lang: 'en' }));
      expect(refusalLine(r, 'ext:gw', 'ext:gw:mr118', { LANG: 'fr_BE.UTF-8' })).toBe(EN);
      expect(refusalLine({ reason: 'autre chose' }, 'ext:gw', 'ext:gw:mr118', {})).toBe('refusé : autre chose');
      const notSaved = { code: 'not_saved', reason: "Ledge n'a pas pu enregistrer l'envoi sur disque (ENOSPC) : renvoie-le avec la même clé" };
      expect(refusalLine(notSaved, 'ext:gw', 'ext:gw:mr118', {})).toBe('Ledge could not save the send to disk (ENOSPC): send it again with the same key');
      writeFileSync(join(process.env.LEDGE_HOME, 'tui.json'), JSON.stringify({ lang: 'fr' }));
      expect(refusalLine(notSaved, 'ext:gw', 'ext:gw:mr118', {})).toBe(notSaved.reason);
    } finally { if (home === undefined) delete process.env.LEDGE_HOME; else process.env.LEDGE_HOME = home; }
  });
  it('ends ledge task give with a non-zero code', async () => {
    const d = await fakeDaemon({ code: 'key_reused', reason: FR });
    try {
      const r = await runTask(['give', 'Max', 'Relis', '--from', 'gw', '--id', 'mr118'], { port: d.port, env: {} });
      expect(r.code).toBe(1);
      expect([FR, EN]).toContain(r.line);
    } finally { d.close(); }
  });
});
