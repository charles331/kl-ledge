import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import * as sqlite from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOpenRigBackups, type MoveJournal } from '../src/daemon/openrigBackups.js';
import { copyDatabase } from '../src/daemon/sqliteCopyWorker.js';
import { canSymlink, linuxOnly, linuxOnlySuite } from './platform.js';

// #164: the backups of OpenRig's data. Native Windows has no OpenRig, so none of them (server-openrig-update.test.ts holds the daemon to it).

/** Stands for a daemon that dies around a move: the n-th rename from now is made (or not), then nothing more is. */
const crash = vi.hoisted(() => ({ left: Infinity, made: true, dead: false, copied: (_from: string): void => undefined }));
vi.mock('node:fs/promises', async original => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    copyFile: async (from: string, to: string) => { await fs.copyFile(from, to); crash.copied(from); },
    rename: async (from: string, to: string) => {
      if (crash.dead) throw new Error('dead');
      if (--crash.left > 0) return fs.rename(from, to);
      crash.dead = true;
      if (crash.made) await fs.rename(from, to);
      throw new Error('killed');
    }
  };
});

const T = new Date(2026, 11, 22, 21, 30, 5).getTime();
const open: sqlite.DatabaseSync[] = [];
let home: string;

const db = (path: string) => { const d = new sqlite.DatabaseSync(path); open.push(d); return d; };
const rows = (path: string): string[] => {
  const d = new sqlite.DatabaseSync(path, { readOnly: true });
  try { return d.prepare('SELECT what FROM events ORDER BY id').all().map(r => String(r.what)); } finally { d.close(); }
};
const write = (path: string, text: string, mode = 0o644) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); chmodSync(path, mode); };
const mode = (path: string) => lstatSync(path).mode & 0o777;
type Kept = MoveJournal & { moves: Array<{ from: string; to: string }> };
const journal = (): Kept => {
  const j: Kept = { moves: [], read: async () => structuredClone(j.moves), plan: async m => { j.moves = structuredClone(m); } };
  return j;
};
/** Every path under `dir`, with a file's text or a link's target; a database only by its name (its rows are read apart). */
const tree = (dir: string, root = dir): Record<string, string> => Object.assign({}, ...readdirSync(dir, { withFileTypes: true }).map(e => {
  const p = join(dir, e.name), name = relative(root, p);
  if (e.isSymbolicLink()) return { [name]: `-> ${readlinkSync(p)}` };
  if (e.isDirectory()) return { [`${name}/`]: '', ...tree(p, root) };
  return { [name]: /sqlite|ledge\.json/.test(e.name) ? '' : readFileSync(p, 'utf8') };
}));

/** An OpenRig home whose database is open, in WAL mode, with « late » only in the `-wal`. */
function openrig(at = mkdtempSync(join(tmpdir(), 'openrig-'))): sqlite.DatabaseSync {
  home = at;
  const d = db(join(at, 'openrig.sqlite'));
  d.exec('PRAGMA journal_mode=WAL; CREATE TABLE events(id INTEGER PRIMARY KEY, what TEXT); CREATE TABLE "odd ""name"(a); INSERT INTO events(what) VALUES (\'early\'); PRAGMA wal_checkpoint(TRUNCATE); PRAGMA wal_autocheckpoint=0; INSERT INTO events(what) VALUES (\'late\')');
  write(join(at, 'studio', 'data', 'page.md'), 'old studio');
  write(join(at, 'studio', 'run.sh'), '#!/bin/sh', 0o755);
  if (canSymlink) symlinkSync('/nowhere/at/all', join(at, 'studio', 'current'));
  write(join(at, 'plugins', 'core', 'hook.json'), 'old plugin');
  return d;
}

beforeEach(() => { openrig(); });
afterEach(() => { Object.assign(crash, { left: Infinity, made: true, dead: false, copied: () => undefined }); for (const d of open.splice(0)) { try { d.close(); } catch { /* closed by the test */ } } });

const backups = (more: Partial<Parameters<typeof createOpenRigBackups>[0]> = {}) => createOpenRigBackups({ openrigHome: home, now: () => T, ...more });
const made = async (b = backups()) => { const r = await b.make({ from: '0.8.1', to: '0.8.3' }); if (!r.ok) throw new Error(r.reason); return { id: r.id, dir: join(home, 'backups', r.id) }; };

