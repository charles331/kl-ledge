import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { listFolder, createFolder, gitBranchOf, resolveFolder } from '../src/daemon/folders.js';
import { inspectRepos } from '../src/daemon/repos.js';
import { readOrigin } from '../src/daemon/scan.js';
import { linuxOnly, needsSymlinks } from './platform.js';

describe('folders: the launch form browser', () => {
  let home: string;
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'ledge-folders-')); });

  it('lists the subfolders by name, case-insensitive and numeric, without hidden ones or files', async () => {
    for (const d of ['web', 'Api', 'app10', 'app9', '.git']) mkdirSync(join(home, d));
    writeFileSync(join(home, 'README.md'), 'x');
    expect(await listFolder(home, home)).toEqual({ type: 'folder.listing', path: home, parent: join(home, '..'), entries: ['Api', 'app9', 'app10', 'web'], repos: [] });
  });
  needsSymlinks('follows a link to a folder and skips a dangling one', async () => {
    mkdirSync(join(home, 'real'));
    symlinkSync(join(home, 'real'), join(home, 'linked'));
    symlinkSync(join(home, 'gone'), join(home, 'dangling'));
    expect((await listFolder(home, home)).entries).toEqual(['linked', 'real']);
  });
  it('starts at home with no path, expands ~, and has no parent at the root', async () => {
    mkdirSync(join(home, 'w'));
    expect((await listFolder(undefined, home)).path).toBe(home);
    expect((await listFolder('', home)).path).toBe(home);
    expect((await listFolder('~/w', home)).path).toBe(join(home, 'w'));
    expect((await listFolder('/', home)).parent).toBeNull();
  });
  it('answers a bad path with the reason, keeping the asked path', async () => {
    expect(await listFolder('~/nope', home)).toEqual({ type: 'folder.listing', path: '~/nope', parent: null, entries: [], error: `no such folder: ${join(home, 'nope')}` });
    expect((await listFolder('relative', home)).error).toMatch(/not an absolute path/);
  });
  linuxOnly('posix-names')('lists a folder whose name has edge whitespace and echoes its path exactly, never the trimmed sibling', async () => {
    for (const d of ['trail ', 'trail', ' lead']) mkdirSync(join(home, d));
    mkdirSync(join(home, 'trail ', 'inside'));
    expect((await listFolder(home, home)).entries).toEqual([' lead', 'trail', 'trail ']);
    expect(await listFolder(join(home, 'trail '), home)).toEqual({ type: 'folder.listing', path: join(home, 'trail '), parent: home, entries: ['inside'], repos: [] });
    expect((await listFolder(join(home, ' lead'), home)).path).toBe(join(home, ' lead'));
    // A refusal echoes the asked path byte for byte too, so the browser waiting for it stops waiting.
    expect(await listFolder(`${home}/gone `, home)).toMatchObject({ path: `${home}/gone `, error: `no such folder: ${home}/gone ` });
    expect((await listFolder('  ', home)).path).toBe('  ');
  });
  it('creates a folder and lists it', async () => {
    const got = await createFolder('~', ' new-project ', home);
    expect(got).toEqual({ type: 'folder.listing', path: join(home, 'new-project'), parent: home, entries: [], repos: [] });
    expect(statSync(join(home, 'new-project')).isDirectory()).toBe(true);
  });
  it('refuses an invalid name, an existing folder and a missing parent, listing the parent with the reason', async () => {
    mkdirSync(join(home, 'taken'));
    for (const bad of ['..', '.', 'a/b', '   ', 'a\0b']) {
      const got = await createFolder(home, bad, home);
      expect(got.error).toMatch(/invalid folder name/);
      expect(got).toMatchObject({ path: home, entries: ['taken'] });
    }
    expect((await createFolder(home, 'taken', home)).error).toBe('already exists: taken');
    expect((await createFolder('~/nope', 'x', home)).error).toMatch(/no such folder/);
    expect(existsSync(join(home, 'nope'))).toBe(false);
  });

  describe('Git repositories among the subfolders', () => {
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' }).trim();
    const repo = (path: string, branch: string) => { mkdirSync(path); git(path, 'init', '-q', '-b', branch); git(path, 'commit', '-q', '--allow-empty', '-m', 'x'); };
    it('names each repository with its branch, in the order of the entries, and copies the requestId', async () => {
      repo(join(home, 'repo'), 'trunk'); mkdirSync(join(home, 'plain')); repo(join(home, 'detached'), 'main');
      const sha = git(join(home, 'detached'), 'rev-parse', 'HEAD'); git(join(home, 'detached'), 'checkout', '-q', '--detach');
      const l = await listFolder(home, home, 'req-1');
      expect(l.entries).toEqual(['detached', 'plain', 'repo']);
      expect(l.repos).toEqual([{ name: 'detached', branch: sha.slice(0, 7) }, { name: 'repo', branch: 'trunk' }]);
      expect(l.requestId).toBe('req-1');
    });
    it('has no requestId key when none was asked, and repos is empty without repositories', async () => {
      mkdirSync(join(home, 'plain'));
      const l = await listFolder(home, home);
      expect('requestId' in l).toBe(false);
      expect(l.repos).toEqual([]);
    });
    it('a refusal and a creation copy the requestId too', async () => {
      expect(await listFolder('~/nope', home, 'r')).toMatchObject({ requestId: 'r', error: expect.any(String) });
      expect(await createFolder(home, 'new', home, 'r2')).toMatchObject({ requestId: 'r2', path: join(home, 'new') });
    });
    it('gitBranchOf reads HEAD without git: a branch, a short sha, nothing', async () => {
      const d = join(home, 'x'); mkdirSync(join(d, '.git'), { recursive: true });
      writeFileSync(join(d, '.git', 'HEAD'), 'ref: refs/heads/feat/a\n');
      expect(await gitBranchOf(d)).toBe('feat/a');
      writeFileSync(join(d, '.git', 'HEAD'), '0123456789abcdef0123456789abcdef01234567\n');
      expect(await gitBranchOf(d)).toBe('0123456');
      expect(await gitBranchOf(join(home, 'nogit'))).toBeNull();
    });
    it('gitBranchOf edges: a CRLF HEAD, a ref outside refs/heads, a .git folder without HEAD', async () => {
      const d = join(home, 'x'); mkdirSync(join(d, '.git'), { recursive: true });
      expect(await gitBranchOf(d)).toBeNull();
      writeFileSync(join(d, '.git', 'HEAD'), 'ref: refs/heads/main\r\n');
      expect(await gitBranchOf(d)).toBe('main');
      writeFileSync(join(d, '.git', 'HEAD'), 'ref: refs/remotes/origin/main\n');
      expect(await gitBranchOf(d)).toBeNull();
    });
    it('an empty repository (no commit yet): the listing and inspectRepos both name its branch', async () => {
      const d = join(home, 'empty'); mkdirSync(d); git(d, 'init', '-q', '-b', 'trunk');
      expect(await gitBranchOf(d)).toBe('trunk');
      expect((await listFolder(home, home)).repos).toEqual([{ name: 'empty', branch: 'trunk' }]);
      expect(await inspectRepos([d])).toEqual([{ path: d, exists: true, branch: 'trunk' }]);
    });
    it('the cap of 8 git is shared: a listing of 12 worktree entries never runs more than 8 at once', async () => {
      for (let i = 0; i < 12; i++) { mkdirSync(join(home, `w${i}`)); writeFileSync(join(home, `w${i}`, '.git'), 'gitdir: /elsewhere\n'); }
      let live = 0, peak = 0;
      const git = async () => { live++; peak = Math.max(peak, live); await new Promise(r => setTimeout(r, 20)); live--; return 'main'; };
      const l = await listFolder(home, home, undefined, git);
      expect(l.repos).toHaveLength(12); expect(peak).toBe(8);
    });
    it('gitBranchOf asks git when .git is a file (a worktree)', async () => {
      repo(join(home, 'main'), 'trunk'); const wt = join(home, 'wt'); git(join(home, 'main'), 'worktree', 'add', '-q', '-b', 'side', wt);
      expect(await gitBranchOf(wt)).toBe('side');
    });
  });
});

