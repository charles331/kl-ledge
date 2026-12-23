// What Ledge Desktop's Windows installer carries so that a PC with nothing installed runs Ledge without WSL: a pinned
// Node, this commit's Ledge daemon and CLI with their production dependencies, and PortableGit for Claude Code's Git Bash.
// A download whose SHA-256 differs stops the build. The hashes are the publishers' own: nodejs.org's SHASUMS256.txt and
// the digest GitHub gives for the Git for Windows release asset, read on 2026-12-22.
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export const NODE = {
  version: '24.24.0',
  url: 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip',
  sha256: '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
};

export const PORTABLE_GIT = {
  version: '2.56.1.windows.2',
  url: 'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/PortableGit-2.56.1.2-64-bit.7z.exe',
  sha256: '61c3b2828a05e801c8b0f70abfd6df3d8af8c25dfd117d96aadb28f6f326f391',
};

/** The modules the npm package leaves out (they are dev dependencies there) and only the Windows runtime ships: the
 *  ConPTY panes need them (packages/ledge/src/panes/conpty.ts). */
export const WINDOWS_MODULES = ['node-pty', '@xterm/headless', '@xterm/addon-serialize'];

/**
 * The runtime folder as the installer carries it and Ledge Desktop copies it (crates/ledge-native/src/runtime.rs):
 * `core` (node.exe and Ledge, copied per build) and `git` (PortableGit, copied per Git version), each with its stamp.
 */
export function layout(out) {
  const core = join(out, 'core');
  const git = join(out, 'git');
  return {
    core,
    node: join(core, 'node.exe'),
    ledge: join(core, 'ledge'),
    cli: join(core, 'ledge', 'dist', 'cli', 'index.js'),
    build: join(core, 'BUILD'),
    git,
    bash: join(git, 'bin', 'bash.exe'),
    gitCmd: join(git, 'cmd'),
    gitVersion: join(git, 'VERSION'),
  };
}

/**
 * The Ledge package as the runtime installs it: no scripts and no dev dependencies (`@ledge/protocol` and `@ledge/seal`
 * are bundled into dist), plus the Windows modules at the versions the package tests with.
 */
export function shippedPackage(pkg) {
  const { devDependencies = {}, scripts: _scripts, ...shipped } = pkg;
  const windows = {};
  for (const name of WINDOWS_MODULES) {
    if (!devDependencies[name]) throw new Error(`packages/ledge has no dev dependency ${name}: the runtime cannot pin it`);
    windows[name] = devDependencies[name];
  }
  return { ...shipped, dependencies: { ...shipped.dependencies, ...windows } };
}

/** The committed lockfile, given this build's version (a pre-release rewrites it): `npm ci` then installs exactly what
 *  the lockfile names. */
export function lockFor(lock, version) {
  return { ...lock, version, packages: { ...lock.packages, '': { ...lock.packages[''], version } } };
}

/**
 * The build's stamp, which names its copy on the PC: the version, then the commit and the CI run when known, so two
 * dry runs of one version are two builds and Desktop moves the daemon from one to the other. Only `[0-9A-Za-z.+-]`.
 */
export function buildStamp(version, commit, run) {
  const parts = [version];
  if (commit) parts.push(`g${commit.slice(0, 12)}`);
  if (run) parts.push(`r${run}`);
  return parts.join('+').replace(/[^0-9A-Za-z.+-]/g, '-');
}

/** Throws `checksum mismatch for <what>` unless `buf`'s SHA-256 is `expected`. */
export function verifySha256(buf, expected, what) {
  const got = createHash('sha256').update(buf).digest('hex');
  if (got !== expected) throw new Error(`checksum mismatch for ${what}: expected ${expected}, got ${got}`);
}
