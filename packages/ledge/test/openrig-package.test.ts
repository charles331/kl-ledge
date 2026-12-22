import { afterEach, beforeEach, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createOpenRigPackage, isNewer, OPENRIG_PACKAGE, type OpenRigInstall } from '../src/daemon/openrigPackage.js';
import type { Exec, ExecResult } from '../src/daemon/openrigService.js';
import { linuxOnlySuite } from './platform.js';

// #164: OpenRig's npm package, in a temporary prefix, with a fake Exec: no npm, no network, never the real install.

type Call = { file: string; args: string[]; env: NodeJS.ProcessEnv };
const ok = (stdout = ''): ExecResult => ({ code: 0, stdout, stderr: '' });
const bad = (stderr: string, code: number | null = 1): ExecResult => ({ code, stdout: '', stderr });

let root: string, prefix: string, scopeDir: string, packageDir: string, dir: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'ledge-openrig-package-')));
  prefix = join(root, 'node'); scopeDir = join(prefix, 'lib', 'node_modules', '@openrig'); packageDir = join(scopeDir, 'cli'); dir = join(root, 'update');
  await writePackage(packageDir, '0.8.1');
  await mkdir(join(prefix, 'bin'), { recursive: true });
  await symlink('../lib/node_modules/@openrig/cli/dist/bin-wrapper.js', join(prefix, 'bin', 'rig'));
  for (const f of ['node', 'npm']) await writeFile(join(prefix, 'bin', f), '', { mode: 0o755 });
});
afterEach(async () => {
  for (const d of [scopeDir, join(prefix, 'bin')]) await chmod(d, 0o755).catch(() => undefined);
  await rm(root, { recursive: true, force: true });
});

/** A package as npm leaves it: an executable script, a dependency and a relative link in `.bin`. */
async function writePackage(at: string, version: string): Promise<void> {
  await mkdir(join(at, 'dist'), { recursive: true });
  await mkdir(join(at, 'node_modules', '.bin'), { recursive: true });
  await mkdir(join(at, 'node_modules', 'yaml'), { recursive: true });
  await writeFile(join(at, 'package.json'), JSON.stringify({ name: OPENRIG_PACKAGE, version, bin: { rig: 'dist/bin-wrapper.js' } }));
  await writeFile(join(at, 'dist', 'bin-wrapper.js'), `// ${version}\n`, { mode: 0o755 });
  await writeFile(join(at, 'node_modules', 'yaml', 'cli.js'), `// yaml of ${version}\n`, { mode: 0o644 });
  await symlink('../yaml/cli.js', join(at, 'node_modules', '.bin', 'yaml'));
}

/** Every entry under `at`: its path, mode, and content or link target. */
async function tree(at: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  for (const name of (await readdir(join(at, rel))).sort()) {
    const p = join(rel, name), s = await lstat(join(at, p)), mode = (s.mode & 0o777).toString(8);
    if (s.isSymbolicLink()) out.push(`${p} -> ${await readlink(join(at, p))}`);
    else if (s.isDirectory()) out.push(`${p}/ ${mode}`, ...await tree(at, p));
    else out.push(`${p} ${mode} ${await readFile(join(at, p), 'utf8')}`);
  }
  return out;
}

function make(answer: (c: Call) => ExecResult | Promise<ExecResult> = () => ok(), env: NodeJS.ProcessEnv = {}, platform: NodeJS.Platform = 'linux', rigDir?: string | null) {
  const calls: Call[] = [];
  const exec: Exec = async (file, args, o) => { const c = { file, args, env: o.env }; calls.push(c); return answer(c); };
  const pkg = createOpenRigPackage({ env: async () => ({ HOME: root, PATH: '/usr/bin', ...env }), findRig: () => (rigDir === undefined ? join(prefix, 'bin') : rigDir), exec, platform });
  return { pkg, calls };
}
const here = (): OpenRigInstall => ({ version: '0.8.1', packageDir, prefix, node: join(prefix, 'bin', 'node'), npm: join(prefix, 'bin', 'npm') });
/** An npm that installs `version` where `--prefix` says, then the trial that prints `says`. */
const goodPrepare = (version: string, says = version) => async (c: Call): Promise<ExecResult> => {
  if (c.args[0] === 'install') { await writePackage(join(c.args[c.args.indexOf('--prefix') + 1]!, 'node_modules', '@openrig', 'cli'), version); return ok(); }
  return ok(`${says}\n`);
};

