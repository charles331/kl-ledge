// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readReleases, selectReleases, toAppReleases, VIRTUAL_ID, whatsUpAssets } from '../scripts/whats-up-assets';

let root: string;
const release = (version: string, manifest: unknown, files: string[] = []) => {
  const dir = join(root, version);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'whats-up.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  for (const f of files) writeFileSync(join(dir, f), 'x');
};
const ok = (version: string, id = 'feature') => release(version, { version, items: [{ id, title: 'Titre', text: 'Texte', video: `${id}.mp4`, poster: `${id}-poster.png` }] }, [`${id}.mp4`, `${id}-poster.png`]);
const fresh = () => { root = mkdtempSync(join(tmpdir(), 'whats-up-')); writeFileSync(join(root, 'README.md'), '#'); };
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the « What’s up ? » Vite plugin (scripts/whats-up-assets.ts)', () => {
  it('without a release folder (or without docs/whats-up), embeds nothing', () => {
    fresh();
    expect(selectReleases(root, '0.80.0')).toEqual([]);
    expect(selectReleases(join(root, 'none'), '0.80.0')).toEqual([]);
  });

  it('embeds the 3 most recent releases at or below the app’s version, with their files as URLs (D5)', () => {
    fresh();
    for (const v of ['0.76.0', '0.77.0', '0.78.0', '0.79.0', '0.81.0']) ok(v);
    release('0.75.0', '{ broken');   // too old to be read
    const picked = selectReleases(root, '0.80.0');
    expect(picked.map(r => r.version)).toEqual(['0.79.0', '0.78.0', '0.77.0']);
    expect(toAppReleases(picked)[0]).toEqual({ version: '0.79.0', items: [{ id: 'feature', title: 'Titre', text: 'Texte', video: '/whats-up/0.79.0/feature.mp4', poster: '/whats-up/0.79.0/feature-poster.png' }] });
  });

  it('refuses an invalid manifest, a version unlike its folder, a missing clip', () => {
    fresh();
    release('0.80.0', '{ broken');
    expect(() => selectReleases(root, '0.80.0')).toThrow(/0\.80\.0\/whats-up\.json: not JSON/);
    fresh();
    release('0.80.0', { version: '0.80.0', items: [{ id: 'Bad Id', title: 't', text: 't', video: 'a.mp4' }] }, ['a.mp4']);
    expect(() => selectReleases(root, '0.80.0')).toThrow(/items\.0\.id: kebab-case/);
    fresh();
    release('0.80.0', { version: '0.79.0', items: [{ id: 'a', title: 't', text: 't', video: 'a.mp4', poster: 'a-poster.png' }] }, ['a.mp4']);
    expect(() => selectReleases(root, '0.80.0')).toThrow(/version: 0\.79\.0, but the folder is 0\.80\.0[\s\S]*a-poster\.png is not in the folder/);
    fresh();
    mkdirSync(join(root, '0.80.0'));
    expect(() => readReleases(root)).toThrow(/whats-up\.json: missing/);
  });

  it('fails the build on an invalid release and emits the files of the valid ones', async () => {
    fresh();
    ok('0.80.0', 'rig-launch');
    const plugin = whatsUpAssets({ dir: root, app: '0.80.0' });
    const hook = <T,>(h: unknown) => (typeof h === 'function' ? h : (h as { handler: T }).handler) as (...a: unknown[]) => unknown;
    const emitted: string[] = [];
    const ctx = { emitFile: (f: { fileName: string }) => { emitted.push(f.fileName); return ''; } };
    hook(plugin.buildStart).call(ctx);
    const id = hook(plugin.resolveId).call(ctx, VIRTUAL_ID) as string;
    expect(String(hook(plugin.load).call(ctx, id))).toContain('"/whats-up/0.80.0/rig-launch.mp4"');
    hook(plugin.generateBundle).call(ctx);
    expect(emitted.sort()).toEqual(['whats-up/0.80.0/rig-launch-poster.png', 'whats-up/0.80.0/rig-launch.mp4']);
    writeFileSync(join(root, '0.80.0', 'whats-up.json'), '{}');
    expect(() => hook(plugin.buildStart).call(ctx)).toThrow(/is invalid/);
  });
});
