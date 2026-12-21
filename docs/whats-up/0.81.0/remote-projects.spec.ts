import type { Page } from '@playwright/test';
import type { Projects } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, fakeRemote, session } from './daemon';
import { installCursor, Pointer, record } from './zz-rec';

// « What's up ? » 0.81.0, item `remote-projects` (#160: #179 and #185, docs/mockups/ledge-remote-projects.html and
// ledge-same-repo-machines.html). Master copy: it runs from apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.81.0 ID=remote-projects E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const O = 'github.com/exemple/ledge';
const MACHINES = [{ id: 'local', label: 'PC' }, { id: 'vm', label: 'VM', ssh: 'vm-test' }];
const pcProjects: Projects = { projects: [{ id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/home/moi/ledge', origin: O }] }], rules: [] };
/** The VM's own projects, made in its own Ledge (its folders are `local` there). */
const vmProjects: Projects = {
  projects: [
    { id: 'ledge', name: 'ledge', color: 'pink', description: '', repos: [{ machine: 'local', path: '/home/dev/src/ledge', origin: O }] },
    { id: 'paper', name: 'Paper', color: 'green', description: '', repos: [{ machine: 'local', path: '/home/dev/paper', origin: 'github.com/exemple/paper' }] },
    { id: 'atlas', name: 'Atlas', color: 'violet', description: '', repos: [{ machine: 'local', path: '/home/dev/atlas' }] }
  ],
  rules: []
};
const pc = [session('pim', { name: 'Pim', cwd: '/home/moi/ledge', repoId: O, state: 'working', branch: 'main', topic: 'Tests de bout en bout' })];
const vm = [
  session('max', { name: 'Max', cwd: '/home/dev/src/ledge', repoId: O, state: 'working', branch: 'main', topic: 'Fusion des PR' }),
  session('otto', { name: 'Otto', cwd: '/home/dev/paper', state: 'working', branch: 'main', topic: 'Rendu PDF' }),
  session('ida', { name: 'Ida', cwd: '/home/dev/atlas', state: 'idle', branch: 'dev', topic: 'Carte des tuiles' })
];

test('what\'s up: remote-projects', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 720, y: 450 });
  await fakeDaemon(page, pc, { projects: structuredClone(pcProjects), machines: MACHINES });
  await fakeRemote(page, 'vm-test', vm, { projects: structuredClone(vmProjects) });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.evaluate(() => document.fonts.ready);
  const tree = page.getByRole('tree').first();
  await expect(tree.locator('.st-project .st-mtag').first()).toBeVisible({ timeout: 15_000 });
  await expect(tree.locator('.st-offer-go')).toBeEnabled({ timeout: 15_000 });
  const row = (name: string) => page.locator('.st-project').filter({ has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) }).first();
  const p = new Pointer(page, 720, 450);
  await p.park();
  await page.waitForTimeout(600);

  const stop = await record(page, 'remote-projects', { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  await caption(page, 'Les projets créés dans le Ledge de ta VM arrivent sur le PC, marqués « VM »');
  await pause(1200);
  await p.over(row('Paper').locator('.st-mtag'), 900); await pause(2600);

  await caption(page, 'Le même dépôt sur le PC et sur la VM ? Ledge propose de les réunir');
  await p.over(tree.locator('.st-offer'), 900); await pause(2600);
  await p.click(tree.locator('.st-offer-go'), 700);
  await expect(page.getByText(/est réuni dans ledge/).first()).toBeVisible({ timeout: 10_000 });
  // Raised above the toast it explains, whose « Annuler » undoes the merge.
  await caption(page, 'Max rejoint ledge, avec la marque de sa machine ; « Annuler » défait tout', 120);
  await p.over(page.getByRole('button', { name: 'Annuler' }).first(), 800); await pause(3400);

  // Still above the merge toast, which stays a few seconds more.
  await caption(page, 'Clic droit : modifie, reprends ou masque un projet de la VM', 120);
  await p.over(row('Atlas').locator('.st-main'), 800); await pause(500);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const hide = page.getByRole('menuitem', { name: 'Masquer sur ce PC' });
  await expect(hide).toBeVisible();
  await pause(3200);
  await p.click(hide, 700);
  await expect(page.locator('.st-rnote')).toBeVisible();
  await caption(page, 'Atlas est masqué sur ce PC ; une ligne sous l’arbre le rappelle');
  await p.over(page.locator('.st-rnote').first(), 800); await pause(2800);
  await stop();
});

/** The step's caption, burned into the frames: a band at the bottom centre of the page, replaced by the next one, cleared by '';
 *  `bottom` lifts it over a toast (docs/whats-up/README.md). */
async function caption(page: Page, text: string, bottom = 48): Promise<void> {
  await page.evaluate(([t, b]) => {
    let el = document.getElementById('zz-caption');
    if (!el) {
      el = Object.assign(document.createElement('div'), { id: 'zz-caption' });
      el.style.cssText = 'position:fixed;left:50%;bottom:48px;transform:translateX(-50%);z-index:2147483646;max-width:70%;' +
        'padding:10px 18px;border-radius:10px;background:rgba(20,18,16,.82);color:#fff;font:500 22px/1.35 system-ui,sans-serif;' +
        'text-align:center;pointer-events:none;transition:opacity .2s';
      document.body.append(el);
    }
    el.style.bottom = `${b}px`;
    el.textContent = t as string; el.style.opacity = t ? '1' : '0';
  }, [text, bottom] as const);
}
