import type { Page } from '@playwright/test';
import type { ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, twoProjects } from './daemon';
import { at, fleet } from './thread';

/* Captures of #81 lot 3, to hold against docs/mockups/cross-machine/shots/: a thread with senders on other machines (threadVm)
   and Settings › Machines › « Cette machine » (name, nameEmpty, nameBad, nameSaved). Not a check: it runs only with CM_SHOTS=<folder>. */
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
    await fakeDaemon(page, sessions, { projects: twoProjects, threads: { otto: items } });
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
async function machines(page: Page, theme: string, lang: string, peer: { name: string; hostname: string }) {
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
    // Emptied from a saved name: not saved yet, so the name in force is still PC.
    await field.fill('');
    await shot('nameCleared');
    await field.fill('Bureau');
    await page.getByRole('button', { name: lang === 'fr' ? 'Enregistrer' : 'Save' }).first().click();
    await expect(page.getByRole('article').first()).toHaveAttribute('aria-label', 'Bureau');
    await page.screenshot({ path: `${out}/nameSaved-${theme}-${lang}.png` });
  });

  // Scenario 11 as the mockup draws it: no name saved, the hostname in force.
  test(`« Cette machine » with the hostname in force, ${theme} ${lang}`, async ({ page }) => {
    const { field, shot } = await machines(page, theme, lang, { name: 'GCH-LAPTOP', hostname: 'GCH-LAPTOP' });
    await expect(field).toHaveValue('');
    await expect(page.getByRole('article').first()).toHaveAttribute('aria-label', 'GCH-LAPTOP');
    await shot('nameEmpty');
  });
}
