import type { Page } from '@playwright/test';
import type { Projects } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, fakeRemote, session } from './daemon';

/* Captures of the projects of another machine (#160 follow-up, option A), to hold against docs/mockups/ledge-remote-projects.html
   (cards 1, 2, 3, 5 and 6): the VM's projects in the tree with their mark, the menu of one, its window, « Réunir » under the VM's
   ledge, a project hidden, the VM disconnected or too old, Settings › Projects by machine. Not a check: it runs only with
   RP_SHOTS=<folder>. */
const out = process.env.RP_SHOTS;
test.skip(!out, 'captures only: RP_SHOTS=<folder>');
test.setTimeout(120_000);
test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }) => { await seedAtelier(page); });

async function booted(page: Page) {
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.ide-atelier button[data-agent]').first()).toBeVisible({ timeout: 15_000 });
}

const O = 'github.com/kl-ledge/ledge';
const MACHINES = [{ id: 'local', label: 'PC' }, { id: 'vm', label: 'VM', ssh: 'vm-test' }];
const pcProjects: Projects = { projects: [{ id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/home/me/Workspace/ledge', origin: O }] }], rules: [] };
/** The VM's own projects, as its daemon holds them (its folders `local`). */
const vmProjects: Projects = {
  projects: [
    { id: 'ledge', name: 'ledge', color: 'pink', description: '', repos: [{ machine: 'local', path: '/home/dev/src/ledge', origin: O }] },
    { id: 'paper', name: 'Paper', color: 'green', description: '', repos: [{ machine: 'local', path: '/home/charles/paper', origin: 'github.com/charles/paper' }] },
    { id: 'atlas', name: 'Atlas', color: 'violet', description: '', repos: [{ machine: 'local', path: '/home/charles/atlas' }] }
  ],
  rules: []
};
const pc = [session('pim', { name: 'Pim', cwd: '/home/me/Workspace/ledge', repoId: O, state: 'working', branch: 'main', topic: 'e2e tests' })];
const vm = [
  session('max', { name: 'Max', cwd: '/home/dev/src/ledge', repoId: O, state: 'working', branch: 'main', topic: 'Merging PRs' }),
  session('otto', { name: 'Otto', cwd: '/home/charles/paper', state: 'working', branch: 'main', topic: 'PDF rendering' }),
  session('ida', { name: 'Ida', cwd: '/home/charles/atlas', state: 'idle', branch: 'dev', topic: 'Tile map' })
];

/** This PC's daemon, recent enough to carry the VM's projects over SSH (#185); `here: 'old'` leaves that out (it is too old). */
const RECENT = { version: '0.81.1', install: 'npm', systemd: true, clones: true, sshProjects: true } as never;
async function start(page: Page, theme: string, lang: string, remote: Projects | undefined, here: 'recent' | 'old' = 'recent') {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  await fakeDaemon(page, pc, { projects: structuredClone(pcProjects), machines: MACHINES, ...(here === 'recent' ? { daemon: RECENT } : {}) });
  const r = await fakeRemote(page, 'vm-test', vm, remote ? { projects: structuredClone(remote) } : {});
  await page.goto('/'); await booted(page);
  await page.evaluate(() => document.fonts.ready);
  return r;
}
const projectRow = (page: Page, name: string, nth = 0) => page.locator('.st-project').filter({ has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) }).nth(nth);
/** The sidebar and whatever floats over it (a menu). */
const sideShot = async (page: Page, path: string, height = 760) => {
  const box = (await page.locator('.sidebar').boundingBox())!;
  await page.screenshot({ path, clip: { x: box.x, y: box.y, width: Math.max(box.width, 460), height: Math.min(box.height, height) } });
};

for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`remote projects, ${theme} ${lang}`, async ({ page }) => {
    const fr = lang === 'fr';
    const remote = await start(page, theme, lang, vmProjects);
    const tree = page.getByRole('tree').first();
    await expect(tree.locator('.st-project .st-mtag').first()).toBeVisible({ timeout: 15_000 });
    await expect(tree.locator('.st-offer')).toBeVisible();
    // Cards 1 and 3: the VM's projects with their mark, « Réunir » under the VM's ledge.
    await tree.screenshot({ path: `${out}/c1-tree-${theme}-${lang}.png` });

    // design-ux (qitem-20261221194014): the atelier names the VM's projects with their mark, as the tree does.
    await expect(page.locator('.ide-atelier .st-mtag').first()).toBeVisible();
    await page.locator('.ide-atelier').screenshot({ path: `${out}/c7-atelier-${theme}-${lang}.png` });
    // « Move to… » on Otto (VM): this PC's projects, and the VM's with their mark, without « …with its folder ».
    await page.locator('.ide-atelier button[data-agent]').filter({ hasText: 'Otto' }).first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: fr ? 'Ranger dans…' : 'Move to…' }).click();
    await expect(page.getByRole('group', { name: fr ? 'Ranger dans…' : 'Move to…' }).locator('.st-mtag').first()).toBeVisible();
    await page.screenshot({ path: `${out}/c7-moveto-${theme}-${lang}.png` });
    await page.keyboard.press('Escape');

    // Card 2: the menu of Paper (VM), then its window.
    await projectRow(page, 'Paper').locator('.st-main').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: fr ? 'Masquer sur ce PC' : 'Hide on this PC' })).toBeVisible();
    await sideShot(page, `${out}/c2-menu-${theme}-${lang}.png`);
    await page.getByRole('menuitem', { name: fr ? 'Modifier (sur VM)' : 'Edit (on VM)' }).click();
    const editor = page.getByRole('dialog', { name: fr ? /^Modifier Paper/ : /^Edit Paper/ });
    await expect(editor.locator('.pe-banner.info')).toBeVisible();
    await page.waitForTimeout(400);
    await editor.screenshot({ path: `${out}/c2-editor-${theme}-${lang}.png` });
    await page.keyboard.press('Escape');

    // Card 2: Atlas hidden on this PC, the line under the tree.
    await projectRow(page, 'Atlas').locator('.st-main').click({ button: 'right' });
    await page.getByRole('menuitem', { name: fr ? 'Masquer sur ce PC' : 'Hide on this PC' }).click();
    await expect(page.locator('.st-rnote')).toBeVisible();
    await sideShot(page, `${out}/c2-hidden-${theme}-${lang}.png`);

    // Card 3: « Réunir dans ledge »: Max moves into ledge (PC), the toast offers « Annuler ».
    await tree.locator('.st-offer-go').click();
    await expect(page.getByText(fr ? /est réuni dans ledge/ : /is brought into ledge/).first()).toBeVisible();
    await page.screenshot({ path: `${out}/c3-merged-${theme}-${lang}.png` });

    // Card 6: Settings › Projects by machine.
    await page.keyboard.press('Control+,');
    await page.locator('.settings-nav').getByRole('button', { name: fr ? /^Projets/ : /^Projects/ }).click();
    await expect(page.locator('.set-grp').first()).toBeVisible();
    await page.locator('.set-card').filter({ has: page.locator('.set-grp') }).screenshot({ path: `${out}/c6-settings-${theme}-${lang}.png` });
    await page.keyboard.press('Escape');

    // Card 5: the VM disconnected.
    remote.close();
    await expect(page.locator('.sidebar .st-rnote').filter({ hasText: fr ? 'VM déconnectée' : 'VM disconnected' })).toBeVisible({ timeout: 20_000 });
    await sideShot(page, `${out}/c5-offline-${theme}-${lang}.png`);
  });

  test(`remote projects, Ledge too old, ${theme} ${lang}`, async ({ page }) => {
    const fr = lang === 'fr';
    const remote = await start(page, theme, lang, undefined);
    // A daemon that does not know projects sends something else after its snapshot.
    remote.push({ type: 'session.updated', session: vm[1] });
    await expect(page.locator('.st-rnote.warn')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.st-rnote.warn')).toContainText(fr ? 'trop ancien' : 'too old');
    await expect(page.locator('.st-rnote.warn')).toContainText(fr ? 'Le Ledge de VM est trop ancien' : 'VM’s Ledge is too old');
    await sideShot(page, `${out}/c5-outdated-${theme}-${lang}.png`);
  });

  // #185 over SSH (docs/mockups/ledge-remote-projects-ssh-texts.md §1): this PC's daemon is the one too old to carry them.
  test(`remote projects, this PC's Ledge too old, ${theme} ${lang}`, async ({ page }) => {
    const fr = lang === 'fr';
    const remote = await start(page, theme, lang, undefined, 'old');
    remote.push({ type: 'session.updated', session: vm[1] });
    await expect(page.locator('.st-rnote.warn')).toContainText(fr ? 'Le Ledge de ce PC est trop ancien pour les afficher. Mettez-le à jour.' : 'This PC’s Ledge is too old to show them. Update it.', { timeout: 15_000 });
    await sideShot(page, `${out}/c5-outdated-here-${theme}-${lang}.png`);
  });

  // A save the VM never confirms (lost on the SSH link): the editor says so after 8 s, the values kept, nothing looks saved.
  test(`remote projects, a save lost on the way, ${theme} ${lang}`, async ({ page }) => {
    const fr = lang === 'fr';
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
    await fakeDaemon(page, pc, { projects: structuredClone(pcProjects), machines: MACHINES, daemon: RECENT });
    await fakeRemote(page, 'vm-test', vm, { projects: structuredClone(vmProjects), dropSets: true });
    await page.goto('/'); await booted(page);
    await page.evaluate(() => document.fonts.ready);
    await expect(projectRow(page, 'Paper')).toBeVisible({ timeout: 15_000 });
    await projectRow(page, 'Paper').locator('.st-main').click({ button: 'right' });
    await page.getByRole('menuitem', { name: fr ? 'Modifier (sur VM)' : 'Edit (on VM)' }).click();
    const editor = page.getByRole('dialog', { name: fr ? /^Modifier Paper/ : /^Edit Paper/ });
    const name = editor.getByRole('textbox', { name: fr ? /nom/i : /name/i });
    await name.fill('Paper 2');
    await editor.getByRole('button', { name: fr ? /^Enregistrer/ : /^Save/ }).click();
    await expect(editor.getByRole('alert')).toBeVisible({ timeout: 12_000 });
    await expect(name).toHaveValue('Paper 2');
    await page.waitForTimeout(300);
    await editor.screenshot({ path: `${out}/c8-editor-lost-${theme}-${lang}.png` });
  });
}
