import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createOpenRigPackage, isNewer, OPENRIG_PACKAGE, type OpenRigInstall } from '../src/daemon/openrigPackage.js';
import { execFileRun, type Exec, type ExecResult } from '../src/daemon/openrigService.js';
import { linuxOnlySuite } from './platform.js';

// #164: OpenRig's npm package, in a temporary prefix, with a fake Exec: no npm, no network, never the real install.

/** A disk that is full while `full()` says so: the copy of a package fails, as `cp` does there. */
const disk = vi.hoisted(() => ({ full: (): boolean => false }));
vi.mock('node:fs/promises', async original => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, cp: async (...a: Parameters<typeof fs.cp>) => { if (disk.full()) throw Object.assign(new Error('ENOSPC: no space left on device, copyfile'), { code: 'ENOSPC' }); return fs.cp(...a); } };
});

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
  disk.full = () => false;
  for (const d of [scopeDir, join(prefix, 'bin'), dir]) await chmod(d, 0o755).catch(() => undefined);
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

function make(answer: (c: Call) => ExecResult | Promise<ExecResult> = () => ok(), env: NodeJS.ProcessEnv = {}, platform: NodeJS.Platform = 'linux', rigDir?: string | null, limits?: { graceMs: number }) {
  const calls: Call[] = [];
  const exec: Exec = async (file, args, o) => { const c = { file, args, env: o.env }; calls.push(c); return answer(c); };
  const pkg = createOpenRigPackage({ env: async () => ({ HOME: root, PATH: '/usr/bin', ...env }), findRig: () => (rigDir === undefined ? join(prefix, 'bin') : rigDir), exec, platform, limits });
  return { pkg, calls };
}
const here = (): OpenRigInstall => ({ version: '0.8.1', packageDir, prefix, node: join(prefix, 'bin', 'node'), npm: join(prefix, 'bin', 'npm') });
/** What the real `rig --version` prints: the version, then the commit it was built from. */
const rigSays = (version: string) => ok(`${version} (bc6a56ac)\n`);
/** An npm that installs `version` where `--prefix` says, then the trial that prints `says`. */
const goodPrepare = (version: string, says = version) => async (c: Call): Promise<ExecResult> => {
  if (c.args[0] === 'install') { await writePackage(join(c.args[c.args.indexOf('--prefix') + 1]!, 'node_modules', '@openrig', 'cli'), version); return ok(); }
  return rigSays(says);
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
    expect(await make(() => rigSays('0.8.1'), {}, 'linux', pnpm).pkg.locate()).toEqual({ refused: 'not_npm', version: '0.8.1', command: 'pnpm add -g @openrig/cli@latest' });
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

  const realNpm = join(dirname(process.execPath), 'npm');
  it.skipIf(!existsSync(realNpm))('sends npmjs no sign-in of the person\'s, asks for nothing else, and leaves a company registry its own', async () => {
    // The real npm, whose registry is reached through a proxy that is this server.
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(`${req.url} ${req.headers.authorization ?? 'nobody'}`);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ name: OPENRIG_PACKAGE, 'dist-tags': { latest: '0.8.3' }, versions: { '0.8.3': { name: OPENRIG_PACKAGE, version: '0.8.3' } } }));
    });
    server.on('connect', (_req, socket) => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); server.emit('connection', socket); });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const proxy = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, b64 = (t: string) => Buffer.from(t).toString('base64');
    const pkg = createOpenRigPackage({ env: async () => ({ HOME: root, PATH: '/usr/bin:/bin', http_proxy: proxy }), findRig: () => join(prefix, 'bin'), exec: (f, a, o) => execFileRun(f, a, { ...o, cwd: root }), platform: 'linux' });
    const ask = async (host: string, signIn: string): Promise<string[]> => {
      seen.length = 0;
      await writeFile(join(root, '.npmrc'), `registry=http://${host}/\n${signIn.replaceAll('@', `//${host}`)}\n`);
      expect(await pkg.latest({ ...here(), node: process.execPath, npm: realNpm })).toBe('0.8.3');
      return [...seen];
    };
    try {
      for (const signIn of ['@/:_authToken=T', '@:_authToken=T', `@/:_auth=${b64('me:secret')}`, `@/:username=me\n@/:_password=${b64('secret')}`]) expect(await ask('registry.npmjs.org', signIn), signIn).toEqual(['http://registry.npmjs.org/@openrig%2fcli nobody']);
      expect(await ask('npm.company.test', '@/:_authToken=T')).toEqual(['http://npm.company.test/@openrig%2fcli Bearer T']);
    } finally { server.close(); server.closeAllConnections(); }
  }, 60_000);

  it('knows no latest version when npm fails, times out, cannot start or says something else', async () => {
    for (const r of [bad('npm error code ENOTFOUND'), { code: 1, stdout: '0.8.3\n', stderr: '' }, bad('spawn ENOENT', null), ok(''), ok('<html>blocked</html>'), ok('0.8.3 (bc6a56ac)\n')]) expect(await make(() => r).pkg.latest(here())).toBeNull();
  });

  it('prepares: installs aside, tries it with the install\'s node, keeps a copy of the current package', async () => {
    const { pkg, calls } = make(goodPrepare('0.8.3'));
    expect(await pkg.prepare(here(), '0.8.3', dir)).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({ file: here().npm, args: ['install', '--global=false', '--location=project', '--dry-run=false', '--prefix', join(dir, 'next'), '--no-audit', '--no-fund', '@openrig/cli@0.8.3'] });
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
  const npmArgs = () => ['i', '-g', '--dry-run=false', '--prefer-offline', '--no-audit', '--no-fund', '--prefix', prefix, '@openrig/cli@0.8.3'];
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
      const { pkg, calls } = make(() => rigSays('0.8.1'));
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
    expect(await make(() => rigSays('0.8.1')).pkg.putBack(here(), dir)).toEqual({ ok: true });
    expect(await tree(packageDir)).toEqual(before);
    expect(await readdir(scopeDir)).toEqual(['cli']);
    expect(await realpath(join(prefix, 'bin', 'rig'))).toBe(join(packageDir, 'dist', 'bin-wrapper.js'));
  });

  it('leaves the current package in place when there is no former one, and says when the one put back does not run', async () => {
    await rm(packageDir, { recursive: true }); await writePackage(packageDir, '0.8.3');
    const before = await tree(packageDir);
    const { pkg, calls } = make();
    expect(await pkg.putBack(here(), dir)).toMatchObject({ ok: false, detail: `no package kept in ${join(dir, 'previous')}` });
    expect(await tree(packageDir)).toEqual(before);
    expect(calls).toEqual([]);
    await writePackage(join(dir, 'previous'), '0.8.1');
    expect(await make(() => rigSays('0.8.3')).pkg.putBack(here(), dir)).toMatchObject({ ok: false, detail: '@openrig/cli@0.8.1 runs as 0.8.3' });
  });

  it('drops the npm settings of the environment that would change where or whether npm installs', async () => {
    const { pkg, calls } = make(goodPrepare('0.8.3'), { npm_config_global: 'true', NPM_CONFIG_LOCATION: 'global', npm_config_dry_run: 'true', 'npm_config_dry-run': 'true', npm_config_registry: 'https://npm.corp' });
    expect(await pkg.prepare(here(), '0.8.3', dir)).toMatchObject({ ok: true });
    await pkg.install(here(), '0.8.3', 's'); await pkg.putBack(here(), dir);
    for (const c of calls) expect(Object.keys(c.env).filter(k => /^npm_config/i.test(k))).toEqual(['npm_config_registry']);
  });

  it('hides a proxy that no variable names, and a password that holds an @ or a /, but not the registry', async () => {
    const said = async (line: string) => (await make(() => bad(`npm error ${line}`)).pkg.prepare(here(), '0.8.3', dir) as { detail: string }).detail;
    expect(await said('network request to https://registry.npmjs.org/@openrig%2fcli failed, reason: getaddrinfo ENOTFOUND px.corp')).toBe('network request to https://registry.npmjs.org/@openrig%2fcli failed, reason: getaddrinfo ENOTFOUND <address>');
    expect(await said('network getaddrinfo EAI_AGAIN px:3128')).toBe('network getaddrinfo EAI_AGAIN <address>');
    expect(await said('network failed via http://px.corp:3128/ now')).toBe('network failed via <address>/ now');
    expect(await said('network connect ECONNREFUSED fd00::1:3128')).toBe('network connect ECONNREFUSED <address>');
    expect(await said('network request to https://npm.corp/@openrig%2fcli failed, reason: getaddrinfo ENOTFOUND npm.corp')).toContain('ENOTFOUND npm.corp');
    expect(await said('network getaddrinfo ENOTFOUND registry.npmjs.org')).toContain('ENOTFOUND registry.npmjs.org');
    for (const secret of ['p@ss', 'pa/ss', 'p@s/s@x']) {
      const line = await said(`network tunnel to http://me:${secret}@host.example refused`);
      expect(line).toBe('network tunnel to http://host.example refused');
    }
  });

  it('puts the former package itself in place when it cannot be copied (a full disk after a killed npm)', async () => {
    const before = await tree(packageDir);
    await make(goodPrepare('0.8.3')).pkg.prepare(here(), '0.8.3', dir);
    await rm(packageDir, { recursive: true }); await rm(join(prefix, 'bin', 'rig'));
    // A file that cannot be read stands for the copy that fails.
    const locked = join('node_modules', 'yaml', 'cli.js'); await chmod(join(dir, 'previous', locked), 0o000);
    expect(await make(() => rigSays('0.8.1')).pkg.putBack(here(), dir)).toMatchObject({ ok: true });
    await chmod(join(packageDir, locked), 0o644);
    expect(await tree(packageDir)).toEqual(before);
    expect(await realpath(join(prefix, 'bin', 'rig'))).toBe(join(packageDir, 'dist', 'bin-wrapper.js'));
  });

  it('answers again for a former package that was moved in: the return is already made', async () => {
    await make(goodPrepare('0.8.3')).pkg.prepare(here(), '0.8.3', dir);
    await rm(packageDir, { recursive: true }); await writePackage(packageDir, '0.8.3');
    disk.full = () => true;
    // The first check fails, once the package is in: the next call finds nothing kept, but the right version in place.
    expect((await make(() => bad('Error: too slow')).pkg.putBack(here(), dir)).ok).toBe(false);
    expect(existsSync(join(dir, 'previous'))).toBe(false);
    await rm(join(prefix, 'bin', 'rig')); await writePackage(join(scopeDir, '.cli-AbCd1234'), '0.8.3');
    for (let i = 0; i < 2; i++) {
      const { pkg, calls } = make(() => rigSays('0.8.1'));
      expect(await pkg.putBack(here(), dir)).toEqual({ ok: true });
      expect(calls.map(c => c.args)).toEqual([['--version']]);
      expect(await realpath(join(prefix, 'bin', 'rig'))).toBe(join(packageDir, 'dist', 'bin-wrapper.js'));
      expect(await readdir(scopeDir)).toEqual(['cli']);
    }
    // The right version, but not whole: nothing was put back.
    await rm(join(packageDir, 'dist'), { recursive: true });
    expect(await make().pkg.putBack(here(), dir)).toMatchObject({ ok: false, detail: `no package kept in ${join(dir, 'previous')}` });
  });

  it('gives up what an npm killed midway left half written when the copy needs its room', async () => {
    const before = await tree(packageDir);
    await make(goodPrepare('0.8.3')).pkg.prepare(here(), '0.8.3', dir);
    await rm(join(packageDir, 'package.json'));
    disk.full = () => existsSync(packageDir);
    // `dir` cannot be renamed from, as on another disk: only a copy can bring the package back.
    await chmod(dir, 0o555);
    expect(await make(() => rigSays('0.8.1')).pkg.putBack(here(), dir)).toEqual({ ok: true });
    expect(await tree(packageDir)).toEqual(before);
    // A whole package is never given up for the copy.
    disk.full = () => true; await writeFile(join(packageDir, 'package.json'), JSON.stringify({ version: '0.8.3' }));
    expect((await make().pkg.putBack(here(), dir)).ok).toBe(false);
    expect(await readFile(join(packageDir, 'package.json'), 'utf8')).toContain('0.8.3');
  });

  it('does not look for the scope of an npm that ran without one', async () => {
    const { pkg, calls } = make(c => (c.file === 'systemd-run' || c.file === 'systemctl' ? bad('Failed to connect to bus: Connection refused') : bad('npm error code ENOSPC')), await withSystemd(), 'linux', undefined, { graceMs: 200 });
    expect((await pkg.install(here(), '0.8.3', 's')).ok).toBe(false);
    await expect(pkg.endScope('s')).resolves.toBeUndefined();
    expect(calls.map(c => c.file)).toEqual(['systemd-run', here().npm]);
    // Another scope is not known to be absent.
    await expect(pkg.endScope('other')).rejects.toThrow('other.scope');
  });

  it('never leaves OpenRig without a package after a return cut between its two renames, whatever fails next', async () => {
    await make(goodPrepare('0.8.3')).pkg.prepare(here(), '0.8.3', dir);
    await rm(packageDir, { recursive: true }); await writePackage(packageDir, '0.8.3'); const current = await tree(packageDir);
    await rename(packageDir, join(scopeDir, '.cli-ledge-aside')); await rm(join(prefix, 'bin', 'rig'));
    // Neither the copy nor the rename of the former package can be done.
    await chmod(join(dir, 'previous', 'dist', 'bin-wrapper.js'), 0o000); await chmod(dir, 0o555);
    expect((await make().pkg.putBack(here(), dir)).ok).toBe(false);
    expect(await tree(packageDir)).toEqual(current);
    expect(await realpath(join(prefix, 'bin', 'rig'))).toBe(join(packageDir, 'dist', 'bin-wrapper.js'));
    // The same cut, with the rename possible: the former package is back.
    await chmod(dir, 0o700); await rename(packageDir, join(scopeDir, '.cli-ledge-aside'));
    expect(await make(() => rigSays('0.8.1')).pkg.putBack(here(), dir)).toMatchObject({ ok: true });
    expect(await readFile(join(packageDir, 'package.json'), 'utf8')).toContain('0.8.1');
    expect(await readdir(scopeDir)).toEqual(['cli']);
  });

  it('ends the scope of an npm left behind, by force when it resists, and says when it still lives', async () => {
    const env = await withSystemd();
    const scope = (states: string[], stop: ExecResult) => make(c => (c.args[1] === 'stop' ? stop : c.args[1] === 'show' ? ok(`${states.length > 1 ? states.shift() : states[0]}\n`) : ok()), env, 'linux', undefined, { graceMs: 300 });
    const verbs = (calls: Call[]) => calls.map(c => c.args[1]);
    const gone = scope(['inactive'], bad('Failed to stop s.scope: Unit s.scope not loaded.', 5));
    await gone.pkg.endScope('s');
    expect(verbs(gone.calls)).toEqual(['stop', 'show']);
    expect(gone.calls[0]).toMatchObject({ file: 'systemctl', args: ['--user', 'stop', 's.scope'] });
    const stuck = scope(['deactivating', 'deactivating', 'inactive'], bad('timed out'));
    await stuck.pkg.endScope('s.scope');
    expect(verbs(stuck.calls)).toEqual(['stop', 'show', 'kill', 'show', 'show']);
    expect(stuck.calls[2]!.args).toEqual(['--user', 'kill', '--signal=SIGKILL', 's.scope']);
    await expect(scope(['active'], bad('timed out')).pkg.endScope('s')).rejects.toThrow('s.scope');
    // systemd is there but does not answer: nothing says that npm is gone.
    await expect(make(() => bad('Failed to connect to bus'), env, 'linux', undefined, { graceMs: 300 }).pkg.endScope('s')).rejects.toThrow('s.scope');
    // No systemd, so no scope.
    const none = make(undefined, { XDG_RUNTIME_DIR: join(root, 'nowhere') });
    await none.pkg.endScope('s');
    expect(none.calls).toEqual([]);
  });
});

