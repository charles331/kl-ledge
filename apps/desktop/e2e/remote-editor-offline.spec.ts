import type { Page } from '@playwright/test';
import type { Projects } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, fakeRemote, session } from './daemon';

/* #185 follow-up (docs/mockups/ledge-remote-projects-ssh-texts.md §3, Guillaume « a »): the VM goes offline while one of its
   projects is being edited. The editor stays open with the edit and says « VM est hors ligne : rien n'a changé. »; a save sends
   nothing while the VM is away; once it is back, the line goes and the save reaches it. With RP_SHOTS=<folder>, the offline editor is
   also captured, light and dark, French and English, against the sheet's captures. */
const out = process.env.RP_SHOTS;
test.setTimeout(120_000);
test.use({ deviceScaleFactor: 2 });
test.beforeEach(async ({ page }) => { await seedAtelier(page); });

const MACHINES = [{ id: 'local', label: 'PC' }, { id: 'vm', label: 'VM', ssh: 'vm-test' }];
const pcProjects: Projects = { projects: [{ id: 'site', name: 'site', color: 'blue', description: '', repos: [{ machine: 'local', path: '/home/me/site' }] }], rules: [] };
const vmProjects: Projects = { projects: [{ id: 'paper', name: 'Paper', color: 'green', description: '', repos: [{ machine: 'local', path: '/home/dev/paper', origin: 'github.com/exemple/paper' }] }], rules: [] };
const pc = [session('pim', { name: 'Pim', cwd: '/home/me/site', state: 'working', branch: 'main', topic: 'Landing page' })];
const vm = [session('otto', { name: 'Otto', cwd: '/home/dev/paper', state: 'working', branch: 'main', topic: 'PDF rendering' })];
const RECENT = { version: '0.82.0', install: 'npm', systemd: true, clones: true, sshProjects: true } as never;

async function editing(page: Page, theme: string, lang: string) {
  const fr = lang === 'fr';
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  await fakeDaemon(page, pc, { projects: structuredClone(pcProjects), machines: MACHINES, daemon: RECENT });
  const remote = await fakeRemote(page, 'vm-test', vm, { projects: structuredClone(vmProjects) });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.evaluate(() => document.fonts.ready);
  const row = page.locator('.st-project').filter({ has: page.locator('strong', { hasText: /^Paper$/ }) });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.locator('.st-main').click({ button: 'right' });
  await page.getByRole('menuitem', { name: fr ? 'Modifier (sur VM)' : 'Edit (on VM)' }).click();
  const editor = page.getByRole('dialog', { name: fr ? /^Modifier Paper/ : /^Edit Paper/ });
  const name = editor.getByRole('textbox', { name: fr ? /nom/i : /name/i });
  await name.fill('Paper 2');
  return { remote, editor, name, row, fr };
}

test('the VM goes offline while its project is edited: the editor stays with the edit, saves nothing, then saves once it is back', async ({ page }) => {
  const { remote, editor, name, row } = await editing(page, 'dark', 'en');
  remote.close();
  // The tree drops the VM's projects; the editor stays.
  await expect(row).toHaveCount(0, { timeout: 20_000 });
  await expect(editor).toBeVisible();
  await expect(editor.getByRole('alert')).toHaveText('VM is offline: nothing changed.');
  await expect(name).toHaveValue('Paper 2');
  await editor.getByRole('button', { name: /^Save/ }).click();
  await page.waitForTimeout(300);
  expect(remote.received.filter(m => m.type === 'projects.set')).toHaveLength(0);
  await expect(editor.getByRole('alert')).toHaveText('VM is offline: nothing changed.');
  await expect(editor).toBeVisible();

  // Back: the line goes, and « Save » reaches the VM.
  remote.reopen();
  await expect(editor.getByRole('alert')).toHaveCount(0, { timeout: 30_000 });
  await expect(name).toHaveValue('Paper 2');
  await editor.getByRole('button', { name: /^Save/ }).click();
  await expect(editor).toBeHidden({ timeout: 10_000 });
  const sets = remote.received.filter(m => m.type === 'projects.set');
  expect(sets).toHaveLength(1);
  expect(sets[0]!.type === 'projects.set' && sets[0]!.projects.projects.map(p => p.name)).toEqual(['Paper 2']);
});

test('the VM goes offline while its project is edited: Cancel closes without keeping the edit', async ({ page }) => {
  const { remote, editor } = await editing(page, 'dark', 'en');
  remote.close();
  await expect(editor.getByRole('alert')).toHaveText('VM is offline: nothing changed.', { timeout: 20_000 });
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toBeHidden();
  expect(remote.received.filter(m => m.type === 'projects.set')).toHaveLength(0);
});

for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`the offline VM editor, ${theme} ${lang} (capture)`, async ({ page }) => {
    test.skip(!out, 'captures only: RP_SHOTS=<folder>');
    const { remote, editor, fr } = await editing(page, theme, lang);
    remote.close();
    await expect(editor.getByRole('alert')).toHaveText(fr ? 'VM est hors ligne : rien n’a changé.' : 'VM is offline: nothing changed.', { timeout: 20_000 });
    await page.waitForTimeout(400);
    await editor.screenshot({ path: `${out}/c9-editor-offline-${theme}-${lang}.png` });
  });
}
