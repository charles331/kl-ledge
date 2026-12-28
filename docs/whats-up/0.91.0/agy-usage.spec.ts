import type { HarnessUsage } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { eight, fakeDaemon, twoProjects } from './daemon';
import { installCursor, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? » 0.91.0, item `agy-usage` (docs/mockups/ledge-agy-usage.html, approved 2026-12-28).
// Master copy: it runs from apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.91.0 ID=agy-usage E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/frame.ts $E2E/zz-frame.ts
//   cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-frame.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ timezoneId: 'Europe/Paris', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(240_000);

const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

const HARNESSES: HarnessUsage[] = [
  {
    harness: 'claude', account: 'a1b2c3d4e5f6', status: 'ok', readAt: at(-1),
    windows: [
      { kind: 'five_hour', pct: 34, resetsAt: at(140) },
      { kind: 'seven_day', pct: 28, resetsAt: at(4_200) }
    ]
  },
  {
    harness: 'codex', account: null, status: 'ok', readAt: at(-2),
    windows: [
      { kind: 'five_hour', pct: 18, resetsAt: at(170) },
      { kind: 'seven_day', pct: 41, resetsAt: at(5_600) }
    ]
  },
  {
    harness: 'agy', account: null, status: 'ok', readAt: at(-1),
    windows: [
      { kind: 'five_hour', pct: 29, resetsAt: at(165) },
      { kind: 'seven_day', pct: 8, resetsAt: at(8_900) },
      { kind: 'pool', pool: 'third_party_5h', pct: 0, resetsAt: null },
      { kind: 'pool', pool: 'third_party_week', pct: 0, resetsAt: null }
    ]
  }
];

test('what\'s up: agy-usage', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 1120, y: 740 });
  await fakeDaemon(page, eight, {
    projects: twoProjects,
    usage: { harnesses: HARNESSES, alerts: [], prefs: { alert: 0.8 } },
    daemon: { version: '0.91.0', install: 'npm', systemd: true, agy: true, ping: true },
    models: { agy: [{ id: 'gemini-neon', label: 'Gemini Neon', description: 'Flagship', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'high', isDefault: true }] }
  });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  const limits = page.locator('.ide-status .usage-foot');
  await expect(limits).toBeVisible();
  const agyBtn = limits.getByRole('button', { name: /Antigravity CLI/ });
  await expect(agyBtn).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const rest = await restPoint(page, limits);
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  await page.waitForTimeout(300);

  const shot = await shoot(page, 'agy-usage', limits, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // 1. Status bar chip for Antigravity CLI.
  await shot.caption('Antigravity CLI affiche ses limites dans la barre d’état.', { top: true });
  await pause(1200);
  await p.click(agyBtn, 700);

  // 2. Detail popover: Modèles Gemini + Modèles Claude et GPT.
  const pop = page.locator('.usage-pop');
  await expect(pop).toBeVisible();
  await expect(pop).toContainText('Modèles Gemini');
  await expect(pop).toContainText('Modèles Claude et GPT');
  await shot.look([pop, agyBtn], 600);
  await shot.caption('Clique pour voir les deux groupes : Modèles Gemini et Claude / GPT.', { top: true });
  await pause(300);
  shot.poster();
  await pause(2100);

  // 3. New session modal: Antigravity CLI tile shows its 5 h limit.
  await shot.caption('');
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await pause(250);
  const plusBtn = page.locator('.ide-dock').getByRole('button', { name: 'Nouvelle session (N)' }).first();
  await shot.look(plusBtn, 700);
  await p.click(plusBtn, 600);
  const dialog = page.getByRole('dialog', { name: 'Nouvelle session' });
  await expect(dialog).toBeVisible();
  const agents = dialog.locator('.launch-modal-agents');
  const agyTile = agents.locator('.launch-modal-agent').nth(3);
  await expect(agyTile).toContainText(/Limite 5 h 29 %/);
  await shot.look(agents, 700);
  await shot.caption('Sa limite 5 h s’affiche aussi dans Nouvelle session.');
  await p.click(agyTile, 700);
  await expect(agyTile).toHaveAttribute('aria-pressed', 'true');
  await pause(1700);
  await shot.stop();
});