linuxOnlySuite('posix-signals')('an npm past its limit', () => {
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const pids = async () => (await readFile(join(root, 'pids'), 'utf8')).trim().split('\n').map(Number);
  /** An npm that ignores SIGTERM, with a child that does too; both end after 15 s, should a test leave them. */
  const stubborn = async () => {
    await writeFile(join(prefix, 'bin', 'npm'), `#!/bin/sh\ntrap '' TERM\necho $$ >> ${root}/pids\nsh -c 'trap "" TERM; echo $$ >> ${root}/pids; for i in $(seq 150); do sleep 0.1; done' &\nfor i in $(seq 150); do sleep 0.1; done\n`, { mode: 0o755 });
  };
  const real = (env: NodeJS.ProcessEnv) => createOpenRigPackage({ env: async () => ({ HOME: root, PATH: `${join(prefix, 'bin')}:/usr/bin:/bin`, ...env }), findRig: () => join(prefix, 'bin'), limits: { prepareMs: 500, installMs: 500, graceMs: 300 } });

  it('is ended with what it started, without a scope', async () => {
    await stubborn();
    const pkg = real({ XDG_RUNTIME_DIR: join(root, 'nowhere') });
    for (const r of [await pkg.prepare(here(), '0.8.3', dir), await pkg.install(here(), '0.8.3', 's')]) expect(r).toMatchObject({ ok: false, detail: expect.stringContaining('npm did not finish') });
    expect(await pids()).toHaveLength(4);
    expect((await pids()).filter(alive)).toEqual([]);
  }, 10_000);

  /** Stand-ins for systemd's two commands: the scope is the pids npm wrote; `stop` ends them or, `resisting`, does nothing. */
  const systemd = async (resisting: boolean) => {
    await mkdir(join(root, 'run', 'systemd'), { recursive: true }); await writeFile(join(root, 'run', 'systemd', 'private'), '');
    await writeFile(join(prefix, 'bin', 'systemd-run'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', { mode: 0o755 });
    await writeFile(join(prefix, 'bin', 'systemctl'), `#!/bin/sh\necho "$2" >> ${root}/systemctl\n${resisting ? '[ "$2" = show ] && echo active' : `[ "$2" = stop ] && kill -KILL $(cat ${root}/pids)\n[ "$2" = show ] && echo inactive`}\nexit 0\n`, { mode: 0o755 });
    return { XDG_RUNTIME_DIR: join(root, 'run') };
  };

  it('is ended by its scope while it still runs', async () => {
    await stubborn();
    expect(await real(await systemd(false)).install(here(), '0.8.3', 's')).toMatchObject({ ok: false, detail: expect.stringContaining('npm did not finish') });
    expect(await readFile(join(root, 'systemctl'), 'utf8')).toBe('stop\nshow\n');
    expect((await pids()).filter(alive)).toEqual([]);
  }, 10_000);

  it('rejects when its scope is still alive: the package must not be touched beside it', async () => {
    await stubborn();
    await expect(real(await systemd(true)).install(here(), '0.8.3', 's')).rejects.toThrow('s.scope');
    expect(await readFile(join(root, 'systemctl'), 'utf8')).toMatch(/^stop\nshow\nkill\nshow\n/);
  }, 10_000);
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
