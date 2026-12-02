import type { Page } from '@playwright/test';
import type { PeerStatus, Task, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, fakeRemote, session, twoProjects } from './daemon';
import { at, fleet } from './thread';

/* Captures of #81 lot 3, to hold against docs/mockups/cross-machine/shots/: a thread with senders on other machines (threadVm)
   and Settings › Machines › « Cette machine » (name, nameEmpty, nameBad, nameSaved) and an identity change (identity, identityOne,
   identityNone, identityDone), and « Tâches » with tasks given to another machine (tasks, taskNoNews, taskLost, taskExpired, tasksVm). Not a check: it runs only with CM_SHOTS=<folder>. */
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
/** The PC's machines: VM, reached by SSH, runs VM-test; NAS is not followed. The PC's daemon writes VM's sessions as VM:<name>. */
const PC_MACHINES = [{ id: 'local', label: 'Local' }, { id: 'vm', label: 'VM', ssh: 'vm-test' }];
const vmTest = session('vmtest', { name: 'VM-test', cwd: '/w/vm', state: 'idle' });
const linkedVm: PeerStatus = { address: 'VM', label: 'VM', direction: 'out', state: 'linked', rows: [] };
const pcOnly = fleet.filter(s => s.id !== 'otto').map(s => (s.id === 'nova' ? { ...s, state: 'idle' as const, pending: undefined } : s));

