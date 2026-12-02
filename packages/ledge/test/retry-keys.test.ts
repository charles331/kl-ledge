// A program's retry keys (external senders spec §5.1): one record per key, checked once before any routing.
import { describe, it, expect } from 'vitest';
import { createRetryKeys, isRetryKey, KEYS_MAX, requestPrint, type KeyRecord } from '../src/daemon/retryKeys.js';

const refused = (a: string) => a.startsWith('refusé');
const o = { refused, reused: () => 'réutilisée' };

describe('createRetryKeys', () => {
  it('the same request gets the first answer without running again; another request under the key is refused', async () => {
    const keys = createRetryKeys(); let runs = 0;
    const run = async () => `remis ${++runs}`;
    expect(await keys.once('ext:gw:k', 'p1', run, o)).toBe('remis 1');
    expect(await keys.once('ext:gw:k', 'p1', run, o)).toBe('remis 1');
    expect(await keys.once('ext:gw:k', 'p2', run, o)).toBe('réutilisée');
    expect(runs).toBe(1);
  });
  it('two arrivals of the same request at once run it once', async () => {
    const keys = createRetryKeys(); let runs = 0; let open!: () => void;
    const gate = new Promise<void>(r => { open = r; });
    const run = async () => { runs++; await gate; return 'remis'; };
    const a = keys.once('ext:gw:k', 'p', run, o); const b = keys.once('ext:gw:k', 'p', run, o);
    open();
    expect(await Promise.all([a, b])).toEqual(['remis', 'remis']);
    expect(runs).toBe(1);
  });
  it('a refusal is forgotten: the key may be tried again, with any request', async () => {
    const keys = createRetryKeys();
    expect(await keys.once('ext:gw:k', 'p1', async () => 'refusé : hors ligne', o)).toBe('refusé : hors ligne');
    expect(await keys.once('ext:gw:k', 'p2', async () => 'remis', o)).toBe('remis');
  });
  it('the answered keys are journaled and read back after a restart', async () => {
    let saved: KeyRecord[] | undefined;
    const journal = { load: () => saved, save: (s: KeyRecord[]) => { saved = s; } };
    await createRetryKeys(journal).once('ext:gw:k', 'p1', async () => ({ outcome: 'accepted' }), { refused: () => false, reused: () => ({ outcome: 'reused' }) });
    expect(saved).toEqual([{ rid: 'ext:gw:k', print: 'p1', answer: { outcome: 'accepted' } }]);
    const again = createRetryKeys(journal);
    expect(await again.once('ext:gw:k', 'p1', async () => ({ outcome: 'again' }), { refused: () => false, reused: () => ({ outcome: 'reused' }) })).toEqual({ outcome: 'accepted' });
    expect(await again.once('ext:gw:k', 'p2', async () => ({ outcome: 'again' }), { refused: () => false, reused: () => ({ outcome: 'reused' }) })).toEqual({ outcome: 'reused' });
  });
  it('keeps the last KEYS_MAX keys', async () => {
    let saved: KeyRecord[] = [];
    const keys = createRetryKeys({ load: () => undefined, save: s => { saved = s; } });
    for (let i = 0; i <= KEYS_MAX; i++) await keys.once(`ext:gw:${i}`, 'p', async () => 'remis', o);
    expect(KEYS_MAX).toBe(1000);
    expect(saved).toHaveLength(KEYS_MAX);
    expect(saved[0]!.rid).toBe('ext:gw:1');
    expect(await keys.once('ext:gw:0', 'other', async () => 'remis de nouveau', o)).toBe('remis de nouveau');
  });
});

