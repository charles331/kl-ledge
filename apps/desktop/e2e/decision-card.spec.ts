import type { Page } from '@playwright/test';
import type { Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { realFonts } from './fonts';

// Issue #64, lot 1: the decision card in the thread (docs/mockups/ledge-decision-mode.md §1, approved « all a »). Rex's and
// Mila's threads are the mockup's (decision-mode/daemon.ts), with the fields the daemon sends: a refusal's `note` and the
// prompt that carried it (`noteOf`), `terminal`, `toolId`. Invented names and commands.
// SHOTS=<dir> saves the thread column at 2×, as the mockup's « cartes », « deplie » and « mila » captures.
test.use({ viewport: { width: 1600, height: 1500 }, deviceScaleFactor: 2 });
test.setTimeout(90_000);

const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const LONG = 'pnpm --filter @paradow/ledge-relay exec vitest run test/push/retry.test.ts test/push/send.test.ts test/push/subscriptions.test.ts --reporter verbose --coverage';
const PLAN = (title: string) => `# ${title}\n\n1. Ajouter la table retries\n2. Planifier trois essais\n3. Tester`;

const sessions = (fr: boolean): Session[] => [
  session('rex', { name: 'Rex', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'fix/relay-push', state: 'idle', topic: fr ? 'Relancer les notifications perdues' : 'Retry the lost notifications' }),
  session('mila', { name: 'Mila', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'feat/retry-queue', state: 'idle', topic: fr ? 'File de nouvelles tentatives' : 'Retry queue' })
];

function threads(fr: boolean): Record<string, ThreadItem[]> {
  const PC = { kind: 'pc' } as const;
  const PHONE = { kind: 'device', id: 'd1', name: fr ? 'iPhone de Sam' : 'Sam’s iPhone' } as const;
  const tool = (id: string, s: number, name: string, label: string, durationMs: number): ThreadItem =>
    ({ kind: 'tool', id, at: at(s), turn: 1, tool: name, label, status: 'success', files: [], durationMs });
  const asked = (id: string, s: number, name: string, text: string, extra: Partial<Extract<ThreadItem, { kind: 'permission' }>>): ThreadItem =>
    ({ kind: 'permission', id, at: at(s), turn: 1, tool: name, text, ...extra }) as ThreadItem;
  // Claude's ExitPlanMode action carries the plan: the card's « Lire le plan » opens it.
  const plan = (id: string, s: number, md: string, status: 'failed' | 'success'): ThreadItem =>
    ({ kind: 'tool', id, at: at(s), turn: 1, tool: 'ExitPlanMode', label: md.split('\n')[0]!, input: JSON.stringify({ plan: md }), status, files: [], durationMs: 1000 });
  // A change of mode (lot 3): the notice the daemon writes, `by` absent when it was changed in the terminal.
  const mode = (id: string, s: number, to: string, by?: typeof PC | typeof PHONE): ThreadItem =>
    ({ kind: 'notice', id, at: at(s), turn: 1, notice: 'other', text: `Mode → ${to}`, mode: { to, ...(by ? { by } : {}) } }) as ThreadItem;
  const note = fr ? 'Ne supprime pas dist : le relais de test s’en sert. Relance seulement le build.' : 'Don’t delete dist: the test relay uses it. Just rerun the build.';
  const planNote = fr ? 'Garde les essais en mémoire, pas de nouvelle table.' : 'Keep the attempts in memory, no new table.';
  return {
    rex: [
      { kind: 'prompt', id: 'p1', at: at(-2400), turn: 1, text: fr ? 'Les notifications perdues pendant une coupure du relais ne repartent jamais. Trouve pourquoi et corrige, avec un test.' : 'Notifications lost while the relay is down never go out again. Find out why and fix it, with a test.' },
      tool('t1', -2390, 'Grep', 'deliveries', 300),
      asked('d1', -2380, 'Bash', 'git fetch origin main', { decision: 'always', by: PHONE, toolId: 't2' }),
      tool('t2', -2375, 'Bash', 'git fetch origin main', 1200),
      asked('d2', -2300, 'Edit', 'apps/relay/src/push/send.ts', { decision: 'always', by: PC, toolId: 't3' }),
      tool('t3', -2295, 'Edit', '/w/ledge/apps/relay/src/push/send.ts', 200),
      asked('d3', -2200, 'Bash', 'rm -rf apps/relay/dist', { decision: 'deny', by: PC, note }),
      { kind: 'prompt', id: 'p2', at: at(-2199), turn: 2, text: note, noteOf: 'd3' },
      asked('d4', -2100, 'Bash', 'pnpm install', { terminal: true, toolId: 't4' }),
      tool('t4', -2095, 'Bash', 'pnpm install', 9000),
      asked('d5', -2000, 'Bash', LONG, { decision: 'accept', by: PC, toolId: 't5' }),
      tool('t5', -1995, 'Bash', LONG, 21000),
      { kind: 'reply', id: 'r1', at: at(-1950), turn: 2, text: fr ? 'Un envoi en échec était marqué comme remis. Il reste maintenant en file ; les 18 tests du relais passent.' : 'A failed send was marked as delivered. It now stays queued; the relay’s 18 tests pass.' }
    ],
    mila: [
      { kind: 'prompt', id: 'm1', at: at(-1500), turn: 1, text: fr ? 'Ajoute une file de nouvelles tentatives pour les envois en échec. Propose-moi d’abord un plan.' : 'Add a retry queue for failed sends. Propose a plan first.' },
      mode('m2', -1495, 'plan', PC),
      tool('m3', -1490, 'Read', '/w/ledge/apps/relay/src/push/send.ts', 200),
      plan('mp1', -1401, PLAN(fr ? 'File de nouvelles tentatives' : 'Retry queue'), 'failed'),
      asked('m4', -1400, 'ExitPlanMode', PLAN(fr ? 'File de nouvelles tentatives' : 'Retry queue'), { decision: 'deny', by: PC, note: planNote }),
      plan('mp2', -1201, PLAN(fr ? 'File de nouvelles tentatives en mémoire' : 'In-memory retry queue'), 'success'),
      asked('m5', -1200, 'ExitPlanMode', PLAN(fr ? 'File de nouvelles tentatives en mémoire' : 'In-memory retry queue'), { decision: 'accept', by: PHONE }),
      mode('m6', -1199, 'default', PHONE),
      tool('m7', -1190, 'Write', '/w/ledge/apps/relay/src/push/retry.ts', 200),
      mode('m8', -900, 'plan'),
      { kind: 'reply', id: 'm9', at: at(-880), turn: 1, text: fr ? 'La file est en place. Je repasse en plan pour la suite, comme demandé.' : 'The queue is in. Back to planning for what comes next, as asked.' }
    ]
  };
}

async function open(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en', name: string) {
  await seedAtelier(page);
  await realFonts(page);
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* about:blank */ } }, [theme, lang]);
  await fakeDaemon(page, sessions(lang === 'fr'), { threads: threads(lang === 'fr') });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.locator('.ide-explorer').getByRole('button', { name: new RegExp(`^${name}`) }).first().dblclick();
  await expect(page.locator('.session-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.dc-card').first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
}

