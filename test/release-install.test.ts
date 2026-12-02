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

  it('says that the daemon update from Ledge Desktop does not run ledge setup', () => {
    expect(installBlock()).toContain('does not run `ledge setup`: run it in WSL afterwards');
  });
});
