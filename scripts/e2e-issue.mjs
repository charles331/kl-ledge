#!/usr/bin/env node
// The text of the « E2E rouge sur main » issue the nightly e2e opens or comments on when it fails (.github/workflows/e2e.yml).
// It lists each failed test from the Playwright JSON reports: app, file and line, title, browser. Nothing else from the report
// goes in, so no error message, path or log of the runner can carry a machine name or a personal detail into the issue.
// Usage: JOBS='{"island":{"result":"success"},…}' RUN_URL=… SHA=… node scripts/e2e-issue.mjs <folder of e2e-json-* artifacts>
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TITLE = 'E2E rouge sur main';

/** Each app's name in the issue and where its specs sit, in the order the issue lists them. */
const APPS = {
  island: { label: "L'île", testDir: 'apps/overlay/e2e' },
  desktop: { label: 'Desktop', testDir: 'apps/desktop/e2e' },
  phone: { label: 'Téléphone', testDir: 'apps/mobile/e2e' },
};

/** The tests of a Playwright JSON report that failed on every try (a test that passed on a retry is flaky, not failed). */
export function failures(report) {
  const out = [];
  const walk = (suite, titles) => {
    // A file's own suite is titled with the file: only `describe` titles go before the test's.
    const inner = suite.title && suite.title !== suite.file ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        if (test.status === 'unexpected') out.push({ file: spec.file, line: spec.line, title: [...inner, spec.title].join(' › '), project: test.projectName });
      }
    }
    for (const child of suite.suites ?? []) walk(child, inner);
  };
  for (const suite of report.suites ?? []) walk(suite, []);
  return out;
}

/**
 * The issue's text. `jobs` is the workflow's `needs` (each job's result); `reports` the JSON reports by app. A job that failed
 * without a report (its install or build broke) says so rather than listing nothing.
 */
export function issueBody({ jobs, reports, runUrl, sha }) {
  const lines = [`Le E2E de la nuit a échoué sur main${sha ? ` (commit ${sha.slice(0, 8)})` : ''}.`, '', `Run : ${runUrl}`];
  for (const [app, { label, testDir }] of Object.entries(APPS)) {
    if (jobs[app]?.result !== 'failure') continue;
    const failed = (reports[app] ?? []).flatMap(failures);
    lines.push('', `### ${label}`, '');
    if (failed.length === 0) {
      lines.push('Aucun test en échec dans le rapport Playwright : le job a échoué ailleurs (installation, build). Voir le run.');
      continue;
    }
    const seen = new Set();
    for (const f of failed) {
      const line = `- \`${testDir}/${f.file}:${f.line}\` ${f.title}${f.project ? ` (${f.project})` : ''}`;
      if (!seen.has(line)) { seen.add(line); lines.push(line); }
    }
  }
  return lines.join('\n') + '\n';
}

/** The reports in a folder of downloaded artifacts named e2e-json-<app>[-<shard>], each holding an e2e-results.json. */
export function readReports(folder) {
  const reports = {};
  if (!existsSync(folder)) return reports;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const app = /^e2e-json-(island|desktop|phone)(?:-\d+)?$/.exec(entry.name)?.[1];
    const file = join(folder, entry.name, 'e2e-results.json');
    if (!entry.isDirectory() || !app || !existsSync(file)) continue;
    (reports[app] ??= []).push(JSON.parse(readFileSync(file, 'utf8')));
  }
  return reports;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const { JOBS, RUN_URL, SHA } = process.env;
    if (!JOBS || !RUN_URL) throw new Error('e2e-issue: JOBS and RUN_URL are required');
    process.stdout.write(issueBody({ jobs: JSON.parse(JOBS), reports: readReports(process.argv[2] ?? '.'), runUrl: RUN_URL, sha: SHA }));
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
