import type { Page } from '@playwright/test';
import type { Projects } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, fakeRemote, session, type Folder } from './daemon';

/* Captures of #160, to hold against docs/mockups/ledge-same-repo-machines.html (cards 1, 3, 4, 5 and 7): the machine mark of a session
   on the VM, the project window grouped by repository (a clone excluded, the switch off), the folder browser against the project's
   origin, and Settings › Projects. Not a check: it runs only with SR_SHOTS=<folder>. */
const out = process.env.SR_SHOTS;
test.skip(!out, 'captures only: SR_SHOTS=<folder>');
test.setTimeout(90_000);
// Zoomed captures, to check alignment against the mockup's.
test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }) => { await seedAtelier(page); });

async function booted(page: Page) {
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.ide-atelier button[data-agent]').first()).toBeVisible({ timeout: 15_000 });
}

const O = 'github.com/kl-ledge/ledge';
const P = '/home/me/Workspace/ledge';
const V = '/home/dev/src/ledge';
const MACHINES = [{ id: 'local', label: 'PC' }, { id: 'vm', label: 'VM', ssh: 'vm-test' }];
/** Ledge holds the PC's clone (added by the user), the VM's two (found by their origin) and docs-notes, a folder without origin. */
const projects: Projects = {
  projects: [
    { id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [
      { machine: 'local', path: P, origin: O }, { machine: 'vm', path: V, origin: O, auto: true },
      { machine: 'vm', path: '/home/dev/src/ledge-old', origin: O, auto: true }, { machine: 'local', path: '/home/me/Workspace/docs-notes' }
    ] },
    { id: 'paper', name: 'Paper', color: 'green', description: '', repos: [{ machine: 'local', path: '/home/me/Workspace/paper' }] }
  ],
  rules: []
};
const pc = [
  session('pim', { name: 'Pim', project: 'ledge', cwd: P, repoId: O, state: 'working', branch: 'main', topic: 'e2e tests' }),
  session('kit', { name: 'Kit', project: 'paper', cwd: '/home/me/Workspace/paper', state: 'idle' })
];
const vm = [session('otto', { name: 'Otto', project: 'ledge', cwd: V, repoId: O, state: 'working', branch: 'main', topic: 'Merging PRs' })];
const folders: Record<string, Folder> = {
  '/home/me': { parent: '/home', entries: ['ledge', 'ledge-fork', 'scratch'], repos: [
    { name: 'ledge', branch: 'main', remote: O }, { name: 'ledge-fork', branch: 'main', remote: 'github.com/dev/ledge' }
  ] }
};

for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`#160 same repository on several machines, ${theme} ${lang}`, async ({ page }) => {
    const fr = lang === 'fr';
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
    await fakeDaemon(page, pc, { projects: structuredClone(projects), machines: MACHINES, folders, repoInfo: { '/home/me/Workspace/docs-notes': { exists: true, branch: null } } });
    await fakeRemote(page, 'vm-test', vm);
    await page.goto('/'); await booted(page);
    await page.evaluate(() => document.fonts.ready);

    // Card 1: Otto, on the VM, in ledge with its machine mark (its tooltip is the native title, which a capture does not show).
    const tree = page.getByRole('tree').first();
    await expect(tree.locator('.st-mtag').first()).toBeVisible({ timeout: 15_000 });
    await expect(tree.locator('.st-mtag').first()).toHaveAttribute('title', fr ? `Tourne sur VM · ${V}` : `Runs on VM · ${V}`);
    await tree.screenshot({ path: `${out}/c1-side-${theme}-${lang}.png` });

    // Cards 3 and 7: the project window grouped by repository.
    await page.getByRole('button', { name: fr ? 'Actions du projet ledge' : 'Actions of project ledge' }).first().click();
    await page.getByRole('menuitem', { name: fr ? 'Modifier le projet' : 'Edit project' }).click();
    const editor = page.getByRole('dialog', { name: fr ? 'Modifier ledge' : 'Edit ledge' });
    await expect(editor.locator('.pe-repo-group').first()).toBeVisible();
    await page.waitForTimeout(400);
    await editor.screenshot({ path: `${out}/c3-groups-${theme}-${lang}.png` });
    // The × of a found clone: excluded, struck through, « Réinclure ».
    await editor.getByRole('button', { name: fr ? 'Exclure de ce projet' : 'Exclude from this project' }).first().click();
    await editor.screenshot({ path: `${out}/c3-excluded-${theme}-${lang}.png` });
    // The switch off: only the folders added by the user.
    await editor.getByRole('switch').click();
    await editor.screenshot({ path: `${out}/c7-off-${theme}-${lang}.png` });
    await editor.getByRole('switch').click();
    // Card 4: the folder browser against the project's origin.
    await editor.getByRole('button', { name: fr ? 'Ajouter un dossier ou un dépôt' : 'Add a folder or repository' }).click();
    const picker = editor.locator('.picker-list').first();
    await expect(picker.locator('.picker-origin.same')).toBeVisible();
    await editor.locator('.picker, .pe-picker, [class*="picker"]').first().screenshot({ path: `${out}/c4-picker-${theme}-${lang}.png` });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Card 5: Settings › Projects.
    await page.keyboard.press('Control+,');
    await page.locator('.settings-nav').getByRole('button', { name: fr ? /^Projets/ : /^Projects/ }).click();
    const card = page.getByRole('article', { name: 'ledge' });
    await expect(card.locator('.set-tag.auto').first()).toBeVisible();
    await card.screenshot({ path: `${out}/c5-settings-${theme}-${lang}.png` });
  });
}
