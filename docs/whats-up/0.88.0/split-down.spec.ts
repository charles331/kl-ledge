import type { Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { installCursor, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? » 0.88.0, item `split-down` (docs/mockups/ledge-split-down.md §8, story approved by Guillaume 2026-12-23).
// Master copy: it runs from apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.88.0 ID=split-down E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/frame.ts $E2E/zz-frame.ts
//   cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-frame.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

// Invented sessions and exchanges, times relative to the run.
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const exchange = (id: string, ask: string, answer: string): ThreadItem[] => [
  { kind: 'prompt', id: `${id}p`, at: ago(150), turn: 1, text: ask } as ThreadItem,
  { kind: 'reply', id: `${id}r`, at: ago(120), turn: 1, text: answer } as ThreadItem
];
const sessions: Session[] = [
  session('rex', { name: 'Rex', project: 'ledge', cwd: '/w/ledge', state: 'idle', model: 'claude-opus-5-5' }),
  session('mila', { name: 'Mila', project: 'ledge', cwd: '/w/ledge', state: 'idle' }),
  session('ivo', { name: 'Ivo', project: 'website', cwd: '/w/website', state: 'idle' })
];
const threads = {
  rex: exchange('rex', 'Ajoute un export CSV des factures, avec un test.', 'Export ajouté dans `invoices/csv.ts`, test au vert.'),
  mila: exchange('mila', 'Les totaux sont arrondis deux fois : corrige.', 'Corrigé : un seul arrondi, à l’affichage.'),
  ivo: exchange('ivo', 'Relis la page de connexion et liste ce qui manque.', 'Il manque le lien « mot de passe oublié » et un message d’erreur.')
};

test('what\'s up: split-down', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 900, y: 450 });
  // A tab carried by dockview is an HTML5 drag, which sends `dragover`, not `mousemove`: the fake pointer follows it too.
  await page.addInitScript(() => {
    window.addEventListener('dragover', e => {
      const c = document.getElementById('zz-cursor');
      if (c) c.style.transform = `translate(${e.clientX - 2}px,${e.clientY - 1.5}px) scale(1)`;
    }, true);
  });
  await fakeDaemon(page, sessions, { projects: twoProjects, threads });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });

  // The screen people know: one group, Rex in it (the Atelier, open at start, closed).
  const groups = page.locator('.ide-dockview .dv-groupview');
  const tab = (name: string) => page.locator('.ide-dockview .dv-tab').filter({ has: page.locator('.tab-name', { hasText: new RegExp(`^${name}`) }) });
  const row = (name: string) => page.getByRole('tree').getByRole('button', { name: new RegExp(`^${name}`) }).first();
  const atelier = page.locator('.ide-dockview .dv-tab').filter({ hasText: 'Atelier' });
  await atelier.hover();
  await atelier.locator('.dv-default-tab-action').click();
  await row('Rex').dblclick();
  await expect(tab('Rex')).toHaveClass(/dv-active-tab/);
  await expect(page.getByRole('tabpanel', { name: /^Rex/ }).locator('.session-page')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  const tools = groups.first().locator('.ide-strip-tools');
  // The frame keeps the sidebar and the groups' left part (their tabs and buttons): its left edge sits just left of the sidebar,
  // and only its height follows the story. `at(cy)` is the frame centred at height `cy`.
  const side = (await page.locator('.ide-explorer').boundingBox())!;
  const left = Math.max(0, Math.round(side.x - 12));
  const at = (cy: number) => ({ x: left + 16, y: cy - 254, width: 832, height: 508 });
  const rest = await restPoint(page, at(300));
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  // The mouse leaves the strip it was over: no tooltip shows before the story starts.
  await page.waitForTimeout(800);

  const shot = await shoot(page, 'split-down', at(300), { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  const view = page.viewportSize()!;
  const free = (y: number) => ({ x: left + 700, y });

  // 1. The new button after today's split: an empty group opens below.
  await shot.caption('Clique « Diviser en bas » : un groupe s\'ouvre en dessous');
  await pause(1800);
  await p.click(tools.getByRole('button', { name: 'Diviser en bas', exact: true }), 900);
  await expect(groups).toHaveCount(2);
  const lower = groups.nth(1);
  const split = (await lower.boundingBox())!.y;
  await Promise.all([shot.look(at(split), 900), p.to(free(split + 120).x, free(split + 120).y, 900)]);
  await pause(2000);

  // 2. A session opened in it: the two read one above the other.
  await shot.caption('Ouvre une session dedans : les deux se lisent l\'une sous l\'autre');
  await pause(1200);
  await p.click(row('Ivo'), 900);
  await expect(lower.locator('.dv-tab')).toHaveCount(1);
  await expect(page.getByRole('tabpanel', { name: /^Ivo/ }).locator('.session-thread')).toBeVisible({ timeout: 20_000 });
  await p.to(free(split + 150).x, free(split + 150).y, 800);
  await pause(2400);

  // 3. The handle between them (dockview's sash of the column), dragged up a little.
  await shot.caption('Tire la poignée pour régler leurs hauteurs');
  const sash = page.locator('.ide-dockview .dv-split-view-container.dv-vertical > .dv-sash-container > .dv-sash').first();
  const s = (await sash.boundingBox())!;
  const grip = { x: left + 560, y: s.y + s.height / 2 };
  await p.to(grip.x, grip.y, 900);
  await pause(400);
  await page.mouse.down();
  await p.to(grip.x, grip.y - 110, 1100);
  await page.mouse.up();
  await pause(1600);

  // 4. Mila opened as a tab above, then dragged to the bottom of Ivo's group: its bottom half outlined.
  await shot.caption('Ou glisse un onglet vers le bas d\'un groupe');
  const rexTab = (await tab('Rex').boundingBox())!;
  await Promise.all([shot.look(at(300), 900), p.to(rexTab.x + rexTab.width / 2, rexTab.y + rexTab.height / 2, 900)]);
  await p.click(tab('Rex'), 300);
  await p.click(row('Mila'), 800);
  await expect(groups.first().locator('.dv-tab')).toHaveCount(2);
  await pause(900);
  const mila = (await tab('Mila').boundingBox())!;
  await p.to(mila.x + mila.width / 2, mila.y + mila.height / 2, 700);
  await page.mouse.down();
  await p.to(mila.x + mila.width / 2 + 40, mila.y + 50, 400);
  const target = (await lower.boundingBox())!;
  const drop = { x: left + 760, y: target.y + target.height * 0.88 };
  // The frame goes down with the pointer, onto Ivo's group and its bottom part, its foot just under the pointer: the tear-out
  // banner at the window's foot stays out of it, the caption left of the pointer.
  const low = Math.min(view.height, Math.round(drop.y + 40)) - 270;
  await Promise.all([shot.look(at(low), 1100), p.to(drop.x, target.y + target.height * 0.7, 1100)]);
  await p.to(drop.x, drop.y, 500);
  await expect(page.locator('.ide-dockview .dv-drop-target-selection').first()).toBeVisible();
  await pause(2000);

  // 5. Let go: Mila opens in a new group below.
  await shot.caption('Lâche-le : il s\'ouvre dans un nouveau groupe en dessous');
  await page.mouse.up();
  await expect(groups).toHaveCount(3);
  await p.to(drop.x, (await groups.nth(2).boundingBox())!.y + 120, 700);
  shot.poster();
  await pause(2800);
  await shot.stop();
});
