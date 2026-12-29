import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser, Page } from '@playwright/test';
import type { BrowserLive, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { ideReady, pane } from './ide';

test.beforeEach(async ({ page }) => {
  await seedAtelier(page);
});

// Visual review of docs/mockups/ledge-browser-take-control.html (approved by the owner 2026-12-29), not an assertion suite: the
// flow a to d (Otto asks, you have the hand, the hand given back, Otto goes on) and the special cases (Otto acts too, the page
// asks a question, leaving the page, the browser closes), dark and light, beside the mockup's own screens. Invented data only.
// LEDGE_VISUAL=1 pnpm exec playwright test e2e/browser-take-visual.spec.ts   (from apps/desktop)
test.skip(!process.env.LEDGE_VISUAL, 'set LEDGE_VISUAL=1 to capture taking the hand');
test.use({ deviceScaleFactor: 2, reducedMotion: 'reduce' });
test.setTimeout(180_000);

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const URL = 'https://intranet.exemple.be/connexion';
type Kind = 'login' | 'in';

/** The agent's page, as the mockup draws it, at the agent's 1280×800. */
const pageHtml = (kind: Kind) => `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;height:100vh;font:20px/1.45 system-ui,sans-serif;background:#eef1f6;color:#1b2230;display:grid;place-items:center}
form,.in{width:520px;background:#fff;border:1px solid #d9dfea;border-radius:16px;padding:36px 40px;display:flex;flex-direction:column;gap:14px}
h1{margin:0 0 6px;font-size:28px}label{font-size:17px;color:#58627a}input{width:100%;height:52px;margin-top:6px;padding:0 14px;font:inherit;border:1px solid #c3cbdb;border-radius:9px}
button{height:54px;margin-top:8px;border:0;border-radius:9px;background:#3459c9;color:#fff;font:600 20px system-ui}
.in{width:900px}.row{display:flex;justify-content:space-between;padding:12px 0;border-top:1px solid #e3e8f1}.row span{color:#58627a}</style></head><body>
${kind === 'login' ? '<form><h1>Intranet · Connexion</h1><label>Adresse e-mail<input value="max@exemple.be"></label><label>Mot de passe<input type="password" value="motdepasse"></label><button>Se connecter</button></form>'
    : '<div class="in"><h1>Tableau de bord</h1><div class="row">Rapport de novembre<span>prêt</span></div><div class="row">Rapport de décembre<span>en préparation</span></div><div class="row">Exports<span>12</span></div></div>'}</body></html>`;

async function frameOf(browser: Browser, kind: Kind): Promise<string> {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await p.setContent(pageHtml(kind));
  const jpeg = await p.screenshot({ type: 'jpeg', quality: 80 });
  await p.close();
  return jpeg.toString('base64');
}

const OTTO = session('otto', { name: 'Otto', cwd: '/w/intranet', project: 'ledge', title: 'Otto · Rapport de novembre', topic: 'Rapport de novembre', state: 'waiting_input' });
const tool = (id: string, min: number, short: string, label: string, input: object): ThreadItem =>
  ({ kind: 'tool', id, at: ago(min), turn: 1, tool: `mcp__playwright__${short}`, label, input: JSON.stringify(input, null, 2), status: 'success', files: [] }) as ThreadItem;
const thread = (): ThreadItem[] => [
  { kind: 'prompt', id: 'p1', at: ago(4), turn: 1, text: 'Récupère le rapport de novembre sur l’intranet.' },
  tool('n1', 3.5, 'browser_navigate', 'intranet.exemple.be/rapports', { url: 'https://intranet.exemple.be/rapports' }),
  tool('s1', 3, 'browser_snapshot', 'page', {}),
  { kind: 'reply', id: 'r1', at: ago(2.5), turn: 1, text: 'L’intranet demande une connexion. La page est ouverte : prenez la main dans l’onglet Navigateur, connectez-vous, puis dites-moi quand c’est fait.' } as ThreadItem
];
const live = (extra: Partial<BrowserLive> = {}): Omit<BrowserLive, 'type'> => ({ id: 'otto', state: 'live', tabs: 1, url: URL, title: 'Connexion', since: ago(3.5), ...extra });

async function boot(page: Page, theme: 'dark' | 'light', frame: string) {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.addInitScript(t => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t); } catch { /* ignore */ } }, theme);
  const d = await fakeDaemon(page, [OTTO], { launcher: ['ledge'], projects: twoProjects, threads: { otto: thread() },
    daemon: { version: '0.92.0', install: 'npm', systemd: true, browserLive: true, browserHand: true }, browsers: { otto: { live: live(), frame } } });
  await page.goto('/'); await ideReady(page);
  await page.keyboard.press('Control+k');
  await page.locator('.ide-palette input, [role=dialog] input').first().waitFor();
  await page.keyboard.type('Otto'); await page.keyboard.press('Enter');
  await pane(page, 'Otto').locator('.session-page').waitFor({ timeout: 30_000 });
  return d;
}
const settle = (page: Page) => page.waitForTimeout(400);
const pill = (page: Page) => page.locator('.ide-pane:visible .ide-bar-browser');

