// #54: the kernel operator's thread shows « Missions » (docs/mockups/ledge-operator-rigs-panel.html, version C), last in its column;
// another thread does not. « Échanges » was removed (#65). With LEDGE_VISUAL=1, captures of the card to hold against the mockup's .sc
// cards (nominal fr/en, dark/light; the validated q54 states; OpenRig stopped), and of the whole column. Adapted from review-qa's spec.
// LEDGE_VISUAL=1 pnpm --filter desktop exec playwright test e2e/operator-cards.spec.ts
import type { Page, TestInfo } from '@playwright/test';
import { OpenRigMissionsChangedSchema, type Mission, type ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, twoProjects } from './daemon';
import { at, fleet } from './thread';

test.setTimeout(90_000);
test.beforeEach(async ({ page }) => { await seedAtelier(page); });

const min = (m: number) => at(-m * 60);
const OP = 'operator-agent@kernel', LEAD = 'pilot-lead@ledge-dev';
const missions: Mission[] = [
  { qitemId: 'm40', rootQitemId: 'm40', rig: 'ledge-dev', state: 'pending', since: min(130), title: 'Commencer #40 : supprimer le chat Ledge et « À toi »',
    from: OP, to: LEAD, waitsOn: { kind: 'row', qitemId: 'q2b', title: 'la PR 2b', holder: 'dev-front2@ledge-dev', state: 'in-progress' },
    lastNote: { at: min(8), by: LEAD, text: '2a acceptée, envoyée à Max ; 2c = PR #52 ; PR 1 = #51. Attend la 2b.' },
    children: [
      { qitemId: 'q2b', title: 'PR 2b, téléphone', holder: 'dev-front2@ledge-dev', state: 'in-progress', since: min(91), by: 'blocked_on' },
      { qitemId: 'q3', title: 'PR 3, Desktop + île', holder: 'dev-front@ledge-dev', state: 'in-progress', since: min(34), by: 'cited' },
      { qitemId: 'q4', title: 'PR 4, back', holder: 'dev-back@ledge-dev', state: 'pending', since: min(12), by: 'cited' }
    ],
    closed: { count: 9, titles: ['inventaires', 'PR 1', '2a', '2c'] } },
  { qitemId: 'm68', rootQitemId: 'm68', rig: 'kl-site', state: 'in-progress', since: min(135), title: 'Page des nouveautés 0.68',
    from: OP, to: 'lead@kl-site', waitsOn: null, lastNote: { at: min(120), by: 'lead@kl-site', text: 'Captures demandées à Eve.' }, children: [], closed: { count: 0, titles: [] } }
];
const thread: ThreadItem[] = [{ kind: 'prompt', id: 'p1', at: min(140), turn: 1, text: 'Suis les missions des rigs.' } as ThreadItem];
const sessions = fleet.map(s => (s.id === 'otto' ? { ...s, name: 'Max', pending: undefined, state: 'idle' as const, rig: { seat: OP, name: 'kernel', role: 'operator.agent' } } : s));

async function openMax(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en') {
  await page.setViewportSize({ width: 2400, height: 1400 });
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  const d = await fakeDaemon(page, sessions, { projects: twoProjects, threads: { otto: thread }, daemon: { version: '0.69.0', install: 'npm', systemd: true, openrigRows: true, openrigMissions: true } as never });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 60_000 });
  const open = async (name: string) => {
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: /Palette/ }).fill(name);
    await page.getByRole('dialog', { name: /Palette/ }).getByRole('option', { name: new RegExp(`^${name}\\b`) }).first().click();
  };
  await open('Max');
  await expect.poll(() => d.received.filter(m => m.type === 'openrig.missions').length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  const answer = (read: Record<string, unknown>) => {
    const ask = d.received.filter((m): m is Extract<typeof m, { type: 'openrig.missions' }> => m.type === 'openrig.missions').at(-1)!;
    d.push({ type: 'openrig.missionsChanged', requestId: ask.requestId, openrig: 'ok', operator: OP, missions, exchanges: [], exchangesMore: false, ...read } as never);
  };
  const summary = page.locator('aside').filter({ has: page.locator('summary', { hasText: /Missions/ }) }).first();
  return { d, answer, summary, open };
}

/** The column's and the reply field's left edges and widths in the visible session, and the column's offset from its centre. */
const layout = (page: Page) => page.locator('.ide-dockview .session-main').filter({ visible: true }).first().evaluate(main => {
  const box = main.getBoundingClientRect(), col = main.querySelector('.cw-col')!.getBoundingClientRect();
  const form = main.querySelector('.session-reply > form')!.getBoundingClientRect();
  return { col: [Math.round(col.left), Math.round(col.width)], form: [Math.round(form.left), Math.round(form.width)], offCentre: Math.round(col.left + col.width / 2 - (box.left + box.width / 2)) };
});

