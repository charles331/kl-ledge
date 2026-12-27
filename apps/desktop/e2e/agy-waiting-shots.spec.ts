// The requests of agy's that Ledge did not read whole (docs/mockups/ledge-agy-waiting.html, approved 2026-12-26 and 27). Real app;
// zoomed captures in e2e/.results/agy-waiting/ (or SHOTS=<dir>).
import type { Page } from '@playwright/test';
import type { Session, ThreadItem } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { ideReady, pane, tabOf } from './ide';

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: 2 });
const OUT = process.env.SHOTS ?? 'e2e/.results/agy-waiting';
const agy = (id: string, name: string, title: string, pending: Session['pending']): Session =>
  session(id, { name, tool: 'agy', cwd: '/w/boutique', project: 'boutique', title, topic: title, branch: 'feat/seo', lastActivityAt: new Date(Date.now() - 5_000).toISOString(), state: pending!.terminal!.asks === 'question' ? 'waiting_input' : 'waiting_permission', pending } as Partial<Session>);
const unread = (text: string, asks: 'permission' | 'question'): Session['pending'] => ({ kind: 'question', text, source: 'pane', noAlways: true, noNote: true, terminal: { why: 'unread', asks, alert: 'a1' } });
const SESSIONS: Session[] = [
  agy('nova', 'Nova', 'Audit du référencement', unread('Approve McpTool: google-search-console/get_capabilities', 'permission')),
  agy('iris', 'Iris', 'Page de la carte', unread('Thé ou café ?', 'question')),
  agy('hugo', 'Hugo', 'Script de fin d’année', { kind: 'permission', tool: 'Bash', text: 'date +%Y\necho ligne 1\necho ligne 2\n⋯ (26 lines hidden)', source: 'pane', noAlways: true, noNote: true, terminal: { why: 'cut', asks: 'permission', hidden: 26 } }),
  agy('vera', 'Vera', 'Sans texte', unread('', 'question'))
];
const at = new Date(Date.now() - 60_000).toISOString();
const THREADS = Object.fromEntries(SESSIONS.map(s => [s.id, [
  { kind: 'prompt', id: 'p1', at, turn: 1, text: 'Vérifie quelles pages de la boutique Google ne voit pas.' },
  { kind: 'reply', id: 'r1', at, turn: 1, text: 'Je demande d’abord à Search Console ce qu’il sait faire.' }
] as ThreadItem[]]));

async function open(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en', name: string) {
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  const daemon = await fakeDaemon(page, SESSIONS, { daemon: { version: '0.91.0', install: 'npm', systemd: true, terminalStream: true }, threads: THREADS });
  await page.goto('/');
  await ideReady(page);
  await page.evaluate(() => document.fonts.ready);
  const projects = page.getByRole('navigation', { name: lang === 'fr' ? /activité/i : 'Activity bar' }).getByRole('button', { name: lang === 'fr' ? 'Projets' : 'Projects', exact: true });
  if (!(await projects.getAttribute('class'))?.includes('on')) await projects.click();
  const row = page.locator('.ide-explorer').getByRole('button', { name: new RegExp(`^${name}`) }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.dblclick({ force: true });
  await expect(tabOf(page, name)).toHaveClass(/dv-active-tab/);
  await expect(pane(page, name).locator('.pending-card')).toBeVisible({ timeout: 20_000 });
  return daemon;
}

for (const [lang, theme] of [['fr', 'dark'], ['fr', 'light'], ['en', 'dark']] as const) for (const name of ['Nova', 'Iris', 'Hugo', 'Vera']) {
  test(`${name}'s request, ${theme}, ${lang}`, async ({ page }) => {
    await open(page, theme, lang, name);
    const card = pane(page, name).locator('.pending-card');
    await expect(card.getByRole('button', { name: lang === 'fr' ? 'Ouvrir le terminal' : 'Open the terminal' })).toBeVisible();
    await expect(card.getByRole('button', { name: lang === 'fr' ? /^Autoriser/ : /^Allow/ })).toHaveCount(0);
    await expect(async () => { await card.screenshot({ path: `${OUT}/card-${name.toLowerCase()}-${theme}-${lang}.png` }); }).toPass({ timeout: 10_000 });
    await pane(page, name).screenshot({ path: `${OUT}/page-${name.toLowerCase()}-${theme}-${lang}.png` });
    if (name === 'Nova') await page.locator('.ide-explorer').screenshot({ path: `${OUT}/list-${theme}-${lang}.png` });
  });
}