it('offers a strictly newer release, never a pre-release nor an unknown one', () => {
  expect(isNewer('0.8.3', '0.8.1')).toBe(true);
  expect(isNewer('0.8.1', '0.8.3')).toBe(false);
  expect(isNewer('0.8.1', '0.8.1')).toBe(false);
  expect(isNewer('0.9.0-rc.1', '0.8.3')).toBe(false);
  expect(isNewer(null, '0.8.1')).toBe(false);
  expect(isNewer('0.10.0', '0.9.0')).toBe(true);
  expect(isNewer('0.8.3', '0.8.3-rc.1')).toBe(true);
  expect(isNewer('0.8.3', 'unknown')).toBe(false);
});

linuxOnlySuite('linux-flow')('OpenRig\'s package', () => {
  it('is found by the real path of rig, with its version, its prefix and the npm beside that prefix\'s node', async () => {
    expect(await make().pkg.locate()).toEqual(here());
    // A link of the person's own to that rig, as fnm's per-shell folders are.
    await mkdir(join(root, 'shell')); await symlink(join(prefix, 'bin', 'rig'), join(root, 'shell', 'rig'));
    expect(await make(undefined, {}, 'linux', join(root, 'shell')).pkg.locate()).toEqual(here());
  });

  it('uses the first node and npm of the PATH when the prefix has none (npm\'s own prefix setting)', async () => {
    await mkdir(join(root, 'other')); for (const f of ['node', 'npm']) { await rm(join(prefix, 'bin', f)); await writeFile(join(root, 'other', f), '', { mode: 0o755 }); }
    expect(await make(undefined, { PATH: join(root, 'other') }).pkg.locate()).toEqual({ ...here(), node: join(root, 'other', 'node'), npm: join(root, 'other', 'npm') });
  });

  it('is refused when npm did not install it, with its version and the command to run', async () => {
    const checkout = join(root, 'src', 'packages', 'cli'); await writePackage(checkout, '0.9.0');
    await rm(join(prefix, 'bin', 'rig')); await symlink(join(checkout, 'dist', 'bin-wrapper.js'), join(prefix, 'bin', 'rig'));
    expect(await make().pkg.locate()).toEqual({ refused: 'not_npm', version: '0.9.0', command: 'npm i -g @openrig/cli@latest' });
    // pnpm's rig is a script of its own: the version is asked to it, the command is pnpm's.
    const pnpm = join(root, '.local', 'share', 'pnpm'); await mkdir(pnpm, { recursive: true }); await writeFile(join(pnpm, 'rig'), '', { mode: 0o755 });
    expect(await make(() => ok('0.8.1\n'), {}, 'linux', pnpm).pkg.locate()).toEqual({ refused: 'not_npm', version: '0.8.1', command: 'pnpm add -g @openrig/cli@latest' });
  });

  it.skipIf(process.getuid?.() === 0)('is refused when npm\'s folder cannot be written', async () => {
    await chmod(scopeDir, 0o555);
    const r = await make().pkg.locate();
    expect(r).toMatchObject({ refused: 'not_writable', version: '0.8.1' });
    expect((r as { command: string }).command).toBe(`sudo env PATH=${join(prefix, 'bin')}:"$PATH" ${join(prefix, 'bin', 'npm')} i -g --prefix ${prefix} @openrig/cli@latest`);
    await chmod(scopeDir, 0o755); await chmod(join(prefix, 'bin'), 0o555);
    expect(await make().pkg.locate()).toMatchObject({ refused: 'not_writable' });
  });

  it('is not installed without rig, and Windows is refused', async () => {
    expect(await make(undefined, {}, 'linux', null).pkg.locate()).toEqual({ refused: 'not_installed' });
    expect(await make(undefined, {}, 'win32').pkg.locate()).toEqual({ refused: 'windows' });
  });

  it('asks npm for the latest version through the proxy, with an empty cache of its own that is removed', async () => {
    let cache = '';
    const { pkg, calls } = make(c => { cache = c.args[c.args.indexOf('--cache') + 1]!; expect(existsSync(cache)).toBe(true); return ok('0.8.3\n'); }, { https_proxy: 'http://proxy.corp:3128', TMUX: '/tmp/x' });
    expect(await pkg.latest(here())).toBe('0.8.3');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.file).toBe(here().npm);
    expect(calls[0]!.args.slice(0, 3)).toEqual(['view', '@openrig/cli@latest', 'version']);
    expect(calls[0]!.env.https_proxy).toBe('http://proxy.corp:3128');
    expect(calls[0]!.env.PATH!.split(':')[0]).toBe(dirname(here().node));
    expect(calls[0]!.env).not.toHaveProperty('TMUX');
    expect(existsSync(cache)).toBe(false);
  });

  it('knows no latest version when npm fails, times out, cannot start or says something else', async () => {
    for (const r of [bad('npm error code ENOTFOUND'), { code: 1, stdout: '0.8.3\n', stderr: '' }, bad('spawn ENOENT', null), ok(''), ok('<html>blocked</html>')]) expect(await make(() => r).pkg.latest(here())).toBeNull();
  });

  it('prepares: installs aside, tries it with the install\'s node, keeps a copy of the current package', async () => {
    const { pkg, calls } = make(goodPrepare('0.8.3'));
    expect(await pkg.prepare(here(), '0.8.3', dir)).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({ file: here().npm, args: ['install', '--prefix', join(dir, 'next'), '--no-audit', '--no-fund', '@openrig/cli@0.8.3'] });
    expect(calls[1]).toMatchObject({ file: here().node, args: [join(dir, 'next', 'node_modules', '@openrig', 'cli', 'dist', 'bin-wrapper.js'), '--version'] });
    expect(await tree(join(dir, 'previous'))).toEqual(await tree(packageDir));
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    // The trial's folder is not needed any more: npm's cache has what the install uses.
    expect(await readdir(dir)).toEqual(['previous']);
  });

  it('fails to prepare with npm\'s line, without the proxy\'s address, and leaves the package alone', async () => {
    const before = await tree(packageDir);
    const env = { https_proxy: 'http://me:s3cret@proxy.corp:3128' };
    const said = async (stderr: string) => { const r = await make(() => bad(stderr), env).pkg.prepare(here(), '0.8.3', dir); expect(r.ok).toBe(false); return (r as { detail: string }).detail; };
    const reached = await said(['npm error code ECONNREFUSED', 'npm error syscall connect', 'npm error errno ECONNREFUSED',
      'npm error network request to https://registry.npmjs.org/x failed via http://me:s3cret@proxy.corp:3128/, reason: connect ECONNREFUSED 10.1.2.3:3128',
      'npm error network This is a problem related to network connectivity.', 'npm error A complete log of this run can be found in: /h/.npm/_logs/x.log'].join('\n'));
    expect(reached).toContain('reason: connect ECONNREFUSED');
    expect(reached).not.toMatch(/proxy\.corp|3128|10\.1\.2\.3|s3cret/);
    expect(await said('npm error code ENOTFOUND\nnpm error network getaddrinfo ENOTFOUND proxy.corp')).toBe('network getaddrinfo ENOTFOUND <https_proxy>');
    expect(await said('npm error code ETARGET\nnpm error notarget No matching version found for @openrig/cli@0.8.3.\nnpm error notarget In most cases')).toBe('notarget No matching version found for @openrig/cli@0.8.3.');
    // OpenRig's own check of Node, printed in a box by its postinstall.
    expect(await said('npm error code 1\nnpm error path /x\nnpm error command failed\nnpm error command sh -c node scripts/check-abi.mjs\nnpm error   ╔═══╗\nnpm error   ║  Node 22.14.0 or newer is required in the Node 22 line.   ║\nnpm error   ╚═══╝')).toBe('Node 22.14.0 or newer is required in the Node 22 line.');
    expect(await tree(packageDir)).toEqual(before);
    expect(existsSync(join(dir, 'next'))).toBe(false);
  });

  it('fails to prepare when the trial says another version or does not run, keeping the former copy', async () => {
    await writePackage(join(dir, 'previous'), '0.8.0');
    expect(await make(goodPrepare('0.8.3', '0.8.2')).pkg.prepare(here(), '0.8.3', dir)).toMatchObject({ ok: false, detail: '@openrig/cli@0.8.3 runs as 0.8.2' });
    const crash = make(c => (c.args[0] === 'install' ? ok() : bad('file:///x.js:1\nSyntaxError: nope\n    at x\nNode.js v22.0.0')));
    expect(await crash.pkg.prepare(here(), '0.8.3', dir)).toMatchObject({ ok: false, detail: 'SyntaxError: nope' });
    expect(await readFile(join(dir, 'previous', 'package.json'), 'utf8')).toContain('0.8.0');
  });

  it('never gives npm a version that is not one', async () => {
    const { pkg, calls } = make();
    expect((await pkg.prepare(here(), 'file:/tmp/evil', dir)).ok).toBe(false);
    expect((await pkg.install(here(), '--foo', 's')).ok).toBe(false);
    expect(calls).toEqual([]);
  });

  /** The user's systemd answers: its private socket is there. */
  const withSystemd = async () => { await mkdir(join(root, 'run', 'systemd'), { recursive: true }); await writeFile(join(root, 'run', 'systemd', 'private'), ''); return { XDG_RUNTIME_DIR: join(root, 'run') }; };
  const npmArgs = () => ['i', '-g', '--prefer-offline', '--no-audit', '--no-fund', '--prefix', prefix, '@openrig/cli@0.8.3'];
  const installs = async () => { await rm(packageDir, { recursive: true }); await writePackage(packageDir, '0.8.3'); return ok(); };

  it('installs in the scope it is given when systemd answers', async () => {
    const { pkg, calls } = make(installs, await withSystemd());
    expect(await pkg.install(here(), '0.8.3', 'ledge-openrig-npm-1')).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ file: 'systemd-run', args: ['--user', '--scope', '--quiet', '--collect', '--unit=ledge-openrig-npm-1.scope', '--', here().npm, ...npmArgs()] });
  });

  it('installs without a scope when systemd does not answer, cannot be run or cannot be reached', async () => {
    const none = make(installs, { XDG_RUNTIME_DIR: join(root, 'nowhere') });
    expect(await none.pkg.install(here(), '0.8.3', 's')).toEqual({ ok: true });
    expect(none.calls.map(c => c.file)).toEqual([here().npm]);
    expect(none.calls[0]!.args).toEqual(npmArgs());
    for (const r of [bad('spawn systemd-run ENOENT', null), bad('Failed to connect to bus: No such file or directory')]) {
      const { pkg, calls } = make(c => (c.file === 'systemd-run' ? r : installs()), await withSystemd());
      expect(await pkg.install(here(), '0.8.3', 's')).toEqual({ ok: true });
      expect(calls.map(c => c.file)).toEqual(['systemd-run', here().npm]);
    }
  });

  it('fails to install with npm\'s line, never beside an npm that still holds the scope, nor when another version is there', async () => {
    const env = await withSystemd();
    const held = make(() => bad('Failed to start transient scope unit: Unit s.scope was already loaded or has a fragment file.'), env);
    expect((await held.pkg.install(here(), '0.8.3', 's')).ok).toBe(false);
    expect(held.calls).toHaveLength(1);
    expect(await make(() => bad('npm error code ENOSPC\nnpm error nospc ENOSPC: no space left on device, write'), env).pkg.install(here(), '0.8.3', 's')).toMatchObject({ ok: false, detail: 'nospc ENOSPC: no space left on device, write' });
    expect(await make(() => ok(), env).pkg.install(here(), '0.8.3', 's')).toMatchObject({ ok: false, detail: '@openrig/cli@0.8.3 not found where npm installs it (0.8.1)' });
  });

  it('puts the former package back as it was, and can do it again', async () => {
    const before = await tree(packageDir);
    await make(goodPrepare('0.8.3')).pkg.prepare(here(), '0.8.3', dir);
    await rm(packageDir, { recursive: true }); await writePackage(packageDir, '0.8.3'); await writeFile(join(packageDir, 'new.js'), '');
    for (let i = 0; i < 2; i++) {
      const { pkg, calls } = make(() => ok('0.8.1\n'));
      expect(await pkg.putBack(here(), dir)).toEqual({ ok: true });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ file: join(prefix, 'bin', 'rig'), args: ['--version'] });
      expect(await tree(packageDir)).toEqual(before);
      expect(await readdir(scopeDir)).toEqual(['cli']);
    }
  });

  it('repairs what an npm killed in the middle leaves: no package, no rig, its retired folder', async () => {
    const before = await tree(packageDir);
    await make(goodPrepare('0.8.3')).pkg.prepare(here(), '0.8.3', dir);
    await rm(packageDir, { recursive: true }); await rm(join(prefix, 'bin', 'rig'));
    await writePackage(join(scopeDir, '.cli-AbCd1234'), '0.8.1');
    expect(await make(() => ok('0.8.1\n')).pkg.putBack(here(), dir)).toEqual({ ok: true });
    expect(await tree(packageDir)).toEqual(before);
    expect(await readdir(scopeDir)).toEqual(['cli']);
    expect(await realpath(join(prefix, 'bin', 'rig'))).toBe(join(packageDir, 'dist', 'bin-wrapper.js'));
  });

  it('leaves the current package in place when there is no former one, and says when the one put back does not run', async () => {
    const before = await tree(packageDir);
    const { pkg, calls } = make();
    expect(await pkg.putBack(here(), dir)).toMatchObject({ ok: false, detail: `no package kept in ${join(dir, 'previous')}` });
    expect(await tree(packageDir)).toEqual(before);
    expect(calls).toEqual([]);
    await make(goodPrepare('0.8.3')).pkg.prepare(here(), '0.8.3', dir);
    expect(await make(() => ok('0.8.3\n')).pkg.putBack(here(), dir)).toMatchObject({ ok: false, detail: '@openrig/cli@0.8.1 runs as 0.8.3' });
  });

  it('ends the scope of an npm left behind, by force when it resists, and ignores one that is gone', async () => {
    const gone = make(() => bad('Failed to stop s.scope: Unit s.scope not loaded.', 5));
    await gone.pkg.endScope('s');
    expect(gone.calls.map(c => [c.file, ...c.args])).toEqual([['systemctl', '--user', 'stop', 's.scope']]);
    const stuck = make(c => (c.args[1] === 'stop' ? bad('timed out') : ok()));
    await stuck.pkg.endScope('s.scope');
    expect(stuck.calls.map(c => c.args)).toEqual([['--user', 'stop', 's.scope'], ['--user', 'kill', '--signal=SIGKILL', 's.scope']]);
    await expect(make(() => bad('spawn systemctl ENOENT', null)).pkg.endScope('s')).resolves.toBeUndefined();
  });
});

it('gives npm\'s words, without the proxy, for the Journal: the last 200 lines', async () => {
  const words = `${Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n')}\nvia http://me:pw@proxy.corp:3128\n`;
  const { pkg } = make(() => bad(words), { https_proxy: 'http://me:pw@proxy.corp:3128' });
  for (const r of [await pkg.prepare(here(), '0.8.3', dir), await pkg.install(here(), '0.8.3', 's')]) {
    expect(r.ok).toBe(false);
    expect(r.output!.split('\n')).toHaveLength(200);
    expect(r.output).toContain('line 299');
    expect(r.output).not.toMatch(/pw|proxy\.corp/);
  }
});