/** The thread column from its top, at 2×, as the mockup's zoomed captures. */
async function column(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.evaluate(() => { for (const el of document.querySelectorAll('.session-thread')) el.scrollTop = 0; });
  await page.waitForTimeout(300);
  const col = (await page.locator('.cw-col').first().boundingBox())!, view = (await page.locator('.session-thread').first().boundingBox())!;
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, clip: { x: col.x - 12, y: view.y, width: col.width + 24, height: view.height } });
}

for (const [theme, lang] of [['dark', 'fr'], ['light', 'fr'], ['dark', 'en'], ['light', 'en']] as const) {
  const fr = lang === 'fr';

  test(`Rex's thread: every kind of card (${theme}, ${lang})`, async ({ page }) => {
    await open(page, theme, lang, 'Rex');
    const card = (id: string) => page.locator(`.decision-row[data-permission="${id}"] .dc-card`);
    await expect(card('d1').locator('.dc-head')).toHaveText(fr ? 'Toujours autorisé· une commande· depuis iPhone de Sam' : 'Always allowed· a command· from Sam’s iPhone');
    await expect(card('d1').locator('.dc-scope')).toHaveText(fr ? 'Dans ce projet : aussi pour ses prochaines sessions' : 'In this project: for its next sessions too');
    await expect(card('d2').locator('.dc-scope')).toHaveText(fr ? 'Pour cette session : Rex ne redemandera pas pour les modifications' : 'For this session: Rex will not ask again for edits');
    await expect(card('d3')).toHaveAttribute('data-tone', 'bad');
    await expect(card('d3').locator('.dc-note small')).toHaveText(fr ? 'Votre note, lue par Rex' : 'Your note, read by Rex');
    // The note's prompt is on the card only.
    await expect(page.getByText(fr ? 'Ne supprime pas dist' : 'Don’t delete dist', { exact: false })).toHaveCount(1);
    await expect(card('d4')).toHaveAttribute('data-tone', 'none');
    await expect(card('d4').locator('.dc-head')).toHaveText(fr ? 'Répondu dans le terminal· une commande' : 'Answered in the terminal· a command');
    await expect(card('d5').locator('.dc-scope')).toHaveText(fr ? 'Une fois' : 'Once');
    await column(page, `cartes-${theme}-${lang}`);
    // Fold and unfold the long command.
    await card('d5').getByRole('button', { name: fr ? 'Tout voir' : 'Show all' }).click();
    await expect(card('d5').locator('.dc-text')).not.toHaveClass(/folded/);
    await column(page, `deplie-${theme}-${lang}`);
    // « Voir le résultat → » lights the action that ran.
    await card('d1').getByRole('button', { name: fr ? 'Voir le résultat →' : 'See the result →' }).click();
    await expect(page.locator('[data-tool="t2"]')).toHaveClass(/flash/);
  });

  test(`Mila's plans: sent back with a note, then approved from the phone (${theme}, ${lang})`, async ({ page }) => {
    await open(page, theme, lang, 'Mila');
    const card = (id: string) => page.locator(`.decision-row[data-permission="${id}"] .dc-card`);
    await expect(card('m4').locator('.dc-head')).toHaveText(fr ? 'Plan à revoir· depuis ce PC' : 'Plan to revise· from this PC');
    await expect(card('m4').locator('.dc-plan')).toContainText(fr ? 'File de nouvelles tentatives' : 'Retry queue');
    await expect(card('m4').locator('.dc-note')).toContainText(fr ? 'Votre note, lue par Mila' : 'Your note, read by Mila');
    await expect(card('m5').locator('.dc-head')).toHaveText(fr ? 'Plan approuvé· depuis iPhone de Sam' : 'Plan approved· from Sam’s iPhone');
    // Lot 3: each change of mode is a dated line across the thread (§3).
    const lines = page.locator('.mode-line');
    await expect(lines).toHaveCount(3);
    await expect(lines.nth(0)).toContainText(fr ? 'Mode passé à Plan · depuis ce PC · ' : 'Mode switched to Plan · from this PC · ');
    await expect(lines.nth(1)).toContainText(fr ? 'Mode passé à Manuel · depuis iPhone de Sam · ' : 'Mode switched to Manual · from Sam’s iPhone · ');
    await expect(lines.nth(2)).toContainText(fr ? 'Mode passé à Plan · dans le terminal · ' : 'Mode switched to Plan · in the terminal · ');
    await column(page, `mila-${theme}-${lang}`);
    // « Lire le plan » opens the plan the card answered, beside the thread.
    await card('m4').getByRole('button', { name: fr ? 'Lire le plan' : 'Read the plan' }).click();
    await expect(page.locator('.plan-doc')).toContainText(fr ? 'File de nouvelles tentatives' : 'Retry queue');
  });
}