for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`a sender on another machine, ${theme} ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
    // VM-test's page, on the VM, read from the PC: the VM writes the PC's Nova as PC:Nova, the PC's own name, so « voir son fil »
    // opens the local Nova; NAS is not followed.
    await fakeDaemon(page, pcOnly, { projects: twoProjects, machines: PC_MACHINES, daemon: { version: '0.73.0', install: 'npm', systemd: true, peer: true }, peer: { name: 'PC', hostname: 'GCH-LAPTOP', machines: [linkedVm] } });
    await fakeRemote(page, 'vm-test', [vmTest], { threads: { vmtest: items }, daemon: { version: '0.73.0', install: 'npm', systemd: true, peer: true } });
    await page.goto('/'); await booted(page);
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Palette' }).fill('VM-test');
    await page.getByRole('dialog', { name: 'Palette' }).getByRole('option', { name: /VM-test/ }).first().click();
    await expect(page.locator('.remote-who').first()).toBeVisible();
    await expect(page.locator('[data-message="r1"]').getByRole('button', { name: lang === 'fr' ? 'voir son fil' : 'see their thread' })).toBeVisible();
    await expect(page.locator('[data-message="r2"]').getByRole('button', { name: lang === 'fr' ? 'voir son fil' : 'see their thread' })).toHaveCount(0);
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

/* « Tâches » on the PC (scenarios 5-8): the copies Nova gave to another machine, VM and NAS down; and on the VM (scenario 9). */
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const SEPT_1 = new Date(new Date().getFullYear(), 8, 1, 9, 12).toISOString();
const given = (id: string, title: string, machine: string, owner: string, extra: Partial<Task> = {}): Task => ({
  id, title, giver: 'nova', giverName: 'Nova', owner: `${machine.toLowerCase()}:${owner.toLowerCase()}`, ownerName: `${machine}:${owner}`, state: 'taken',
  at: minutesAgo(120), updatedAt: minutesAgo(50), seenAt: minutesAgo(50), ownerMachine: { link: `out:${machine.toLowerCase()}`, name: machine },
  log: [{ at: minutesAgo(120), by: 'Nova', what: `donnée à ${owner}` }, { at: minutesAgo(110), by: owner, what: 'prise' }], ...extra
});
const COPIES: Task[] = [
  given('t-38', 'Mettre à jour Node sur la VM', 'VM', 'VM-test', { at: minutesAgo(300), state: 'dropped', log: [{ at: minutesAgo(300), by: 'Nova', what: 'donnée à VM-test' }, { at: minutesAgo(200), by: 'Ledge', what: 'expirée sur VM avant que son résultat te parvienne', op: 'drop' }] }),
  given('t-41', 'Vérifier les migrations de la base de test', 'VM', 'VM-test', { at: minutesAgo(200), state: 'done', result: '105 tests passent.' }),
  { id: 't-42', title: 'Relire la spec du relais', giver: 'nova', giverName: 'Nova', owner: 'iris', ownerName: 'Iris', state: 'done', at: minutesAgo(150), updatedAt: minutesAgo(90), log: [{ at: minutesAgo(150), by: 'Nova', what: 'donnée à Iris' }] },
  given('t-43', 'Réindexer la recherche', 'NAS', 'Rex', { seenAt: SEPT_1, at: minutesAgo(130), updatedAt: SEPT_1 }),
  given('t-44', 'Purger les anciens journaux', 'VM', 'VM-test')
];
const down = (address: string): PeerStatus => ({ address, label: address, direction: 'out', state: 'unreachable', rows: [] });
const ON_VM: Task[] = [{ id: 't-41', title: 'Vérifier les migrations de la base de test', giver: 'pc:nova', giverName: 'PC:Nova', owner: 'otto', ownerName: 'VM-test', state: 'taken',
  at: minutesAgo(60), updatedAt: minutesAgo(55), giverMachine: { daemonId: '7be2040a3f9c1d5e8b6a4c2e0f1d3b5a', name: 'PC', task: 't-41' }, log: [{ at: minutesAgo(60), by: 'PC:Nova', what: 'donnée à VM-test' }, { at: minutesAgo(55), by: 'VM-test', what: 'prise' }] }];

async function tasksOn(page: Page, theme: string, lang: string, tasks: Task[], peer: { name: string; hostname: string; machines?: PeerStatus[] }) {
  await page.setViewportSize({ width: 1180, height: 760 });
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  await fakeDaemon(page, sessions, { projects: twoProjects, tasks, daemon: { version: '0.73.0', install: 'npm', systemd: true, peer: true }, peer });
  await page.goto('/'); await booted(page);
  await page.locator('body').click({ position: { x: 900, y: 500 } });
  await page.keyboard.press('Control+/');
  const pane = page.getByRole('complementary', { name: lang === 'fr' ? 'Tâches' : 'Tasks' });
  await expect(pane.locator('.rt-trow').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return pane;
}

for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`« Tâches » with copies on machines that are down, ${theme} ${lang}`, async ({ page }) => {
    const pane = await tasksOn(page, theme, lang, COPIES, { name: 'PC', hostname: 'GCH-LAPTOP', machines: [down('VM'), down('NAS')] });
    await expect(pane.locator('.rt-news').first()).toBeVisible();
    // Nothing on a row's line is cut: who it went to, its machine and its state wrap within the pane.
    for (const line of await pane.locator('.rt-tline').all()) {
      expect(await line.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
      const [whole, state] = [await line.boundingBox(), await line.locator('.rt-tstate').boundingBox()];
      expect(state!.x + state!.width).toBeLessThanOrEqual(whole!.x + whole!.width + 0.5);
    }
    await pane.screenshot({ path: `${out}/tasks-${theme}-${lang}.png` });
    for (const [name, id] of [['taskNoNews', 't-44'], ['taskLost', 't-43'], ['taskExpired', 't-38']] as const) {
      await pane.locator(`.rt-trow[data-task="${id}"]`).click();
      await expect(pane.locator('.rt-detail')).toContainText(id);
      await pane.screenshot({ path: `${out}/${name}-${theme}-${lang}.png` });
      await pane.getByRole('button', { name: lang === 'fr' ? 'Tâches' : 'Tasks', exact: false }).first().click();
      await expect(pane.locator('.rt-trow').first()).toBeVisible();
    }
  });

  test(`« Tâches » on the VM, ${theme} ${lang}`, async ({ page }) => {
    const pane = await tasksOn(page, theme, lang, ON_VM, { name: 'VM', hostname: 'vm-test' });
    await pane.screenshot({ path: `${out}/tasksVm-${theme}-${lang}.png` });
  });
}

/* The page of Nova on the PC (scenario 2): its message to VM-test delivered, the task coming back, a send waiting, the four notices. */
const drop = (id: string, s: number, code: 'expired' | 'identity' | 'removed'): ThreadItem =>
  ({ kind: 'notice', id, at: at(s), turn: 1, notice: 'other', status: 'dropped', name: 'VM:VM-test', text: '<ledge-notice>…</ledge-notice>', reason: 'jeté', dropped: { code, address: 'VM:VM-test', machine: 'VM', ...(code === 'expired' ? { days: 7 } : {}) } });
const onPc: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: at(-400), turn: 1, text: 'Fais vérifier les migrations par la VM.' },
  { kind: 'sent', id: 's1', at: at(-380), turn: 1, to: 'VM:VM-test', text: 'Peux-tu relancer les migrations sur la base de test et me dire si la 0042 passe ?', status: 'delivered' },
  { kind: 'notice', id: 'n1', at: at(-370), turn: 2, notice: 'other', task: 't-41', name: 'VM:VM-test', summary: 't-41 prise', text: '<ledge-task id="t-41" from="VM:VM-test">t-41 prise</ledge-task>' },
  { kind: 'notice', id: 'n2', at: at(-300), turn: 2, notice: 'other', task: 't-41', name: 'VM:VM-test', summary: 't-41 terminée : la 0043 échoue sur un index en double.', text: '<ledge-task id="t-41" from="VM:VM-test">…</ledge-task>' },
  { kind: 'received', id: 'r1', at: at(-299), turn: 2, from: 'VM:VM-test', text: 'La 0042 passe. La 0043 échoue sur un index en double : détail dans t-41.' },
  { kind: 'sent', id: 's2', at: at(-200), turn: 2, to: 'VM:VM-test', text: 'Corrige la 0043 et relance tout, je regarde demain matin.', status: 'sending', held: { machine: 'VM', why: 'down' } },
  { ...drop('n3', -150, 'expired'), turn: 3 }, { ...drop('n4', -140, 'identity'), turn: 3 }, { ...drop('n5', -130, 'removed'), turn: 3 },
  { kind: 'notice', id: 'n6', at: at(-120), turn: 3, notice: 'other', task: 't-38', name: 'Ledge', summary: 'abandonnée : expirée sur VM avant que son résultat te parvienne', text: '<ledge-task id="t-38" from="Ledge">…</ledge-task>',
    dropped: { code: 'task_expired', address: 'VM:VM-test', machine: 'VM' } }
];
for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`the page of Nova on the PC, ${theme} ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
    // Nova's page on the PC: VM-test runs on the VM the PC declares, so « voir son fil » opens it.
    await fakeDaemon(page, pcOnly, { projects: twoProjects, threads: { nova: onPc }, machines: PC_MACHINES, daemon: { version: '0.73.0', install: 'npm', systemd: true, peer: true }, peer: { name: 'PC', hostname: 'GCH-LAPTOP', machines: [linkedVm] } });
    await fakeRemote(page, 'vm-test', [vmTest], { daemon: { version: '0.73.0', install: 'npm', systemd: true, peer: true } });
    await page.goto('/'); await booted(page);
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Palette' }).fill('Nova');
    await page.getByRole('dialog', { name: 'Palette' }).getByRole('option', { name: /Nova/ }).first().click();
    await expect(page.locator('[data-notice="n6"]')).toBeVisible();
    await expect(page.locator('[data-message="r1"]').getByRole('button', { name: lang === 'fr' ? 'voir son fil' : 'see their thread' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.session-thread').screenshot({ path: `${out}/threadPc-${theme}-${lang}.png` });
  });
}
