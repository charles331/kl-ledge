import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// @ts-expect-error: a plain ES module without types, run by node in the release workflow.
import { HEADER, changelogSection, hasSection, prependSection, sectionBody } from '../scripts/changelog.mjs';

const ROOT = resolve(__dirname, '..');

describe('changelog section', () => {
  it('groups Conventional Commit subjects into Features, Fixes and Other, and drops release commits', () => {
    const s = changelogSection('0.81.0', '2026-12-22', [
      'feat(desktop): drive the self-update from Rust (#174)',
      'fix(ledge): hand out the next free name (#170)',
      'chore: release v0.80.0',
      'chore: 0.80.0',
      'docs: sort the loose docs files',
      'Desktop: persist server areas',
      'feat!: drop the old protocol'
    ], 'v0.80.0');
    expect(s).toBe(
      '## 0.81.0 - 2026-12-22\n\n### Features\n\n- drive the self-update from Rust (#174)\n- **breaking:** drop the old protocol\n'
      + '\n### Fixes\n\n- hand out the next free name (#170)\n'
      + '\n### Other\n\n- sort the loose docs files\n- Desktop: persist server areas\n');
  });
  it('says so when there is no commit', () => {
    expect(changelogSection('0.81.0', '2026-12-22', [], 'v0.80.0')).toBe('## 0.81.0 - 2026-12-22\n\nNo commits since v0.80.0.\n');
  });
  it('starts a new file with the header, then puts each section above the previous ones', () => {
    const first = prependSection(undefined, '## 0.81.0 - d\n\n- a\n');
    expect(first.startsWith(HEADER)).toBe(true);
    expect(first).toContain('Releases up to 0.80.0');
    const second = prependSection(first, '## 0.82.0 - d\n\n- b\n');
    expect(second.indexOf('## 0.82.0')).toBeLessThan(second.indexOf('## 0.81.0'));
  });
  it('keeps CRLF line endings', () => {
    expect(prependSection('# Changelog\r\n\r\n## 0.1.0 - d\r\n', '## 0.2.0 - d\n')).toBe('# Changelog\r\n\r\n## 0.2.0 - d\r\n\r\n## 0.1.0 - d\r\n');
  });
  it('finds a version\'s section and its body, not a longer version\'s', () => {
    const text = prependSection(prependSection(undefined, '## 0.81.0 - d\n\n### Fixes\n\n- a\n'), '## 0.81.10 - d\n\n- b\n');
    expect(hasSection(text, '0.81.0')).toBe(true);
    expect(hasSection(text, '0.81.1')).toBe(false);
    expect(sectionBody(text, '0.81.0')).toBe('### Fixes\n\n- a');
    expect(sectionBody(text, '0.81.10')).toBe('- b');
    expect(sectionBody(text, '0.9.0')).toBeNull();
  });
});

describe('scripts/changelog.mjs section', () => {
  const run = (dir: string, v: string) => spawnSync('node', [join(ROOT, 'scripts/changelog.mjs'), 'section', v], { env: { ...process.env, LEDGE_VERSION_ROOT: dir }, encoding: 'utf8' });
  const dir = mkdtempSync(join(tmpdir(), 'ledge-changelog-'));
  writeFileSync(join(dir, 'CHANGELOG.md'), prependSection(undefined, '## 0.81.0 - 2026-12-22\n\n### Fixes\n\n- a fix\n'));

  it('prints the body of the version the release workflow publishes', () => {
    const r = run(dir, 'v0.81.0');
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('### Fixes\n\n- a fix\n');
  });
  it('gives a pre-release the section of its base version', () => {
    expect(run(dir, 'v0.81.0-rc.1').stdout).toBe('### Fixes\n\n- a fix\n');
  });
  it('fails, naming the version, when the section is missing', () => {
    const r = run(dir, '0.82.0');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/no 0\.82\.0 section/);
  });
  it('the repository\'s CHANGELOG.md starts with the header', () => {
    expect(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8').startsWith(HEADER)).toBe(true);
  });
});