// Issue #160: the browser tells the same repository from a fork by each repository's origin.
describe('repository origins in a listing and an inspection (#160)', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  it('names the normalized origin of each repository, none without a remote, and the same for a typed path', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ledge-origin-'));
    for (const name of ['ledge', 'fork', 'local']) { mkdirSync(join(root, name)); git(join(root, name), 'init', '-q', '-b', 'main'); }
    git(join(root, 'ledge'), 'remote', 'add', 'origin', 'git@github.com:kl-ledge/ledge.git');
    git(join(root, 'fork'), 'remote', 'add', 'origin', 'https://user:secret@github.com/dev/ledge.git');
    mkdirSync(join(root, 'plain'));
    const listing = await listFolder(root, root);
    expect(listing.repos).toEqual([
      { name: 'fork', branch: 'main', remote: 'github.com/dev/ledge' },
      { name: 'ledge', branch: 'main', remote: 'github.com/kl-ledge/ledge' },
      { name: 'local', branch: 'main' }
    ]);
    const [typed, plain] = await inspectRepos([join(root, 'ledge'), join(root, 'plain')]);
    expect(typed).toEqual({ path: join(root, 'ledge'), exists: true, branch: 'main', remote: 'github.com/kl-ledge/ledge' });
    expect(plain).toEqual({ path: join(root, 'plain'), exists: true, branch: null });
  });
});

