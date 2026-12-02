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
