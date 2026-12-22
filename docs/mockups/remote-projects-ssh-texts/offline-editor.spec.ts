import type { Page } from '@playwright/test';
import type { Projects } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, fakeRemote, session } from './daemon';

/* Mockup captures for docs/mockups/ledge-remote-projects-ssh-texts.md §3: the editor of a VM project stays open when the VM goes
   offline, keeps the edit and says so with the approved text. The real Desktop of main is filmed with the editor open; the state
   it does not have yet (the editor kept, its line) is drawn into the page. Runs from apps/desktop/e2e/ with OUT=<folder>:
     cp docs/mockups/remote-projects-ssh-texts/offline-editor.spec.ts apps/desktop/e2e/zz-offline-editor.spec.ts
     OUT=$PWD/docs/mockups pnpm --filter desktop exec playwright test e2e/zz-offline-editor.spec.ts --workers=1
     rm apps/desktop/e2e/zz-offline-editor.spec.ts */
const out = process.env.OUT;
test.skip(!out, 'captures only: OUT=<folder>');
test.setTimeout(120_000);
test.use({ deviceScaleFactor: 2 });

const MACHINES = [{ id: 'local', label: 'PC' }, { id: 'vm', label: 'VM', ssh: 'vm-test' }];
const pcProjects: Projects = { projects: [{ id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/home/moi/ledge' }] }], rules: [] };
const vmProjects: Projects = { projects: [{ id: 'paper', name: 'Paper', color: 'green', description: '', repos: [{ machine: 'local', path: '/home/dev/paper', origin: 'github.com/exemple/paper' }] }], rules: [] };
const LINE = { fr: (m: string) => `${m} est hors ligne : rien n’a changé.`, en: (m: string) => `${m} is offline: nothing changed.` };

for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`editor kept when the VM goes offline, ${theme} ${lang}`, async ({ page }) => {
    const fr = lang === 'fr';
    await seedAtelier(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
    await fakeDaemon(page, [session('pim', { name: 'Pim', cwd: '/home/moi/ledge' })], { projects: structuredClone(pcProjects), machines: MACHINES });
    await fakeRemote(page, 'vm-test', [session('otto', { name: 'Otto', cwd: '/home/dev/paper' })], { projects: structuredClone(vmProjects) });
    await page.goto('/');
    await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
    await page.evaluate(() => document.fonts.ready);
    const paper = page.locator('.st-project').filter({ has: page.locator('strong', { hasText: /^Paper$/ }) }).first();
    await expect(paper).toBeVisible({ timeout: 15_000 });
    await paper.locator('.st-main').click({ button: 'right' });
    await page.getByRole('menuitem', { name: fr ? 'Modifier (sur VM)' : 'Edit (on VM)' }).click();
    const editor = page.getByRole('dialog', { name: fr ? /^Modifier Paper/ : /^Edit Paper/ });
    await expect(editor).toBeVisible();
    await editor.getByRole('textbox').first().fill('Paper 2');
    // The proposal: the VM dropped, the editor stays with the edit, the approved line where a refusal shows.
    await editor.evaluate((el, text) => {
      const cancel = [...el.querySelectorAll('footer > button')].find(b => /^(Annuler|Cancel)$/.test(b.textContent ?? ''));
      const line = Object.assign(document.createElement('p'), { className: 'composer-missing', textContent: text });
      line.setAttribute('role', 'alert');
      // The footer as the app lays it out in a narrow window (projects.css, max-width 700px), as in dev-front's capture c8:
      // the preview on its own row, the line and the buttons under it.
      const footer = el.querySelector<HTMLElement>('footer');
      const preview = el.querySelector<HTMLElement>('footer .composer-preview');
      if (footer) footer.style.flexWrap = 'wrap';
      if (preview) preview.style.flexBasis = '100%';
      cancel?.before(line);
    }, LINE[lang]('VM'));
    await page.waitForTimeout(300);
    await editor.screenshot({ path: `${out}/ledge-remote-projects-ssh-offline-editor-${theme}-${lang}.png` });
  });
}
