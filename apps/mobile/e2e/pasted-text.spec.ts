// Text pasted in the person's prompts on the phone (docs/mockups/ledge-pasted-text.md §2, approved by the owner on 2026-12-18),
// on the real app with a fake PC and the mockup's own invented samples: the typed words stay text, each paste is a block
// « Collé · N lignes », a long one folded to its first 5 lines, and one the PC cut says « Collé » before « Message raccourci ».
// SHOTS=<dir> saves each screen of the mockup's phone column (tel-*), dark and light, French and English.
import { devices, expect, test, type Page } from '@playwright/test';
import type { ThreadItem } from '@ledge/protocol';
import { SAMPLES } from '../../../docs/mockups/pasted-text/words';
import { copyFor, type Lang } from '../src/copy';
import { startHarness, type Harness } from './harness';
import { hasWebkit } from './webkit';

const { defaultBrowserType: _phone, ...iPhone13 } = devices['iPhone 13'];
test.skip(({ browserName }) => browserName === 'webkit' && !hasWebkit, 'WebKit is not installed');
test.describe.configure({ mode: 'serial' });
test.use(iPhone13);

const T0 = Date.now() - 1_800_000;
const at = (m: number) => new Date(T0 + m * 60_000).toISOString();
const rex = { project: 'ledge', repo: 'ledge', helpers: [], startedAt: at(0), lastActivityAt: at(20), unread: false,
  id: 's-rex', name: 'Rex', tool: 'claude' as const, title: 'Rex · ledge', state: 'idle' as const, branch: 'fix/relay-push' };

const prompt = (text: string): ThreadItem => ({ kind: 'prompt', id: 'p1', at: at(1), turn: 1, text });
const tools = (...names: string[]): ThreadItem[] => names.map((tool, i) => ({ kind: 'tool', id: `t${i}`, at: at(2), turn: 1, tool, label: 'relay', status: 'success', files: [] }));
const reply = (text: string): ThreadItem => ({ kind: 'reply', id: 'r1', at: at(3), turn: 1, text });
/** A paste longer than the 8,192 characters the PC sends a phone, cut there as the PC does: its closing line never arrives. */
const tooLong = (lang: Lang) => SAMPLES[lang].long.replace(/(<pasted_content[^\n]*\n)([\s\S]*?)(\n<\/pasted_content)/, (_, a: string, body: string, b: string) => a + Array(4).fill(body).join('\n') + b).slice(0, 8192);

let h: Harness;
test.beforeEach(async () => { h = await startHarness(); });
test.afterEach(async () => { await h?.close(); });

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}
async function open(page: Page, theme: 'dark' | 'light', lang: Lang, thread: ThreadItem[]) {
  h.daemon.sessions = [rex];
  h.daemon.threads = { [rex.id]: thread };
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('ledge.theme', t!); localStorage.setItem('mobile.lang', l!); } catch { /* ignore */ } }, [theme, lang]);
  await page.goto(h.url);
  const c = copyFor(lang);
  await page.getByRole('link', { name: c.login.github }).click();
  await page.getByRole('button', { name: c.recover.code }).click();
  await h.pc.code();
  await page.getByRole('button', { name: c.compare.same }).click();
  h.pc.ok();
  await page.getByRole('link', { name: c.compare.seePending }).click();
  await page.evaluate(x => { location.hash = x; }, `#/thread/${rex.id}`);
  await expect(page.locator('.pa-me')).toBeVisible();
}
async function show(page: Page, thread: ThreadItem[]) {
  h.daemon.threads = { [rex.id]: thread };
  await page.reload();
  await expect(page.locator('.pa-me')).toBeVisible();
}

for (const lang of ['fr', 'en'] as const) {
  for (const theme of ['dark', 'light'] as const) {
    const fr = lang === 'fr', W = copyFor(lang).thread.pasted, S = SAMPLES[lang], n = `${theme}-${lang}`;
    test(`a prompt's pastes are blocks of their own: short, long, unfolded, several, alone, cut by the PC (${n})`, async ({ page }) => {
      await open(page, theme, lang, [prompt(S.short), ...tools('Grep', 'Read'), reply(S.shortReply)]);
      const bubble = page.locator('.pa-me');
      await expect(bubble.locator('> *')).toHaveCount(3);
      await expect(bubble.locator('.pa-label')).toHaveText(W.label(3));
      await expect(bubble).not.toContainText('pasted_content');
      await shot(page, `tel-court-${n}`);

      await show(page, [prompt(S.long), ...tools('Read', 'Grep'), reply(S.longReply)]);
      await expect(page.locator('.pa-label')).toHaveText(W.label(34));
      await expect(page.locator('.pa-text')).toHaveClass(/folded/);
      await shot(page, `tel-long-${n}`);
      await show(page, [prompt(S.long)]);
      await page.getByRole('button', { name: W.showAll }).click();
      await expect(page.getByRole('button', { name: W.fold })).toHaveAttribute('aria-expanded', 'true');
      await page.locator('.pa-me').scrollIntoViewIfNeeded();
      await shot(page, `tel-deplie-${n}`);

      await show(page, [prompt(S.several), ...tools('Read'), reply(S.severalReply)]);
      await expect(page.locator('.pa-block')).toHaveCount(2);
      await shot(page, `tel-plusieurs-${n}`);
      await show(page, [prompt(S.only), reply(S.onlyReply)]);
      await expect(page.locator('.pa-me > *')).toHaveCount(1);
      await shot(page, `tel-seul-${n}`);

      // The real PC cut: past 8,192 characters the paste never closes.
      h.daemon.cuts = { [rex.id]: ['p1'] };
      await show(page, [prompt(tooLong(lang))]);
      await expect(page.locator('.pa-label')).toHaveText(W.labelCut);
      await expect(page.locator('.pa-text')).toHaveClass(/folded/);
      await expect(page.getByText(fr ? 'Message raccourci' : 'Message shortened')).toBeVisible();
      await shot(page, `tel-coupe-${n}`);
    });
  }
}
