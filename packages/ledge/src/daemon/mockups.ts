import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { MOCKUP_SHOTS_MAX, MOCKUPS_MAX, MOCKUPS_RECENT, mockupKind, type Mockup, type MockupFile, type ThreadItem } from '@ledge/protocol';
import { hostAllowed } from '../auth.js';

/**
 * « Ouvrir les maquettes » (contract state/pr/k-maquettes-contract.md): the daemon lists a session's or a card's mockups and serves
 * each on 127.0.0.1 behind a read key of its folder, so a Ledge tab or Chrome opens it. The daemon token never goes in a URL.
 */

/** The URL prefix the daemon's HTTP server hands to `MockupKeys.serve`. */
export const MOCKUP_ROUTE = '/mockup/';
/** A key lives this long after a list last handed it out; a restart forgets every key. */
export const MOCKUP_KEY_TTL_MS = 12 * 60 * 60 * 1000;
/** The largest file served. */
export const MOCKUP_FILE_MAX = 32 * 1024 * 1024;
/** A project's walk: folder depth below `docs/mockups/`, and entries read. */
const WALK_DEPTH = 6;
const WALK_ENTRIES = 5000;
/** A card's mockups: at most so many, and so many bytes of JSON, which keeps the card's detail under its frame size
 *  (the rest of the detail has `DETAIL_BYTES`, 512 KiB, and a frame over 4 MiB ends the connection). */
export const CARD_MOCKUPS_MAX = 50;
export const CARD_MOCKUPS_BYTES = 256 * 1024;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf'
};
/** The served type of a file name, or undefined when it is not served. */
export const mockupType = (file: string): string | undefined => TYPES[extname(file).toLowerCase()];

/** The nearest `…/docs/mockups` folder holding a path, else the nearest `mockups` one (a mission's `slices/01/mockups/`): a page's images
 *  and styles are beside it, so its folder is served, not the page alone. Undefined outside any. */
export function mockupsRoot(file: string): string | undefined {
  let plain: string | undefined;
  for (let d = dirname(file); d !== dirname(d); d = dirname(d)) {
    if (basename(d) !== 'mockups') continue;
    if (basename(dirname(d)) === 'docs') return d;
    plain ??= d;
  }
  return plain;
}

interface Key { key: string; root: string; file: boolean; until: number }

export interface MockupKeys {
  /** The URL of a file on disk (absolute): its `docs/mockups` folder's key, else a key for the file alone. Hands the key out again. */
  urlOf(file: string): string;
  /** Answers a request below `MOCKUP_ROUTE`; false for any other path, left to the caller. */
  serve(req: IncomingMessage, res: ServerResponse): boolean;
}

