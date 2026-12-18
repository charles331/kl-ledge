import type { Page } from '@playwright/test';
import type { ThreadItem } from '@ledge/protocol';
import { SAMPLES } from '../../../docs/mockups/pasted-text/words';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';

// Text pasted in the person's prompts (docs/mockups/ledge-pasted-text.md, approved by the owner on 2026-12-18), with the
// mockup's own invented samples: the typed words stay text, each paste is a block « Collé · N lignes », a long one folded to
// its first 5 lines. SHOTS=<dir> saves the thread and each bubble, as the mockup's captures do.
test.use({ viewport: { width: 1600, height: 1700 }, deviceScaleFactor: 2 });
test.setTimeout(90_000);

const rex = session('rex', { name: 'Rex', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'fix/relay-push', state: 'idle' });
const T0 = Date.now() - 3_000_000;
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

function thread(lang: 'fr' | 'en'): ThreadItem[] {
  const S = SAMPLES[lang];
  const prompt = (id: string, s: number, turn: number, text: string): ThreadItem => ({ kind: 'prompt', id, at: at(s), turn, text });
  const reply = (id: string, s: number, turn: number, text: string): ThreadItem => ({ kind: 'reply', id, at: at(s), turn, text });
  return [
    prompt('p1', 0, 1, S.short), reply('r1', 30, 1, S.shortReply),
    prompt('p2', 600, 2, S.long), reply('r2', 630, 2, S.longReply),
    prompt('p3', 1200, 3, S.several), reply('r3', 1220, 3, S.severalReply),
    prompt('p4', 1800, 4, S.only), reply('r4', 1820, 4, S.onlyReply)
  ];
}

async function open(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en') {
  await seedAtelier(page);
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  await fakeDaemon(page, [rex], { threads: { rex: thread(lang) } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.locator('.ide-explorer').getByRole('button', { name: /^Rex/ }).first().dblclick();
  await expect(page.locator('.session-page')).toBeVisible({ timeout: 20_000 });
}

for (const [theme, lang] of [['dark', 'fr'], ['light', 'fr'], ['dark', 'en'], ['light', 'en']] as const) {
  test(`a prompt's pastes are blocks of their own, a long one folded (${theme}, ${lang})`, async ({ page }) => {
    const fr = lang === 'fr';
    await open(page, theme, lang);
    const rows = page.locator('.prompt-row');
    await expect(rows).toHaveCount(4);
    const shot = async (name: string, i: number) => { if (process.env.SHOTS) await rows.nth(i).screenshot({ path: `${process.env.SHOTS}/${name}-${theme}-${lang}.png` }); };

    // A short paste between two sentences: typed, block, typed; open.
    const short = rows.nth(0).locator('.pa-bubble');
    await expect(short.locator('> *')).toHaveCount(3);
    await expect(short.locator('.pa-label')).toHaveText(fr ? 'Collé · 3 lignes' : 'Pasted · 3 lines');
    await expect(short.locator('.pa-text')).toHaveCSS('font-family', /Mono/);
    await expect(short.locator('.pa-more')).toHaveCount(0);
    await expect(short).not.toContainText('pasted_content');
    await shot('court', 0);

    // A long one: its first 5 lines, then « Tout afficher »; unfolded, « Replier ».
    const long = rows.nth(1).locator('.pa-block');
    await expect(long.locator('.pa-label')).toHaveText(fr ? 'Collé · 34 lignes' : 'Pasted · 34 lines');
    await expect(long.locator('.pa-text')).toHaveClass(/folded/);
    const folded = await long.locator('.pa-text').boundingBox();
    expect(folded!.height).toBeLessThanOrEqual(5 * 18 + 4 + 12 + 1);
    await shot('long', 1);
    await long.getByRole('button', { name: fr ? 'Tout afficher' : 'Show all' }).click();
    await expect(long.getByRole('button', { name: fr ? 'Replier' : 'Fold' })).toHaveAttribute('aria-expanded', 'true');
    await expect(long.locator('.pa-text')).not.toHaveClass(/folded/);
    await shot('deplie', 1);
    await long.getByRole('button', { name: fr ? 'Replier' : 'Fold' }).click();

    // Several pastes, each in its place; a prompt that is only a paste holds the block alone.
    await expect(rows.nth(2).locator('.pa-block')).toHaveCount(2);
    await shot('plusieurs', 2);
    await expect(rows.nth(3).locator('.pa-bubble > *')).toHaveCount(1);
    await shot('seul', 3);
    if (process.env.SHOTS) {
      await rows.nth(0).scrollIntoViewIfNeeded();
      await page.locator('.session-page').screenshot({ path: `${process.env.SHOTS}/fil-${theme}-${lang}.png` });
    }
  });
}