for (const theme of ['dark', 'light'] as const) {
  test(`taking the hand, a to d and the special cases, ${theme}`, async ({ page, browser }, info) => {
    const login = await frameOf(browser, 'login'), signedIn = await frameOf(browser, 'in');
    const shot = async (n: string) => { await settle(page); await page.screenshot({ path: info.outputPath(`take-${n}-${theme}.png`) }); await page.locator('aside.side-pane').screenshot({ path: info.outputPath(`take-zoom-${n}-${theme}.png`) }); };
    const d = await boot(page, theme, login);
    // The fake daemon's frames carry no page id, as the page ids of this film are not what is reviewed here.
    const frame = (data: string) => d.push({ type: 'browser.frame', id: 'otto', data, at: new Date().toISOString(), width: 1280, height: 800, live: true });
    await pill(page).click();
    await expect(page.locator('.browser-screen.live img')).toBeVisible();
    // a · Otto asks: the live view, with « Prendre la main ».
    await expect(page.getByRole('button', { name: 'Prendre la main' })).toBeVisible();
    await shot('a-asks');
    // b · you have the hand: blue, the band, the pane enlarged.
    await page.getByRole('button', { name: 'Prendre la main' }).click();
    await expect.poll(() => d.received.some(m => m.type === 'browser.take')).toBe(true);
    d.push({ type: 'browser.hand', id: 'otto', holder: 'you' });
    frame(login);
    await expect(page.locator('.browser-screen.hand img')).toBeVisible();
    await shot('b-hand');
    // c · the hand given back: « Main rendue. Prévenir Otto ? ».
    await page.getByRole('button', { name: 'Rendre la main' }).click();
    d.push({ type: 'browser.hand', id: 'otto', holder: 'none', ended: 'given' });
    d.browser(live({ url: 'https://intranet.exemple.be/rapports', title: 'Tableau de bord' }), signedIn);
    await expect(page.getByText('Main rendue. Prévenir Otto ?')).toBeVisible();
    await shot('c-tell');
    // d · Otto goes on: the message in the thread, its next action under the image.
    await page.locator('aside.side-pane').getByRole('button', { name: 'Envoyer' }).click();
    await expect.poll(() => d.received.some(m => m.type === 'session.reply')).toBe(true);
    d.item('otto', { kind: 'prompt', id: 'p2', at: new Date().toISOString(), turn: 2, text: 'C’est fait, je suis connecté.' });
    d.item('otto', tool('c1', 0, 'browser_click', 'Rapport de novembre', { element: 'Rapport de novembre', ref: 'e7' }));
    await expect(page.locator('.browser-last')).toContainText('Rapport de novembre');
    await shot('d-after');

    // The special cases, the hand taken again on the login page.
    d.browser(live(), login);
    await page.getByRole('button', { name: 'Prendre la main' }).click();
    d.push({ type: 'browser.hand', id: 'otto', holder: 'you' });
    frame(login);
    await expect(page.locator('.browser-screen.hand img')).toBeVisible();
    d.item('otto', tool('c2', -0.02, 'browser_click', 'Se connecter', { element: 'Se connecter', ref: 'e3' }));
    await expect(page.locator('.browser-band.warn')).toBeVisible();
    await shot('s1-agent-too');
    d.push({ type: 'browser.dialog', id: 'otto', kind: 'confirm', message: 'Une session est déjà ouverte ailleurs. La fermer et continuer ici ?', url: URL });
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await shot('s2-dialog');
    d.push({ type: 'browser.dialog', id: 'otto', closed: true });
    d.push({ type: 'browser.dialog', id: 'otto', kind: 'beforeunload', message: '', url: URL });
    await expect(page.getByText('Quitter cette page ? Ce que vous y avez saisi peut être perdu.')).toBeVisible();
    await shot('s3-leave');
    d.push({ type: 'browser.dialog', id: 'otto', closed: true });
    d.push({ type: 'browser.hand', id: 'otto', holder: 'none', ended: 'closed' });
    d.browser({ ...live(), state: 'closed', tabs: 0, closedAt: new Date().toISOString(), closed: 'browser', image: { at: new Date().toISOString(), url: URL, title: 'Connexion' } }, login);
    await expect(page.getByText('Le navigateur d’Otto s’est fermé : vous n’avez plus la main.')).toBeVisible();
    await shot('s4-closed');
  });

  test(`the mockup's own screens, ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 860 });
    // Run from apps/desktop, as the line at the top says.
    const file = pathToFileURL(resolve(process.cwd(), '../../docs/mockups/ledge-browser-take-control.html')).href;
    for (const step of ['asks', 'hand', 'tell', 'after']) {
      await page.goto(`${file}?view=flow&step=${step}&theme=${theme}`);
      await page.waitForTimeout(600);
      await page.screenshot({ path: info.outputPath(`mockup-${step}-${theme}.png`) });
      await page.locator('aside.side-pane').first().screenshot({ path: info.outputPath(`mockup-zoom-${step}-${theme}.png`) });
    }
    await page.goto(`${file}?view=states&theme=${theme}`);
    await page.waitForTimeout(600);
    await page.screenshot({ path: info.outputPath(`mockup-states-${theme}.png`), fullPage: true });
  });
}
