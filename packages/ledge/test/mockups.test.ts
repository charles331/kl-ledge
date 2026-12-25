import { createServer, request, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ThreadItem } from '@ledge/protocol';
import { CARD_MOCKUPS_BYTES, cardMockups, citedMockups, createMockupDates, createMockupKeys, evidenceCount, evidencePath, mockupsRoot, sessionMockups, writtenMockups, type CardRow, type MockupDates, type MockupKeys } from '../src/daemon/mockups.js';

const ORIGINS = new Set(['http://tauri.localhost']);
let dir: string, repo: string, mockups: string, outside: string;
let server: Server, port: number;
let now = 1_000_000;
let keys: MockupKeys;
/** No git here: every date is the file's own. */
const noGit: MockupDates = createMockupDates({ git: async () => null });

function get(path: string, o: { method?: string; host?: string; origin?: string } = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { host: o.host ?? `127.0.0.1:${port}`, ...(o.origin ? { origin: o.origin } : {}) } }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; });
      res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end();
  });
}
const pathOf = (url: string) => new URL(url).pathname + new URL(url).search;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ledge-mockups-'));
  repo = join(dir, 'repo');
  mockups = join(repo, 'docs', 'mockups');
  mkdirSync(join(mockups, 'lot-5'), { recursive: true });
  outside = join(dir, 'secret');
  mkdirSync(outside);
  writeFileSync(join(outside, 'token.html'), 'secret');
  writeFileSync(join(repo, 'README.html'), 'readme');
  writeFileSync(join(mockups, 'ledge-x.html'), '<p>x</p>');
  writeFileSync(join(mockups, 'ledge-x.png'), 'overview');
  writeFileSync(join(mockups, 'ledge-x-s1-dark-fr.png'), 'png1');
  writeFileSync(join(mockups, 'ledge-x-s2-dark-fr.png'), 'png2');
  writeFileSync(join(mockups, 'ledge-x-y.html'), '<p>xy</p>');
  writeFileSync(join(mockups, 'ledge-x-y-s1.png'), 'xy1');
  writeFileSync(join(mockups, 'alone.png'), 'alone');
  writeFileSync(join(mockups, 'notes.md'), 'md');
  writeFileSync(join(mockups, 'shots.mjs'), 'js');
  writeFileSync(join(mockups, 'lot-5', 'Resultats.dc.html'), '<script src="./support.js"></script>');
  writeFileSync(join(mockups, 'lot-5', 'Resultats-sombre.png'), 'r1');
  writeFileSync(join(mockups, 'lot-5', 'Resultats.html'), '<p>export</p>');
  symlinkSync(join(outside, 'token.html'), join(mockups, 'escape.html'));
  symlinkSync(outside, join(mockups, 'linked'));
  // Dates: ledge-x oldest, ledge-x-y newest.
  utimesSync(join(mockups, 'ledge-x.html'), new Date('2026-12-20T10:00:00Z'), new Date('2026-12-20T10:00:00Z'));
  utimesSync(join(mockups, 'ledge-x-y.html'), new Date('2026-12-23T10:00:00Z'), new Date('2026-12-23T10:00:00Z'));
  utimesSync(join(mockups, 'alone.png'), new Date('2026-12-22T10:00:00Z'), new Date('2026-12-22T10:00:00Z'));
  utimesSync(join(mockups, 'lot-5', 'Resultats.dc.html'), new Date('2026-12-21T10:00:00Z'), new Date('2026-12-21T10:00:00Z'));
  utimesSync(join(mockups, 'lot-5', 'Resultats.html'), new Date('2026-12-19T10:00:00Z'), new Date('2026-12-19T10:00:00Z'));
  keys = createMockupKeys({ port: () => port, allowOrigin: o => ORIGINS.has(o), now: () => now });
  server = createServer((req, res) => { if (!keys.serve(req, res)) { res.writeHead(401); res.end(); } });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  port = (server.address() as { port: number }).port;
});
afterAll(async () => {
  await new Promise<void>(r => server.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

describe('the mockup route', () => {
  it('serves a mockup, its neighbours through the same key, with the query left to the page', async () => {
    const url = keys.urlOf(join(mockups, 'ledge-x.html'));
    expect(url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/mockup/[A-Za-z0-9_-]{22}/ledge-x\\.html$`));
    const page = await get(`${pathOf(url)}?theme=light&lang=en`);
    expect(page.status).toBe(200);
    expect(page.body).toBe('<p>x</p>');
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['referrer-policy']).toBe('no-referrer');
    const shot = await get(pathOf(url).replace('ledge-x.html', 'ledge-x-s1-dark-fr.png'));
    expect(shot.status).toBe(200);
    expect(shot.headers['content-type']).toBe('image/png');
    const sub = await get(pathOf(keys.urlOf(join(mockups, 'lot-5', 'Resultats.html'))));
    expect(sub.status).toBe(200);
    expect(pathOf(keys.urlOf(join(mockups, 'lot-5', 'Resultats.html')))).toContain('/lot-5/Resultats.html');
  });

  it('gives one key per docs/mockups folder', () => {
    const a = new URL(keys.urlOf(join(mockups, 'ledge-x.html'))).pathname.split('/')[2];
    const b = new URL(keys.urlOf(join(mockups, 'alone.png'))).pathname.split('/')[2];
    expect(a).toBe(b);
  });

  it('refuses a way out of the folder, encoded or through a link, and a file type it does not serve', async () => {
    const base = pathOf(keys.urlOf(join(mockups, 'ledge-x.html'))).replace('/ledge-x.html', '');
    for (const p of ['/../README.html', '/%2e%2e/README.html', '/..%2fREADME.html', '/lot-5%2f..%2f..%2fREADME.html', '/.%2fledge-x.html', '//ledge-x.html', '/lot-5\\Resultats.html', '/escape.html', '/linked/token.html', '/notes.md', '/shots.mjs.bak', '/', '/nope.html', '/%E0%A4%A.html']) {
      const r = await get(base + p);
      expect([p, r.status]).toEqual([p, 404]);
    }
  });

  it('refuses an unknown or expired key, a foreign Host and a method other than GET or HEAD', async () => {
    const url = pathOf(keys.urlOf(join(mockups, 'ledge-x.html')));
    expect((await get('/mockup/AAAAAAAAAAAAAAAAAAAAAA/ledge-x.html')).status).toBe(404);
    expect((await get(url, { host: 'evil.example:80' })).status).toBe(403);
    expect((await get(url, { method: 'POST' })).status).toBe(405);
    expect((await get(url, { method: 'OPTIONS', origin: 'http://tauri.localhost' })).status).toBe(405);
    const head = await get(url, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.body).toBe('');
    now += 13 * 60 * 60 * 1000;
    expect((await get(url)).status).toBe(404);
    // Handed out again by a list, the folder has a new key.
    const fresh = pathOf(keys.urlOf(join(mockups, 'ledge-x.html')));
    expect(fresh).not.toBe(url);
    expect((await get(fresh)).status).toBe(200);
  });

  it('lets only Desktop read an answer across origins', async () => {
    const url = pathOf(keys.urlOf(join(mockups, 'ledge-x.html')));
    const ok = await get(url, { method: 'HEAD', origin: 'http://tauri.localhost' });
    expect(ok.headers['access-control-allow-origin']).toBe('http://tauri.localhost');
    expect(ok.headers.vary).toBe('Origin');
    const gone = await get(url.replace('ledge-x.html', 'gone.html'), { method: 'HEAD', origin: 'http://tauri.localhost' });
    expect(gone.status).toBe(404);
    expect(gone.headers['access-control-allow-origin']).toBe('http://tauri.localhost');
    const page = await get(url, { origin: `http://127.0.0.1:${port}` });
    expect(page.headers['access-control-allow-origin']).toBeUndefined();
    expect(page.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('gives evidence outside a docs/mockups folder a key for that file alone', async () => {
    const file = join(repo, 'README.html');
    const url = pathOf(keys.urlOf(file));
    expect(url).toMatch(/\/README\.html$/);
    expect((await get(url)).status).toBe(200);
    expect((await get(url.replace('README.html', 'docs/mockups/ledge-x.html'))).status).toBe(404);
    expect((await get(url.replace('README.html', 'other.html'))).status).toBe(404);
  });

  it('leaves every other path to the daemon (401)', async () => {
    expect((await get('/')).status).toBe(401);
    expect((await get('/mockupx/a')).status).toBe(401);
  });

  it('serves a page of a mission’s own mockups folder with the images beside it, and nothing outside it', async () => {
    const slice = join(dir, 'missions', 'm1', 'slices', '01');
    mkdirSync(join(slice, 'mockups'), { recursive: true });
    writeFileSync(join(slice, 'mockups', 'index.html'), '<img src="general.png">');
    writeFileSync(join(slice, 'mockups', 'general.png'), 'g');
    writeFileSync(join(slice, 'secret.html'), 's');
    const url = pathOf(keys.urlOf(join(slice, 'mockups', 'index.html')));
    expect((await get(url)).status).toBe(200);
    expect((await get(url.replace('index.html', 'general.png'))).status).toBe(200);
    expect((await get(url.replace('index.html', '../secret.html'))).status).toBe(404);
    expect((await get(url.replace('index.html', '%2e%2e/secret.html'))).status).toBe(404);
  });

  it('finds the nearest docs/mockups folder, else the nearest mockups one', () => {
    expect(mockupsRoot('/r/docs/mockups/a/b.html')).toBe('/r/docs/mockups');
    expect(mockupsRoot('/r/docs/mockups/lot/mockups/b.html')).toBe('/r/docs/mockups');
    expect(mockupsRoot('/r/mockups/a/b.html')).toBe('/r/mockups');
    expect(mockupsRoot('/r/other/b.html')).toBeUndefined();
  });
});

const tool = (files: Array<{ path: string; change: 'add' | 'edit' | 'delete' | 'write'; from?: string }>, status: 'success' | 'error' = 'success'): ThreadItem =>
  ({ kind: 'tool', id: `t${Math.random()}`, at: '2026-12-23T10:00:00.000Z', turn: 1, tool: 'Write', label: 'Write', status, files }) as ThreadItem;

describe('a session’s mockups', () => {
  it('keeps what its successful actions wrote under a docs/mockups/, the last action deciding', () => {
    const items = [
      tool([{ path: join(mockups, 'ledge-x.html'), change: 'add' }]),
      tool([{ path: 'docs/mockups/alone.png', change: 'add' }]),
      tool([{ path: join(mockups, 'shots.mjs'), change: 'add' }]),
      tool([{ path: join(repo, 'README.html'), change: 'add' }]),
      tool([{ path: join(mockups, 'failed.html'), change: 'add' }], 'error'),
      tool([{ path: join(mockups, 'gone.html'), change: 'add' }]),
      tool([{ path: join(mockups, 'gone.html'), change: 'delete' }])
    ];
    expect(writtenMockups(items, repo)).toEqual([join(mockups, 'ledge-x.html'), join(mockups, 'alone.png')]);
  });

  it('lists the session’s first, then the project’s most recent, screenshots grouped under their page', async () => {
    const items = [tool([{ path: join(mockups, 'ledge-x-s2-dark-fr.png'), change: 'write' }]), tool([{ path: join(mockups, 'removed.html'), change: 'add' }])];
    const r = await sessionMockups({ cwd: repo }, items, { keys, dates: noGit });
    expect(r.items.map(m => [m.source, m.name, m.kind])).toEqual([
      // The screenshot it wrote stands for its page; the page it wrote is gone.
      ['session', 'ledge-x.html', 'html'],
      ['session', 'removed.html', 'html'],
      ['project', 'ledge-x-y.html', 'html'],
      ['project', 'alone.png', 'png'],
      ['project', 'Resultats.dc.html', 'canvas'],
      ['project', 'Resultats.html', 'html']
    ]);
    const x = r.items[0]!;
    expect(x.shots?.map(s => s.name)).toEqual(['ledge-x.png', 'ledge-x-s1-dark-fr.png', 'ledge-x-s2-dark-fr.png']);
    expect(x.shots?.every(s => s.url?.startsWith(`http://127.0.0.1:${port}/mockup/`))).toBe(true);
    expect(x.url).toBeDefined();
    expect(r.items[1]).toMatchObject({ missing: true });
    expect(r.items[1]!.url).toBeUndefined();
    const xy = r.items.find(m => m.name === 'ledge-x-y.html')!;
    expect(xy.shots?.map(s => s.name)).toEqual(['ledge-x-y-s1.png']);
    expect(xy.at).toBe('2026-12-23T10:00:00.000Z');
    const dc = r.items.find(m => m.kind === 'canvas')!;
    expect(dc.url).toBeUndefined();
    expect(dc.shots?.map(s => s.name)).toEqual(['Resultats-sombre.png']);
    expect(dc.export?.name).toBe('Resultats.html');
    expect(dc.dir).toBe(join(mockups, 'lot-5'));
    expect(r.more).toBe(0);
    // Nothing from the linked folder: the walk does not follow it.
    expect(r.items.some(m => m.path.includes(`${join(mockups, 'linked')}`))).toBe(false);
  });

  it('keeps the 8 most recent without « all », and says how many are left', async () => {
    const many = join(dir, 'many');
    mkdirSync(join(many, 'docs', 'mockups'), { recursive: true });
    for (let i = 0; i < 11; i++) {
      const f = join(many, 'docs', 'mockups', `m${String(i).padStart(2, '0')}.html`);
      writeFileSync(f, 'm');
      utimesSync(f, new Date(Date.UTC(2026, 11, 1 + i)), new Date(Date.UTC(2026, 11, 1 + i)));
    }
    const r = await sessionMockups({ cwd: join(many, 'sub'), workdir: many }, [], { keys, dates: noGit });
    expect(r.items.map(m => m.name)).toEqual(['m10.html', 'm09.html', 'm08.html', 'm07.html', 'm06.html', 'm05.html', 'm04.html', 'm03.html']);
    expect(r.more).toBe(3);
    const all = await sessionMockups({ cwd: many }, [], { keys, dates: noGit }, { all: true });
    expect(all.items).toHaveLength(11);
    expect(all.more).toBe(0);
  });

  it('gives no URL for another machine’s list', async () => {
    const r = await sessionMockups({ cwd: repo }, [], { keys, dates: noGit, local: false });
    expect(r.items.every(m => m.url === undefined && (m.shots ?? []).every(s => s.url === undefined))).toBe(true);
  });

  it('has nothing for a folder without docs/mockups', async () => {
    expect(await sessionMockups({ cwd: outside }, [], { keys, dates: noGit })).toEqual({ items: [], more: 0 });
  });
});

describe('a card’s mockups', () => {
  it('reads a mockup from a row’s evidence, never a URL, a share, another kind, nor a drive path off Windows', () => {
    expect(evidencePath('docs/mockups/x.html#s2')).toBe('docs/mockups/x.html');
    expect(evidencePath('/a/b.PNG?x=1')).toBe('/a/b.PNG');
    for (const no of ['https://github.com/a/b/pull/1', 'file:///a/b.html', '\\\\wsl\\a.html', 'docs/notes.md', 'C:a.html', '']) {
      expect(evidencePath(no, false)).toBeNull();
      expect(evidencePath(no, true)).toBeNull();
    }
    // A drive path is a file only for a daemon on Windows.
    for (const drive of ['C:\\a\\b.html', 'd:/a/b.png']) {
      expect(evidencePath(drive, false)).toBeNull();
      expect(evidencePath(`${drive}#s2`, true)).toBe(drive);
    }
    expect(evidenceCount(['docs/mockups/x.html', 'docs/mockups/x.html#s3', 'https://x/y.html', undefined, null, 'a.png'])).toBe(2);
  });

  it('finds relative evidence from the seat’s sessions, keeps the missing one, once each, in order', async () => {
    const dirsOf = (seat: string) => (seat === 'design-ux@ledge-dev' ? [join(dir, 'nowhere'), repo] : []);
    const list = await cardMockups([
      { ref: 'docs/mockups/ledge-x.html', seat: 'design-ux@ledge-dev' },
      { ref: 'https://github.com/a/b/pull/1', seat: 'design-ux@ledge-dev' },
      { ref: 'docs/mockups/ledge-x.html#s2', seat: 'design-ux@ledge-dev' },
      { ref: 'docs/mockups/ledge-x-s1-dark-fr.png', seat: 'design-ux@ledge-dev' },
      { ref: 'docs/mockups/unmerged.html', seat: 'design-ux@ledge-dev' },
      { ref: 'docs/mockups/ledge-x.html', seat: 'dev-front@ledge-dev' },
      { ref: join(repo, 'README.html'), seat: 'dev-front@ledge-dev' }
    ], dirsOf, { keys, dates: noGit, home: dir });
    expect(list.map(m => [m.name, m.seat, m.ref, m.missing ?? false])).toEqual([
      ['ledge-x.html', 'design-ux@ledge-dev', 'docs/mockups/ledge-x.html', false],
      // A screenshot given as evidence stays an item of its own.
      ['ledge-x-s1-dark-fr.png', 'design-ux@ledge-dev', 'docs/mockups/ledge-x-s1-dark-fr.png', false],
      ['unmerged.html', 'design-ux@ledge-dev', 'docs/mockups/unmerged.html', true],
      // The other seat has no session there: not found for it.
      ['ledge-x.html', 'dev-front@ledge-dev', 'docs/mockups/ledge-x.html', true],
      ['README.html', 'dev-front@ledge-dev', join(repo, 'README.html'), false]
    ]);
    expect(list.every(m => m.source === 'evidence')).toBe(true);
    expect(list[0]!.shots).toHaveLength(3);
    expect(list[2]!.path).toBe('docs/mockups/unmerged.html');
    expect(list[4]!.url).toMatch(/\/README\.html$/);
  });

  it('reads the paths a text cites: files and folders under mockups, never a URL nor the whole folder', () => {
    const said = citedMockups('Spec : `/w/lot-6/docs/specs/s.md`. **Maquette** : `docs/mockups/lot-6/` (captures `docs/mockups/lot-6/captures/*.png`), voir [x](docs/mockups/x.html#s2), docs/mockups/y.html:12. '
      + 'https://github.com/a/b/blob/main/docs/mockups/z.html docs/mockups/ docs/mockups/*.html rapport.html docs/notes.md /tmp/maquette-a.html', false);
    expect(said.paths).toEqual(['docs/mockups/lot-6/', 'docs/mockups/lot-6/captures/', 'docs/mockups/x.html', 'docs/mockups/y.html', '/tmp/maquette-a.html']);
    expect(said.bases.slice(0, 4)).toEqual(['/w/lot-6/docs/specs/s.md', '/w/lot-6/docs/specs', '/w/lot-6/docs', '/w/lot-6']);
  });

  it('lists the mockups a request only cites in its text, from the worktree it names (Hold lot 6, 2026-12-24)', async () => {
    const wt = join(dir, 'lot-6-spec'), lot = join(wt, 'docs', 'mockups', 'lot-6');
    mkdirSync(join(lot, 'captures'), { recursive: true });
    mkdirSync(join(wt, 'docs', 'specs'), { recursive: true });
    for (const f of ['Parametres.dc.html', 'captures/general.png', 'captures/tc.png']) writeFileSync(join(lot, f), 'x');
    writeFileSync(join(wt, 'docs', 'specs', 'lot-6.md'), '#');
    const ref = join(wt, 'docs', 'specs', 'lot-6.md');
    const text = `- **Spec** : \`${ref}\`.\n- **Maquette** : \`docs/mockups/lot-6/\` dans le même worktree. Rien dans docs/mockups/absente.html.`;
    const list = await cardMockups([{ seat: 'pilot-lead@hold', by: 'pilot-lead@hold', ref, text }], () => [], { keys, dates: noGit, home: dir });
    // What opens, and not the canvas that does not; a cited path that leads nowhere is not a missing mockup.
    expect(list.map(m => [m.name, m.seat, m.missing ?? false])).toEqual([['general.png', 'pilot-lead@hold', false], ['tc.png', 'pilot-lead@hold', false]]);
    expect(list.every(m => m.url && m.ref === undefined)).toBe(true);
    // The same mockup in another worktree of the project: once.
    const copy = join(dir, 'lot-6-code', 'docs', 'mockups', 'lot-6', 'captures');
    mkdirSync(copy, { recursive: true });
    for (const f of ['general.png', 'neuve.png']) writeFileSync(join(copy, f), 'x');
    const two = await cardMockups([{ seat: 'a@b', text }, { seat: 'c@d', text: `Suite dans \`${copy}\`` }], () => [], { keys, dates: noGit, home: dir });
    expect(two.map(m => m.name)).toEqual(['general.png', 'neuve.png', 'tc.png']);
    // Revised in the other worktree: both, the latest row's first, never the old one alone.
    writeFileSync(join(copy, 'general.png'), 'revised');
    const revised = await cardMockups([{ seat: 'a@b', text }, { seat: 'c@d', text: `Corrigée : \`${join(copy, 'general.png')}\`` }], () => [], { keys, dates: noGit, home: dir });
    expect(revised.map(m => m.path)).toEqual([join(copy, 'general.png'), join(lot, 'captures', 'general.png'), join(lot, 'captures', 'tc.png')]);
    // Cited again as evidence: once, as the evidence.
    const both = await cardMockups([{ seat: 'a@b', text }, { seat: 'a@b', ref: join(lot, 'captures', 'tc.png'), text: '' }], () => [wt], { keys, dates: noGit, home: dir });
    expect(both.map(m => [m.name, !!m.ref])).toEqual([['tc.png', true], ['general.png', false]]);
  });

  it('lists a mission’s own mockups folder, cited or given as evidence, and never what `..` leads to', async () => {
    const slice = join(dir, 'm2', 'slices', '01');
    mkdirSync(join(slice, 'mockups'), { recursive: true });
    for (const f of ['mockups/index.html', 'mockups/a.png', 'secret.html']) writeFileSync(join(slice, f), 'x');
    const of = (row: Partial<CardRow>) => cardMockups([{ seat: 'a@b', by: 'ux@b', ...row }], () => [], { keys, dates: noGit, home: dir }).then(l => l.map(m => [m.name, m.seat]));
    const both = [['index.html', 'ux@b'], ['a.png', 'ux@b']];
    expect(await of({ text: 'La voici : `~/m2/slices/01/mockups/`' })).toEqual(both);
    expect(await of({ text: `${slice}/mockups/*.png` })).toEqual(both);
    expect(await of({ ref: `${slice}/mockups/` })).toEqual(both);
    expect(await of({ text: '~/m2/slices/01/mockups/../' })).toEqual([]);
    expect(await of({ text: `tout est dans ${mockups}/` })).toEqual([]);
  });

  it('keeps a cited folder’s canvas that has screenshots', async () => {
    const lot = join(dir, 'cv', 'docs', 'mockups', 'lot');
    mkdirSync(lot, { recursive: true });
    for (const f of ['Canv.dc.html', 'Canv.png', 'other.png', 'Seule.dc.html']) writeFileSync(join(lot, f), 'x');
    expect((await cardMockups([{ seat: 'a@b', text: lot }], () => [], { keys, dates: noGit, home: dir })).map(m => m.name)).toEqual(['Canv.dc.html', 'other.png']);
  });

  it('stays quick on a long run of dots and on many rows that cite missing files', async () => {
    const t = Date.now();
    expect(citedMockups(`/${'.'.repeat(80_000)}a docs/mockups/x.html \`docs/mockups/réglages v2.html\``, false).paths).toEqual(['docs/mockups/réglages v2.html', 'docs/mockups/x.html', 'docs/mockups/réglages']);
    const text = [...Array.from({ length: 4 }, (_, i) => `/w/a/b/c/d${i}/e.md`), ...Array.from({ length: 40 }, (_, i) => `docs/mockups/none-${i}.html`)].join(' ');
    let asked = 0;
    const list = await cardMockups(Array.from({ length: 100 }, (_, i) => ({ seat: 'a@b', text: text.replaceAll('none', `none-${i}`) })), () => { asked++; return []; }, { keys, dates: noGit, home: dir });
    expect([list, asked]).toEqual([[], 100]);
    expect(Date.now() - t).toBeLessThan(4000);
  });

  it('finds relative evidence from its author’s folders too, when the seat it went to has none', async () => {
    const list = await cardMockups([{ ref: 'docs/mockups/ledge-x.html', seat: 'lead@r', by: 'ux@r' }], seat => (seat === 'ux@r' ? [repo] : []), { keys, dates: noGit, home: dir });
    expect(list[0]).toMatchObject({ path: join(mockups, 'ledge-x.html'), seat: 'lead@r' });
    expect(list[0]!.missing).toBeUndefined();
  });
});

describe('the dates', () => {
  it('takes a tracked, unmodified file’s last commit, else its modification time', async () => {
    const calls: string[][] = [];
    const git = async (_cwd: string, args: string[]): Promise<string | null> => {
      calls.push(args);
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return `${repo}\n`;
      if (args[0] === 'rev-parse') return 'abc\n';
      if (args.includes('log')) return '\x011766400000\n\ndocs/mockups/ledge-x.html\ndocs/mockups/alone.png\n\x011766000000\n\ndocs/mockups/ledge-x.html\n';
      if (args[0] === 'status') return ' M docs/mockups/alone.png\0';
      return null;
    };
    const d = createMockupDates({ git });
    expect(await d.at(join(mockups, 'ledge-x.html'))).toBe(new Date(1766400000 * 1000).toISOString());
    expect(await d.at(join(mockups, 'alone.png'))).toBe('2026-12-22T10:00:00.000Z');
    expect(await d.at(join(mockups, 'ledge-x-y.html'))).toBe('2026-12-23T10:00:00.000Z');
    expect(await d.at(join(mockups, 'none.html'))).toBeUndefined();
    expect(calls.filter(c => c.includes('log'))).toHaveLength(1);
    // Paths as written, accents and all.
    expect(calls.find(c => c.includes('log'))!.slice(0, 2)).toEqual(['-c', 'core.quotePath=false']);
  });

  it('dates a file with an accented name from its commit', async () => {
    const top = join(dir, 'accents');
    mkdirSync(join(top, 'docs', 'mockups'), { recursive: true });
    const f = join(top, 'docs', 'mockups', 'réglages.html');
    writeFileSync(f, 'r');
    const git = async (_cwd: string, args: string[]): Promise<string | null> => {
      if (args.includes('--show-toplevel')) return `${top}\n`;
      if (args.includes('HEAD')) return 'abc\n';
      // What git writes with core.quotePath=false; with the default it would be "docs/mockups/r\303\251glages.html".
      if (args.includes('log')) return args.includes('core.quotePath=false') ? '\x011766400000\n\ndocs/mockups/réglages.html\n' : '\x011766400000\n\n"docs/mockups/r\\303\\251glages.html"\n';
      if (args.includes('status')) return '';
      return null;
    };
    expect(await createMockupDates({ git }).at(f)).toBe(new Date(1766400000 * 1000).toISOString());
  });

  it('asks git once per question for a whole list, and not again while the cache holds', async () => {
    const top = join(dir, 'counted');
    for (const sub of ['', 'lot-1']) {
      mkdirSync(join(top, 'docs', 'mockups', sub), { recursive: true });
      for (let i = 0; i < 15; i++) writeFileSync(join(top, 'docs', 'mockups', sub, `c${i}.html`), 'c');
      for (let i = 0; i < 5; i++) writeFileSync(join(top, 'docs', 'mockups', sub, `c${i}-s1.png`), 'p');
    }
    const calls: string[] = [];
    const git = async (_cwd: string, args: string[]): Promise<string | null> => {
      const kind = args.includes('--show-toplevel') ? 'toplevel' : args.includes('HEAD') ? 'head' : args.includes('log') ? 'log' : args.includes('status') ? 'status' : 'other';
      calls.push(kind);
      await new Promise(r => setTimeout(r, 5));
      if (kind === 'toplevel') return `${top}\n`;
      if (kind === 'head') return 'abc\n';
      return '';
    };
    const dates = createMockupDates({ git, now: () => now });
    const count = (k: string) => calls.filter(c => c === k).length;
    const r = await sessionMockups({ cwd: top }, [], { keys, dates }, { all: true });
    expect(r.items).toHaveLength(30);
    // One per folder: the session's (to find its project), docs/mockups and lot-1; then one of each for the repository.
    expect(count('toplevel')).toBe(3);
    expect([count('head'), count('log'), count('status'), count('other')]).toEqual([1, 1, 1, 0]);
    await sessionMockups({ cwd: top }, [], { keys, dates }, { all: true });
    expect(calls).toHaveLength(count('toplevel') + 3);
  });
});

describe('a card’s mockups, in bytes', () => {
  it('stops before the list outgrows its share of the card’s detail', async () => {
    const big = join(dir, 'big', 'docs', 'mockups');
    mkdirSync(big, { recursive: true });
    const refs: Array<{ ref: string; seat: string }> = [];
    for (let i = 0; i < 8; i++) {
      const name = `ledge-a-rather-long-mockup-name-${i}`;
      writeFileSync(join(big, `${name}.html`), 'h');
      for (let j = 0; j < 200; j++) writeFileSync(join(big, `${name}-capture-numero-${String(j).padStart(3, '0')}-sombre-fr.png`), 'p');
      refs.push({ ref: join(big, `${name}.html`), seat: 'design-ux@ledge-dev' });
    }
    const list = await cardMockups(refs, () => [], { keys, dates: noGit, home: dir });
    expect(list.length).toBeGreaterThan(0);
    expect(list.length).toBeLessThan(8);
    expect(Buffer.byteLength(JSON.stringify(list))).toBeLessThanOrEqual(CARD_MOCKUPS_BYTES);
  });
});