export function createMockupKeys(o: { port: () => number; allowOrigin: (origin: string) => boolean; now?: () => number; ttlMs?: number }): MockupKeys {
  const now = o.now ?? Date.now, ttl = o.ttlMs ?? MOCKUP_KEY_TTL_MS;
  const byRoot = new Map<string, Key>(), byKey = new Map<string, Key>();
  const sweep = (): void => { const t = now(); for (const k of byKey.values()) if (k.until <= t) { byKey.delete(k.key); byRoot.delete(k.root); } };
  const keyFor = (root: string, file: boolean): Key => {
    sweep();
    let k = byRoot.get(root);
    if (!k) { k = { key: randomBytes(16).toString('base64url'), root, file, until: 0 }; byRoot.set(root, k); byKey.set(k.key, k); }
    k.until = now() + ttl;
    return k;
  };
  const urlOf = (file: string): string => {
    const root = mockupsRoot(file), k = keyFor(root ?? file, !root);
    const rel = root ? relative(root, file).split(sep) : [basename(file)];
    return `http://127.0.0.1:${o.port()}${MOCKUP_ROUTE}${k.key}/${rel.map(encodeURIComponent).join('/')}`;
  };

  const send = (res: ServerResponse, code: number, extra: Record<string, string> = {}): void => {
    const body = `${code}\n`;
    res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(body);
  };
  /** The file a request names, or the status that refuses it. */
  const target = async (raw: string): Promise<{ file: string; size: number } | number> => {
    const parts = raw.slice(MOCKUP_ROUTE.length).split('/');
    const k = byKey.get(parts[0] ?? '');
    if (!k || k.until <= now()) return 404;
    const segs: string[] = [];
    for (const p of parts.slice(1)) {
      let s: string;
      try { s = decodeURIComponent(p); } catch { return 404; }
      if (!s || s === '.' || s === '..' || /[/\\\0]/.test(s)) return 404;
      segs.push(s);
    }
    if (!segs.length) return 404;
    if (k.file && (segs.length !== 1 || segs[0] !== basename(k.root))) return 404;
    const file = k.file ? k.root : join(k.root, ...segs);
    if (!mockupType(file)) return 404;
    try {
      const [real, realRoot] = await Promise.all([realpath(file), realpath(k.root)]);
      if (k.file ? real !== realRoot : !real.startsWith(realRoot + sep)) return 404;
      const st = await stat(real);
      if (!st.isFile()) return 404;
      if (st.size > MOCKUP_FILE_MAX) return 413;
      return { file: real, size: st.size };
    } catch { return 404; }
  };
  const serve = (req: IncomingMessage, res: ServerResponse): boolean => {
    const url = req.url ?? '/', q = url.indexOf('?'), raw = q < 0 ? url : url.slice(0, q);
    if (!raw.startsWith(MOCKUP_ROUTE)) return false;
    req.resume();
    if (!hostAllowed(req.headers.host)) { send(res, 403); return true; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, { Allow: 'GET, HEAD' }); return true; }
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    // Desktop's own origins read the answer (a HEAD before the preview: a 404 in a cross-origin frame says nothing); a served page cannot.
    const cors: Record<string, string> = { Vary: 'Origin', ...(origin && o.allowOrigin(origin) ? { 'Access-Control-Allow-Origin': origin } : {}) };
    void target(raw).then(t => {
      if (typeof t === 'number') return send(res, t, cors);
      res.writeHead(200, { 'Content-Type': mockupType(t.file)!, 'Content-Length': t.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...cors });
      if (req.method === 'HEAD') return void res.end();
      const stream = createReadStream(t.file);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    }, () => send(res, 500, cors));
    return true;
  };
  return { urlOf, serve };
}

// ── Dates ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Git = (cwd: string, args: string[]) => Promise<string | null>;
const runGit: Git = (cwd, args) => new Promise(done => {
  execFile('git', ['-C', cwd, ...args], { timeout: 10_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, out) => done(err ? null : out));
});

/** When a file last changed, as the list shows it: a tracked, unmodified file's last commit (a clone's files all date from the checkout),
 *  else its modification time. */
export interface MockupDates { at(file: string): Promise<string | undefined>; root(dir: string): Promise<string | null> }