linuxOnlySuite('linux-flow')('make', () => {
  it('copies every row, those of the -wal too, and leaves the source as it was', async () => {
    const files = ['openrig.sqlite', 'openrig.sqlite-wal'].map(f => join(home, f));
    const before = files.map(f => readFileSync(f));
    const { id, dir } = await made();
    expect(id).toBe('ledge-20261222-213005');
    expect(files.map((f, i) => readFileSync(f).equals(before[i]!))).toEqual([true, true]);
    expect(readdirSync(dir).sort()).toEqual(['ledge.json', 'openrig.sqlite', 'plugins', 'studio']);
    expect(rows(join(dir, 'openrig.sqlite'))).toEqual(['early', 'late']);
    expect(db(join(dir, 'openrig.sqlite')).prepare('PRAGMA integrity_check').all().map(r => r.integrity_check)).toEqual(['ok']);
    expect(JSON.parse(readFileSync(join(dir, 'ledge.json'), 'utf8'))).toMatchObject({ from: '0.8.1', to: '0.8.3', at: T, bytes: expect.any(Number) });
  });

  it('copies what a dead OpenRig left, without folding its -wal', async () => {
    const dead = mkdtempSync(join(tmpdir(), 'openrig-dead-'));
    for (const f of ['openrig.sqlite', 'openrig.sqlite-wal']) copyFileSync(join(home, f), join(dead, f));
    home = dead;
    const wal = readFileSync(join(dead, 'openrig.sqlite-wal'));
    const { dir } = await made();
    expect(rows(join(dir, 'openrig.sqlite'))).toEqual(['early', 'late']);
    expect(readFileSync(join(dead, 'openrig.sqlite-wal')).equals(wal)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(['ledge.json', 'openrig.sqlite']);
  });

  it('keeps it to the owner: folders 0700, files 0600', async () => {
    const { dir } = await made();
    expect([dir, join(dir, 'studio'), join(dir, 'studio/data'), join(dir, 'plugins/core')].map(mode)).toEqual([0o700, 0o700, 0o700, 0o700]);
    expect(['openrig.sqlite', 'ledge.json', 'studio/run.sh', 'studio/data/page.md', 'plugins/core/hook.json'].map(f => mode(join(dir, f)))).toEqual([0o600, 0o600, 0o600, 0o600, 0o600]);
  });

  it('copies a symbolic link as a link', async () => {
    const { dir } = await made();
    expect(readlinkSync(join(dir, 'studio', 'current'))).toBe('/nowhere/at/all');
  });

  it('copies the Studio a link leads to, when the folder itself is one', async () => {
    const away = join(mkdtempSync(join(tmpdir(), 'studio-')), 'studio');
    renameSync(join(home, 'studio'), away);
    symlinkSync(away, join(home, 'studio'));
    const { dir } = await made();
    expect(readFileSync(join(dir, 'studio/data/page.md'), 'utf8')).toBe('old studio');
  });

  it("takes the database daemon.json names, else config.json's, else openrig.sqlite", async () => {
    const other = (name: string) => { const p = join(mkdtempSync(join(tmpdir(), 'elsewhere-')), 'rig.db'); db(p).exec(`CREATE TABLE events(id INTEGER PRIMARY KEY, what TEXT); INSERT INTO events(what) VALUES ('${name}')`); return p; };
    writeFileSync(join(home, 'config.json'), JSON.stringify({ db: { path: other('configured') } }));
    expect(rows(join((await made()).dir, 'openrig.sqlite'))).toEqual(['configured']);
    writeFileSync(join(home, 'daemon.json'), JSON.stringify({ db: other('named') }));
    expect(rows(join((await made()).dir, 'openrig.sqlite'))).toEqual(['named']);
    writeFileSync(join(home, 'config.json'), '{}');
    rmSync(join(home, 'daemon.json'));
    expect(rows(join((await made()).dir, 'openrig.sqlite'))).toEqual(['early', 'late']);
  });

  it('says no_database, and does not fall back on another one, when the named one is missing', async () => {
    writeFileSync(join(home, 'daemon.json'), JSON.stringify({ db: join(home, 'gone.sqlite') }));
    expect(await backups().make({})).toEqual({ ok: false, reason: 'no_database' });
    expect(existsSync(join(home, 'gone.sqlite'))).toBe(false);
  });

  it('saves no other database when the one that is named is not a whole path', async () => {
    writeFileSync(join(home, 'daemon.json'), JSON.stringify({ db: 'rig.db' }));
    expect(await backups().databasePath()).toBeNull();
    expect(await backups().make({})).toEqual({ ok: false, reason: 'no_database' });
    rmSync(join(home, 'daemon.json'));
    writeFileSync(join(home, 'config.json'), JSON.stringify({ db: { path: './rig.db' } }));
    expect(await backups().make({})).toEqual({ ok: false, reason: 'no_database' });
    expect(await backups().make({ db: 'openrig.sqlite' })).toEqual({ ok: false, reason: 'no_database' });
    writeFileSync(join(home, 'daemon.json'), JSON.stringify({ db: '' })); // what OpenRig writes when it does not know
    writeFileSync(join(home, 'config.json'), '{}');
    expect(await backups().databasePath()).toBe(join(home, 'openrig.sqlite'));
  });

  it.each(['daemon.json', 'config.json'])('saves nothing when %s is there but does not say', async file => {
    const path = join(home, file);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const text of ['', '{"db": "/half', 'null', '"text"', '{"db": 7}']) {
      writeFileSync(path, text);
      expect(await backups().databasePath(), text).toBeNull();
      expect(await backups().make({}), text).toEqual({ ok: false, reason: 'no_database' });
    }
    rmSync(path);
    mkdirSync(path); // cannot be read as a file
    said.mockClear();
    expect(await backups().make({})).toEqual({ ok: false, reason: 'no_database' });
    expect(said.mock.calls.flat().join()).toContain(path);
    said.mockRestore();
    // A database that is given is not looked up.
    expect(await backups().make({ db: join(home, 'openrig.sqlite') })).toMatchObject({ ok: true });
  });

  it('saves the database read before the stop, which took daemon.json away', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'elsewhere-')), 'rig.db');
    db(path).exec("CREATE TABLE events(id INTEGER PRIMARY KEY, what TEXT); INSERT INTO events(what) VALUES ('mine')");
    writeFileSync(join(home, 'daemon.json'), JSON.stringify({ db: path }));
    const b = backups();
    const named = await b.databasePath();
    expect(named).toBe(path);
    rmSync(join(home, 'daemon.json'));
    const r = await b.make({ db: named! });
    expect(rows(join(home, 'backups', r.ok ? r.id : '', 'openrig.sqlite'))).toEqual(['mine']);
  });

  it('refuses a database without a table', async () => {
    writeFileSync(join(home, 'empty.sqlite'), '');
    expect(await backups().make({ db: join(home, 'empty.sqlite') })).toEqual({ ok: false, reason: 'not_whole' });
  });

  it('copies again a file written during its copy, and gives up when it is written again', async () => {
    const page = join(home, 'studio/data/page.md');
    let writes = 1;
    crash.copied = from => { if (from === page && writes-- > 0) writeFileSync(page, `written ${writes}`); };
    const { dir } = await made();
    expect(readFileSync(join(dir, 'studio/data/page.md'), 'utf8')).toBe('written 0');
    writes = 2;
    expect(await backups().make({})).toEqual({ ok: false, reason: 'changing' });
    expect(readdirSync(join(home, 'backups'))).toEqual([relative(join(home, 'backups'), dir)]);
  });

  it('leaves out what goes away during the copy, and the backup still returns', async () => {
    crash.copied = from => { if (from.endsWith('page.md')) rmSync(join(home, 'studio/data'), { recursive: true, force: true }); };
    const { id, dir } = await made();
    expect(existsSync(join(dir, 'studio/run.sh'))).toBe(true);
    expect(existsSync(join(dir, 'studio/data/page.md'))).toBe(false);
    expect(await backups().restore(id, journal())).toEqual({ ok: true });
  });

  it('gives two backups of one second two names', async () => {
    const b = backups();
    const ids = [(await made(b)).id, (await made(b)).id];
    expect(ids).toEqual(['ledge-20261222-213005', 'ledge-20261222-213005-2']);
    expect((await b.list()).map(e => e.id).sort()).toEqual(ids);
  });

  it.each(['no_space', 'not_whole', 'failed'] as const)('leaves nothing after a copy that ends %s', async reason => {
    const b = backups({ copy: async (_from, to) => { writeFileSync(to, 'half'); return { ok: false, reason }; } });
    expect(await b.make({})).toEqual({ ok: false, reason });
    expect(await b.list()).toEqual([]);
    expect(readdirSync(join(home, 'backups'))).toEqual([]);
  });

  it('leaves nothing when Studio cannot be read or the disk is full', async () => {
    chmodSync(join(home, 'plugins/core/hook.json'), 0);
    if (process.getuid?.() !== 0) expect(await backups().make({})).toEqual({ ok: false, reason: 'failed' });
    const full = backups({ copy: async () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } });
    expect(await full.make({})).toEqual({ ok: false, reason: 'no_space' });
    expect(readdirSync(join(home, 'backups'))).toEqual([]);
  });

  it('refuses before it copies when the disk has not the room', async () => {
    const big = join(home, 'studio', 'big');
    writeFileSync(big, '');
    truncateSync(big, 8 * 1024 ** 4);
    const copy = vi.fn();
    expect(await backups({ copy }).make({})).toEqual({ ok: false, reason: 'no_space' });
    expect(copy).not.toHaveBeenCalled();
  });

  it('never lists the partial one of a dead Ledge, and the next backup clears it', async () => {
    write(join(home, 'backups/ledge-20261201-000000.partial/openrig.sqlite'), 'half');
    expect(await backups().list()).toEqual([]);
    const { id } = await made();
    expect(readdirSync(join(home, 'backups'))).toEqual([id]);
  });
});

