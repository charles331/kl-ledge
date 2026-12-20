// A Claude Code AskUserQuestion of several questions, one taking several answers, on the card OMP's asks already use (the owner's
// go 2026-12-20: the same form, no new mockup). Real clicks on the real app; zoomed captures in e2e/.results/claude-form/ (or SHOTS=<dir>).
import type { Page } from '@playwright/test';
import type { Session } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { ideReady, pane, tabOf } from './ide';

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: 2 });
const OUT = process.env.SHOTS ?? 'e2e/.results/claude-form';
const SESSIONS: Session[] = [
  session('quill', { name: 'Quill', tool: 'claude', cwd: '/w/ledge', project: 'ledge', state: 'waiting_input', pending: {
    kind: 'question', text: 'Quelle taille ?', source: 'hook', requestId: 'toolu_1', questions: [
      { id: '1', question: 'Quelle taille ?', header: 'Taille', options: [{ label: 'S', description: 'Petite taille.' }, { label: 'M', description: 'Taille moyenne.' }, { label: 'L' }] },
      { id: '2', question: 'Quels extras ?', header: 'Extras', multi: true, options: [{ label: 'Sucre' }, { label: 'Lait', description: 'Lait entier.' }] }] } } as Partial<Session>)
];

async function open(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en') {
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  await fakeDaemon(page, SESSIONS, { daemon: { version: '0.77.0', install: 'npm', systemd: true } });
  await page.goto('/');
  await ideReady(page);
  await page.evaluate(() => document.fonts.ready);
  // As openSession does, in either language.
  const projects = page.getByRole('navigation', { name: lang === 'fr' ? /activité/i : 'Activity bar' }).getByRole('button', { name: lang === 'fr' ? 'Projets' : 'Projects', exact: true });
  if (!(await projects.getAttribute('class'))?.includes('on')) await projects.click();
  const row = page.locator('.ide-explorer').getByRole('button', { name: /^Quill/ }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  // A waiting session's row can keep moving (its waiting mark): the click does not wait for it to stand still.
  await row.dblclick({ force: true });
  await expect(tabOf(page, 'Quill')).toHaveClass(/dv-active-tab/);
  await expect(pane(page, 'Quill').locator('.session-page')).toBeVisible({ timeout: 20_000 });
}

for (const lang of ['fr', 'en'] as const) for (const theme of ['dark', 'light'] as const) {
  test(`a Claude Code form of questions on its card, ${theme}, ${lang}`, async ({ page }) => {
    await open(page, theme, lang);
    const card = page.locator('.ask-form');
    await expect(card).toBeVisible();
    await expect(card.getByText('Quels extras ?')).toBeVisible();
    // The forced double click may turn the preview tab into a kept one, mounting the page again: the capture waits for it.
    await expect(async () => { await card.screenshot({ path: `${OUT}/form-rest-${theme}-${lang}.png` }); }).toPass({ timeout: 10_000 });
    await card.getByRole('radio', { name: /M/ }).click();
    await card.getByRole('checkbox', { name: /Lait/ }).click();
    await card.locator('input.ask-other').nth(1).fill('Miel');
    await card.screenshot({ path: `${OUT}/form-filled-${theme}-${lang}.png` });
    // The card scrolls past its height: its buttons are at the end of it.
    const send = card.getByRole('button', { name: lang === 'fr' ? 'Envoyer les réponses' : 'Send the answers' });
    await send.scrollIntoViewIfNeeded();
    await expect(send).toBeEnabled();
    await page.locator('.pending-card').screenshot({ path: `${OUT}/card-end-${theme}-${lang}.png` });
  });
}
