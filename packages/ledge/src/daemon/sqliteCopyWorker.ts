import { closeSync, openSync } from 'node:fs';
import * as sqlite from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { parentPort, workerData } from 'node:worker_threads';

/** `rows`: how many rows each table of the copy has. */
export type CopyResult = { ok: true; rows: Record<string, number> } | { ok: false; reason: 'not_whole' | 'no_space' | 'failed'; detail?: string };

/** `node:sqlite`, whose `backup()` exists from Node 22.16 only. */
export type SqliteApi = Pick<typeof sqlite, 'DatabaseSync'> & Partial<Pick<typeof sqlite, 'backup'>>;

const SQLITE_CORRUPT = 11, SQLITE_FULL = 13, SQLITE_NOTADB = 26;
/** Every page in one step: a copy made in several starts again at each write of OpenRig, and may never end. */
const ALL_PAGES = 0x7fffffff;

/** Why a copy failed: a full disk and a damaged database are told apart from the rest. */
function copyFailure(e: unknown): CopyResult {
  const { code, errcode = 0, message } = e as { code?: string; errcode?: number; message?: string };
  const primary = errcode & 0xff; // an extended code says more in its other bits
  const reason = code === 'ENOSPC' || primary === SQLITE_FULL ? 'no_space' : primary === SQLITE_CORRUPT || primary === SQLITE_NOTADB ? 'not_whole' : 'failed';
  return { ok: false, reason, detail: message ?? String(e) };
}

/** The number of rows of each table. A virtual table is left out: its rows live in plain tables beside it, which are counted. */
function rowCounts(db: sqlite.DatabaseSync): Record<string, number> {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name").all();
  return Object.fromEntries(tables.map(({ name }) => [String(name), Number(db.prepare(`SELECT count(*) AS n FROM "${String(name).replaceAll('"', '""')}"`).get()!.n)]));
}

/** What another connection's commit changes. */
const dataVersion = (db: sqlite.DatabaseSync) => db.prepare('PRAGMA data_version').get()!.data_version;

/**
 * Copies the database `source` to the new file `dest` through SQLite, so that the rows still in the `-wal` come too, then checks
 * the copy: sound, with at least one table, and as many rows in each as the source. `source` is opened for reading only, and may be in use. The copy
 * is one file, with no `-wal` beside it. A copy that is not `ok` is the caller's to remove.
 */
export async function copyDatabase(source: string, dest: string, api: SqliteApi = sqlite): Promise<CopyResult> {
  let from: sqlite.DatabaseSync | undefined, copy: sqlite.DatabaseSync | undefined;
  try {
    closeSync(openSync(dest, 'wx', 0o600)); // never wider, not even while SQLite writes it
    from = new api.DatabaseSync(source, { readOnly: true });
    from.exec('PRAGMA busy_timeout = 10000');
    let expected: Record<string, number> | undefined;
    if (api.backup) {
      // The count and the copy read the same moment, whatever OpenRig writes meanwhile.
      from.exec('BEGIN');
      expected = rowCounts(from);
      await api.backup(from, dest, { rate: ALL_PAGES });
      from.exec('COMMIT');
    } else {
      // VACUUM runs in no transaction: the counts are compared only when nobody wrote in between.
      const before = dataVersion(from), counts = rowCounts(from);
      from.prepare('VACUUM INTO ?').run(dest);
      if (dataVersion(from) === before) expected = counts;
    }
    copy = new api.DatabaseSync(dest);
    copy.exec('PRAGMA journal_mode = DELETE');
    const verdict = copy.prepare('PRAGMA integrity_check').all();
    if (verdict.length !== 1 || verdict[0]!.integrity_check !== 'ok') return { ok: false, reason: 'not_whole', detail: 'integrity_check' };
    const rows = rowCounts(copy);
    if (!Object.keys(rows).length) return { ok: false, reason: 'not_whole', detail: 'no table' };
    if (expected && !isDeepStrictEqual(rows, expected)) return { ok: false, reason: 'not_whole', detail: 'rows are missing' };
    return { ok: true, rows };
  } catch (e) {
    return copyFailure(e);
  } finally {
    for (const db of [copy, from]) { try { db?.close(); } catch { /* the copy's verdict stands */ } }
  }
}

/** One copy per worker (`openrigBackups.ts` starts it): SQLite's calls block their thread, which must not be the daemon's. */
const job = (workerData as { sqliteCopy?: { source: string; dest: string } } | null)?.sqliteCopy;
if (parentPort && job) parentPort.postMessage(await copyDatabase(job.source, job.dest));