describe('copyDatabase', () => {
  const to = () => join(mkdtempSync(join(tmpdir(), 'copy-')), 'c.sqlite');

  linuxOnly('posix-modes')('goes through VACUUM INTO on a Node without backup()', async () => {
    const dest = to();
    const { backup: _, ...old } = sqlite;
    expect(await copyDatabase(join(home, 'openrig.sqlite'), dest, old)).toEqual({ ok: true, rows: { events: 2, 'odd "name': 0 } });
    expect(rows(dest)).toEqual(['early', 'late']);
    expect(mode(dest)).toBe(0o600);
  });

  it('refuses a copy that misses rows, though it is a sound database', async () => {
    const backup = (async (_db: unknown, path: string) => { db(path).exec('CREATE TABLE events(id INTEGER PRIMARY KEY, what TEXT); CREATE TABLE "odd ""name"(a); INSERT INTO events(what) VALUES (\'early\')'); return 1; }) as unknown as typeof sqlite.backup;
    expect(await copyDatabase(join(home, 'openrig.sqlite'), to(), { DatabaseSync: sqlite.DatabaseSync, backup })).toMatchObject({ ok: false, reason: 'not_whole' });
  });

  it('refuses the copy of a broken database', async () => {
    const d = db(join(home, 'broken.sqlite'));
    d.exec("CREATE TABLE t(a TEXT); CREATE INDEX i ON t(a); WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<2000) INSERT INTO t SELECT 'row ' || x FROM n");
    d.close();
    const bytes = readFileSync(join(home, 'broken.sqlite'));
    bytes.fill(0x41, 5 * 4096, 6 * 4096);
    writeFileSync(join(home, 'broken.sqlite'), bytes);
    expect(await copyDatabase(join(home, 'broken.sqlite'), to())).toMatchObject({ ok: false, reason: 'not_whole' });
  });
});

