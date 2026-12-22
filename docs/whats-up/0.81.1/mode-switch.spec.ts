import type { Projects, Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { realFonts } from './fonts';
import { installCursor, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? » 0.81.1, item `mode-switch` (issue #64 lot 3, docs/mockups/ledge-decision-mode.md §3): the list above the
// mode, a switch the terminal follows and the dated line it leaves, the confirmation before auto mode, a switch that does not
// go through. Mila is the mockup's scene, as in e2e/mode-chip.spec.ts. Master copy: runs from apps/desktop/e2e/ (README):
//   V=0.81.1 ID=mode-switch E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/frame.ts $E2E/zz-frame.ts
//   cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-frame.ts $E2E/zz-whats-up-$ID.spec.ts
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

  const bar = page.locator('.ide-bar').last();
  const rest = await restPoint(page, bar);
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  await page.waitForTimeout(400);

  // The frame sits on the reply field and its footer; the captions go at its top, clear of the list, the dialog and the footer.
  const shot = await shoot(page, 'mode-switch', bar, { crf: 21 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  const list = page.getByRole('listbox', { name: 'Mode de l’agent' });

  // 1. A click on the mode opens the list above it.
  await shot.caption('Clique le mode : la liste s’ouvre juste au-dessus', { top: true });
  await pause(900);
  await p.click(chip, 900);
  await expect(list).toBeVisible();
  await pause(2000);

  // 2. Manual: the terminal follows within a few seconds, the mode dimmed meanwhile.
  await shot.caption('Choisis Manuel : le terminal suit en quelques secondes', { top: true });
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
  // The line sits at the thread's top, out of the bar's frame: the frame goes up to it, the caption below it.
  await shot.caption('Chaque changement laisse une ligne datée dans le fil');
  await shot.look(page.locator('.mode-line').last(), 700);
  await p.over(page.locator('.mode-line').last(), 800);
  await pause(2000);

  // 4. Auto: the confirmation first.
  await shot.look(bar, 700);
  await shot.caption('Le mode auto demande d’abord ta confirmation', { top: true });
  await pause(700);
  await p.click(chip, 800);
  await expect(list).toBeVisible();
  await pause(500);
  await p.click(list.getByRole('option').last(), 700);
  const dialog = page.getByRole('alertdialog', { name: 'Passer Mila en mode auto ?' });
  await expect(dialog).toBeVisible();
  await shot.look(dialog, 700);
  await pause(1700);
  await p.click(dialog.getByRole('button', { name: 'Passer en mode auto' }), 800);
  await expect(chip).toHaveAttribute('aria-busy', 'true');
  await shot.look(bar, 700);

  // 5. The terminal did not follow: a sentence under the field says so.
  await shot.caption('Si le terminal ne suit pas, une phrase le dit sous le champ', { top: true });
  await pause(1100);
  daemon.push({ type: 'error', id: 'mila', request: 'session.mode', code: 'not_changed', message: 'still default' });
  await expect(page.locator('.mode-failed[role=alert]')).toHaveText('Le mode de Mila n’a pas changé : son terminal affiche toujours Manuel.');
  await shot.look([bar, page.locator('.mode-failed')], 500);
  const fb = (await page.locator('.mode-failed').boundingBox())!;
  await p.to(fb.x + fb.width + 40, fb.y - 26, 800);   // beside the sentence, not on it
  await pause(2400);

  await shot.stop();
});
