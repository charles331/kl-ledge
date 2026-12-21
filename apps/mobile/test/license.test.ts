import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The phone app is distributed as its built files (relay's Docker image, the relay's npm package under web/): its licence
// and Required Notice go with them as public/LICENSE.txt, served at /LICENSE.txt. The three copies must stay the same text.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('the phone app\'s licence travels with its build', () => {
  it('public/LICENSE.txt is the package\'s LICENSE and the relay\'s, Required Notice first', () => {
    const shipped = read('../public/LICENSE.txt');
    expect(shipped).toBe(read('../LICENSE'));
    expect(shipped).toBe(read('../../relay/LICENSE'));
    expect(shipped.split('\n')[0]).toBe('Required Notice: Copyright the kl-ledge authors (https://kl-ledge.dev)');
    expect(shipped).toContain('PolyForm Noncommercial License 1.0.0');
  });
  it('index.html points to it', () => {
    expect(read('../index.html')).toContain('<link rel="license" href="/LICENSE.txt" />');
  });
});
