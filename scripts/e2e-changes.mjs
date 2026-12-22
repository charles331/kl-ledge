#!/usr/bin/env node
// Which web apps' e2e a change touches (.github/workflows/e2e.yml): the island, Desktop, the phone.
// An app is touched by its own folder, by every workspace package it depends on, directly or through another one (read from
// the package.json files, so a new dependency is followed without editing a list), by what its e2e harness takes from
// elsewhere, and by the files every run depends on.
// Usage: git diff --name-only A...B | node scripts/e2e-changes.mjs   (prints island=…, desktop=…, phone=… for $GITHUB_OUTPUT)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Each app's folder, and what its e2e imports or starts from outside its own dependencies. */
export const APPS = {
  island: { dir: 'apps/overlay', extra: [] },
  // The pasted-text spec takes its samples from the mockup's words.
  desktop: { dir: 'apps/desktop', extra: ['docs/mockups/pasted-text/'] },
  // The phone's harness starts the real relay and types its test relay from the daemon's tests; its fake PC (test/fakePc.ts)
  // checks the device and the forge with the daemon's own mobile code. That code's own imports (the adapters, through
  // project.ts) are left to the night.
  phone: { dir: 'apps/mobile', extra: ['apps/relay/', 'packages/ledge/src/mobile/', 'packages/ledge/test/mobile-relay-harness.ts', 'docs/mockups/pasted-text/'] },
};

/** Files every run installs or reads, and this workflow with its scripts. */
export const SHARED = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'scripts/e2e-port.ts', 'scripts/e2e-changes.mjs',
  'scripts/e2e-issue.mjs', '.github/workflows/e2e.yml'];

/** The workspace's packages by name: folder and the workspace packages it depends on. */
export function workspace(root) {
  const byName = new Map();
  for (const parent of ['packages', 'apps']) {
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      const file = join(root, parent, entry.name, 'package.json');
      if (!entry.isDirectory() || !existsSync(file)) continue;
      const pkg = JSON.parse(readFileSync(file, 'utf8'));
      const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies });
      byName.set(pkg.name, { dir: `${parent}/${entry.name}`, deps });
    }
  }
  return byName;
}

/** The folders an app's e2e depends on: its own, and those of its workspace dependencies, followed through. */
export function folders(byName, dir) {
  const start = [...byName.values()].find(p => p.dir === dir);
  if (!start) throw new Error(`e2e-changes: no workspace package in ${dir}`);
  const seen = new Set([dir]);
  const todo = [...start.deps];
  while (todo.length > 0) {
    const dep = byName.get(todo.pop());
    if (!dep || seen.has(dep.dir)) continue;
    seen.add(dep.dir);
    todo.push(...dep.deps);
  }
  return [...seen].sort();
}

/** For each app, whether one of the changed files can change what its e2e sees. */
export function affected(files, byName) {
  const out = {};
  for (const [app, { dir, extra }] of Object.entries(APPS)) {
    const prefixes = [...folders(byName, dir).map(f => `${f}/`), ...extra];
    out[app] = files.some(f => SHARED.includes(f) || prefixes.some(p => (p.endsWith('/') ? f.startsWith(p) : f === p)));
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const files = readFileSync(0, 'utf8').split('\n').map(l => l.trim()).filter(Boolean);
    const root = fileURLToPath(new URL('..', import.meta.url));
    for (const [app, on] of Object.entries(affected(files, workspace(root)))) process.stdout.write(`${app}=${on}\n`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