export function createMockupDates(o: { git?: Git; now?: () => number; ttlMs?: number } = {}): MockupDates {
  const git = o.git ?? runGit, now = o.now ?? Date.now, ttl = o.ttlMs ?? 60_000;
  const roots = new Map<string, { at: number; root: Promise<string | null> }>();
  const repos = new Map<string, { at: number; head: string; map: Promise<{ commits: Map<string, number>; dirty: Set<string> } | null> }>();
  /** Every cached answer is a promise, so the many `at()` of one list share one git per question, even while it runs. */
  const heads = new Map<string, { at: number; head: Promise<string> }>();
  const root = (dir: string): Promise<string | null> => {
    const had = roots.get(dir);
    if (had && now() - had.at < ttl) return had.root;
    const r = git(dir, ['rev-parse', '--show-toplevel']).then(out => out?.trim() || null);
    roots.set(dir, { at: now(), root: r });
    return r;
  };
  const headAt = (top: string): Promise<string> => {
    const had = heads.get(top);
    if (had && now() - had.at < ttl) return had.head;
    const h = git(top, ['rev-parse', 'HEAD']).then(out => out?.trim() ?? '');
    heads.set(top, { at: now(), head: h });
    return h;
  };
  const load = async (top: string): Promise<{ commits: Map<string, number>; dirty: Set<string> } | null> => {
    const head = await headAt(top);
    // The first caller back from the shared HEAD sets the entry before the others run: they reuse its load.
    const had = repos.get(top);
    if (had && had.head === head && now() - had.at < ttl) return had.map;
    const map = (async () => {
      const [log, status] = await Promise.all([
        // Unquoted paths: by default git writes a non-ASCII name as "docs/mockups/r\303\251glages.html", which would never match.
        git(top, ['-c', 'core.quotePath=false', 'log', '--format=%x01%ct', '--name-only', '--no-renames', '--', 'docs/mockups']),
        git(top, ['status', '--porcelain', '-z', '-uall', '--', 'docs/mockups'])
      ]);
      if (log === null) return null;
      const commits = new Map<string, number>();
      let t = 0;
      for (const line of log.split('\n')) {
        if (line.startsWith('\x01')) { t = Number(line.slice(1)) * 1000; continue; }
        if (line && !commits.has(line)) commits.set(line, t);
      }
      const dirty = new Set<string>();
      for (const e of (status ?? '').split('\0')) if (e.length > 3) dirty.add(e.slice(3));
      return { commits, dirty };
    })();
    repos.set(top, { at: now(), head, map });
    return map;
  };
  const at = async (file: string): Promise<string | undefined> => {
    const mtime = await stat(file).then(s => s.mtime.toISOString(), () => undefined);
    if (!mtime) return undefined;
    const top = await root(dirname(file));
    if (!top) return mtime;
    const m = await load(top);
    const rel = relative(top, file).split(sep).join('/');
    const t = m && !m.dirty.has(rel) ? m.commits.get(rel) : undefined;
    return t ? new Date(t).toISOString() : mtime;
  };
  return { at, root };
}

// ── Lists ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `x.html`, `x.dc.html` → `x`; a PNG keeps its name without `.png`. */
const baseOf = (name: string): string => name.replace(/(\.dc)?\.html?$/i, '').replace(/\.png$/i, '');
const isPng = (name: string) => mockupKind(name) === 'png';
/** A PNG is a screenshot of a mockup of the same folder named `<base>.png` or `<base>-….png`; the longest base wins. */
function headOf(png: string, heads: readonly string[]): string | undefined {
  const n = png.toLowerCase();
  let best: string | undefined;
  for (const h of heads) {
    const b = baseOf(h).toLowerCase();
    if ((n === `${b}.png` || n.startsWith(`${b}-`)) && (!best || b.length > baseOf(best).length)) best = h;
  }
  return best;
}

interface Folder { pngs: string[]; heads: string[] }
/** The mockup files of folders, by folder: read once per list. */
async function folderOf(dir: string, cache: Map<string, Promise<Folder>>): Promise<Folder> {
  let f = cache.get(dir);
  if (!f) {
    f = readdir(dir, { withFileTypes: true }).then(es => {
      const names = es.filter(e => e.isFile()).map(e => e.name).filter(n => mockupKind(n));
      return { pngs: names.filter(isPng), heads: names.filter(n => !isPng(n)) };
    }, () => ({ pngs: [], heads: [] }));
    cache.set(dir, f);
  }
  return f;
}

interface Build { keys: MockupKeys; dates: MockupDates; folders: Map<string, Promise<Folder>>; local: boolean }
const fileOf = (b: Build, path: string): MockupFile => ({ path, name: basename(path), ...(b.local ? { url: b.keys.urlOf(path) } : {}) });

