import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// node-pty has no Linux prebuild and loads a native module: on Linux and WSL no ledge process (a hook least of all) may
// load it, nor the xterm bundle. tsup keeps a dynamic import of an external dynamic, a static one goes to the top.
const src = fileURLToPath(new URL('../src/', import.meta.url));
const PANES = ['node-pty', '@xterm/headless', '@xterm/addon-serialize'];
const files = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []; });

describe('the ConPTY packages are loaded only when a pane starts', () => {
  it('no source file imports node-pty or @xterm/headless statically (import type and import() only)', () => {
    const offenders = files(src).filter(f => /^\s*import\s+(?!type\b)[^;]*from\s+['"](node-pty|@xterm\/headless|@xterm\/addon-serialize)['"]/m.test(readFileSync(f, 'utf8')));
    expect(offenders.map(f => f.slice(src.length).split(sep).join('/'))).toEqual([]);
  });
  // Decided 2026-12-22: the Windows installer carries them, the npm package does not (an `npm i -g` on Linux would try to
  // build node-pty, which has no Linux prebuild). The tests have them as dev dependencies.
  it('they are dev dependencies only: nothing an npm install of @paradow/ledge would fetch', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as Record<string, unknown>;
    for (const name of PANES) {
      for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) expect((pkg[field] as Record<string, string> | undefined)?.[name], `${field} ${name}`).toBeUndefined();
      expect(pkg.bundleDependencies ?? pkg.bundledDependencies).toBeUndefined();
      expect((pkg.devDependencies as Record<string, string>)[name]).toBeDefined();
    }
  });
  it('the npm package, as the release packs it (`npm pack`), carries none of them', () => {
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: process.platform === 'win32' });
    const [packed] = JSON.parse(out) as Array<{ name: string; files: Array<{ path: string }>; bundled: string[] }>;
    expect(packed!.name).toBe('@paradow/ledge');
    expect(packed!.bundled).toEqual([]);
    expect(packed!.files.filter(f => /node_modules|node-pty|xterm|\.node$/.test(f.path))).toEqual([]);
  }, 60_000);
  it('the bundle leaves them external (tsup bundles optional dependencies otherwise, and node-pty needs its .node file)', () => {
    const config = readFileSync(new URL('../tsup.config.ts', import.meta.url), 'utf8');
    expect(config).toMatch(/external:\s*\[[^\]]*'node-pty'[^\]]*\]/);
    expect(config).toMatch(/external:\s*\[[^\]]*'@xterm\/headless'[^\]]*\]/);
    expect(config).toMatch(/external:\s*\[[^\]]*'@xterm\/addon-serialize'[^\]]*\]/);
  });
});
