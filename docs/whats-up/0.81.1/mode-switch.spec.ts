import type { Page } from '@playwright/test';
import type { Projects, Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { realFonts } from './fonts';
import { installCursor, Pointer, record } from './zz-rec';

// « What's up ? » 0.81.1, item `mode-switch` (issue #64 lot 3, docs/mockups/ledge-decision-mode.md §3): the list above the
// mode, a switch the terminal follows and the dated line it leaves, the confirmation before auto mode, a switch that does not
// go through. Mila is the mockup's scene, as in e2e/mode-chip.spec.ts. Master copy: runs from apps/desktop/e2e/ (README):
//   V=0.81.1 ID=mode-switch E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ channel: 'chrome', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const PC = { kind: 'pc' } as const;

const PROJECTS: Projects = { projects: [
  { id: 'relais', name: 'relais', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/relais' }] }
], rules: [] };

const MILA: Session = session('mila', {
  name: 'Mila', tool: 'claude', project: 'relais', cwd: '/w/relais', branch: 'feat/retry-queue', model: 'claude-opus-5-5',
  context: { used: 48_000, window: 200_000, at: at(0) }, state: 'idle', permissionMode: 'plan', topic: 'File de nouvelles tentatives'
});

const mode = (id: string, s: number, to: string): ThreadItem =>
  ({ kind: 'notice', id, at: at(s), turn: 1, notice: 'other', text: `Mode → ${to}`, mode: { to, by: PC } }) as ThreadItem;

const THREAD: ThreadItem[] = [
  { kind: 'prompt', id: 'm1', at: at(-900), turn: 1, text: 'Ajoute une file de nouvelles tentatives pour les envois en échec. Propose-moi d’abord un plan.' },
  mode('m2', -895, 'plan'),
  { kind: 'tool', id: 'm3', at: at(-890), turn: 1, tool: 'Read', label: '/w/relais/apps/relay/src/push/send.ts', status: 'success', files: [], durationMs: 200 },
  { kind: 'reply', id: 'm4', at: at(-860), turn: 1, text: 'Plan : garder les envois en échec en mémoire, trois nouvelles tentatives espacées, puis un test du relais. Je peux m’y mettre.' }
];

test('what\'s up: mode-switch', async ({ page }) => {
  await seedAtelier(page);
  await realFonts(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* about:blank */ } });
  await installCursor(page, { x: 900, y: 650, k: 1 });
  const daemon = await fakeDaemon(page, [MILA], { projects: PROJECTS, threads: { mila: THREAD } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.locator('.ide-explorer').getByRole('button', { name: /^Mila/ }).first().dblclick();
  const chip = page.locator('.ide-bar button.ide-bar-mode').last();
  await expect(chip).toHaveText('Plan', { timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);

  const p = new Pointer(page, 900, 650);
  await p.park();
  await page.waitForTimeout(400);

  // The caption in the empty right part of the tab strip: it never covers the list, the dialog or the footer.
  const cap = { x: Math.round(1440 * 0.64), y: 37, px: 19 };
  const stop = await record(page, 'mode-switch', { crf: 21 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  const list = page.getByRole('listbox', { name: 'Mode de l’agent' });

  // 1. A click on the mode opens the list above it.
  await caption(page, 'Clique le mode : la liste s’ouvre juste au-dessus', cap);
  await pause(900);
  await p.click(chip, 900);
  await expect(list).toBeVisible();
  await pause(2000);

  // 2. Manual: the terminal follows within a few seconds, the mode dimmed meanwhile.
  await caption(page, 'Choisis Manuel : le terminal suit en quelques secondes', cap);
  await pause(1000);
  await p.click(list.getByRole('option').first(), 800);
  await expect(chip).toHaveAttribute('aria-busy', 'true');
  await pause(1500);
  daemon.push({ type: 'session.mode.changed', id: 'mila', mode: 'default' });
  daemon.upsert({ ...MILA, permissionMode: 'default' });
  daemon.item('mila', { ...mode('m5', 0, 'default'), at: new Date().toISOString() });
  await expect(chip).toHaveText('Manuel');
  await pause(700);

  // 3. The dated line in the thread.
  await caption(page, 'Chaque changement laisse une ligne datée dans le fil', cap);
  await p.over(page.locator('.mode-line').last(), 800);
  await pause(2000);

  // 4. Auto: the confirmation first.
  await caption(page, 'Le mode auto demande d’abord ta confirmation', cap);
  await pause(700);
  await p.click(chip, 800);
  await expect(list).toBeVisible();
  await pause(500);
  await p.click(list.getByRole('option').last(), 700);
  const dialog = page.getByRole('alertdialog', { name: 'Passer Mila en mode auto ?' });
  await expect(dialog).toBeVisible();
  await pause(2400);
  await p.click(dialog.getByRole('button', { name: 'Passer en mode auto' }), 800);
  await expect(chip).toHaveAttribute('aria-busy', 'true');
  await pause(600);

  // 5. The terminal did not follow: a sentence under the field says so.
  await caption(page, 'Si le terminal ne suit pas, une phrase le dit sous le champ', cap);
  await pause(1100);
  daemon.push({ type: 'error', id: 'mila', request: 'session.mode', code: 'not_changed', message: 'still default' });
  await expect(page.locator('.mode-failed[role=alert]')).toHaveText('Le mode de Mila n’a pas changé : son terminal affiche toujours Manuel.');
  const fb = (await page.locator('.mode-failed').boundingBox())!;
  await p.to(fb.x + fb.width + 40, fb.y - 26, 800);   // beside the sentence, not on it
  await pause(2400);

  await stop();
});

/** The step's caption, burned into the frames at the top of the filmed frame, above what it explains. */
async function caption(page: Page, text: string, at: { x: number; y: number; px: number }): Promise<void> {
  await page.evaluate(([t, a]) => {
    let el = document.getElementById('zz-caption');
    if (!el) {
      el = Object.assign(document.createElement('div'), { id: 'zz-caption' });
      el.style.cssText = `position:fixed;left:${a.x}px;top:${a.y}px;transform:translateX(-50%);z-index:2147483646;` +
        `padding:5px 13px;border-radius:9px;background:rgba(20,18,16,.88);color:#fff;font:500 ${a.px}px/1.3 system-ui,sans-serif;` +
        'text-align:center;pointer-events:none;transition:opacity .2s;white-space:nowrap;box-shadow:0 4px 16px rgba(0,0,0,.35)';
      document.body.append(el);
    }
    el.textContent = t; el.style.opacity = t ? '1' : '0';
  }, [text, at] as const);
}