/** One mockup as the list shows it, from a file that exists (or not: `missing`). */
async function mockupOf(b: Build, path: string, extra: Pick<Mockup, 'source'> & Partial<Pick<Mockup, 'seat' | 'ref'>>, exists: boolean): Promise<Mockup> {
  const name = basename(path), kind = mockupKind(name) ?? 'html';
  if (!exists) return { path, name, kind, ...extra, missing: true };
  const dir = dirname(path), f = await folderOf(dir, b.folders), at = await b.dates.at(path);
  const out: Mockup = { path, name, kind, ...extra, ...(at ? { at } : {}) };
  if (kind !== 'canvas' && b.local) out.url = b.keys.urlOf(path);
  if (kind !== 'png') {
    const base = baseOf(name).toLowerCase();
    const shots = f.pngs.filter(p => headOf(p, f.heads) === name)
      .sort((x, y) => Number(y.toLowerCase() === `${base}.png`) - Number(x.toLowerCase() === `${base}.png`) || x.localeCompare(y))
      .slice(0, MOCKUP_SHOTS_MAX);
    if (shots.length) out.shots = shots.map(s => fileOf(b, join(dir, s)));
  }
  if (kind === 'canvas') {
    const exp = f.heads.find(h => h.toLowerCase() === `${baseOf(name).toLowerCase()}.html`);
    if (exp) out.export = fileOf(b, join(dir, exp));
    out.dir = dir;
  }
  return out;
}

/** The mockup a file stands for in a list: itself, or the page whose screenshot it is. */
async function headPath(path: string, folders: Map<string, Promise<Folder>>): Promise<string> {
  const name = basename(path);
  if (!isPng(name)) return path;
  const f = await folderOf(dirname(path), folders), h = headOf(name, f.heads);
  return h ? join(dirname(path), h) : path;
}

const exists = (p: string): Promise<boolean> => stat(p).then(s => s.isFile(), () => false);
const newestFirst = (a: Mockup, b: Mockup) => (b.at ?? '').localeCompare(a.at ?? '') || a.name.localeCompare(b.name);

/** The files a session's successful actions wrote under a `docs/mockups/`, the last action of each deciding (a delete removes it). */
export function writtenMockups(items: readonly ThreadItem[], cwd: string): string[] {
  const last = new Map<string, boolean>();
  for (const item of items) {
    if (item.kind !== 'tool' || item.status !== 'success') continue;
    for (const f of item.files) {
      const abs = (p: string) => (isAbsolute(p) ? resolve(p) : resolve(cwd, p));
      if (f.from) last.set(abs(f.from), false);
      const p = abs(f.path);
      last.delete(p);
      last.set(p, f.change !== 'delete');
    }
  }
  return [...last].filter(([p, kept]) => kept && mockupKind(p) && p.split(sep).join('/').includes('/docs/mockups/')).map(([p]) => p);
}

/** The project's mockup files below `docs/mockups/`, without following a symlinked folder. */
async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  let read = 0;
  const go = async (dir: string, depth: number): Promise<void> => {
    if (depth > WALK_DEPTH || read >= WALK_ENTRIES) return;
    const es = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of es) {
      if (++read > WALK_ENTRIES) return;
      if (e.isDirectory()) await go(join(dir, e.name), depth + 1);
      else if (e.isFile() && mockupKind(e.name)) out.push(join(dir, e.name));
    }
  };
  await go(root, 0);
  return out;
}

/** The `docs/mockups/` of the project a session works in: its repository's (workdir, then cwd), else directly below the folder. */
async function projectMockups(dirs: readonly string[], dates: MockupDates): Promise<string | undefined> {
  for (const d of dirs) {
    const top = await dates.root(d), m = join(top ?? d, 'docs', 'mockups');
    const st = await lstat(m).catch(() => null);
    if (st?.isDirectory()) return m;
  }
  return undefined;
}

export interface MockupsDeps { keys: MockupKeys; dates: MockupDates; local?: boolean }

