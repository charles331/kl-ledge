import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const workflow = () => readFileSync(resolve(__dirname, '..', '.github/workflows/release.yml'), 'utf8');

/** The `run:` block of the step named `name`, its lines unindented. */
const step = (name: string): string => {
  const m = workflow().match(new RegExp(`- name: ${name}\\n(?:\\s+(?:if|shell|env):.*\\n)*\\s+run: \\|\\n([\\s\\S]*?)(?=\\n\\s+- (?:name|uses):|\\n\\n  \\S|$)`));
  expect(m, name).toBeTruthy();
  return m![1]!.split('\n').map(l => l.trim()).join('\n');
};

// v0.81.0 published nothing: two commands only a tag runs failed. The dry run now runs them too; these keep the two traps out.
describe('the release publish steps', () => {
  it('give npm publish a path npm reads as a file: `dir/x.tgz` is GitHub shorthand for owner/repo', () => {
    for (const name of ['Publish the daemon', 'Publish the relay']) {
      const run = step(name);
      const tgz = run.match(/^tgz="([^"]+)"$/m)?.[1];
      expect(tgz, name).toMatch(/^\.\/npm-packages\//);
      const publishes = run.split('\n').filter(l => l.includes('npm publish'));
      expect(publishes.length, name).toBe(2);
      for (const l of publishes) expect(l, name).toMatch(/npm publish "\$tgz" /);
    }
  });

  it('run npm publish with --dry-run when the workflow does not publish, and with provenance only when it does', () => {
    for (const name of ['Publish the daemon', 'Publish the relay']) {
      const run = step(name);
      expect(run).toMatch(/if \[ "\$PUBLISH" != "true" \]; then npm publish "\$tgz" [^\n]*--dry-run; exit 0; fi/);
      expect(run.split('\n').filter(l => l.includes('--provenance')).every(l => !l.includes('--dry-run'))).toBe(true);
    }
  });

  it('ask npm first whether the version is out, in the dry run too: npm refuses --dry-run over a published version', () => {
    for (const [name, pkg] of [['Publish the daemon', '@paradow/ledge'], ['Publish the relay', '@paradow/ledge-relay']] as const) {
      const lines = step(name).split('\n');
      const view = lines.findIndex(l => l === `if npm view "${pkg}@$NPM_VERSION" version >/dev/null 2>&1; then`);
      const dry = lines.findIndex(l => l.startsWith('if [ "$PUBLISH" != "true" ]; then npm publish'));
      const real = lines.findIndex(l => l.includes('--provenance'));
      expect(view, name).toBeGreaterThanOrEqual(0);
      expect(view, name).toBeLessThan(dry);
      expect(dry, name).toBeLessThan(real);
      const skipped = lines.slice(view + 1, dry);
      expect(skipped.join('\n'), name).toContain(`echo "${pkg}@$NPM_VERSION already published (dry run: skipped)"`);
      expect(skipped, name).toContain('exit 0');
    }
  });

  it('keep the gh release flags an array: an `if` assigned bare unrolls one flag into a string, splatted char by char', () => {
    const run = step('Publish');
    expect(run).toMatch(/^\$kind = @\(if \(\$prerelease\) \{ '--prerelease'; '--latest=false' \} else \{ '--latest' \}\)$/m);
    // No PowerShell variable takes a bare `if` anywhere in the step.
    expect(run).not.toMatch(/^\$\w+ = if \(/m);
    expect(run).toContain("if ($env:PUBLISH -ne 'true')");
  });

  it('let the npm and release jobs run in the dry run, and never the production push', () => {
    const jobs = workflow().split(/\n  (?=[\w-]+:\n)/);
    const job = (name: string) => jobs.find(j => j.startsWith(`${name}:`)) ?? '';
    expect(job('npm')).not.toMatch(/^\s{4}if:/m);
    expect(job('github-release')).not.toMatch(/^\s{4}if:/m);
    expect(job('production')).toMatch(/^\s{4}if: github\.event_name == 'push'/m);
  });
});