linuxOnlySuite('linux-flow')('list, folder, remove', () => {
  const hand = () => {
    write(join(home, 'openrig.sqlite.before-0.8.1'), 'x'.repeat(10));
    write(join(home, 'openrig.sqlite.before-0.8.1-wal'), 'x'.repeat(5));
    write(join(home, 'openrig.sqlite.before-trial'), 'x'.repeat(10));
    write(join(home, 'openrig.sqlite-wal.before-trial'), 'x'.repeat(7));
    write(join(home, 'openrig.sqlite-shm.before-trial'), 'x');
    write(join(home, 'backups/openrig-before-0.7.7.sqlite'), 'x'.repeat(20));
    write(join(home, 'backups/openrig-before-0.7.7.sqlite-wal'), 'x'.repeat(3));
    write(join(home, 'backups/managed-refresh/a'), 'not a backup');
    utimesSync(join(home, 'openrig.sqlite.before-0.8.1'), 3000, 3000);
    utimesSync(join(home, 'openrig.sqlite.before-trial'), 2000, 2000);
    utimesSync(join(home, 'backups/openrig-before-0.7.7.sqlite'), 1000, 1000);
  };

  it('is empty without a backups folder', async () => { expect(await backups().list()).toEqual([]); });

  it('lists the newest first, those made by hand with their -wal', async () => {
    hand();
    const { id, dir } = await made();
    const list = await backups().list();
    expect(list).toEqual([
      { id, at: T, bytes: expect.any(Number), by: 'ledge', from: '0.8.1', to: '0.8.3', deletable: true },
      { id: 'openrig.sqlite.before-0.8.1', at: 3_000_000, bytes: 15, by: 'hand', deletable: true },
      { id: 'openrig.sqlite.before-trial', at: 2_000_000, bytes: 18, by: 'hand', deletable: true },
      { id: 'openrig-before-0.7.7.sqlite', at: 1_000_000, bytes: 23, by: 'hand', deletable: true }
    ]);
    expect(list[0]!.bytes).toBeGreaterThanOrEqual(statSync(join(dir, 'openrig.sqlite')).size);
  });

  it('finds nothing outside the backups', async () => {
    const b = backups();
    write(join(home, 'backups/managed-refresh/a'), 'kept');
    symlinkSync(join(home, 'studio'), join(home, 'backups/ledge-20261201-000000'));
    for (const id of ['', '.', '..', '../studio', 'ledge-20261222-213005/../../studio', '/etc', 'managed-refresh', 'openrig.sqlite', 'ledge-20261201-000000']) {
      expect(await b.remove(id)).toBe('not_found');
      expect(await b.folder(id)).toBeNull();
      expect(await b.restore(id, journal())).toEqual({ ok: false, reason: 'not_found' });
    }
    expect(existsSync(join(home, 'studio/data/page.md'))).toBe(true);
  });

  it('gives the folder that holds a backup', async () => {
    hand();
    const { id, dir } = await made();
    const b = backups();
    expect(await Promise.all([id, 'openrig.sqlite.before-trial', 'openrig-before-0.7.7.sqlite'].map(i => b.folder(i)))).toEqual([dir, home, join(home, 'backups')]);
  });

  it('removes that backup and nothing else', async () => {
    hand();
    const b = backups();
    const one = await made(b), two = await made(b);
    expect(await b.remove(one.id)).toBe('removed');
    expect(existsSync(one.dir)).toBe(false);
    expect(await b.remove('openrig.sqlite.before-trial')).toBe('removed');
    expect(readdirSync(home).filter(f => f.includes('before'))).toEqual(['openrig.sqlite.before-0.8.1', 'openrig.sqlite.before-0.8.1-wal']);
    expect(await b.remove(one.id)).toBe('not_found');
    expect((await b.list()).map(e => e.id)).toEqual([two.id, 'openrig.sqlite.before-0.8.1', 'openrig-before-0.7.7.sqlite']);
    expect(rows(join(home, 'openrig.sqlite'))).toEqual(['early', 'late']);
  });

  it("keeps the unfinished update's", async () => {
    const { id, dir } = await made();
    const b = backups({ keep: async () => id });
    expect((await b.list())[0]!.deletable).toBe(false);
    expect(await b.remove(id)).toBe('kept');
    expect(existsSync(join(dir, 'openrig.sqlite'))).toBe(true);
  });

  it('counts the free room', async () => { expect(await backups().freeBytes()).toBeGreaterThan(0); });
});

