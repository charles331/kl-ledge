import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8');

// The install block appended to every GitHub release is the PowerShell here-string assigned to $install.
const installBlock = () => {
  const block = read('.github/workflows/release.yml').match(/\$install = @'\n([\s\S]*?)\n\s*'@/)?.[1];
  expect(block).toBeDefined();
  return block!;
};

// A daemon installed by npm alone does not run: `ledge setup` writes its Node into the systemd unit, the hooks and ~/.ledge.
describe('the release install block', () => {
  it('installs the daemon of the release, then runs ledge setup', () => {
    const step1 = installBlock().split('\n').find((line) => line.trim().startsWith('1. '));
    expect(step1).toContain('`npm i -g @paradow/ledge@__VERSION__ && ledge setup`');
  });

  it('names the lowest Node the daemon package accepts', () => {
    const engine = JSON.parse(read('packages/ledge/package.json')).engines.node as string;
    const lowest = engine.match(/^>=(\d+(?:\.\d+)*)$/)?.[1];
    expect(lowest).toBeDefined();
    const step1 = installBlock().split('\n').find((line) => line.trim().startsWith('1. '));
    expect(step1).toContain(`Node ${lowest}+`);
    // The install guides say the same.
    expect(read('README.md')).toContain(`Use the \`npm\` of the Node ${lowest}+ that will run the daemon`);
    expect(read('docs/guides/multi-machine.md')).toContain(`Installer Node ${lowest}+`);
  });

  // The daemon update runs the new version's setup (packages/ledge/src/update/run-update.ts), but an update is run by the
  // daemon being updated: one older than the first release with that updater installs without setup.
  it('says from which daemon Ledge Desktop\'s update does both, and what to do from an older one', () => {
    expect(installBlock()).toContain("Ledge Desktop's daemon update (Settings > About) does both when the daemon it updates is 0.71.0 or newer; from an older daemon, run `ledge setup` in WSL afterwards.");
  });
});