describe('review of c80a62bd: durability and eviction', () => {
  it('a key is written only once the effect\'s journal is on disk, and the answer waits for it (finding 1)', async () => {
    const order: string[] = []; let open!: () => void;
    const flushed = new Promise<void>(r => { open = r; });
    const keys = createRetryKeys({ load: () => undefined, save: () => { order.push('key saved'); } }, async () => { order.push('effect flush asked'); await flushed; order.push('effect on disk'); });
    let answered = false;
    const done = keys.once('ext:gw:k', 'p', async () => { order.push('effect'); return 'remis'; }, o).then(a => { answered = true; return a; });
    await new Promise(r => setTimeout(r, 10));
    expect(order).toEqual(['effect', 'effect flush asked']);
    expect(answered).toBe(false);
    open();
    expect(await done).toBe('remis');
    expect(order).toEqual(['effect', 'effect flush asked', 'effect on disk', 'key saved']);
  });
  it('a refusal neither waits for the journals nor writes the key', async () => {
    let flushes = 0; let saves = 0;
    const keys = createRetryKeys({ load: () => undefined, save: () => { saves++; } }, async () => { flushes++; });
    await keys.once('ext:gw:k', 'p', async () => 'refusé : non', o);
    expect([flushes, saves]).toEqual([0, 0]);
  });
  it('a key still running is never evicted: its retry waits for it instead of running it again (finding 3)', async () => {
    const keys = createRetryKeys(); let runs = 0; let open!: () => void;
    const gate = new Promise<void>(r => { open = r; });
    const slow = keys.once('ext:gw:slow', 'p', async () => { runs++; await gate; return 'remis lent'; }, o);
    for (let i = 0; i < KEYS_MAX; i++) await keys.once(`ext:gw:${i}`, 'p', async () => 'remis', o);
    const again = keys.once('ext:gw:slow', 'p', async () => { runs++; return 'remis deux fois'; }, o);
    open();
    expect(await Promise.all([slow, again])).toEqual(['remis lent', 'remis lent']);
    expect(runs).toBe(1);
  });
});

