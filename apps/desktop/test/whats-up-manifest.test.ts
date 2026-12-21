import { describe, expect, it } from 'vitest';
import { compareVersion, embeddedVersions, manifestProblems } from '../src/whats-up/manifest';

const item = { id: 'rig-launch', title: 'Lancer un rig depuis Ledge', text: 'Choisis une spec, lance.', video: 'rig-launch.mp4' };

describe('the « What’s up ? » manifest (docs/whats-up/README.md)', () => {
  it('takes the README’s example, English and poster included', () => {
    expect(manifestProblems({ version: '0.67.0', items: [{ ...item, poster: 'rig-launch-poster.png', en: { title: 'Launch a rig', text: 'Pick a spec.' } }] })).toEqual([]);
    expect(manifestProblems({ version: '0.67.0', items: [{ ...item, video: 'a.webm' }] })).toEqual([]);
  });

  it('refuses what the build must not embed', () => {
    expect(manifestProblems({ version: '0.67', items: [item] })).toEqual(['version: MAJOR.MINOR.PATCH']);
    expect(manifestProblems({ version: '0.67.0', items: [] })[0]).toMatch(/^items:/);
    expect(manifestProblems({ version: '0.67.0', items: [{ ...item, id: 'Rig_Launch' }] })).toEqual(['items.0.id: kebab-case']);
    expect(manifestProblems({ version: '0.67.0', items: [{ ...item, video: 'rig.mov' }] })).toEqual(['items.0.video: .mp4 or .webm']);
    expect(manifestProblems({ version: '0.67.0', items: [{ ...item, video: '../x.mp4' }] })[0]).toMatch(/^items\.0\.video:/);
    expect(manifestProblems({ version: '0.67.0', items: [{ ...item, poster: 'p.jpg' }] })).toEqual(['items.0.poster: .png']);
    expect(manifestProblems({ version: '0.67.0', items: [{ ...item, title: '  ' }] })[0]).toMatch(/^items\.0\.title:/);
    expect(manifestProblems({ version: '0.67.0', items: [{ ...item, en: { title: 'x' } }] })[0]).toMatch(/^items\.0\.en\.text:/);
    expect(manifestProblems({ version: '0.67.0', items: [item, item] })).toEqual(['items.1.id: duplicate id rig-launch']);
    expect(manifestProblems(null)).toHaveLength(1);
  });

  it('keeps the 3 most recent releases at or below the app’s version, newest first (D5)', () => {
    expect(embeddedVersions(['0.9.0', '0.10.0', '0.8.2', '0.7.0', '0.11.0', 'notes'], '0.10.0')).toEqual(['0.10.0', '0.9.0', '0.8.2']);
    expect(embeddedVersions(['0.9.0', '0.10.0'], '0.9.5', 3)).toEqual(['0.9.0']);
    expect(embeddedVersions([], '1.0.0')).toEqual([]);
    expect(compareVersion('0.10.0', '0.9.9')).toBe(1);
    expect(compareVersion('1.2.3', '1.2.3')).toBe(0);
  });
});