describe('readOrigin (#160 review)', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  it('reads the origin as git resolves it, null only when git says it is not set, undefined when it cannot tell', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ledge-origin-'));
    const repo = join(root, 'ledge');
    mkdirSync(repo); git(repo, 'init', '-q');
    git(repo, 'remote', 'add', 'origin', 'git@github.com:kl-ledge/ledge.git');
    expect(await readOrigin(repo)).toBe('github.com/kl-ledge/ledge');
    git(repo, 'remote', 'remove', 'origin');
    expect(await readOrigin(repo)).toBeNull();
    // An origin set in an included config counts (re-review 3).
    writeFileSync(join(root, 'remote.inc'), '[remote "origin"]\n\turl = https://github.com/kl-ledge/included.git\n');
    git(repo, 'config', 'include.path', join(root, 'remote.inc'));
    expect(await readOrigin(repo)).toBe('github.com/kl-ledge/included');
    expect(await readOrigin(join(root, 'missing'))).toBeUndefined();
    expect(await readOrigin(root)).toBeUndefined();
    // git failing, missing or too slow: undefined, never null.
    const answers = (revParse: number | null, config: { code: number | null; stdout: string }) => async (_: string, args: string[]) =>
      (args[0] === 'rev-parse' ? { code: revParse, stdout: revParse === 0 ? '.git\n' : '' } : config);
    expect(await readOrigin(repo, answers(0, { code: 128, stdout: '' }))).toBeUndefined();
    expect(await readOrigin(repo, answers(0, { code: null, stdout: '' }))).toBeUndefined();
    expect(await readOrigin(repo, async () => { throw new Error('ENOENT'); })).toBeUndefined();
    expect(await readOrigin(repo, answers(0, { code: 0, stdout: '/srv/git/ledge.git\n' }))).toBeUndefined();
    // A repository git refuses (safe.directory): `config --get` exits 1 with nothing, but rev-parse fails (re-review 4).
    expect(await readOrigin(repo, answers(128, { code: 1, stdout: '' }))).toBeUndefined();
    expect(await readOrigin(repo, answers(0, { code: 1, stdout: '' }))).toBeNull();
  });
  it('keeps the origin of a repository git refuses for its owner (safe.directory), with a real git', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ledge-origin-'));
    const repo = join(root, 'dub');
    mkdirSync(repo); git(repo, 'init', '-q');
    // Only this test's config counts: a runner's system or global `safe.directory = *` (GitHub's ubuntu images) trusts every
    // repository, and git would then rightly answer « not set ».
    const env = { ...process.env, GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
    const refused = (cwd: string, args: string[]) => new Promise<{ code: number | null; stdout: string }>(res =>
      execFile('git', args, { cwd, env }, (err, stdout) =>
        res({ code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : null) : 0, stdout: String(stdout) })));
    expect(await readOrigin(repo, refused)).toBeUndefined();
    // The same repository trusted by a system-wide `safe.directory = *`: git accepts it, so « not set » is a real answer.
    const sys = join(root, 'system.gitconfig');
    writeFileSync(sys, '[safe]\n\tdirectory = *\n');
    const trusted = (cwd: string, args: string[]) => new Promise<{ code: number | null; stdout: string }>(res =>
      execFile('git', args, { cwd, env: { ...env, GIT_CONFIG_NOSYSTEM: '', GIT_CONFIG_SYSTEM: sys } }, (err, stdout) =>
        res({ code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : null) : 0, stdout: String(stdout) })));
    expect(await readOrigin(repo, trusted)).toBeNull();
  });
});

describe('Windows folders (native Windows)', () => {
  it('~\\ expands like ~/', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ledge-home-')); mkdirSync(join(home, 'sub'));
    expect(await resolveFolder('~\\sub', home)).toBe(join(home, 'sub'));
  });
  it.skipIf(process.platform !== 'win32')('createFolder refuses a Windows-invalid name', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ledge-home-'));
    for (const bad of ['a:b', 'con', 'x.']) expect((await createFolder(home, bad, home)).error).toBe(`invalid folder name: ${bad}`);
  });
  it('createFolder keeps taking a name only Windows refuses, elsewhere', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ledge-home-'));
    expect((await createFolder(home, process.platform === 'win32' ? 'ok-name' : 'a:b', home)).error).toBeUndefined();
  });
});
