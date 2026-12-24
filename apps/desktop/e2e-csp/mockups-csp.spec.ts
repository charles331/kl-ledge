import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import type { Page } from '@playwright/test';
import type { BoardCard, Mockup } from '@ledge/protocol';
import { test, expect, seedAtelier } from '../e2e/fixtures';
import { fakeDaemon, session, twoProjects } from '../e2e/daemon';
import { BOARD, BOARD_ASKS, BOARD_DETAILS } from '../e2e/openrig-fixtures';

// Ouvrir les maquettes (docs/mockups/ledge-ouvrir-maquettes.html) under Desktop's PRODUCTION CSP, the string of src-tauri/tauri.conf.json
// given to every document as a header. The mockups are served by the daemon's real route (e2e-csp/mockups-server.ts) on a port of its own;
// their URLs say 127.0.0.1:47831, which the page loads (the CSP judges that address) and the test relays to that port. A CSP refusal is a
// console error, which fails every test (fixtures).
const CSP: string = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8')).app.security.csp;
const SERVER_PORT = 47899;
const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = process.env.CSP_SHOTS;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4o6SEFTEMLQkAvM5EAT6yk8sAAAAASUVORK5CYII=', 'base64');
const PAGE = '<!doctype html><html><head><title>csp-check</title><style>body{font:16px sans-serif;background:#fff;color:#111;padding:24px}</style></head>'
  + '<body><h1 id="h">Maquette de test</h1><img id="i" src="ledge-csp-check.png" width="64"><script>document.getElementById("h").dataset.ran="1"</script></body></html>';

let dir = '', server: ChildProcess | null = null;
let lists: { session: { items: Mockup[]; more: number }; card: Mockup[] };

test.beforeAll(async ({ baseURL }) => {
  dir = mkdtempSync(join(tmpdir(), 'ledge-csp-'));
  const m = join(dir, 'docs', 'mockups');
  mkdirSync(m, { recursive: true });
  writeFileSync(join(m, 'ledge-csp-check.html'), PAGE);
  writeFileSync(join(m, 'ledge-csp-check.png'), PNG);
  writeFileSync(join(m, 'Resultats.dc.html'), '<!doctype html><script src="support.js"></script>');
  writeFileSync(join(m, 'Resultats.html'), PAGE.replace('Maquette de test', 'Export de la toile'));
  writeFileSync(join(m, 'Resultats.png'), PNG);
  server = spawn(join(HERE, '../../../node_modules/.bin/tsx'), [join(HERE, 'mockups-server.ts'), dir, String(SERVER_PORT), baseURL!], { stdio: ['ignore', 'pipe', 'inherit'] });
  const line = await new Promise<string>((ok, ko) => { createInterface({ input: server!.stdout! }).once('line', ok); server!.once('exit', c => ko(new Error(`mockups server exited ${c}`))); });
  lists = JSON.parse(line);
});
test.afterAll(() => { server?.kill(); rmSync(dir, { recursive: true, force: true }); });

/** Every document of the app gets the production CSP; the daemon's address is relayed to the test daemon. */
async function production(page: Page, opened: string[]): Promise<void> {
  const app = new URL(test.info().project.use.baseURL!).origin;
  await page.route(u => u.origin === app && (u.pathname === '/' || u.pathname.endsWith('.html')), async r => {
    const res = await r.fetch();
    await r.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': CSP } });
  });
  await page.route(/^http:\/\/127\.0\.0\.1:47831\/mockup\//, async r => {
    const res = await r.fetch({ url: r.request().url().replace('127.0.0.1:47831', `127.0.0.1:${SERVER_PORT}`) });
    await r.fulfill({ response: res });
  });
  await page.addInitScript(() => { (window as unknown as { __ledgeOpenUrl: (u: string) => null }).__ledgeOpenUrl = u => { ((window as unknown as { __opened: string[] }).__opened ??= []).push(u); return null; }; });
  void opened;
}
const opened = (page: Page) => page.evaluate(() => (window as unknown as { __opened?: string[] }).__opened ?? []);
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const DAEMON = { version: '0.90.0', install: 'npm' as const, systemd: true, mockups: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigTasks: true };

