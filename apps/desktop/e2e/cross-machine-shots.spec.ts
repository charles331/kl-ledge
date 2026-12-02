import type { Page } from '@playwright/test';
import type { PeerStatus, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, twoProjects } from './daemon';
import { at, fleet } from './thread';

/* Captures of #81 lot 3, to hold against docs/mockups/cross-machine/shots/: a thread with senders on other machines (threadVm)
   and Settings › Machines › « Cette machine » (name, nameEmpty, nameBad, nameSaved) and an identity change (identity, identityOne,
   identityNone, identityDone). Not a check: it runs only with CM_SHOTS=<folder>. */
const out = process.env.CM_SHOTS;
test.skip(!out, 'captures only: CM_SHOTS=<folder>');
test.setTimeout(60_000);
// Zoomed captures, to check alignment against the mockup's.
test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }) => { await seedAtelier(page); });

async function booted(page: Page) {
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.ide-atelier button[data-agent]').first()).toBeVisible({ timeout: 15_000 });
}

const items: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: at(-300), turn: 1, text: 'Prépare la VM de test pour la recette.' },
  { kind: 'received', id: 'r1', at: at(-240), turn: 1, from: 'PC:Nova', text: 'Lance les tests e2e sur la VM, puis dis-moi ce qui casse.' },
  { kind: 'notice', id: 'n1', at: at(-230), turn: 1, notice: 'other', task: 't-41', name: 'PC:Nova', summary: 'Vérifier le build Windows', text: '<ledge-task from="PC:Nova">' },
  { kind: 'sent', id: 's1', at: at(-120), turn: 1, to: 'PC:Nova', summary: 'Tests lancés', text: 'Lancés : 105 tests, je te dis.', status: 'delivered' },
  { kind: 'received', id: 'r2', at: at(-60), turn: 1, from: 'NAS:Bob', text: 'La sauvegarde de cette nuit est passée.' }
];
const sessions = fleet.map(s => s.id === 'otto' ? { ...s, name: 'VM-test', pending: undefined, state: 'idle' as const } : s);

for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`a sender on another machine, ${theme} ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
    // This machine is PC to the others, so PC:Nova is the local Nova, whose thread « voir son fil » opens; NAS is not followed.
    await fakeDaemon(page, sessions, { projects: twoProjects, threads: { otto: items }, daemon: { version: '0.73.0', install: 'npm', systemd: true, peer: true }, peer: { name: 'PC', hostname: 'GCH-LAPTOP' } });
    await page.goto('/'); await booted(page);
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Palette' }).fill('VM-test');
    await page.getByRole('dialog', { name: 'Palette' }).getByRole('option', { name: /VM-test/ }).first().click();
    await expect(page.locator('.remote-who').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.session-thread').screenshot({ path: `${out}/threadVm-${theme}-${lang}.png` });
    await page.locator('.remote-who').first().hover();
    await page.screenshot({ path: `${out}/threadVm-tooltip-${theme}-${lang}.png`, clip: { x: 0, y: 0, width: 1280, height: 1000 } });
  });
}

const MACHINES = [{ id: 'local', label: 'Local' }, { id: 'vm', label: 'VM', ssh: 'vm-test' }, { id: 'nas', label: 'NAS', ssh: 'nas' }];
/** Settings › Machines with this machine's name in force (`peer.name`) and its hostname; the textbox of its name. */
async function machines(page: Page, theme: string, lang: string, peer: { name: string; hostname: string; machines?: PeerStatus[] }) {
  await page.setViewportSize({ width: 1180, height: 760 });
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  await fakeDaemon(page, sessions, { projects: twoProjects, machines: MACHINES, daemon: { version: '0.73.0', install: 'npm', systemd: true, peer: true }, peer });
  // The SSH machines' own sockets: open, and silent (nothing in the capture comes from them).
  await page.routeWebSocket(/127\.0\.0\.1:47831\/ssh\//, () => {});
  await page.goto('/'); await booted(page);
  await page.keyboard.press('Control+,');
  await page.locator('.settings-nav').getByRole('button', { name: /^Machines/ }).click();
  const field = page.getByRole('textbox', { name: lang === 'fr' ? 'Nom de cette machine' : 'Name of this machine' });
  await page.evaluate(() => document.fonts.ready);
  const shot = (name: string) => page.locator('.settings-page, .set-page, main').filter({ has: field }).first().screenshot({ path: `${out}/${name}-${theme}-${lang}.png` });
  return { field, shot };
}

for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`« Cette machine » in Settings › Machines, ${theme} ${lang}`, async ({ page }) => {
    const { field, shot } = await machines(page, theme, lang, { name: 'PC', hostname: 'GCH-LAPTOP' });
    await expect(field).toHaveValue('PC');
    await shot('name');
    await field.fill('PC-Hélène');
    await shot('nameBad');
    // Scenario 11: emptied from the saved PC, not saved yet; the name in force is still PC.
    await field.fill('');
    await shot('nameEmpty');
    await field.fill('Bureau');
    await page.getByRole('button', { name: lang === 'fr' ? 'Enregistrer' : 'Save' }).first().click();
    await expect(page.getByRole('article').first()).toHaveAttribute('aria-label', 'Bureau');
    await page.screenshot({ path: `${out}/nameSaved-${theme}-${lang}.png` });
  });

  // Not a mockup scenario: no name saved, the hostname in force.
  test(`« Cette machine » with the hostname in force, ${theme} ${lang}`, async ({ page }) => {
    const { field, shot } = await machines(page, theme, lang, { name: 'GCH-LAPTOP', hostname: 'GCH-LAPTOP' });
    await expect(field).toHaveValue('');
    await expect(page.getByRole('article').first()).toHaveAttribute('aria-label', 'GCH-LAPTOP');
    await shot('nameHost');
  });
}

/** VM, whose daemon changed identity with `waiting` items for it (scenarios 14-17). */
const vmChanged = (waiting: number): PeerStatus => ({
  address: 'VM', label: 'VM', direction: 'out', state: 'identity', waiting, rows: [],
  identity: { was: { name: 'VM', version: '0.72.0', id6: 'a3f9c1' }, now: { name: 'VM', version: '0.73.0', id6: '7be204' } }
});
for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  for (const [name, waiting] of [['identity', 3], ['identityOne', 1], ['identityNone', 0]] as const) {
    test(`an identity change, ${name}, ${theme} ${lang}`, async ({ page }) => {
      await machines(page, theme, lang, { name: 'PC', hostname: 'GCH-LAPTOP', machines: [vmChanged(waiting)] });
      const vm = page.getByRole('article', { name: 'VM' });
      await expect(vm.locator('.machine-identity')).toBeVisible();
      // The mockup's frame: the page scrolled so the row of VM and its well are in view.
      await vm.locator('.machine-identity').scrollIntoViewIfNeeded();
      await page.locator('.settings-scroll').evaluate(e => { e.scrollTop += 260; });
      await page.screenshot({ path: `${out}/${name}-${theme}-${lang}.png` });
      if (name !== 'identity') return;
      await vm.getByRole('button', { name: lang === 'fr' ? 'Accepter et envoyer les 3 éléments' : 'Accept and send the 3 items' }).click();
      await expect(vm.locator('.machine-identity')).toHaveCount(0);
      await expect(page.locator('.toast')).toBeVisible();
      await page.screenshot({ path: `${out}/identityDone-${theme}-${lang}.png` });
    });
  }
}
