import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readReleases } from '../apps/desktop/scripts/whats-up-assets';

// Every « What's up ? » release folder of the repo (docs/whats-up/README.md): a clip forgotten in a PR, a typo in a manifest or a
// folder named after the wrong version fails here, not at the release's build. No folder yet passes.
const DIR = fileURLToPath(new URL('../docs/whats-up/', import.meta.url));

describe('docs/whats-up', () => {
  it('every release folder has a valid manifest, its version, and its files', () => {
    const folders = readdirSync(DIR).filter(n => statSync(join(DIR, n)).isDirectory());
    const releases = readReleases(DIR);
    expect(folders.filter(n => !releases.some(r => r.version === n))).toEqual([]);
    for (const r of releases) expect(r.files.length).toBeGreaterThanOrEqual(r.manifest.items.length);
  });
});
