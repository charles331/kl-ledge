import { describe, it, expect } from 'vitest';
import { HELD_TEXT, PEER_TEXT, PeerDroppedSchema, PeerFrameSchema, PeerNameSchema, PeerStatusSchema, isPeerCode, isPeerFrameType, parseClientMessage, parseServerMessage, peerNameOf, remoteAddress, shortDaemonId } from '../src/index.js';

const ID = 'a3f9c1'.padEnd(32, '0');
const AT = '2026-12-02T20:00:00.000Z';
const message = { kind: 'message', rid: 'r1', from: { id: 's1', name: 'Nova', tool: 'claude' }, to: 'Otto', text: 'bonjour', at: AT };

describe('peer protocol (cross-machine sessions)', () => {
  it('reads every machine part a daemon writes as another machine, and nothing else', () => {
    expect(remoteAddress('PC:Nova')).toEqual({ machine: 'PC', name: 'Nova' });
    // An entry's id when its label cannot be typed (up to 64), and a declaring machine's name with its id's start.
    const id = `remote-${'a'.repeat(57)}`;
    expect(remoteAddress(`${id}:Nova`)).toEqual({ machine: id, name: 'Nova' });
    expect(remoteAddress('PC-3f9a2c:Nova')).toEqual({ machine: 'PC-3f9a2c', name: 'Nova' });
    expect(remoteAddress('Nova')).toBeNull();
    expect(remoteAddress('ext:gw')).toBeNull();
    expect(remoteAddress('uds:/tmp/x.sock')).toBeNull();
    expect(remoteAddress(`${id}a:Nova`)).toBeNull();
    expect(remoteAddress('PC:')).toBeNull();
  });

  it('a drop past its wait says how long in days, optional and only a sane whole number', () => {
    const base = { code: 'expired', address: 'VM:Otto', machine: 'VM' };
    expect(PeerDroppedSchema.parse({ ...base, days: 30 })).toEqual({ ...base, days: 30 });
    expect(PeerDroppedSchema.parse(base)).toEqual(base);
    for (const days of [0, 2.5, 1000, Number.NaN]) expect(PeerDroppedSchema.safeParse({ ...base, days }).success).toBe(false);
  });

  it('reduces a hostname to a machine name and refuses a name an address cannot hold', () => {
    expect(peerNameOf('DESKTOP-4F2K')).toBe('DESKTOP-4F2K');
    expect(peerNameOf('mon pc:é')).toBe('monpc');
    expect(peerNameOf('ééé')).toBe('machine');
    expect(peerNameOf('x'.repeat(50))).toHaveLength(32);
    for (const bad of ['', 'PC:1', 'mon pc', 'x'.repeat(33), 'é']) expect(PeerNameSchema.safeParse(bad).success).toBe(false);
    expect(PeerNameSchema.safeParse('VM-test.1_a').success).toBe(true);
    expect(shortDaemonId(ID)).toBe('a3f9c1');
  });

  it('round-trips every frame and refuses a bad identity or an oversized text', () => {
    const frames = [
      { type: 'peer.hello', daemonId: ID, name: 'PC', version: '0.73.0', caps: ['peer-1'] },
      { type: 'peer.welcome', daemonId: ID, name: 'VM', version: '0.73.0', caps: ['peer-1'] },
      { type: 'peer.refused', reason: 'daemon-old', version: '0.72.0' },
      { type: 'peer.item', item: message },
      { type: 'peer.item', item: { kind: 'notice', rid: 'n1', about: 'r1', sender: 's1', to: 'Otto', text: 'bonjour', reason: 'Otto est fermé', at: AT } },
      { type: 'peer.ack', rid: 'r1', outcome: 'refused', code: 'no_contact', args: { to: 'Nova', days: '30' } },
      { type: 'peer.directory', rows: [{ name: 'Otto', tool: 'claude', state: 'idle', via: 'ledge', reachable: true }], at: AT }
    ];
    for (const f of frames) expect(PeerFrameSchema.parse(f)).toEqual(f);
    expect(PeerFrameSchema.safeParse({ ...frames[0], daemonId: 'nope' }).success).toBe(false);
    expect(PeerFrameSchema.safeParse({ ...frames[0], name: 'P:C' }).success).toBe(false);
    expect(PeerFrameSchema.safeParse({ type: 'peer.item', item: { ...message, text: 'x'.repeat(20001) } }).success).toBe(false);
    expect(PeerFrameSchema.safeParse({ type: 'peer.item', item: { ...message, text: '' } }).success).toBe(false);
    expect(PeerFrameSchema.safeParse({ type: 'snapshot' }).success).toBe(false);
    expect(isPeerFrameType('peer.ack')).toBe(true);
    expect(isPeerFrameType('snapshot')).toBe(false);
  });

  it('round-trips the task items and frames of lot 2, and the fields tasks and threads gain', () => {
    const entry = { at: AT, by: 'Otto', what: 'terminée', op: 'done' };
    const frames = [
      { type: 'peer.item', item: { ...message, re: 'r0', reAs: 'Otto', reTask: { task: 'c0ffee1', as: 'Otto', id: 'o1' } } },
      { type: 'peer.item', item: { kind: 'task', rid: 't1', from: { id: 's1', name: 'Nova', tool: 'claude' }, to: 'Otto', task: 'c0ffee1', title: 'relire', text: 'la #81', at: AT } },
      { type: 'peer.item', item: { kind: 'task.change', rid: 'c0ffee1~2', task: 'c0ffee1', state: 'done', ownerName: 'Otto', ownerId: 'o1', result: 'ok', entry, at: AT } },
      { type: 'peer.item', item: { kind: 'task.cancel', rid: 'c0ffee1~cancel', task: 'c0ffee1', by: { id: 's1', name: 'Nova' }, reason: 'plus besoin', at: AT } },
      { type: 'peer.ack', rid: 't1', outcome: 'accepted', to: { id: 'o1', name: 'Otto' }, args: { task: 'b0b0b0b' } },
      { type: 'peer.tasks', requestId: 'q1', ids: ['c0ffee1'] },
      { type: 'peer.tasks.result', requestId: 'q1', tasks: [{ task: 'c0ffee1', state: 'done', ownerName: 'Otto', ownerId: 'o1', result: 'ok', log: [entry] }], unknown: ['dead000'] }
    ];
    for (const f of frames) expect(PeerFrameSchema.parse(f)).toEqual(f);
    const accept = { type: 'peer.identity.accept', requestId: 'i1', address: 'VM', mode: 'drop' };
    expect(parseClientMessage(accept)).toEqual(accept);
    expect(() => parseClientMessage({ ...accept, mode: 'keep' })).toThrow();
    const result = { type: 'peer.identity.result', requestId: 'i1', ok: true, sent: 0, dropped: 2 };
    expect(parseServerMessage(result)).toEqual(result);
    const side = { name: 'VM', version: '0.73.0', id6: 'a3f9c1' };
    const status = { address: 'VM', label: 'VM', direction: 'out', state: 'identity', since: AT, identity: { was: side, now: { ...side, id6: '7e21b0' } }, rows: [] };
    expect(PeerStatusSchema.parse(status)).toEqual(status);
    const copy = { id: 'c0ffee1', title: 'relire', giver: 's1', giverName: 'Nova', owner: 'remote:out:vm:o1', ownerName: 'VM:Otto', state: 'open', at: AT, updatedAt: AT, log: [],
      ownerMachine: { link: 'out:vm', name: 'VM' }, seenAt: AT };
    const held = { type: 'task.result', rid: 't1', task: copy, held: { machine: 'VM', why: 'down' } };
    expect(parseServerMessage(held)).toEqual(held);
    const there = { ...copy, owner: 'o1', ownerName: 'Otto', giver: `remote:${ID}:s1`, giverName: 'PC:Nova', giverMachine: { daemonId: ID, name: 'PC', task: 'c0ffee1' } };
    delete (there as Partial<typeof copy>).ownerMachine;
    expect(parseServerMessage({ type: 'task.updated', task: there })).toEqual({ type: 'task.updated', task: there });
  });

  it('carries the held outcome with its args, and peer.status both ways', () => {
    const ack = { type: 'message.ack', rid: 'r1', outcome: 'held', reason: 'VM n\'est pas joignable', code: 'machine_old', args: { machine: 'VM', version: '0.72.0' } };
    expect(parseServerMessage(ack)).toEqual(ack);
    expect(parseClientMessage({ type: 'peer.status', requestId: 'w1' })).toEqual({ type: 'peer.status', requestId: 'w1' });
    const status = { address: 'VM', label: 'VM de test', direction: 'out', state: 'linked', since: AT, version: '0.73.0', at: AT,
      rows: [{ name: 'Otto', tool: 'claude', state: 'idle', via: 'ledge', reachable: true }] };
    expect(PeerStatusSchema.parse(status)).toEqual(status);
    const result = { type: 'peer.status.result', requestId: 'w1', name: 'PC', machines: [status] };
    expect(parseServerMessage(result)).toEqual(result);
  });

  it('writes every refusal code and every held text in French and in English', () => {
    const args = { machine: 'VM', known: 'VM, Labo', ids: 'a3f9c1, 7e21b0', to: 'Otto', remote: 'VM:Otto', version: '0.72.0', was: 'a3f9c1', now: '7e21b0',
      count: '1000', since: AT, days: '30', why: 'disque plein' };
    for (const [code, t] of Object.entries(PEER_TEXT)) {
      expect(isPeerCode(code)).toBe(true);
      for (const text of [t.fr(args), t.en(args)]) { expect(text.length).toBeGreaterThan(10); expect(text).not.toContain('undefined'); }
      expect(t.fr(args)).not.toBe(t.en(args));
    }
    expect(isPeerCode('toString')).toBe(false);
    expect(PEER_TEXT.machine_unknown.fr({ machine: 'VM', known: '' })).toContain('aucune');
    for (const t of Object.values(HELD_TEXT)) { expect(t.fr('VM')).toContain('VM'); expect(t.en('VM')).toContain('VM'); }
  });
});