test('the operator\'s summary without its Missions card keeps no column: not answered yet, then an older daemon; the card arriving moves the thread left', async ({ page }) => {
  const { d, summary } = await openMax(page, 'dark', 'en');
  // Not answered yet: no card, so the thread and the reply field stay centred (the empty-summary complement, 2026-12-17).
  await expect(page.locator('.cw-col').filter({ visible: true })).toBeVisible();
  let l = await layout(page);
  expect(Math.abs(l.offCentre)).toBeLessThanOrEqual(6);
  expect(l.form).toEqual(l.col);
  // An older daemon answers that it cannot: still no card, still centred. The answer is a valid message (checked against the
  // protocol), so the client takes it rather than dropping it.
  const ask = d.received.filter((m): m is Extract<typeof m, { type: 'openrig.missions' }> => m.type === 'openrig.missions').at(-1)!;
  const outdated = { type: 'openrig.missionsChanged', requestId: ask.requestId, openrig: 'unreachable', operator: null, missions: [], error: 'outdated' } as const;
  expect(OpenRigMissionsChangedSchema.safeParse(outdated).success).toBe(true);
  d.push(outdated as never);
  await page.waitForTimeout(300);
  l = await layout(page);
  expect(Math.abs(l.offCentre)).toBeLessThanOrEqual(6);
  expect(l.form).toEqual(l.col);
  if (process.env.SHOTS) await page.locator('.ide-dockview').screenshot({ path: `${process.env.SHOTS}/operator-no-card.png` });
  // The card arrives, as a notification (the answer above used the request's id): the summary shows beside the column, the field
  // follows the column.
  const missionsCame = { type: 'openrig.missionsChanged', openrig: 'ok', operator: OP, missions, exchanges: [], exchangesMore: false } as const;
  expect(OpenRigMissionsChangedSchema.safeParse(missionsCame).success).toBe(true);
  d.push(missionsCame as never);
  await expect(summary).toBeVisible({ timeout: 20_000 });
  l = await layout(page);
  expect(l.offCentre).toBeLessThan(-100);
  expect(l.form).toEqual(l.col);
  if (process.env.SHOTS) await page.locator('.ide-dockview').screenshot({ path: `${process.env.SHOTS}/operator-card.png` });
});

test('#54: the operator\'s thread shows Missions last in its column, with no « Échanges » (#65); another thread has neither', async ({ page }) => {
  const { answer, summary, open } = await openMax(page, 'dark', 'fr');
  answer({});
  await expect(summary).toBeVisible({ timeout: 20_000 });
  const titles = await summary.locator('summary > span:first-child').allTextContents();
  expect(titles.at(-1)).toBe('Missions');
  expect(titles).not.toContain('Échanges');
  await expect(summary.getByText('Commencer #40 : supprimer le chat Ledge et « À toi »')).toBeVisible();
  await expect(summary.getByText('9 lignes fermées')).toBeVisible();
  await expect(summary.getByRole('button', { name: 'Voir plus ancien' })).toHaveCount(0);
  // Another session's thread: no card.
  const other = fleet.find(s => s.id !== 'otto')!;
  await open(other.name);
  await expect(page.locator('summary', { hasText: /^Missions/ })).toHaveCount(0);
});

const shots = !!process.env.LEDGE_VISUAL;
async function shoot(page: Page, info: TestInfo, theme: 'dark' | 'light', lang: 'fr' | 'en', read: Record<string, unknown>, name: string) {
  const { answer, summary } = await openMax(page, theme, lang);
  answer(read);
  await expect(summary).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await summary.screenshot({ path: info.outputPath(`${name}-${theme}-${lang}.png`) });
}
for (const lang of ['fr', 'en'] as const) for (const theme of ['dark', 'light'] as const) {
  // The whole « Résumé de la session » column, Missions last and no « Échanges » under it (#65).
  test(`#54 cards, nominal, ${theme}, ${lang}`, async ({ page }, info) => {
    test.skip(!shots, 'set LEDGE_VISUAL=1 to capture the cards');
    await shoot(page, info, theme, lang, {}, 'k54-nominal');
  });
}
test('#54 cards, q54 states (partial), dark, fr', async ({ page }, info) => {
  test.skip(!shots, 'set LEDGE_VISUAL=1 to capture the cards');
  await shoot(page, info, 'dark', 'fr', { partial: true, missions: [{ ...missions[0]!, state: 'blocked', partial: true, waitsOn: { kind: 'row', qitemId: 'x', title: null, holder: null, state: null } }] }, 'k54-states');
});
// #66 (docs/mockups/ledge-missions-blocked-child.html, 1B and 4A): a mission waiting on its holder's live row reads « en attente »,
// one waiting on a blocked row stays « bloquée », and an auth: block reads « attend auth:npm » with no warning.
const missions66: Mission[] = [
  missions[0]!,
  { qitemId: 'm44', rootQitemId: 'm44', rig: 'ledge-dev', state: 'blocked', since: min(35), title: 'Champ de réponse fermé (#44)',
    from: OP, to: LEAD, waitsOn: { kind: 'row', qitemId: 'q44r', title: 'Relecture #44', holder: 'review-qa@ledge-dev', state: 'blocked' },
    lastNote: { at: min(36), by: LEAD, text: 'Noé a fini, Sam relit.' },
    children: [{ qitemId: 'q44r', title: 'Relecture #44', holder: 'review-qa@ledge-dev', state: 'blocked', since: min(34), by: 'blocked_on' }],
    closed: { count: 0, titles: [] } },
  { qitemId: 'm74', rootQitemId: 'm74', rig: 'ledge-dev', state: 'blocked', since: min(6), title: 'Publier la 0.74 sur npm',
    from: OP, to: LEAD, waitsOn: { kind: 'external', text: 'auth:npm' },
    lastNote: { at: min(6), by: LEAD, text: 'Tag v0.74.0 posé ; il faut ton jeton npm.' }, children: [], closed: { count: 0, titles: [] } }
];
for (const lang of ['fr', 'en'] as const) for (const theme of ['dark', 'light'] as const) {
  test(`#66 cards, waiting / blocked / auth:, ${theme}, ${lang}`, async ({ page }, info) => {
    test.skip(!shots, 'set LEDGE_VISUAL=1 to capture the cards');
    await shoot(page, info, theme, lang, { missions: missions66, exchanges: [], exchangesMore: false }, 'k66');
  });
}
test('#54 cards, OpenRig stopped, light, fr', async ({ page }, info) => {
  test.skip(!shots, 'set LEDGE_VISUAL=1 to capture the cards');
  await shoot(page, info, 'light', 'fr', { openrig: 'stopped', operator: null, missions: [] }, 'k54-stopped');
});
