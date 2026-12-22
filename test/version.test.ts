import { describe, it, expect } from 'vitest';
import { site } from '../apps/site/src/config';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(__dirname, '..');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');

const FILES = [
  'apps/overlay/package.json',
  'apps/desktop/package.json', 'apps/desktop/src-tauri/tauri.conf.json', 'apps/desktop/src-tauri/Cargo.toml',
  'crates/ledge-native/Cargo.toml', 'crates/ledge-voice/Cargo.toml', 'Cargo.lock', 'packages/ledge/package.json', 'apps/relay/package.json',
  'apps/site/package.json'
];

describe('version', () => {
  // The tray line, the exe's file version and the installer name come from tauri.conf.json; scripts/set-version.mjs
  // writes every target at once (in the `chore: release` pull request; the release workflow refuses a tag that differs), so they never drift apart.
  const pkg = JSON.parse(read('apps/overlay/package.json')).version;
  const crate = (file: string, name: string) => new RegExp(`^\\[package\\]\\r?\\nname = "${name}"\\r?\\nversion = "${pkg}"`, 'm').test(read(file));
  const lock = (name: string) => new RegExp(`^name = "${name}"\\r?\\nversion = "${pkg}"`, 'm').test(read('Cargo.lock'));

  it('is a plain MAJOR.MINOR.PATCH', () => expect(pkg).toMatch(/^\d+\.\d+\.\d+$/));
  it('is the same in the overlay, the Desktop and the daemon packages and the Tauri config', () => {
    expect(JSON.parse(read('apps/desktop/package.json')).version).toBe(pkg);
    expect(JSON.parse(read('apps/desktop/src-tauri/tauri.conf.json')).version).toBe(pkg);
    expect(JSON.parse(read('packages/ledge/package.json')).version).toBe(pkg);
    expect(JSON.parse(read('apps/relay/package.json')).version).toBe(pkg);
  });
  // The site's footer and its JSON-LD announce this version: it must be the released one, not a copy that drifts.
  it('is the one the marketing site announces, and its package carries it too', () => {
    expect(site.version).toBe(pkg);
    expect(JSON.parse(read('apps/site/package.json')).version).toBe(pkg);
    expect(read('apps/site/src/config.ts')).not.toMatch(/version: '\d+\.\d+\.\d+'/);
  });
  it('is the same in the three crates and their lock entries', () => {
    expect(crate('apps/desktop/src-tauri/Cargo.toml', 'ledge-desktop')).toBe(true);
    expect(crate('crates/ledge-native/Cargo.toml', 'ledge-native')).toBe(true);
    expect(crate('crates/ledge-voice/Cargo.toml', 'ledge-voice')).toBe(true);
    for (const name of ['ledge-desktop', 'ledge-native', 'ledge-voice']) {
      expect(lock(name), name).toBe(true);
      expect(read('Cargo.lock').match(new RegExp(`^name = "${name}"\\r?$`, 'gm'))?.length, name).toBe(1);
    }
    // The old overlay shell is gone: the notch is a window of Ledge Desktop.
    expect(read('Cargo.lock')).not.toMatch(/^name = "ledge-overlay"\r?$/m);
  });

  function copyTree(): string {
    const dir = mkdtempSync(join(tmpdir(), 'ledge-version-'));
    for (const f of FILES) { mkdirSync(dirname(join(dir, f)), { recursive: true }); cpSync(join(ROOT, f), join(dir, f)); }
    return dir;
  }
  const run = (dir: string, v: string) =>
    spawnSync('node', [join(ROOT, 'scripts/set-version.mjs'), v], { cwd: dir, env: { ...process.env, LEDGE_VERSION_ROOT: dir }, encoding: 'utf8' });

  it('stamps all twelve targets, once each', () => {
    const dir = copyTree();
    const r = run(dir, 'v9.9.9');
    expect(r.status).toBe(0);
    for (const f of FILES.filter((f) => f.endsWith('.json'))) expect(JSON.parse(readFileSync(join(dir, f), 'utf8')).version).toBe('9.9.9');
    expect(readFileSync(join(dir, 'apps/desktop/src-tauri/Cargo.toml'), 'utf8')).toMatch(/^version = "9.9.9"/m);
    const l = readFileSync(join(dir, 'Cargo.lock'), 'utf8');
    for (const name of ['ledge-desktop', 'ledge-native', 'ledge-voice']) expect(l).toMatch(new RegExp(`^name = "${name}"\\r?\\nversion = "9.9.9"`, 'm'));
  });
  // #96 point 13: the internal packages are never published and ship only inside a released artifact, which carries the
  // version; set-version.mjs leaves them at 0.1.0 on purpose. Private, so none can be published by mistake.
  it('leaves the internal packages at 0.1.0, private, and never stamps them', () => {
    const internal = ['packages/protocol', 'packages/fleet', 'packages/ui', 'packages/seal', 'apps/mobile'];
    for (const dir of internal) {
      const json = JSON.parse(read(`${dir}/package.json`)) as { version: string; private?: boolean };
      expect(json, dir).toMatchObject({ version: '0.1.0', private: true });
      expect(read('scripts/set-version.mjs'), dir).not.toContain(`'${dir}/package.json'`);
    }
  });
  // ADR 0005: the release's notes come from CHANGELOG.md, whose section version:set writes for the chore: release pull request.
  it('starts CHANGELOG.md with the version\'s section, then refuses that version again', () => {
    const dir = copyTree();
    const r = spawnSync('node', [join(ROOT, 'scripts/set-version.mjs'), '9.9.9'], { cwd: dir, env: { ...process.env, LEDGE_VERSION_ROOT: dir, LEDGE_RELEASE_DATE: '2026-12-22' }, encoding: 'utf8' });
    expect(r.status).toBe(0);
    const log = readFileSync(join(dir, 'CHANGELOG.md'), 'utf8');
    expect(log).toMatch(/^# Changelog\n/);
    expect(log).toContain('## 9.9.9 - 2026-12-22\n\nNo commits since the start.\n');
    const before = readFileSync(join(dir, 'apps/overlay/package.json'), 'utf8');
    const again = run(dir, '9.9.9');
    expect(again.status).toBe(1);
    expect(again.stderr).toMatch(/CHANGELOG\.md already has a 9\.9\.9 section/);
    expect(readFileSync(join(dir, 'apps/overlay/package.json'), 'utf8')).toBe(before);
  });
  it('refuses to touch anything when one file lacks a single version line', () => {
    const dir = copyTree();
    const broken = join(dir, 'apps/desktop/src-tauri/tauri.conf.json');
    writeFileSync(broken, readFileSync(broken, 'utf8').replace(/^(  "version": .*)$/m, '$1\n$1'));
    const before = readFileSync(join(dir, 'apps/overlay/package.json'), 'utf8');
    const r = run(dir, '9.9.9');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/apps\/desktop\/src-tauri\/tauri\.conf\.json/);
    expect(readFileSync(join(dir, 'apps/overlay/package.json'), 'utf8')).toBe(before);
  });
});
