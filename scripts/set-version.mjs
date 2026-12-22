#!/usr/bin/env node
// Writes one version into every file the Windows build reads it from: the tray line and the exe's file version
// (tauri.conf.json), the installer name (the same), the two crates and their lock entries, the overlay (the notch's web
// app) and Desktop packages, the daemon's npm package, the relay's and the marketing site's. The notch ships inside Ledge
// Desktop, so they share one version. The site's footer reads the daemon's package at build time; its own package.json is
// stamped too so that no file in the tree still names an older release.
// The internal packages (@ledge/protocol, fleet, ui, seal and @ledge/mobile) stay at 0.1.0 on purpose: each is private,
// is never published, and ships only inside a released artifact that carries the version (the phone app's build.json
// takes the daemon's). Stamping them would change five files per release for no reader. CONTRIBUTING.md says the same.
// It also prepends the version's section to CHANGELOG.md, built from the Conventional Commit subjects since the last final
// tag (scripts/changelog.mjs), and refuses a version CHANGELOG.md already has: the section is read and fixed in the
// `chore: release` pull request, and the release workflow publishes it as the release's notes (ADR 0005).
// Usage: node scripts/set-version.mjs 0.3.0   (or v0.3.0)
// Line endings may be CRLF: the Windows runner checks out with core.autocrlf.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHANGELOG, changelogSection, hasSection, prependSection } from './changelog.mjs';

const raw = process.argv[2] ?? '';
const version = raw.replace(/^v/, '');
// Windows file versions are numeric only: a pre-release suffix would break the exe's version resource.
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`set-version: expected MAJOR.MINOR.PATCH (optionally prefixed by v), got "${raw}"`);
  process.exit(1);
}

// LEDGE_VERSION_ROOT points the script at another tree (the tests stamp a temporary copy).
const root = process.env.LEDGE_VERSION_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), '..');
const JSON_VERSION = /^(  "version": )"[^"]*"/m;
const crate = (name) => new RegExp(`^(\\[package\\]\\r?\\nname = "${name}"\\r?\\nversion = )"[^"]*"`, 'm');
const lock = (name) => new RegExp(`^(name = "${name}"\\r?\\nversion = )"[^"]*"`, 'm');

const TARGETS = [
  { file: 'apps/overlay/package.json', re: JSON_VERSION },
  { file: 'apps/desktop/package.json', re: JSON_VERSION },
  { file: 'apps/desktop/src-tauri/tauri.conf.json', re: JSON_VERSION },
  { file: 'apps/desktop/src-tauri/Cargo.toml', re: crate('ledge-desktop') },
  { file: 'crates/ledge-native/Cargo.toml', re: crate('ledge-native') },
  { file: 'crates/ledge-voice/Cargo.toml', re: crate('ledge-voice') },
  { file: 'Cargo.lock', re: lock('ledge-desktop') },
  { file: 'Cargo.lock', re: lock('ledge-native') },
  { file: 'Cargo.lock', re: lock('ledge-voice') },
  { file: 'packages/ledge/package.json', re: JSON_VERSION },
  { file: 'apps/relay/package.json', re: JSON_VERSION },
  { file: 'apps/site/package.json', re: JSON_VERSION }
];

const count = (text, re) => text.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))?.length ?? 0;

// Pass 1: every target must match exactly once, or nothing is written (a silent no-op would ship the old version again,
// and a half-stamped tree is worse). The texts are read once and threaded through pass 2 (Cargo.lock has two targets).
const texts = new Map();
let failed = false;
for (const { file, re } of TARGETS) {
  if (!texts.has(file)) texts.set(file, readFileSync(join(root, file), 'utf8'));
  const hits = count(texts.get(file), re);
  if (hits !== 1) { console.error(`set-version: ${file}: expected one version to replace for ${re.source.slice(0, 60)}, found ${hits}`); failed = true; }
}
let changelog;
try {
  changelog = readFileSync(join(root, CHANGELOG), 'utf8');
} catch {
  changelog = undefined;
}
if (hasSection(changelog, version)) { console.error(`set-version: ${CHANGELOG} already has a ${version} section`); failed = true; }
if (failed) process.exit(1);

// The commits since the last final release (pre-release tags are skipped: a final release lists everything since the
// previous final one). Outside a git checkout (the tests stamp a copy) the section says there were none.
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
let since;
let subjects = [];
try {
  since = git(['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', '--exclude', 'v*-*']).trim();
} catch {
  since = undefined;
}
try {
  subjects = git(['log', '--no-merges', '--format=%s', since ? `${since}..HEAD` : 'HEAD']).split('\n').filter(Boolean);
} catch {
  console.error(`set-version: no git history under ${root}: the ${version} section of ${CHANGELOG} lists no commit`);
}
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const today = process.env.LEDGE_RELEASE_DATE ?? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

// Pass 2: write.
for (const { file, re } of TARGETS) texts.set(file, texts.get(file).replace(re, `$1"${version}"`));
for (const [file, text] of texts) { writeFileSync(join(root, file), text); console.log(`${file} -> ${version}`); }
writeFileSync(join(root, CHANGELOG), prependSection(changelog, changelogSection(version, today, subjects, since)));
console.log(`${CHANGELOG}: ${version} section from ${subjects.length} commit(s) since ${since ?? 'the start'}; read it before the release commit`);
