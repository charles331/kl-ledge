import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script without types
import { affected, folders, workspace } from '../scripts/e2e-changes.mjs';
// @ts-expect-error plain ESM script without types
import { failures, issueBody, readReports, TITLE } from '../scripts/e2e-issue.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const ws = workspace(root);
const touched = (...files: string[]) => affected(files, ws);

describe('e2e-changes', () => {
  it('follows each app to the workspace packages it depends on, directly or not', () => {
    expect(folders(ws, 'apps/overlay')).toEqual(['apps/overlay', 'packages/fleet', 'packages/protocol', 'packages/ui']);
    expect(folders(ws, 'apps/desktop')).toEqual(['apps/desktop', 'packages/fleet', 'packages/protocol', 'packages/ui']);
    // The phone reaches the fleet through the UI package.
    expect(folders(ws, 'apps/mobile')).toEqual(['apps/mobile', 'packages/fleet', 'packages/protocol', 'packages/seal', 'packages/ui']);
  });

  it("runs only the apps a change can reach", () => {
    expect(touched('apps/desktop/src/App.tsx')).toEqual({ island: false, desktop: true, phone: false });
    expect(touched('apps/mobile/src/copy.ts')).toEqual({ island: false, desktop: false, phone: true });
    expect(touched('apps/overlay/src/main.tsx')).toEqual({ island: true, desktop: false, phone: false });
    expect(touched('packages/seal/src/box.ts')).toEqual({ island: false, desktop: false, phone: true });
    expect(touched('apps/relay/src/server.ts')).toEqual({ island: false, desktop: false, phone: true });
    // The phone's fake PC signs and checks with the daemon's mobile code (review-qa).
    expect(touched('packages/ledge/src/mobile/webauthn.ts')).toEqual({ island: false, desktop: false, phone: true });
    expect(touched('packages/ui/src/bots/useBotMotion.ts')).toEqual({ island: true, desktop: true, phone: true });
    expect(touched('docs/mockups/pasted-text/words.ts')).toEqual({ island: false, desktop: true, phone: true });
  });

  it('runs every app for the files every run depends on, and none for the rest', () => {
    expect(touched('pnpm-lock.yaml')).toEqual({ island: true, desktop: true, phone: true });
    expect(touched('.github/workflows/e2e.yml')).toEqual({ island: true, desktop: true, phone: true });
    expect(touched('README.md', 'packages/ledge/src/daemon/server.ts', 'apps/site/src/pages/index.astro', 'docs/mockups/x.html'))
      .toEqual({ island: false, desktop: false, phone: false });
  });
});

// The shape of Playwright's JSON report (a file's suite titled with the file, `describe` suites inside), as a real run writes it.
const report = {
  suites: [{
    title: 'tablet.spec.ts', file: 'tablet.spec.ts', line: 0, column: 0,
    specs: [
      { title: 'on an iPad', file: 'tablet.spec.ts', line: 21, tests: [
        { projectName: 'chromium', status: 'expected' },
        { projectName: 'webkit', status: 'unexpected' },
      ] },
      { title: 'upright', file: 'tablet.spec.ts', line: 78, tests: [{ projectName: 'webkit', status: 'flaky' }] },
    ],
    suites: [{ title: 'lot 10', file: 'tablet.spec.ts', line: 90, specs: [
      { title: 'the palette', file: 'tablet.spec.ts', line: 133, tests: [{ projectName: '', status: 'unexpected' }, { projectName: 'x', status: 'skipped' }] },
    ] }],
  }],
};
const jobs = { island: { result: 'success' }, desktop: { result: 'skipped' }, phone: { result: 'failure' } };

describe('e2e-issue', () => {
  it('keeps the tests that failed on every try, with their describe titles', () => {
    expect(failures(report)).toEqual([
      { file: 'tablet.spec.ts', line: 21, title: 'on an iPad', project: 'webkit' },
      { file: 'tablet.spec.ts', line: 133, title: 'lot 10 › the palette', project: '' },
    ]);
  });

  it('lists the failed tests of the failed jobs only, under the issue title', () => {
    expect(TITLE).toBe('E2E rouge sur main');
    // The workflow finds the open issue by that title.
    expect(readFileSync(join(root, '.github/workflows/e2e.yml'), 'utf8')).toContain(`TITLE: ${TITLE}\n`);
    const body = issueBody({ jobs, reports: { phone: [report], island: [report] }, runUrl: 'https://github.com/o/r/actions/runs/7', sha: '0123456789abcdef' });
    expect(body).toBe([
      'Le E2E de la nuit a échoué sur main (commit 01234567).',
      '',
      'Run : https://github.com/o/r/actions/runs/7',
      '',
      '### Téléphone',
      '',
      '- `apps/mobile/e2e/tablet.spec.ts:21` on an iPad (webkit)',
      '- `apps/mobile/e2e/tablet.spec.ts:133` lot 10 › the palette',
      '',
    ].join('\n'));
  });

  it('says a failed job with no failed test broke elsewhere, and lists a test seen in two shards once', () => {
    const body = issueBody({ jobs: { desktop: { result: 'failure' }, phone: { result: 'failure' } }, reports: { phone: [report, report] }, runUrl: 'u' });
    expect(body).toContain('### Desktop\n\nAucun test en échec dans le rapport Playwright');
    expect(body.match(/tablet\.spec\.ts:21/g)).toHaveLength(1);
  });

  const dirs: string[] = [];
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

  it('reads the reports from the downloaded artifacts, by app and shard', () => {
    const d = mkdtempSync(join(tmpdir(), 'e2e-issue-'));
    dirs.push(d);
    for (const name of ['e2e-json-desktop-1', 'e2e-json-desktop-3', 'e2e-json-phone', 'e2e-desktop-2', 'e2e-json-other']) {
      mkdirSync(join(d, name));
      writeFileSync(join(d, name, 'e2e-results.json'), JSON.stringify(report));
    }
    const reports = readReports(d);
    expect(Object.keys(reports).sort()).toEqual(['desktop', 'phone']);
    expect(reports.desktop).toHaveLength(2);
    expect(readReports(join(d, 'missing'))).toEqual({});
  });
});