/** A session's list (contract §4.2): what it wrote, then its project's most recent, a screenshot grouped under its page. */
export async function sessionMockups(s: { cwd: string; workdir?: string }, items: readonly ThreadItem[], deps: MockupsDeps, o: { all?: boolean } = {}): Promise<{ items: Mockup[]; more: number }> {
  const b: Build = { keys: deps.keys, dates: deps.dates, folders: new Map(), local: deps.local ?? true };
  const written = new Set<string>();
  for (const p of writtenMockups(items, s.workdir ?? s.cwd)) written.add(await headPath(p, b.folders));
  const mine = (await Promise.all([...written].map(async p => mockupOf(b, p, { source: 'session' }, await exists(p))))).sort(newestFirst);
  const root = await projectMockups([...new Set([s.workdir, s.cwd].filter((d): d is string => !!d))], b.dates);
  const heads = new Set<string>();
  if (root) for (const p of await walk(root)) { const h = await headPath(p, b.folders); if (!written.has(h)) heads.add(h); }
  const dated = await Promise.all([...heads].map(async p => ({ p, at: await b.dates.at(p) })));
  dated.sort((x, y) => (y.at ?? '').localeCompare(x.at ?? '') || x.p.localeCompare(y.p));
  const shown = dated.slice(0, o.all ? MOCKUPS_MAX : MOCKUPS_RECENT);
  const project = await Promise.all(shown.map(({ p }) => mockupOf(b, p, { source: 'project' }, true)));
  return { items: [...mine, ...project], more: dated.length - shown.length };
}

/** A card's evidence path, as a file to look for; null when it is no mockup (a URL, a share, another kind).
 *  A drive path (`C:\\…`, `C:/…`) is a file for a daemon on Windows; elsewhere it names no file this daemon can read. */