describe('review of 3447944b: the whole send shared, a failed write, the bound', () => {
  it('a retry arriving while the effect\'s journal is written waits for it too (finding 1)', async () => {
    let open!: () => void; const flushed = new Promise<void>(r => { open = r; });
    const keys = createRetryKeys(undefined, () => flushed); let runs = 0;
    const first = keys.once('ext:gw:k', 'p', async () => { runs++; return 'remis'; }, o);
    await new Promise(r => setTimeout(r, 5));
    let retried = false;
    const retry = keys.once('ext:gw:k', 'p', async () => { runs++; return 'encore'; }, o).then(a => { retried = true; return a; });
    await new Promise(r => setTimeout(r, 10));
    expect(retried).toBe(false);
    open();
    expect(await Promise.all([first, retry])).toEqual(['remis', 'remis']);
    expect(runs).toBe(1);
  });
  it('a failed write of the effect\'s journal records no key and is the sender\'s failure; a retry runs again (finding 2)', async () => {
    let saves = 0; let disk = false;
    const keys = createRetryKeys({ load: () => undefined, save: () => { saves++; } }, async () => { if (!disk) throw new Error('EACCES'); });
    const notSaved = (why: string) => `non enregistré : ${why}`;
    expect(await keys.once('ext:gw:k', 'p', async () => 'remis', { ...o, notSaved })).toBe('non enregistré : EACCES');
    expect(saves).toBe(0);
    disk = true;
    expect(await keys.once('ext:gw:k', 'p', async () => 'remis', { ...o, notSaved })).toBe('remis');
    expect(saves).toBe(1);
  });
  it('a real file journal: flush rejects while its write fails, resolves once one succeeds (finding 2)', async () => {
    const { mkdtempSync, mkdirSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
    const { jsonJournal } = await import('../src/daemon/journal.js');
    const dir = join(mkdtempSync(join(tmpdir(), 'ledge-journal-')), 'absent');
    const j = jsonJournal<number[]>(join(dir, 'mail.json'), 'mailbox', raw => raw as number[]);
    j.save([1]);
    await expect(j.flush()).rejects.toThrow(/ENOENT/);
    mkdirSync(dir); j.save([2]);
    await expect(j.flush()).resolves.toBeUndefined();
    expect(j.load()).toEqual([2]);
  });
  it('keys still running do not count against the bound: a key answered meanwhile stays (finding 3)', async () => {
    const keys = createRetryKeys(); let open!: () => void; const gate = new Promise<void>(r => { open = r; });
    const slow = Array.from({ length: KEYS_MAX }, (_, i) => keys.once(`ext:gw:slow-${i}`, 'p', async () => { await gate; return 'lent'; }, o));
    let runs = 0;
    expect(await keys.once('ext:gw:quick', 'p', async () => { runs++; return 'remis'; }, o)).toBe('remis');
    expect(await keys.once('ext:gw:quick', 'p', async () => { runs++; return 'remis deux fois'; }, o)).toBe('remis');
    expect(runs).toBe(1);
    open(); await Promise.all(slow);
  });
});

describe('review of d82e74b7: a retry saves again, the key journal is awaited', () => {
  it('a real file journal whose write failed writes its last state again at flush, without a new change (finding 1)', async () => {
    const { mkdtempSync, mkdirSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
    const { jsonJournal } = await import('../src/daemon/journal.js');
    const dir = join(mkdtempSync(join(tmpdir(), 'ledge-journal-')), 'absent');
    const j = jsonJournal<number[]>(join(dir, 'mail.json'), 'mailbox', raw => raw as number[]);
    j.save([1]);
    await expect(j.flush()).rejects.toThrow(/ENOENT/);
    await expect(j.flush()).rejects.toThrow(/ENOENT/);
    mkdirSync(dir);
    await expect(j.flush()).resolves.toBeUndefined();
    expect(j.load()).toEqual([1]);
  });
  it('a failed write of keys.json is not_saved, keeps no key; the retry saves it, and after a restart the key still refuses another send (finding 2)', async () => {
    const { mkdtempSync, mkdirSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
    const { retryKeysJournal } = await import('../src/daemon/retryKeys.js');
    const dir = join(mkdtempSync(join(tmpdir(), 'ledge-keys-')), 'absent'); const path = join(dir, 'keys.json');
    const opts = { ...o, notSaved: (why: string) => `non enregistré : ${why}` };
    const keys = createRetryKeys(retryKeysJournal(path)); let runs = 0;
    const run = async () => `remis ${++runs}`;
    expect(await keys.once('ext:gw:k', 'p1', run, opts)).toMatch(/^non enregistré : .*ENOENT/);
    mkdirSync(dir);
    expect(await keys.once('ext:gw:k', 'p1', run, opts)).toBe('remis 2');
    expect(await keys.once('ext:gw:k', 'p1', run, opts)).toBe('remis 2');
    const restarted = createRetryKeys(retryKeysJournal(path));
    expect(await restarted.once('ext:gw:k', 'p2', run, opts)).toBe('réutilisée');
    expect(await restarted.once('ext:gw:k', 'p1', run, opts)).toBe('remis 2');
    expect(runs).toBe(2);
  });
});

describe('requestPrint and isRetryKey', () => {
  it('fields are framed: a newline moved from one field to the next is another print', () => {
    expect(requestPrint(['task', 'Max', 'A\nB', 'C'])).not.toBe(requestPrint(['task', 'Max', 'A', 'B\nC']));
    expect(requestPrint(['task', 'Max', 'A', null])).not.toBe(requestPrint(['task', 'Max', 'A', '']));
    expect(requestPrint(['message', 'Pim', 'x', null])).toBe(requestPrint(['message', 'Pim', 'x', null]));
  });
  it('only a program\'s own `ext:<name>:` rid is a key', () => {
    expect(isRetryKey('ext:gw', 'ext:gw:mr118')).toBe(true);
    expect(isRetryKey('ext:gw', 'ext:other:mr118')).toBe(false);
    expect(isRetryKey('ext:gw', '5f3c-uuid')).toBe(false);
    expect(isRetryKey('ab89', 'ab89:x')).toBe(false);
  });
});
