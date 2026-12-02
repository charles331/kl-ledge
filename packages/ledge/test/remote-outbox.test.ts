import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PeerItemSchema, type PeerItem } from '@ledge/protocol';
import { IN_TTL_MS, OUT_TTL_MS, OUTBOX_MAX, createOutbox, inKey, outKey, outboxJournal } from '../src/daemon/remote/outbox.js';
import { SEEN_MAX, SEEN_TTL_MS, createSeen, seenJournal, type PeerAck } from '../src/daemon/remote/seen.js';

const T0 = '2026-12-02T20:00:00.000Z';
const later = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();
const msg = (rid: string, at = T0): PeerItem => ({ kind: 'message', rid, from: { id: 's1', name: 'Chef', tool: 'claude' }, to: 'Otto', text: 'bonjour', at });
const notice = (rid: string): PeerItem => ({ kind: 'notice', rid, about: 'r1', sender: 's1', to: 'Otto', text: 'bonjour', reason: 'fermée', at: T0 });
const isItem = (x: unknown): x is PeerItem => PeerItemSchema.safeParse(x).success;
const ack = (rid: string): PeerAck => ({ type: 'peer.ack', rid, outcome: 'accepted' });

describe('outbox (outbox.json)', () => {
  it('keeps each machine its own queue, in order, until each item is acked', () => {
    const box = createOutbox();
    expect(box.put(outKey('vm'), msg('r1'))).toBe('ok');
    expect(box.put(outKey('vm'), msg('r2'))).toBe('ok');
    expect(box.put(inKey('a'.repeat(32)), msg('r3'))).toBe('ok');
    expect(box.put(outKey('vm'), msg('r1'))).toBe('dup');
    expect(box.next(outKey('vm'))?.rid).toBe('r1');
    expect(box.ack(outKey('vm'), 'r2')?.rid).toBe('r2');
    expect(box.ack(outKey('vm'), 'r2')).toBeUndefined();
    expect(box.items(outKey('vm')).map(i => i.rid)).toEqual(['r1']);
    expect(box.keys().sort()).toEqual([inKey('a'.repeat(32)), outKey('vm')].sort());
  });

  it('refuses a message past 1000 waiting, without dropping any, and still takes notices', () => {
    const box = createOutbox();
    for (let i = 0; i < OUTBOX_MAX; i++) expect(box.put(outKey('vm'), msg(`r${i}`))).toBe('ok');
    expect(box.put(outKey('vm'), msg('one-more'))).toBe('full');
    expect(box.count(outKey('vm'))).toBe(OUTBOX_MAX);
    expect(box.next(outKey('vm'))?.rid).toBe('r0');
    expect(box.put(outKey('vm'), notice('n1'))).toBe('ok');
    expect(box.put(outKey('other'), msg('x'))).toBe('ok');
  });

  it('expires items after 7 days towards a declared machine and 30 days towards a declaring one, from when each was written', () => {
    let clock = T0;
    const box = createOutbox({ now: () => clock });
    box.put(outKey('vm'), msg('old')); box.put(outKey('vm'), msg('new', later(OUT_TTL_MS))); box.put(inKey('pc'), msg('in'));
    clock = later(OUT_TTL_MS + 1);
    expect(box.expire()).toEqual([[outKey('vm'), msg('old')]]);
    expect(box.items(outKey('vm')).map(i => i.rid)).toEqual(['new']);
    clock = later(IN_TTL_MS + 1);
    expect(box.expire().map(([k, i]) => [k, i.rid])).toEqual([[outKey('vm'), 'new'], [inKey('pc'), 'in']]);
  });

  it('drops a removed machine\'s items and survives a restart', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'outbox-')), 'outbox.json');
    const box = createOutbox({ journal: outboxJournal(path, isItem) });
    box.put(outKey('vm'), msg('r1')); box.put(outKey('vm'), notice('n1')); box.put(outKey('gone'), msg('r2'));
    expect(box.drop(outKey('gone')).map(i => i.rid)).toEqual(['r2']);
    await box.flush();
    const again = createOutbox({ journal: outboxJournal(path, isItem) });
    expect(again.items(outKey('vm')).map(i => i.rid)).toEqual(['r1', 'n1']);
    expect(again.keys()).toEqual([outKey('vm')]);
  });
});

describe('receiver dedup (peer-seen.json)', () => {
  it('gives the first answer back for the same daemon and rid, and survives a restart', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'seen-')), 'peer-seen.json');
    const seen = createSeen({ journal: seenJournal(path), now: () => T0 });
    seen.put('a', 'r1', ack('r1'));
    expect(seen.get('a', 'r1')).toEqual(ack('r1'));
    expect(seen.get('b', 'r1')).toBeUndefined();
    await seen.flush();
    expect(createSeen({ journal: seenJournal(path), now: () => T0 }).get('a', 'r1')).toEqual(ack('r1'));
  });

  it('forgets after 91 days and past its bound, the oldest first', () => {
    let clock = T0;
    const seen = createSeen({ now: () => clock });
    seen.put('a', 'old', ack('old'));
    clock = later(SEEN_TTL_MS + 1);
    seen.put('a', 'new', ack('new'));
    expect(seen.get('a', 'old')).toBeUndefined();
    for (let i = 0; i < SEEN_MAX; i++) seen.put('a', `r${i}`, ack(`r${i}`));
    expect(seen.get('a', 'new')).toBeUndefined();
    expect(seen.get('a', `r${SEEN_MAX - 1}`)).toBeDefined();
  });
});
