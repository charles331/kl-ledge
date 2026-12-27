import { describe, expect, it } from 'vitest';
import { SAYS_MAX, SIGNAL_MAX, parseSignal, signalScanner } from '../src/daemon/agySignal.js';

const seq = (body: string, end = '\x07') => `\x1b]7501;${body}${end}`;
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
// As agy 1.6.4 writes it: the title and the announcement are in base64.
const BLOCKED = 'state=blocked:kind=permission:app=antigravity:title=VGVzdCBzdWJhZ2VudCBkYXRlIGNvbW1hbmQgZXhlY3V0aW9u:msg=QXBwcm92ZSBzdWJhZ2VudCBhY3Rpb24=';
const read = (...chunks: string[]) => { const scan = signalScanner(); return chunks.flatMap(c => scan(Buffer.from(c, 'latin1'))); };

describe('what agy says of itself in its terminal', () => {
  it('reads the state, the kind and the announcement, among other output, ended by BEL or ST', () => {
    const want = { state: 'blocked', kind: 'permission', msg: 'Approve subagent action' };
    expect(read(`hello\x1b[2K${seq(BLOCKED)}bye`)).toEqual([want]);
    expect(read(`${seq(BLOCKED, '\x1b\\')}${seq('state=idle:app=antigravity')}`)).toEqual([want, { state: 'idle', msg: '' }]);
  });
  it('reads one cut anywhere between two blocks', () => {
    const all = `x${seq(BLOCKED, '\x1b\\')}y`;
    for (let i = 1; i < all.length; i++) expect(read(all.slice(0, i), all.slice(i)), `cut at ${i}`).toHaveLength(1);
    expect(read(...all)).toHaveLength(1);
  });
  it('decodes the announcement, colons and accents included; what is not base64 says nothing, but agy still waits', () => {
    const says = (msg: string) => parseSignal(`state=blocked:kind=question:app=antigravity:msg=${msg}`);
    expect(says(b64('Thé: « a:b » ou café ?'))?.msg).toBe('Thé: « a:b » ou café ?');
    for (const bad of ['', '"Approve Bash"', 'Approve x', 'QXB', b64('x').replace('=', '')]) expect(says(bad)).toEqual({ state: 'blocked', kind: 'question', msg: '' });
  });
  it('strips what could act on a screen once decoded, and bounds what it keeps', () => {
    expect(parseSignal(`state=blocked:app=antigravity:msg=${b64('a\x1b[31m\u009b2J\u202eb\u200bc\nd')}`)?.msg).not.toMatch(/[\x00-\x1f\x7f-\x9f\u202e\u200b]/);
    expect(parseSignal(`state=blocked:app=antigravity:msg=${b64('x'.repeat(2000))}`)?.msg).toHaveLength(SAYS_MAX);
    expect(read(seq(`state=blocked:app=antigravity:msg=${b64('x'.repeat(SIGNAL_MAX))}`), seq('state=idle:app=antigravity'))).toEqual([{ state: 'idle', msg: '' }]);
  });
  it('ignores another program, a broken sequence and the question agy asks the terminal', () => {
    expect(read(seq('state=blocked:app=other'), seq('?'), '\x1b]7501;state=blocked:app=antigravity\x1b[31mred\x07', '\x1b]0;title\x07')).toEqual([]);
  });
});
