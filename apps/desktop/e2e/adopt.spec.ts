import type { Locator, Page } from '@playwright/test';
import type { Session } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';

// « Rattacher à Ledge » (docs/mockups/ledge-rattacher.html, validated by the owner on 2026-12-01, and its complement): the read-only
// note, its steps, its failures, the menu and the terminal banner on one session, Rex, as the mockup draws them. SHOTS=<dir> saves
// each state at twice the size beside the mockup's s1–s7 (dark FR, light FR, dark EN).
test.use({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
test.setTimeout(180_000);

const NOW = new Date().toISOString();
const PANE = { pid: 4242, pidStart: 77, tmux: { socket: '/tmp/tmux-1000/default', pane: '%12' } };
const PLAIN = { pid: 4242, pidStart: 77 };
const base: Partial<Session> = { name: 'Rex', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'fix/site-build', state: 'idle', source: 'hook_only', tmuxSession: null, model: 'claude-opus-5-5' };
const rex = (o: Partial<Session> = {}) => session('rex', { ...base, ...o });
const thread = [
  { kind: 'prompt' as const, id: 'p1', turn: 1, at: NOW, text: 'Le build du site casse sur main, regarde.' },
  { kind: 'reply' as const, id: 'r1', turn: 1, at: NOW, text: 'C’est l’import de `i18n/en.ts` : une clé manque. Je la corrige et je relance le build.' }
];

async function open(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en', first: Session) {
  await seedAtelier(page);
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  const d = await fakeDaemon(page, [first], { daemon: { version: '1', install: 'unknown', systemd: false, archive: true, adopt: true, terminalStream: true }, threads: { rex: thread } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.locator('.ide-explorer').getByRole('button', { name: /^Rex/ }).first().dblclick();
  await expect(page.locator('.session-page')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  return d;
}

/** A capture of `where`; the toasts left by an earlier step are hidden unless `toasts` (they would cover the note). */
const shot = async (page: Page, where: Locator, name: string, toasts = false) => {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(250);
  await page.locator('.toast-region').evaluate((el, show) => { (el as HTMLElement).style.visibility = show ? '' : 'hidden'; }, toasts);
  await where.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: 'disabled' });
  await page.locator('.toast-region').evaluate(el => { (el as HTMLElement).style.visibility = ''; });
};

for (const [theme, lang] of [['dark', 'fr'], ['light', 'fr'], ['dark', 'en']] as const) {
  const en = lang === 'en';
  const tag = `${theme}-${lang}`;
  test(`the read-only note, its steps and its failures (${tag})`, async ({ page }) => {
    const d = await open(page, theme, lang, rex({ where: PANE }));
    const reply = page.locator('.session-reply');
    const pageArea = page.locator('.session-page');
    const say = (s: Session) => d.push({ type: 'session.updated', session: s });
    const action = en ? 'Bring into Ledge' : 'Rattacher à Ledge';

    // s1 A: the tmux path; s1 B: the plain terminal.
    await expect(reply.getByText(en ? 'Started outside Ledge, read only.' : 'Lancée hors de Ledge, lecture seule.')).toBeVisible();
    await expect(reply.getByRole('button', { name: action })).toBeVisible();
    await shot(page, reply, `adopt-s1a-${tag}`);
    say(rex({ where: PLAIN }));
    await expect(reply.getByText(en ? /at its next pause/ : /à sa prochaine pause/)).toBeVisible();
    await shot(page, reply, `adopt-s1b-${tag}`);

    // s5 1 bis: the agent waits for an answer in its terminal.
    say(rex({ where: PLAIN, state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } }));
    await expect(reply.locator('.adopt-drop')).toBeVisible();
    await shot(page, reply, `adopt-s5b-${tag}`);

    // s5: waiting, stopping, resuming; then cancelled.
    say(rex({ where: PLAIN }));
    await reply.getByRole('button', { name: action }).click();
    await expect.poll(() => d.received.filter(m => m.type === 'session.adopt').length).toBe(1);
    for (const step of ['waiting', 'stopping', 'resuming'] as const) {
      say(rex({ where: PLAIN, adopting: { step, path: 'resume', since: NOW } }));
      await expect(reply.locator('.adopt-step.now')).toHaveText(en ? { waiting: 'Pause', stopping: 'Stop', resuming: 'Resume in Ledge' }[step] : { waiting: 'Pause', stopping: 'Arrêt', resuming: 'Reprise dans Ledge' }[step]);
      await shot(page, reply, `adopt-s5-${step}-${tag}`);
    }
    say(rex({ where: PLAIN }));
    d.push({ type: 'error', id: 'rex', request: 'session.adopt', code: 'cancelled', message: 'cancelled while waiting' });
    await expect(page.locator('.toast-region')).toContainText(en ? 'Bringing Rex into Ledge cancelled: nothing changed.' : 'Rattachement de Rex annulé : rien n’a changé.');
    await shot(page, pageArea, `adopt-s5-cancelled-${tag}`, true);

    // s7: the failures, each from a click.
    const fail = async (code: string, s: Session, name: string, message = 'x') => {
      say(s);
      await reply.getByRole('button', { name: en ? /^(Bring into Ledge|Try again)$/ : /^(Rattacher à Ledge|Réessayer)$/ }).first().click();
      d.push({ type: 'error', id: 'rex', request: 'session.adopt', code, message });
      await expect(reply.locator('.adopt-note.amber, .adopt-note.fail, .adopt-note')).toBeVisible();
      await page.waitForTimeout(150);
      await shot(page, reply, `adopt-s7-${name}-${tag}`);
    };
    await fail('stop_failed', rex({ where: PLAIN }), 'stop_failed');
    await fail('pane_not_found', rex({ where: PANE }), 'pane_not_found');
    await fail('no_conversation', rex({ where: PLAIN }), 'no_conversation');
    say(rex({ where: PLAIN, state: 'working' }));
    say(rex({ where: PLAIN }));
    await reply.getByRole('button', { name: action }).click();
    say(rex({ where: undefined, state: 'exited', source: 'hook_only' }));
    d.push({ type: 'error', id: 'rex', request: 'session.adopt', code: 'process_gone', message: 'x' });
    await expect(reply.locator('.adopt-note.amber')).toBeVisible();
    await shot(page, reply, `adopt-s7-process_gone-${tag}`);
    say(rex({ source: 'launcher', state: 'exited', agentSessionId: '6f2c9a1e-3b7d-4e0a-9c55-1d2e3f4a5b6c', where: undefined }));
    d.push({ type: 'error', id: 'rex', request: 'session.adopt', code: 'resume_failed', message: en ? 'claude exited on start (code 1): “No conversation found with session ID 6f2c9a1e-3b7d-4e0a-9c55-1d2e3f4a5b6c” in ~/Workspace/ledge-worktrees/fix-site-build' : 'claude a quitté au démarrage (code 1) : « No conversation found with session ID 6f2c9a1e-3b7d-4e0a-9c55-1d2e3f4a5b6c » dans ~/Workspace/ledge-worktrees/fix-site-build' });
    await expect(reply.locator('.adopt-note.fail pre')).toBeVisible();
    await shot(page, reply, `adopt-s7-resume_failed-${tag}`);
    say(rex({ where: undefined }));
    await expect(reply.getByText(en ? 'Ledge does not know where Rex runs.' : 'Ledge ne sait pas où tourne Rex.')).toBeVisible();
    await shot(page, reply, `adopt-s7-not_located-${tag}`);

    // s1 (complement §1): an ended session.
    say(rex({ where: PLAIN, state: 'exited' }));
    await expect(reply.getByText(en ? /It has stopped/ : /Elle est arrêtée/)).toBeVisible();
    await shot(page, reply, `adopt-ended-${tag}`);
  });

  test(`the tmux path's « Rattachement… », the field after, the line and the toast (${tag})`, async ({ page }) => {
    const d = await open(page, theme, lang, rex({ where: PANE }));
    const reply = page.locator('.session-reply');
    await reply.getByRole('button', { name: en ? 'Bring into Ledge' : 'Rattacher à Ledge' }).click();
    await expect(reply.getByRole('button', { name: en ? 'Bringing into Ledge…' : 'Rattachement…' })).toBeDisabled();
    await shot(page, reply, `adopt-s4-during-${tag}`);
    d.push({ type: 'session.updated', session: rex({ source: 'launcher', tmuxSession: '%12:/tmp/tmux-1000/default', where: PANE }) });
    d.push({ type: 'session.thread.item', id: 'rex', item: { kind: 'notice', id: 'adopted-1', turn: 1, at: NOW, notice: 'other', adopted: 'pane', text: 'Rattachée à Ledge · dans son volet tmux' } });
    d.push({ type: 'session.adopted', id: 'rex', path: 'pane' });
    await expect(page.locator('.toast-region')).toContainText(en ? 'Rex is in Ledge now.' : 'Rex est rattachée à Ledge.');
    await expect(page.locator('.adopt-mark')).toBeVisible();
    await shot(page, page.locator('.session-page'), `adopt-s4-after-${tag}`, true);
  });

  test(`the session menu and the terminal banner (${tag})`, async ({ page }) => {
    await open(page, theme, lang, rex({ where: PANE }));
    await page.locator('.ide-explorer').getByRole('button', { name: /^Rex/ }).first().click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: en ? 'Bring into Ledge' : 'Rattacher à Ledge' })).toBeVisible();
    await expect(menu.locator('.session-menu-note')).toHaveText(en ? 'Launched outside Ledge: bring it into Ledge first.' : 'Lancée hors de Ledge : rattachez-la d’abord.');
    await shot(page, page.locator('.session-menu'), `adopt-s2-${tag}`);
    await menu.getByRole('menuitem', { name: en ? /terminal/i : /terminal/i }).first().click();
    const banner = page.locator('.term-banner').filter({ hasText: 'Rex' }).first();
    await expect(banner.getByRole('button', { name: en ? 'Bring into Ledge' : 'Rattacher à Ledge' })).toBeVisible({ timeout: 15_000 });
    await shot(page, banner, `adopt-s3-${tag}`);
  });
}
