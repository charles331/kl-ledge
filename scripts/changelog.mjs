#!/usr/bin/env node
// CHANGELOG.md, the source of every release's notes (ADR 0005; the model is kl-ledge/berth's tools/version/version.mjs).
// `pnpm version:set X.Y.Z` prepends a section built from the Conventional Commit subjects since the last final tag; the
// `chore: release vX.Y.Z` pull request is where a person reads and fixes it. The release workflow reads that section
// back for the GitHub release and the updater's notes:
//   node scripts/changelog.mjs section <x.y.z>   prints the section's body, or exits 1 when CHANGELOG.md has none.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CHANGELOG = 'CHANGELOG.md';

/** What a new CHANGELOG.md starts with: the history before it is on the GitHub releases, not rebuilt here. */
export const HEADER = `# Changelog

Newest first. \`pnpm version:set <x.y.z>\` adds a section from the Conventional Commit subjects since the last final tag; edit it in the \`chore: release\` pull request if a line needs it. The release's notes and Ledge Desktop's « Quoi de neuf » come from this file.

Releases up to 0.80.0: see https://github.com/kl-ledge/ledge/releases.
`;

const GROUPS = [
  ['Features', (type) => type === 'feat'],
  ['Fixes', (type) => type === 'fix'],
  ['Other', () => true]
];

const toLf = (text) => text.replace(/\r\n/g, '\n');
const sameEol = (original, text) => (/\r\n/.test(original) ? text.replace(/\n/g, '\r\n') : text);
const escape = (version) => version.replace(/[.+]/g, (c) => `\\${c}`);

/**
 * A section built from commit subjects, newest first as `git log` gives them. `type(scope): text` becomes `text` under its
 * group; a subject that is not a Conventional Commit goes to Other as is. Release commits (`chore: release v…`, and the
 * older `chore: x.y.z`) are left out.
 */
export function changelogSection(version, date, subjects, since) {
  const buckets = new Map(GROUPS.map(([title]) => [title, []]));
  for (const subject of subjects) {
    if (/^chore: (release v)?\d+\.\d+\.\d+/.test(subject)) continue;
    const m = /^([a-z]+)(?:\([^)]*\))?(!)?: (.+)$/.exec(subject);
    const type = m?.[1] ?? '';
    const text = m ? (m[2] ? `**breaking:** ${m[3]}` : m[3]) : subject;
    const [title] = GROUPS.find(([, match]) => match(type));
    buckets.get(title).push(text);
  }
  let section = `## ${version} - ${date}\n`;
  const filled = [...buckets].filter(([, items]) => items.length);
  if (!filled.length) section += `\nNo commits since ${since ?? 'the start'}.\n`;
  for (const [title, items] of filled) section += `\n### ${title}\n\n${items.map((t) => `- ${t}`).join('\n')}\n`;
  return section;
}

/** Inserts `section` above the first `## ` heading, or after the intro. Keeps the file's line endings. */
export function prependSection(changelog, section) {
  const original = changelog ?? HEADER;
  const text = toLf(original);
  const at = text.search(/^## /m);
  const out = at === -1 ? `${text.replace(/\n*$/, '\n\n')}${section}` : `${text.slice(0, at)}${section}\n${text.slice(at)}`;
  return sameEol(original, out);
}

/** Whether the changelog already has a section for `version`. */
export function hasSection(changelog, version) {
  return new RegExp(`^## ${escape(version)}( |$)`, 'm').test(toLf(changelog ?? ''));
}

/** The body of `version`'s section, without its heading and trimmed; `null` when there is none or it is empty. */
export function sectionBody(changelog, version) {
  const text = toLf(changelog ?? '');
  const head = new RegExp(`^## ${escape(version)}( .*)?$`, 'm').exec(text);
  if (!head) return null;
  const rest = text.slice(head.index + head[0].length);
  const next = rest.search(/^## /m);
  const body = (next === -1 ? rest : rest.slice(0, next)).trim();
  return body || null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, raw] = process.argv.slice(2);
  // A pre-release (v1.2.3-rc.1) ships the section of its base version: the repository stays at 1.2.3 (ADR 0005).
  const version = (raw ?? '').replace(/^v/, '').replace(/-.*$/, '');
  if (command !== 'section' || !/^\d+\.\d+\.\d+$/.test(version)) {
    console.error('usage: node scripts/changelog.mjs section <x.y.z>');
    process.exit(2);
  }
  const root = process.env.LEDGE_VERSION_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let text;
  try {
    text = readFileSync(join(root, CHANGELOG), 'utf8');
  } catch {
    console.error(`changelog: no ${CHANGELOG}`);
    process.exit(1);
  }
  const body = sectionBody(text, version);
  if (!body) {
    console.error(`changelog: ${CHANGELOG} has no ${version} section: run pnpm version:set ${version} in the chore: release pull request`);
    process.exit(1);
  }
  process.stdout.write(`${body}\n`);
}
