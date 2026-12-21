import type { Page } from '@playwright/test';
import type { Projects, Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { realFonts } from './fonts';
import { installCursor, Pointer, record } from './zz-rec';

// « What's up ? » 0.81.0, item `agent-mode` (issue #64 lot 2, docs/mockups/ledge-decision-mode.md §2 and §2 bis): the agent's
// mode in the reply field's footer, following the terminal, « Sans contrôle » and « Sans demande » read-only. Rex is the
// mockup's footer scene, as in e2e/mode-chip.spec.ts. Master copy: runs from apps/desktop/e2e/ (docs/whats-up/README.md):
//   V=0.81.0 ID=agent-mode E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-whats-up-$ID.spec.ts
// then enlarge the framed clip and its poster to 1440×900:
//   cd docs/whats-up/$V; ffmpeg -i $ID.mp4 -vf scale=1440:900:flags=lanczos -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p \
//     -movflags +faststart -an /tmp/$ID.mp4 && mv /tmp/$ID.mp4 $ID.mp4
//   ffmpeg -i $ID-poster.png -vf scale=1440:900:flags=lanczos /tmp/$ID.png && mv /tmp/$ID.png $ID-poster.png
test.use({ channel: 'chrome', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

const PROJECTS: Projects = { projects: [
  { id: 'relais', name: 'relais', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/relais' }] }
], rules: [] };

const REX: Session = session('rex', {
  name: 'Rex', tool: 'claude', project: 'relais', cwd: '/w/relais', branch: 'fix/relay-push', model: 'claude-opus-5-5',
  context: { used: 62_000, window: 200_000, at: at(0) }, state: 'idle', permissionMode: 'default', topic: 'Relancer les notifications perdues'
});

const THREAD: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: at(-600), turn: 1, text: 'Les notifications perdues pendant une coupure du relais ne repartent jamais. Trouve pourquoi et corrige, avec un test.' },
  { kind: 'tool', id: 't1', at: at(-590), turn: 1, tool: 'Read', label: '/w/relais/apps/relay/src/push/send.ts', status: 'success', files: [], durationMs: 300 },
  { kind: 'reply', id: 'r1', at: at(-560), turn: 1, text: 'Un envoi en échec était marqué comme remis. Je propose de le laisser en file et d’ajouter un test du relais.' }
];

test('what\'s up: agent-mode', async ({ page }) => {
  await seedAtelier(page);
  await realFonts(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* about:blank */ } });
  await installCursor(page, { x: 900, y: 650, k: 1 });
  const daemon = await fakeDaemon(page, [REX], { projects: PROJECTS, threads: { rex: THREAD } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.locator('.ide-explorer').getByRole('button', { name: /^Rex/ }).first().dblclick();
  const chip = page.locator('.ide-bar .ide-bar-mode').last();
  await expect(chip).toHaveText('Manuel', { timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);

  const p = new Pointer(page, 900, 650);
  await p.park();
  await page.waitForTimeout(400);

  // Framed on the reply field: 864×540 of the page, since the mode is 12 px text. record() keeps the crop's size; the run's
  // last step (header) enlarges it to the 1440×900 clip.
  const bar = (await page.locator('.ide-bar').last().boundingBox())!;
  const X = Math.round(Math.min(Math.max(bar.x + bar.width / 2 - 432, 0), 1440 - 864)), Y = 360;
  const cap = { x: X + 432, y: Y + 14, px: 14 };
  const stop = await record(page, 'agent-mode', { crf: 20, crop: { x: X, y: Y, w: 864, h: 540 } });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // 1. The mode, after the model and the context gauge.
  await caption(page, 'Le mode de l’agent s’affiche au pied du champ', cap);
  await pause(700);
  const cb = (await chip.boundingBox())!;
  await p.to(cb.x + cb.width / 2, cb.y - 22, 900);   // just above the chip: the word stays clear
  await pause(1800);
  await p.to(cb.x + 140, cb.y - 90, 500);

  // 2. It follows the terminal: a Shift+Tab there shows here.
  await caption(page, 'Il suit le terminal : un Maj+Tab s’y voit aussitôt', cap);
  await pause(1400);
  daemon.upsert({ ...REX, permissionMode: 'acceptEdits' });
  await expect(chip).toHaveText('Modifications auto');
  await pause(1300);
  daemon.upsert({ ...REX, permissionMode: 'plan' });
  await expect(chip).toHaveText('Plan');
  await pause(1600);

  // 3. The two modes Ledge never offers: shown, read-only.
  await caption(page, '« Sans contrôle » et « Sans demande » se lisent aussi', cap);
  await pause(1200);
  daemon.upsert({ ...REX, permissionMode: 'bypassPermissions' });
  await expect(chip).toHaveText('Sans contrôle');
  await pause(1700);
  daemon.upsert({ ...REX, permissionMode: 'dontAsk' });
  await expect(chip).toHaveText('Sans demande');
  await pause(1900);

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