linuxOnlySuite('linux-flow')('restore', () => {
  const ASIDE = 'ledge-aside-20261222-220000';
  const later = (more = {}) => backups({ now: () => new Date(2026, 11, 22, 22, 0, 0).getTime(), ...more });

  /** A backup, then a new version's writes: rows, some only in the -wal, a new Studio and a plugin more. OpenRig then died. */
  async function converted(): Promise<string> {
    const live = home;
    const { id } = await made();
    const d = open.at(-1)!;
    d.exec("ALTER TABLE events ADD COLUMN extra; INSERT INTO events(what) VALUES ('after')");
    write(join(home, 'studio/data/page.md'), 'new studio');
    write(join(home, 'plugins/new/hook.json'), 'new plugin');
    const wal = readFileSync(join(live, 'openrig.sqlite-wal')), shm = readFileSync(join(live, 'openrig.sqlite-shm')), main = readFileSync(join(live, 'openrig.sqlite'));
    d.close();
    writeFileSync(join(live, 'openrig.sqlite'), main); writeFileSync(join(live, 'openrig.sqlite-wal'), wal); writeFileSync(join(live, 'openrig.sqlite-shm'), shm);
    return id;
  }

  const expectReturned = (id: string) => {
    expect(readdirSync(home).sort()).toEqual(['backups', 'openrig.sqlite', 'plugins', 'studio']);
    expect(readdirSync(join(home, 'backups')).sort()).toEqual([id, ASIDE]);
    expect(rows(join(home, 'openrig.sqlite'))).toEqual(['early', 'late']);
    expect(readFileSync(join(home, 'studio/data/page.md'), 'utf8')).toBe('old studio');
    expect(readlinkSync(join(home, 'studio/current'))).toBe('/nowhere/at/all');
    expect(mode(join(home, 'studio/run.sh')) & 0o100).toBe(0o100);
    expect(readdirSync(join(home, 'plugins'))).toEqual(['core']);
    const aside = join(home, 'backups', ASIDE);
    expect(readFileSync(join(aside, 'studio/data/page.md'), 'utf8')).toBe('new studio');
    expect(readdirSync(join(aside, 'plugins')).sort()).toEqual(['core', 'new']);
    expect(mode(aside)).toBe(0o700);
    expect(rows(join(aside, 'openrig.sqlite'))).toEqual(['early', 'late', 'after']);
  };

  it('puts all of it back together, sets the rest aside, and keeps the backup', async () => {
    const id = await converted();
    const j = journal();
    expect(await later().restore(id, j)).toEqual({ ok: true });
    expect(readdirSync(join(home, 'backups', ASIDE)).sort()).toEqual(['openrig.sqlite', 'openrig.sqlite-shm', 'openrig.sqlite-wal', 'plugins', 'studio']);
    expect(['openrig.sqlite', 'openrig.sqlite-wal'].map(f => mode(join(home, 'backups', ASIDE, f)))).toEqual([0o600, 0o600]);
    expectReturned(id);
    expect(rows(join(home, 'backups', id, 'openrig.sqlite'))).toEqual(['early', 'late']);
    const [first] = await later().list();
    expect(first).toMatchObject({ id: ASIDE, by: 'aside', at: new Date(2026, 11, 22, 22, 0, 0).getTime(), deletable: true });
    expect(first!.bytes).toBeGreaterThan(0);
  });

  it.each([true, false])('ends the same after a death around each move in turn (move made: %s)', async moveMade => {
    let deaths = 0;
    for (let n = 1; ; n++) {
      open.length = 0;
      openrig();
      const id = await converted();
      const j = journal();
      Object.assign(crash, { left: n, made: moveMade, dead: false });
      const first = await later().restore(id, j);
      const died = crash.dead;
      Object.assign(crash, { left: Infinity, dead: false });
      if (!died) { expect(first).toEqual({ ok: true }); break; }
      deaths++;
      expect(first).toEqual({ ok: false, reason: 'failed' });
      expect(j.moves.length).toBeGreaterThan(0);
      expect(await later({ now: () => T + 9e6 }).restore(id, j)).toEqual({ ok: true });
      expectReturned(id);
      // Once more on a journal that is done: OpenRig has written since, and nothing of it moves.
      const d = db(join(home, 'openrig.sqlite'));
      d.exec("PRAGMA journal_mode=WAL; INSERT INTO events(what) VALUES ('since')");
      const before = tree(home);
      expect(await later().restore(id, j)).toEqual({ ok: true });
      expect(tree(home)).toEqual(before);
      expect(rows(join(home, 'openrig.sqlite'))).toEqual(['early', 'late', 'since']);
    }
    expect(deaths).toBe(8);
  }, 60_000);

  it('moves nothing when a finished return is run again, its aside removed', async () => {
    const id = await converted();
    const j = journal();
    const b = later();
    expect(await b.restore(id, j)).toEqual({ ok: true });
    expect(await b.remove(ASIDE)).toBe('removed');
    const before = tree(home);
    expect(await b.restore(id, j)).toEqual({ ok: true });
    expect(tree(home)).toEqual(before);
    expect(rows(join(home, 'openrig.sqlite'))).toEqual(['early', 'late']);
  });

  it('says failed, not ok, when a finished return has no database at its place', async () => {
    const id = await converted();
    const j = journal();
    await later().restore(id, j);
    rmSync(join(home, 'openrig.sqlite'));
    expect(await later().restore(id, j)).toEqual({ ok: false, reason: 'failed' });
  });

  it("keeps an unfinished return's aside, and does not take away again the Studio it put back", async () => {
    const id = await converted();
    const j = journal();
    Object.assign(crash, { left: 6, made: true, dead: false }); // five aside, then Studio in
    await later().restore(id, j);
    Object.assign(crash, { left: Infinity, dead: false });
    expect(readFileSync(join(home, 'studio/data/page.md'), 'utf8')).toBe('old studio');
    const b = later();
    expect((await b.list()).find(e => e.id === ASIDE)!.deletable).toBe(false);
    expect(await b.remove(ASIDE)).toBe('kept');
    rmSync(join(home, 'backups', ASIDE), { recursive: true }); // by hand
    expect(await b.restore(id, j)).toEqual({ ok: true });
    expect(readFileSync(join(home, 'studio/data/page.md'), 'utf8')).toBe('old studio');
    expect(readdirSync(join(home, 'plugins'))).toEqual(['core']);
    expect(rows(join(home, 'openrig.sqlite'))).toEqual(['early', 'late']);
    expect(existsSync(join(home, 'backups', ASIDE))).toBe(false);
  });

  it('puts the modes back as they were', async () => {
    chmodSync(join(home, 'studio/data'), 0o750);
    chmodSync(join(home, 'studio/data/page.md'), 0o440);
    chmodSync(join(home, 'plugins'), 0o711);
    const { id } = await made();
    expect(await later().restore(id, journal())).toEqual({ ok: true });
    expect(['studio/data', 'studio/data/page.md', 'studio/run.sh', 'plugins', 'plugins/core/hook.json'].map(f => mode(join(home, f)))).toEqual([0o750, 0o440, 0o755, 0o711, 0o644]);
  });

  it.each([
    ['is another one', 'CREATE TABLE events(id INTEGER PRIMARY KEY, what TEXT)'],
    ['has no table', '']
  ])('refuses a sound database that %s', async (_what, sql) => {
    const { id, dir } = await made();
    rmSync(join(dir, 'openrig.sqlite'));
    writeFileSync(join(dir, 'openrig.sqlite'), '');
    if (sql) { const d = db(join(dir, 'openrig.sqlite')); d.exec(sql); d.close(); }
    const j = journal();
    expect(await later().restore(id, j)).toEqual({ ok: false, reason: 'failed' });
    expect(j.moves).toEqual([]);
    expect(rows(join(home, 'openrig.sqlite'))).toEqual(['early', 'late']);
  });

  it('refuses a backup that lost a file', async () => {
    const { id, dir } = await made();
    rmSync(join(dir, 'studio/data/page.md'));
    expect(await later().restore(id, journal())).toEqual({ ok: false, reason: 'failed' });
    expect(existsSync(join(home, 'studio/data/page.md'))).toBe(true);
  });

  it('clears what dead returns prepared, whatever their backup', async () => {
    const { id } = await made();
    write(join(home, 'backups/ledge-20261201-000000.restoring/openrig.sqlite'), 'half');
    expect(await later().restore(id, journal())).toEqual({ ok: true });
    expect(readdirSync(join(home, 'backups')).sort()).toEqual([id, ASIDE]);
  });

  it('says why a backup does not go back', async () => {
    const { id } = await made();
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const b = later({ copy: async () => ({ ok: false, reason: 'no_space', detail: 'database or disk is full' }) });
    await b.restore(id, journal());
    expect(said.mock.calls.flat().join()).toContain('no_space (database or disk is full)');
    said.mockRestore();
  });

  it('sets aside an empty database that something made meanwhile, with its -wal', async () => {
    const id = await converted();
    const j = journal();
    Object.assign(crash, { left: 5, made: true, dead: false });
    await later().restore(id, j);
    Object.assign(crash, { left: Infinity, dead: false });
    expect(existsSync(join(home, 'openrig.sqlite'))).toBe(false);
    write(join(home, 'openrig.sqlite'), 'intruder');
    write(join(home, 'openrig.sqlite-wal'), 'intruder wal');
    expect(await later().restore(id, j)).toEqual({ ok: true });
    expectReturned(id);
    expect(readFileSync(join(home, 'backups', ASIDE, 'other-1/openrig.sqlite'), 'utf8')).toBe('intruder');
    expect(readFileSync(join(home, 'backups', ASIDE, 'other-1/openrig.sqlite-wal'), 'utf8')).toBe('intruder wal');
  });

  it('puts the database back where it was taken from, on another disk too', async () => {
    const shm = '/dev/shm';
    const away = mkdtempSync(join(existsSync(shm) && statSync(shm).dev !== statSync(home).dev ? shm : tmpdir(), 'openrig-db-'));
    try {
      const path = join(away, 'rig.db');
      const d = db(path);
      d.exec("CREATE TABLE events(id INTEGER PRIMARY KEY, what TEXT); INSERT INTO events(what) VALUES ('mine')");
      writeFileSync(join(home, 'daemon.json'), JSON.stringify({ db: path }));
      const { id } = await made();
      d.exec("INSERT INTO events(what) VALUES ('after')");
      d.close();
      rmSync(join(home, 'daemon.json')); // OpenRig takes it away when it stops
      expect(await later().restore(id, journal())).toEqual({ ok: true });
      expect(readdirSync(away)).toEqual(['rig.db']);
      expect(rows(path)).toEqual(['mine']);
      expect(rows(join(home, 'backups', ASIDE, 'openrig.sqlite'))).toEqual(['mine', 'after']);
      expect(rows(join(home, 'openrig.sqlite'))).toEqual(['early', 'late']);
    } finally { rmSync(away, { recursive: true, force: true }); }
  });

  it('touches nothing when the backup is damaged or incomplete', async () => {
    const id = await converted();
    const saved = join(home, 'backups', id, 'openrig.sqlite');
    const good = readFileSync(saved), before = tree(home);
    writeFileSync(saved, 'not a database at all');
    const j = journal();
    expect(await later().restore(id, j)).toEqual({ ok: false, reason: 'failed' });
    expect(tree(home)).toEqual(before);
    writeFileSync(saved, good);
    renameSync(join(home, 'backups', id, 'studio'), join(home, 'studio-lost'));
    expect(await later().restore(id, j)).toEqual({ ok: false, reason: 'failed' });
    expect(readFileSync(join(home, 'studio/data/page.md'), 'utf8')).toBe('new studio');
    expect(j.moves).toEqual([]);
  });

  it("refuses the journal of another backup's return", async () => {
    const id = await converted();
    const j = journal();
    await j.plan([{ from: join(home, 'studio'), to: join(home, 'x') }]);
    expect(await later().restore(id, j)).toEqual({ ok: false, reason: 'failed' });
    expect(existsSync(join(home, 'studio'))).toBe(true);
  });

  it('puts back only what an update of Ledge saved', async () => {
    write(join(home, 'openrig.sqlite.before-x'), 'x');
    write(join(home, 'backups', ASIDE, 'openrig.sqlite'), 'x');
    expect(await backups().restore('openrig.sqlite.before-x', journal())).toEqual({ ok: false, reason: 'not_ledge' });
    expect(await backups().restore(ASIDE, journal())).toEqual({ ok: false, reason: 'not_ledge' });
  });
});
