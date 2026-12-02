import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONTACT_MS, createPeerState, daemonIdAt, peersJournal } from '../src/daemon/remote/state.js';

const T0 = '2026-12-02T20:00:00.000Z';
const later = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();
const A = 'a'.repeat(32), B = 'b'.repeat(32);
const pin = (daemonId: string, name = 'VM') => ({ daemonId, name, version: '0.73.0', at: T0 });

function setup(now = () => T0) {
  const dir = mkdtempSync(join(tmpdir(), 'peers-'));
  const make = () => createPeerState({ idFile: join(dir, 'daemon-id'), hostname: 'DESKTOP 4F2K', journal: peersJournal(join(dir, 'peers.json')), now });
  return { dir, make };
}

describe('remote state (peers.json, daemon-id)', () => {
  it('makes the daemon id once and keeps it', () => {
    const { dir, make } = setup();
    const id = make().daemonId;
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(make().daemonId).toBe(id);
    expect(readFileSync(join(dir, 'daemon-id'), 'utf8').trim()).toBe(id);
    writeFileSync(join(dir, 'other-id'), 'not an id');
    expect(daemonIdAt(join(dir, 'other-id'))).toMatch(/^[0-9a-f]{32}$/);
  });

  it('names the machine after its hostname, reduced', () => {
    expect(setup().make().name()).toBe('DESKTOP4F2K');
  });

  it('pins a declared machine at its first welcome and tells an identity change apart, without replacing the pin', async () => {
    const { make } = setup();
    const s = make();
    expect(s.welcome('vm', pin(A))).toBe('pinned');
    expect(s.welcome('vm', { ...pin(A), version: '0.74.0' })).toBe('same');
    expect(s.pin('vm')?.version).toBe('0.74.0');
    expect(s.welcome('vm', pin(B, 'VM2'))).toBe('changed');
    expect(s.pin('vm')).toMatchObject({ daemonId: A, changed: { daemonId: B, name: 'VM2' } });
    await s.flush();
    const again = make();
    expect(again.pin('vm')).toMatchObject({ daemonId: A, changed: { daemonId: B } });
    again.forget('vm');
    expect(again.pin('vm')).toBeUndefined();
    expect(again.welcome('vm', pin(B))).toBe('pinned');
  });

  it('records the machines that declared this one', async () => {
    const { make } = setup();
    const s = make();
    s.hello(pin(A, 'PC'));
    s.hello({ ...pin(A, 'PC-bureau') });
    await s.flush();
    expect(make().inbound()).toEqual([{ ...pin(A, 'PC-bureau') }]);
  });

  it('keeps a contact for 30 days after the declaring session last wrote, checked against the time the reply was written', async () => {
    let clock = T0;
    const { make } = setup(() => clock);
    const s = make();
    s.contact(A, 'Otto', 'Nova', T0);
    expect(s.inContact(A, 'Otto', 'Nova', later(CONTACT_MS))).toBe(true);
    expect(s.inContact(A, 'Otto', 'Nova', later(CONTACT_MS + 1))).toBe(false);
    expect(s.inContact(A, 'Otto', 'Pim', T0)).toBe(false);
    expect(s.inContact(B, 'Otto', 'Nova', T0)).toBe(false);
    // A later message moves the window; an older one arriving late does not move it back.
    s.contact(A, 'Otto', 'Nova', later(10 * 24 * 3600 * 1000));
    s.contact(A, 'Otto', 'Nova', T0);
    expect(s.inContact(A, 'Otto', 'Nova', later(CONTACT_MS + 1))).toBe(true);
    await s.flush();
    expect(make().inContact(A, 'Otto', 'Nova', later(CONTACT_MS + 1))).toBe(true);
    // Past its window and the longest an answer may wait (60 days in all), a contact is dropped at the next save.
    clock = later(75 * 24 * 3600 * 1000);
    const t = make(); t.contact(B, 'Pim', 'Nova', clock); await t.flush();
    expect(make().inContact(A, 'Otto', 'Nova', later(CONTACT_MS))).toBe(false);
  });

  it('reads a damaged peers.json part by part', () => {
    const { dir, make } = setup();
    writeFileSync(join(dir, 'peers.json'), JSON.stringify({ name: 'bad name', outbound: { vm: pin(A), x: { daemonId: 'no' } }, inbound: { y: 3 }, contacts: [{ peer: A }] }));
    const s = make();
    expect(s.name()).toBe('DESKTOP4F2K');
    expect(s.pin('vm')?.daemonId).toBe(A);
    expect(s.pin('x')).toBeUndefined();
    expect(s.inbound()).toEqual([]);
  });
});
