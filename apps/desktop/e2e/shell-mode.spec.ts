import type { Page } from '@playwright/test';
import type { ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';

// The harness's shell mode « ! » (docs/mockups/ledge-shell-mode.html, approved by the owner on 2026-12-17): the field turns into
// a shell command from its « ! », sends the text as typed, and the command's card comes into the thread on the person's side,
// running then ended, with the reply it caused after it. SHOTS=<dir> saves the field and the card.
test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(90_000);

const rex = session('rex', { name: 'Rex', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'feat/shell-mode', state: 'idle' });
const T0 = Date.now() - 600_000;
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const thread: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: at(0), turn: 1, text: 'Regarde le typecheck.' },
  { kind: 'reply', id: 'r1', at: at(20), turn: 1, text: 'Il repasse.' }
];

async function open(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en') {
  await seedAtelier(page);
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  const daemon = await fakeDaemon(page, [rex], { threads: { rex: thread } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.locator('.ide-explorer').getByRole('button', { name: /^Rex/ }).first().dblclick();
  await expect(page.locator('.session-page')).toBeVisible({ timeout: 20_000 });
  return daemon;
}

for (const [theme, lang] of [['dark', 'fr'], ['light', 'fr'], ['dark', 'en']] as const) {
  test(`« ! » runs a shell command: the field's mode, the text sent as typed, the card running then ended, the reply after it (${theme}, ${lang})`, async ({ page }) => {
    const fr = lang === 'fr';
    const daemon = await open(page, theme, lang);
    const field = page.locator('.session-reply textarea');
    await field.fill('!git status --short');
    const tools = page.locator('.cw-tools');
    await expect(tools).toHaveClass(/\bshell\b/);
    await expect(tools.locator('.cw-shell-note')).toHaveText(fr ? 'shellCommande shell : Rex la lance telle quelle, sans le modèle ; le résultat rejoint son contexte'
      : 'shellShell command: Rex runs it as typed, without the model; the output joins its context');
    await expect(field).toHaveCSS('font-family', /Mono/);
    if (process.env.SHOTS) await page.locator('.session-reply form').screenshot({ path: `${process.env.SHOTS}/shell-field-${theme}-${lang}.png` });
    await page.getByRole('button', { name: fr ? 'Lancer la commande' : 'Run the command' }).click();
    await expect.poll(() => daemon.received.find(m => m.type === 'session.reply')).toMatchObject({ id: 'rex', text: '!git status --short' });
    await expect(field).toHaveValue('');
    await expect(tools).not.toHaveClass(/\bshell\b/);

    const run: ThreadItem = { kind: 'shell', id: 's2', at: new Date().toISOString(), turn: 2, command: 'git status --short', status: 'running' };
    daemon.item('rex', run);
    const card = page.locator('.cw-shell-row');
    await expect(card.locator('.cw-shell-out')).toHaveText(fr ? 'En cours…' : 'Running…');
    // Claude Code gives no exit code: its stderr alone is red, the card shows no failure (the owner, « 1a »).
    daemon.item('rex', { ...run, status: 'success', durationMs: 1300, stderr: 'fatal: not a git repository' });
    await expect(card.locator('.cw-shell-out .err')).toHaveText('fatal: not a git repository');
    await expect(card.locator('.cw-time')).toHaveText(/^\d\d:\d\d · 1[,.]3 s$/);
    await expect(card).not.toHaveClass(/\bfailed\b/);
    await expect(card.locator('.cw-shell-code')).toHaveCount(0);
    daemon.item('rex', { kind: 'reply', id: 'r2', at: new Date(Date.now() + 2000).toISOString(), turn: 2, text: 'Ce dossier n’est pas un dépôt git.' });
    const reply = page.getByText('Ce dossier n’est pas un dépôt git.');
    await expect(reply).toBeVisible();
    // The card opens the exchange and the reply follows it: below it, in the same column.
    const [c, r] = [await card.boundingBox(), await reply.boundingBox()];
    expect(r!.y).toBeGreaterThan(c!.y + c!.height - 1);
    if (process.env.SHOTS) {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      await page.locator('.session-thread').screenshot({ path: `${process.env.SHOTS}/shell-thread-${theme}-${lang}.png` });
    }
  });
}
