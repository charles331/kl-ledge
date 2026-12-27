import { describe, expect, it } from 'vitest';
import { SAYS_MAX, SIGNAL_MAX, parseSignal, signalScanner } from '../src/daemon/agySignal.js';

const seq = (body: string, end = '\x07') => `\x1b]7501;${body}${end}`;
const BLOCKED = 'state=blocked:kind=permission:app=antigravity:title="Test run":msg="Approve Bash: date +%Y"';
const read = (...chunks: string[]) => { const scan = signalScanner(); return chunks.flatMap(c => scan(Buffer.from(c, 'latin1'))); };
const utf = (s: string) => Buffer.from(s, 'utf8').toString('latin1');

describe('what agy says of itself in its terminal', () => {
  it('reads the state, the kind and the announcement, among other output, ended by BEL or ST', () => {
    const want = { state: 'blocked', kind: 'permission', msg: 'Approve Bash: date +%Y' };
    expect(read(`hello\x1b[2K${seq(BLOCKED)}bye`)).toEqual([want]);
    expect(read(`${seq(BLOCKED, '\x1b\\')}${seq('state=idle:app=antigravity')}`)).toEqual([want, { state: 'idle', msg: '' }]);
  });
  it('reads one cut anywhere between two blocks', () => {
    const all = `x${seq(BLOCKED, '\x1b\\')}y`;
    for (let i = 1; i < all.length; i++) expect(read(all.slice(0, i), all.slice(i)), `cut at ${i}`).toHaveLength(1);
    expect(read(...all)).toHaveLength(1);
  });
  it('keeps the colons and quotes of an announcement, and its accents', () => {
    expect(parseSignal('state=blocked:app=antigravity:msg="Approve Bash: echo \\"a:b\\" c"')?.msg).toBe('Approve Bash: echo "a:b" c');
    expect(parseSignal('state=blocked:app=antigravity:msg="echo "a" b"')?.msg).toBe('echo "a" b');
    expect(read(utf(seq('state=blocked:kind=question:app=antigravity:msg="Thé ou café ?"')))[0]?.msg).toBe('Thé ou café ?');
  });
  it('strips what could act on a screen, and bounds what it keeps', () => {
    expect(parseSignal('state=blocked:app=antigravity:msg="a\u009b31m\u202eb\u200bc"')?.msg).toBe('a 31m b c');
    expect(parseSignal(`state=blocked:app=antigravity:msg="${'x'.repeat(3000)}"`)?.msg).toHaveLength(SAYS_MAX);
    expect(read(seq(`state=blocked:app=antigravity:msg="${'x'.repeat(SIGNAL_MAX)}"`), seq('state=idle:app=antigravity'))).toEqual([{ state: 'idle', msg: '' }]);
  });
  it('ignores another program, a broken sequence and the question agy asks the terminal', () => {
    expect(read(seq('state=blocked:app=other'), seq('?'), '\x1b]7501;state=blocked:app=antigravity\x1b[31mred\x07', '\x1b]0;title\x07')).toEqual([]);
  });
});
