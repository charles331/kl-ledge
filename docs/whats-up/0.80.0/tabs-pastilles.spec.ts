import type { Locator, Page } from '@playwright/test';
import type { Projects, Session, ThreadItem } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { installCursor, Pointer } from './zz-rec';

// « What's up ? » 0.80.0, item `tabs-pastilles` (#167, docs/mockups/ledge-tabs-pastilles.html). Master copy: it runs from
// apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »). This machine had no ffmpeg, so the clip is Playwright's own screencast
// (`page.screencast`, VP8 .webm, which the manifest accepts) instead of zz-rec's `record`; the fake pointer is zz-rec's.
//   V=0.80.0 ID=tabs-pastilles E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const OUT = process.env.ZZ_OUT ?? '/tmp/whats-up/';
const PROJECTS: Projects = { projects: [
  { id: 'boutique', name: 'boutique', color: 'red', description: '', repos: [{ machine: 'local', path: '/w/boutique' }] },
  { id: 'site', name: 'site', color: 'green', description: '', repos: [{ machine: 'local', path: '/w/site' }] },
  { id: 'api', name: 'api', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/api' }] }
], rules: [] };
const s = (id: string, name: string, cwd: string, state: Session['state'], extra: Partial<Session> = {}) =>
  session(id, { name, cwd, project: cwd.split('/').at(-1)!, title: `${name} · ${cwd}`, state, ...extra });
const SESSIONS: Session[] = [
  s('ida', 'Ida', '/w/boutique', 'working'),
  s('otto', 'Otto', '/w/boutique', 'waiting_permission', { pending: { kind: 'permission', text: 'Bash: pnpm test', source: 'hook' } as Session['pending'] }),
  s('nova', 'Nova', '/w/site', 'waiting_input', { pending: { kind: 'question', text: 'On garde le bleu ?', source: 'hook' } }),
  s('kai', 'Kai', '/w/api', 'idle', { tool: 'codex' }),
  s('bo', 'Bo', '/w/boutique', 'idle'),
  s('mia', 'Mia', '/w/site', 'working', { tool: 'codex' }),
  s('zed', 'Zed', '/w/api', 'idle'),
  s('luna', 'Luna', '/w/api', 'idle'),
  s('pim', 'Pim', '/w/boutique', 'working'),
  s('rio', 'Rio', '/w/site', 'idle'),
  s('echo', 'Echo', '/w/api', 'idle'),
  s('bix', 'Bix', '/w/boutique', 'idle')
];
// A minute ago, on the app's own clock: a working session's « ça cogite » shows a short wait, not hours.
const T = (n: number) => new Date(Date.now() - (60 - n) * 1000).toISOString();
const thread = (cwd: string): ThreadItem[] => [
  { kind: 'prompt', id: 'p1', at: T(0), turn: 1, text: 'Range la page panier et relance les tests' },
  { kind: 'tool', id: 't1', at: T(5), turn: 1, tool: 'Read', label: `${cwd}/src/Panier.tsx`, status: 'success', files: [], durationMs: 300 } as ThreadItem,
  { kind: 'tool', id: 't2', at: T(9), turn: 1, tool: 'Edit', label: `${cwd}/src/Panier.tsx`, status: 'success', files: [], durationMs: 200 } as ThreadItem,
  { kind: 'reply', id: 'r1', at: T(20), turn: 1, text: 'C’est rangé : la liste et le total tiennent sur un écran. Les tests passent.' }
];
const THREADS = Object.fromEntries(SESSIONS.map(x => [x.id, thread(x.cwd)]));
const tab = (id: string) => ({ kind: 'session', ref: `local:${id}` });
// Six sessions open in one group, Ida in front; the six others are opened during the clip.
const WORKSPACE = { version: 1, windows: ['main'], focus: 'g1', next: 2,
  groups: [{ id: 'g1', window: 'main', tabs: ['ida', 'otto', 'nova', 'kai', 'bo', 'mia'].map(tab), active: 0, link: null }] };

const tabOf = (page: Page, name: string) =>
  page.locator('.ide-dockview .dv-tab').filter({ has: page.locator('.tab-name', { hasText: new RegExp(`^${name}`) }) });
const row = (page: Page, name: string) => page.locator('.ide-explorer').getByRole('button', { name: new RegExp(`^${name}`) }).first();

test('what\'s up: tabs-pastilles', async ({ page }) => {
  await page.addInitScript(([w]) => { try {
    localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); localStorage.setItem('ledge.ide.workspace', w!);
    (window as unknown as { __ledgeShells: unknown }).__ledgeShells = { wsl: 'Ubuntu', powershell: true, cmd: false, gitBash: false };
  } catch { /* ignore */ } }, [JSON.stringify(JSON.stringify(WORKSPACE))]);
  await installCursor(page, { x: 900, y: 420 });
  await fakeDaemon(page, SESSIONS, { projects: PROJECTS, threads: THREADS });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await expect(tabOf(page, 'Ida')).toHaveClass(/dv-active-tab/);
  await expect(page.locator('.ide-dockview .session-thread').first()).toBeVisible({ timeout: 20_000 });
  const p = new Pointer(page, 900, 420);
  await p.park();
  await page.waitForTimeout(800);

  await page.screencast.start({ path: `${OUT}tabs-pastilles.webm`, size: { width: 1440, height: 900 }, quality: 40 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  await pause(600);
  // A calm strip: the tab in front filled, the others bare. The pointer over a tab behind: its fill and its ×.
  await p.over(tabOf(page, 'Otto'), 800); await pause(800);
  await p.over(tabOf(page, 'Nova'), 500); await pause(600);
  await p.click(tabOf(page, 'Nova'), 250); await pause(800);
  // « + » and the split right after the last tab.
  // Reached from below: crossing a pill would widen it (its ×) and push « + » away from under the pointer.
  const plus = (await page.locator('.ide-dockview .ide-strip-tools button').first().boundingBox())!;
  await p.to(plus.x + plus.width / 2, plus.y + 70, 700);
  await p.to(plus.x + plus.width / 2, plus.y + plus.height / 2, 400); await pause(900);
  await p.to(900, 420, 600);
  await page.screenshot({ path: `${OUT}tabs-pastilles-poster.png` });
  await pause(300);
  // Six more sessions from the explorer: the strip overflows, the newest in front always whole, « ⌄ N » keeps the others.
  for (const name of ['Zed', 'Luna', 'Pim', 'Rio', 'Echo', 'Bix']) {
    await p.over(row(page, name), 420);
    await pause(120);
    await page.mouse.dblclick(p.x, p.y);
    await expect(tabOf(page, name)).toHaveClass(/dv-active-tab/);
    await pause(300);
  }
  await p.to(900, 420, 600); await pause(700);
  // Back to the first one through « ⌄ N »: it comes in whole.
  await p.click(page.locator('.ide-dockview .dv-tabs-overflow-dropdown-root'), 800); await pause(600);
  const pick = page.locator('.dv-tabs-overflow-container .dv-tab').filter({ hasText: 'Ida' });
  await p.click(pick, 600);
  await expect(tabOf(page, 'Ida')).toHaveClass(/dv-active-tab/);
  await p.to(900, 420, 600); await pause(700);
  // The bottom panel's terminals: the same pills.
  await page.keyboard.press('Control+j');
  const panel = page.locator('.ide-bottom');
  await expect(panel).toBeVisible();
  await pause(400);
  const menuBtn = panel.getByRole('button', { name: /^(Nouveau terminal|New terminal)$/ });
  await p.click(menuBtn, 800); await pause(400);
  await p.click(page.getByRole('menuitem', { name: /PowerShell/ }), 600);
  await expect(panel.locator('.ide-btile-tab')).toHaveCount(2);
  await pause(500);
  await p.over(panel.locator('.ide-btile-tab').first(), 700); await pause(900);
  await p.to(1000, 520, 600); await pause(900);
  await page.screencast.stop();
});