export function evidencePath(ref: string, windows = process.platform === 'win32'): string | null {
  const p = ref.trim().replace(/[?#].*$/, '');
  if (!p || p.includes('\0') || /^\\\\/.test(p)) return null;
  const drive = /^[a-z]:[\\/]/i.test(p);
  if (drive ? !windows : /^[a-z][a-z0-9+.-]*:/i.test(p)) return null;
  return mockupKind(p) ? p : null;
}

/** The distinct mockup evidence of rows (`BoardCard.mockups`): no disk read, so a missing one counts too. Desktop drew it on the card up to
 *  0.88.0; it stays on the wire for those. */
export function evidenceCount(refs: Iterable<string | null | undefined>): number {
  const seen = new Set<string>();
  for (const r of refs) { const p = r ? evidencePath(r) : null; if (p) seen.add(p); }
  return seen.size;
}

/** What a card's row says of its mockups: its evidence, and its text, where agents write the paths they do not declare. */
export interface CardRow { /** `evidenceRef`. */ ref?: string; /** Who gives the evidence (« preuve de {siège} »). */ seat: string; /** The seat that wrote the row: it gives what its text cites. */ by?: string; /** Its title, body and detail. */ text?: string }

/** The most paths read from one row's text, the most folders its relative paths are looked for in, and the longest path read (the
 *  expressions below are quadratic on a run of dots). */
const CITED_MAX = 40;
const BASES_MAX = 64;
const CITED_LENGTH = 1024;
/** The files looked at for one card's citations: past it, the older rows' stay out, so a long mission still opens at once. */
const CITED_STATS = 2000;
const absolute = (p: string, windows: boolean): boolean => p.startsWith('/') || p.startsWith('~/') || (windows && /^[a-z]:[\\/]/i.test(p));
/** A project's whole `docs/mockups`: every mockup it ever had, which says nothing of this card. */
const isLibrary = (dir: string): boolean => basename(dir) === 'mockups' && basename(dirname(dir)) === 'docs';
const saysMockup = (name: string): boolean => !!mockupKind(name) && /maquette|mockup/i.test(name);

/** The mockups a text cites, as written: a file under a `mockups` folder (or named « maquette », « mockup »), such a folder or one below
 *  it (`docs/mockups/lot-6/`, `…/captures/*.png`), never a project's whole `docs/mockups/`. `bases`: the folders its absolute paths name,
 *  nearest first, since « docs/mockups/lot-6/ dans le même worktree » is relative to one of them. */
export function citedMockups(text: string, windows = process.platform === 'win32'): { paths: string[]; bases: string[] } {
  const paths = new Set<string>(), bases = new Set<string>();
  // A path in backticks may hold spaces; the words of a sentence do not.
  const quoted = [...text.matchAll(/`([^`\n]+)`/g)].map(x => x[1]!).filter(x => /\s/.test(x));
  for (const raw of [...quoted, ...text.match(/[^\s"'`<>()[\]{}|,;«»“”]+/g) ?? []]) {
    if (raw.length > CITED_LENGTH) continue;
    // Markdown's emphasis and the sentence's punctuation around the path, then `:12`, a line.
    let p = raw.replace(raw.endsWith('_') ? /^[*_]+/ : /^\*+/, '').replace(/[*_.:!?…]+$/, '').replace(/:\d+(:\d+)?$/, '').replace(/[?#].*$/, '');
    if (!p || p.includes('\0') || /^\\\\/.test(p) || (/^[a-z][a-z0-9+.-]*:/i.test(p) && !absolute(p, windows))) continue;
    if (!/[\\/]/.test(p) && !mockupKind(p)) continue;
    // A glob names its folder.
    const star = p.indexOf('*');
    if (star >= 0) p = p.slice(0, Math.max(p.lastIndexOf('/', star), p.lastIndexOf('\\', star)) + 1);
    const segs = p.split(/[\\/]/).filter(Boolean);
    if (absolute(p, windows) && segs.length > 1) {
      for (let d = p.replace(/[\\/]+$/, ''); bases.size < BASES_MAX && d !== dirname(d) && d !== '~'; d = dirname(d)) bases.add(d);
    }
    const library = segs.at(-1) === 'mockups' && segs.at(-2) === 'docs';
    if (paths.size < CITED_MAX && ((segs.includes('mockups') && !library) || saysMockup(segs.at(-1) ?? ''))) paths.add(p);
  }
  return { paths: [...paths], bases: [...bases] };
}

/** The mockups of a cited folder, screenshots under their page; a canvas nothing here shows (no screenshot) only when nothing else opens. */
async function folderHeads(dir: string, folders: Map<string, Promise<Folder>>): Promise<string[]> {
  const heads = new Set<string>(), drawn = new Set<string>();
  for (const p of await walk(dir)) { const h = await headPath(p, folders); heads.add(h); if (h !== p) drawn.add(h); }
  const all = [...heads].sort(), opens = all.filter(p => mockupKind(p) !== 'canvas' || drawn.has(p));
  const rank = (p: string) => (mockupKind(p) === 'html' ? 0 : mockupKind(p) === 'canvas' ? 1 : 2);
  return opens.length ? opens.sort((a, b) => rank(a) - rank(b)) : all;
}

const sameBytes = async (a: string, b: string): Promise<boolean> => {
  const [x, y] = await Promise.all([stat(a), stat(b)]);
  if (x.size !== y.size || x.size > MOCKUP_FILE_MAX) return false;
  const [m, n] = await Promise.all([readFile(a), readFile(b)]);
  return m.equals(n);
};

/** A card's list (contract §4.3), from its rows, oldest first: each row's evidence that is a mockup, found from the seats' sessions'
 *  folders, in order, once; then the mockups the rows' texts cite, the latest row first, when they are on disk (a path in a sentence that
 *  leads nowhere is no missing mockup). */
export async function cardMockups(rows: readonly CardRow[], dirsOf: (seat: string) => readonly string[], deps: MockupsDeps & { home: string }): Promise<Mockup[]> {
  const b: Build = { keys: deps.keys, dates: deps.dates, folders: new Map(), local: deps.local ?? true };
  const out: Mockup[] = [], met = new Set<string>();
  /** The mockups shown, by their path below their `docs/mockups/`: a cited copy with the same bytes, in another worktree, is not listed again. */
  const shown = new Map<string, string[]>();
  const inProject = (p: string): string | undefined => { const root = mockupsRoot(p); return root && isLibrary(root) ? relative(root, p) : undefined; };
  const copied = async (p: string): Promise<boolean> => {
    for (const other of shown.get(inProject(p) ?? '') ?? []) if (await sameBytes(p, other).catch(() => false)) return true;
    return false;
  };
  let bytes = 0;
  /** Adds one mockup, once; false when the list is full. */
  const add = async (key: string, path: string, extra: { seat: string; ref?: string }, found: boolean): Promise<boolean> => {
    if (met.has(key)) return true;
    if (out.length >= CARD_MOCKUPS_MAX) return false;
    met.add(key);
    const m = await mockupOf(b, path, { source: 'evidence', ...extra }, found);
    bytes += Buffer.byteLength(JSON.stringify(m));
    if (bytes > CARD_MOCKUPS_BYTES) return false;
    out.push(m);
    const rel = found ? inProject(path) : undefined;
    if (rel) shown.set(rel, [...shown.get(rel) ?? [], path]);
    return true;
  };
  /** What is at a path, asked once per list. */
  const kinds = new Map<string, Promise<'file' | 'dir' | null>>(), heads = new Map<string, Promise<string[]>>();
  const kindAt = (p: string): Promise<'file' | 'dir' | null> => {
    let k = kinds.get(p);
    if (!k) { k = stat(p).then(s => (s.isFile() ? 'file' : s.isDirectory() ? 'dir' : null), () => null); kinds.set(p, k); }
    return k;
  };
  const headsAt = async (p: string): Promise<string[]> => {
    const kind = await kindAt(p);
    // Judged on the real place, not on the words: `mockups/../` is no mockups folder.
    if (kind === 'file') return mockupKind(p) && (mockupsRoot(p) || saysMockup(basename(p))) ? [await headPath(p, b.folders)] : [];
    if (kind !== 'dir' || isLibrary(p) || !mockupsRoot(join(p, 'x'))) return [];
    let h = heads.get(p);
    if (!h) { h = folderHeads(p, b.folders); heads.set(p, h); }
    return h;
  };
  const expand = (p: string): string => (p === '~' ? deps.home : p.startsWith('~/') ? join(deps.home, p.slice(2)) : p);
  const triesOf = (p: string, dirs: readonly string[]): string[] => { const e = expand(p); return isAbsolute(e) ? [resolve(e)] : [...new Set(dirs.map(d => resolve(d, e)))]; };
  const read = rows.map(r => {
    const { paths, bases } = citedMockups([r.text ?? '', r.ref ?? ''].join('\n'));
    return { ...r, paths, bases: bases.map(expand), seats: [...dirsOf(r.seat), ...(r.by ? dirsOf(r.by) : [])] };
  });

  for (const { ref, seat, seats, bases } of read) {
    const p = ref ? evidencePath(ref) : null;
    if (!ref || !p) continue;
    let found: string | undefined;
    for (const t of triesOf(p, [...seats, ...bases])) if (await kindAt(t) === 'file') { found = t; break; }
    if (!await add(found ?? `?${p}`, found ?? p, { seat, ref }, !!found)) return out;
  }
  const budget = kinds.size + CITED_STATS;
  for (const { paths, seat, by, seats, bases } of read.reverse()) for (const p of paths) for (const t of triesOf(p, [...bases, ...seats])) {
    if (kinds.size >= budget) return out;
    const found = await headsAt(t);
    for (const h of found) if (!met.has(h) && !await copied(h) && !await add(h, h, { seat: by ?? seat }, true)) return out;
    if (found.length) break;
  }
  return out;
}
