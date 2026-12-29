import type { DaemonInfo, Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { pane } from './ide';
import { installCursor, LEDGE_VERSION, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? » 0.93.0, item `agy-waiting` (docs/mockups/ledge-agy-waiting.html, « Le clip « What's up ? » », approved with the mockup
// by the owner). Master copy: it runs from apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »).
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(120_000);

// ── Invented data: a shop's four sessions; Nova's request is one Ledge cannot read. ───────────
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const S = (id: string, name: string, title: string, tool: string, state: string, min: number) =>
  session(id, { name, tool, state, title, topic: title, project: 'website', cwd: '/w/website', lastActivityAt: ago(min) } as Partial<Session>);
const nova = S('nova', 'Nova', 'Audit', 'agy', 'working', 1);
const sessions: Session[] = [nova, S('iris', 'Iris', 'Page de la carte', 'claude', 'idle', 12), S('hugo', 'Hugo', 'Menu', 'codex', 'working', 3), S('lina', 'Lina', 'Images', 'cursor', 'idle', 25)];
const threads: Record<string, ThreadItem[]> = { nova: [
  { kind: 'prompt', id: 'p1', at: ago(3), turn: 1, text: 'Vérifie quelles pages de la boutique Google ne voit pas.' },
  { kind: 'reply', id: 'r1', at: ago(1), turn: 1, text: 'Je demande d’abord à Search Console ce qu’il sait faire.' }
] };
const SCREEN = ['MCP', '─'.repeat(78), '', 'google-search-console/get_capabilities', '', 'Allow calling this tool?', '> 1. Yes, allow tool call', '  2. Yes, and always allow tool in this conversation', '  3. No, deny tool call', '', '  ↑/↓ Navigate · tab Amend', 'esc to cancel'].join('\r\n');

test('what\'s up: agy-waiting', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 700, y: 500 });
  const daemon = await fakeDaemon(page, sessions, { projects: twoProjects, threads, screens: { nova: SCREEN }, daemon: { version: LEDGE_VERSION, install: 'npm', systemd: true, terminalStream: true } as DaemonInfo });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  const projects = page.getByRole('navigation', { name: /activité/i }).getByRole('button', { name: 'Projets', exact: true });
  if (!(await projects.getAttribute('class'))?.includes('on')) await projects.click();
  const row = page.locator('.ide-explorer').getByRole('button', { name: /^Nova/ }).first();
  await row.dblclick();
  const nv = pane(page, 'Nova');
  await expect(nv.getByText('Je demande d’abord')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  // The row keeps the focus of its click, whose buttons would hide its « Accord » pill.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // 1. Nova starts to wait in the list.
  const list = { x: 0, y: 40, width: 832, height: 508 };
  const p0 = await restPoint(page, list);
  const p = new Pointer(page, p0.x, p0.y);
  await p.park();
  await page.waitForTimeout(800);
  const shot = await shoot(page, 'agy-waiting', list, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  await shot.caption('agy attend ton accord : Ledge te le montre');
  await pause(1000);
  daemon.upsert({ ...nova, state: 'waiting_permission', lastActivityAt: new Date().toISOString(), pending: { kind: 'question', text: 'Approve McpTool: google-search-console/get_capabilities', source: 'pane', noAlways: true, noNote: true, terminal: { why: 'unread', asks: 'permission', alert: 'a1' } } });
  const card = nv.locator('.pending-card');
  await expect(card).toBeVisible();
  await pause(2200);

  // 2. The card says why, and where to answer.
  const open = card.getByRole('button', { name: 'Ouvrir le terminal' });
  await shot.caption('Il n’a pas pu tout lire : il t’envoie au terminal', { top: true });
  await Promise.all([shot.look([card, nv.locator('.session-reply')], 900), p.over(open, 1100)]);
  await pause(700);
  shot.poster();
  await pause(1700);

  // 3. One click: agy's own screen.
  await shot.caption('Un clic, et tu y es', { top: true });
  await p.click(open, 200);
  const term = nv.locator('.terminal-screen');
  await expect(term.locator('.xterm')).toBeVisible();
  const t = (await term.boundingBox())!;
  await shot.caption('Un clic, et tu y es');
  await Promise.all([shot.look({ x: t.x, y: 90, width: 832, height: 500 }, 800), p.to(t.x + 620, 420, 800)]);
  await pause(1500);

  // 4. Answered there: the request leaves, and the thread adds nothing.
  await shot.caption('Réponds : la demande disparaît partout');
  await term.click({ position: { x: 600, y: 330 } });
  await page.keyboard.type('1');
  daemon.output('nova', '\x1b[2J\x1b[H● Called 1 MCP tool (google-search-console/get_capabilities)\r\n\r\n✻ Working…');
  await pause(500);
  daemon.upsert({ ...nova, lastActivityAt: new Date().toISOString() });
  await pause(900);
  // Back to the thread (Ctrl+`).
  await page.keyboard.press('Control+Backquote');
  await expect(nv.getByText('Je demande d’abord')).toBeVisible();
  await shot.look(list, 900);
  await expect(card).toBeHidden();
  await pause(2400);
  await shot.stop();
});