test('a session: « ▣ n » in the IDE, the list beside, the live preview and its screenshots, the canvas, « Open in browser »', async ({ page }) => {
  await production(page, []);
  await seedAtelier(page);
  await fakeDaemon(page, [session('otto', { cwd: '/w/ledge', project: 'ledge' })], { projects: twoProjects, daemon: DAEMON, threads: { otto: [] }, mockups: () => lists.session });
  // The production CSP is on the page (the check is real, not dev's devCsp: null).
  expect((await page.goto('/'))!.headers()['content-security-policy']).toBe(CSP);
  await page.getByRole('complementary', { name: /^(Sidebar|Barre latérale)$/ }).getByRole('button', { name: /^Otto/ }).click();
  const chip = page.locator('.dchip', { hasText: '▣' });
  await expect(chip).toHaveText('▣3');
  await chip.click();
  const list = page.locator('.mk-tab');
  await expect(list.locator('.mk-row')).toHaveCount(3);
  await expect(list.locator('.mk-row[data-kind="canvas"] .mk-warn')).toHaveText('does not open alone');
  await shot(page, 'csp-1-list');
  // The live page: framed (frame-src), its script runs (sandbox allow-scripts), its image loads.
  await list.locator('.mk-row', { hasText: 'ledge-csp-check.html' }).click();
  const frame = page.frameLocator('.mk-pv iframe');
  await expect(frame.locator('#h')).toHaveAttribute('data-ran', '1');
  await expect.poll(() => frame.locator('#i').evaluate(i => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await shot(page, 'csp-2-preview');
  // « Screenshots · 1 »: the png in an <img> of Desktop (img-src).
  await page.locator('.mk-pv .mk-seg button', { hasText: /^Screenshots/ }).click();
  await expect.poll(() => page.locator('.mk-grid img').first().evaluate(i => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await shot(page, 'csp-3-shots');
  await page.locator('.mk-pv .mk-seg button', { hasText: /^Page$/ }).click();
  // « Open in browser »: the served URL, to Windows' browser.
  await page.locator('.mk-pv-bar button.p').click();
  expect(await opened(page)).toEqual([lists.session.items.find(m => m.name === 'ledge-csp-check.html')!.url]);
  // The canvas: its state, its screenshot, « Open the export » framed.
  // Back to the list tab, in front of the preview in the same group.
  await page.locator('.ide-dockview .dv-tab', { hasText: 'Mockups ·' }).click();
  await page.locator('.mk-tab .mk-row[data-kind="canvas"]').click();
  await expect(page.locator('.mk-pv .mk-empty h4')).toBeVisible();
  await expect.poll(() => page.locator('.mk-thumbs img').first().evaluate(i => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await shot(page, 'csp-4-canvas');
  await page.locator('.mk-pv .mk-empty button.p').click();
  await expect(page.frameLocator('.mk-pv iframe').locator('#h')).toHaveText('Export de la toile');
  await shot(page, 'csp-5-export');
});

test('a mission card: no « ▣ » on the board, « ▣ 1 » on Livrables, and its mockup opens the live preview', async ({ page }) => {
  await production(page, []);
  await seedAtelier(page);
  const board = BOARD();
  await fakeDaemon(page, [session('otto')], {
    projects: twoProjects, daemon: DAEMON, machines: [{ id: 'local', label: 'Laptop' }],
    openrig: { installed: true, version: '0.8.1', daemon: { state: 'running', pid: 1, port: 7433 }, kernel: { state: 'ready' }, at: new Date().toISOString(), rigs: [] } as never,
    asks: { channel: { state: 'ready', person: { address: 'ledge@external', name: 'ledge' }, slack: false }, asks: BOARD_ASKS },
    board: { board: { ...board, cards: (board.cards as BoardCard[]).map(c => (c.id === 'l2' ? { ...c, mockups: 1 } : c)) }, details: { ...BOARD_DETAILS, l2: { thread: [], history: [], mockups: lists.card, proofs: [] } } }
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: /^(Barre d’activité|Activity bar)$/ }).getByRole('button', { name: /^(Rigs OpenRig|OpenRig rigs)$/ }).click();
  await page.getByRole('navigation', { name: /^(Sections d’OpenRig|OpenRig sections)$/ }).getByRole('button', { name: /^Missions/ }).click();
  const card = page.locator('.orb .kc[data-card="l2"]');
  await expect(card).not.toContainText('▣');
  await card.getByRole('button', { name: /^(Détails|Details)/ }).click();
  const drawer = page.locator('.orb-drawer');
  await expect(drawer.locator('.orb-mk')).toHaveText('▣ 1');
  await drawer.getByRole('tab', { name: /^(Livrables|Deliverables)$/ }).click();
  await expect(drawer.getByRole('region', { name: /^(Maquettes|Mockups)$/ })).toBeVisible();
  await shot(page, 'csp-6-card');
  await drawer.locator('.mk-row', { hasText: 'ledge-csp-check.html' }).click();
  await expect(page.frameLocator('.mk-pv iframe').locator('#h')).toHaveAttribute('data-ran', '1');
  await shot(page, 'csp-7-card-preview');
});
