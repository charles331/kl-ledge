import { describe, it, expect } from 'vitest';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import type { PeerStatus, Session } from '@ledge/protocol';
import { formatWho, printWho, type Peers } from '../src/cli/who.js';
import { heldLine, refusalLine } from '../src/cli/from.js';

const at = '2026-12-02T20:00:00.000Z';
const s = (id: string, extra: Partial<Session> = {}): Session => ({ id, name: id, tool: 'claude', cwd: `/w/${id}`, project: id, title: id, tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: at, lastActivityAt: at, source: 'launcher', ...extra });
const vm: PeerStatus = { address: 'VM', label: 'VM', direction: 'out', state: 'linked', since: at, at, rows: [{ name: 'Otto', tool: 'codex', state: 'working', project: 'ledge', via: 'ledge', reachable: true }] };
const nas: PeerStatus = { address: 'NAS', label: 'NAS du bureau', direction: 'out', state: 'unreachable', since: at, waiting: 2, expired: 1, rows: [] };
const peers: Peers = { name: 'PC', machines: [vm, nas] };

describe('ledge who across machines (D8)', () => {
  it('adds a MACHINE column, the other machines\' sessions by their address, and a line for a machine without a fresh list', () => {
    const out = formatWho([s('Nova')], 'Nova', undefined, peers).split('\n');
    expect(out[0]).toMatch(/^ {2}MACHINE +NOM +OUTIL/);
    expect(out[1]).toMatch(/^\* PC +Nova +claude/);
    expect(out[2]).toMatch(/^ {2}VM +VM:Otto +codex +working +ledge/);
    expect(out[3]).toBe('NAS (NAS du bureau) : injoignable depuis 2026-12-02 20:00 ; 2 en attente ; 1 message expiré');
  });

  it('stays as it was without another machine, and says why a machine is blocked', () => {
    expect(formatWho([s('Nova')], undefined, undefined, { name: 'PC', machines: [] })).toBe(formatWho([s('Nova')]));
    const blocked: PeerStatus = { ...vm, state: 'identity', identity: { was: { name: 'VM', version: '0.73.0', id6: 'a3f9c1' }, now: { name: 'VM', version: '0.73.0', id6: '7e2b04' } }, rows: [] };
    expect(formatWho([], undefined, undefined, { name: 'PC', machines: [blocked] })).toBe("aucune autre session\nVM : a changé d'identité (a3f9c1 → 7e2b04) : envois bloqués depuis 2026-12-02 20:00");
  });

  it('--json lists this machine only, each row with its address; --all-machines adds the others', async () => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await once(wss, 'listening');
    wss.on('connection', ws => {
      ws.send(JSON.stringify({ type: 'snapshot', sessions: [s('Nova')] }));
      ws.on('message', d => { const m = JSON.parse(String(d)); if (m.type === 'openrig.status') ws.send(JSON.stringify({ type: 'openrig.state', requestId: m.requestId, state: { installed: true, daemon: { state: 'running' }, kernel: { state: 'ready' }, at, rigs: [] } }));
        if (m.type === 'peer.status') ws.send(JSON.stringify({ type: 'peer.status.result', requestId: m.requestId, ...peers, machines: [{ ...vm, state: 'unreachable' }] })); });
    });
    try {
      const port = (wss.address() as { port: number }).port;
      const local = JSON.parse(await printWho({ port, json: true })) as Array<Record<string, unknown>>;
      expect(local.map(r => [r.name, r.address, r.machine])).toEqual([['Nova', 'Nova', 'PC']]);
      const all = JSON.parse(await printWho({ port, json: true, allMachines: true })) as Array<Record<string, unknown>>;
      expect(all[1]).toMatchObject({ name: 'Otto', address: 'VM:Otto', machine: 'VM', stale: true });
    } finally { wss.close(); }
  });
});

describe('ledge send: another machine\'s answers in the reader\'s language', () => {
  it('writes a refusal and a held message from their code, in French or in English', () => {
    const fr = { LANG: 'fr_BE.UTF-8' }, en = { LANG: 'en_US.UTF-8' };
    const refused = { reason: 'x', code: 'machine_unknown', args: { machine: 'NAS', known: 'VM' } };
    expect(refusalLine(refused, 's1', 'r1', fr)).toBe('refusé : aucune machine nommée NAS (machines : VM)');
    expect(refusalLine(refused, 's1', 'r1', en)).toBe('refused: no machine named NAS (machines: VM)');
    const held = { reason: 'x', code: 'held_down', args: { machine: 'VM' } };
    expect(heldLine(held, fr)).toBe("en attente : VM n'est pas joignable ; il partira dès qu'elle le sera");
    expect(heldLine(held, en)).toBe('held: VM is unreachable; it will leave as soon as it is reachable');
  });
});
