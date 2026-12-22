import type { Locator, Page } from '@playwright/test';
import type { BoardCard, HumanAsk, HumanChannel, OpenRigState, Session, ThreadItem } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { at } from './thread';

// Visual review of docs/mockups/ledge-thread-copy-code.html, part 2 (issue #71): the copy button on a rig's question card
// (a first line wider than the card) and in the reader beside the thread (a document, then the plan), in dark and light. Since #194
// the question card shows in its card's drawer, OpenRig › Missions (the Rigs view's « Demandes » block is gone). LEDGE_VISUAL=1 LEDGE_SHOTS=<dir> pnpm exec playwright test e2e/copy-code-part2-visual.spec.ts
test.skip(!process.env.LEDGE_VISUAL, 'set LEDGE_VISUAL=1 to capture the copy button of the question card and the reader');
test.use({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
test.setTimeout(90_000);

/** Where a capture goes: LEDGE_SHOTS when set (Playwright empties its own output folder at each run), else this test's output. */
const shot = (name: string) => (process.env.LEDGE_SHOTS ? `${process.env.LEDGE_SHOTS}/${name}` : test.info().outputPath(name));

const NOW = new Date(Date.now() - 4 * 60_000).toISOString();
const PORT = 'LEDGE_RELAY_PORT=8790 ledge relay start --host 127.0.0.1';
const ASK = { id: 'qitem-port', kind: 'decision', alert: false, priority: 'routine', bodyTruncated: false, evidenceRef: null, createdAt: NOW, updatedAt: NOW,
  from: { seat: 'dev-back@ledge-dev', rig: 'ledge-dev', role: 'build' }, summary: 'Quel port pour le relais local ?',
  body: 'Le relais local écoute sur 8787, déjà pris. Pour le déplacer :\n\n```sh\n' + PORT + '\n```',
  detail: 'Pour vérifier ensuite :\n\n```sh\nledge relay status\n```',
  questions: [{ id: 'q', question: 'Je passe à 8790 ?', options: [{ id: 'move', label: 'Passer à 8790', recommended: true }, { id: 'keep', label: 'Garder 8787', recommended: false }], answer: null }] } as HumanAsk;
/** The board's one card, which carries the question (openrig-board.spec.ts has the full board). */
const CARDS: BoardCard[] = [{ id: 'k-port', column: 'mine', kind: 'question', since: NOW, title: 'Port du relais local', asks: ['qitem-port'], updates: 0,
  holder: { seat: 'dev-back@ledge-dev' }, waitsOn: { kind: 'question', text: 'Je passe à 8790 ?', qitemId: 'qitem-port' } }];
const BOARD = { board: { openrig: 'ok' as const, gate: { state: 'ready' as const, isDefault: true, appAnswers: true, lastEventAt: NOW },
  coordinator: { seat: 'coord-agent@ledge', state: 'ready' as const, activity: 'idle' as const, handling: 0 }, missions: [], cards: CARDS } };
const RUNNING: OpenRigState = { installed: true, version: '0.8.1', daemon: { state: 'running', pid: 1, port: 7433 }, kernel: { state: 'ready' }, at: NOW, rigs: [] };
const READY: HumanChannel = { state: 'ready', person: { address: 'ledge@external', name: 'Ledge' }, slack: false };

const DOC = '# Relais local\n\nLe relais écoute sur un port de la machine.\n\n## Le déplacer\n\n```sh\n' + PORT + '\n```\n\nPuis vérifier :\n\n```sh\nledge relay status\n```\n';
const PLAN = '# Plan : captures du relais\n\n1. Monter le relais sur 8790\n2. Relancer les captures\n\n## Vérifier\n\nAprès chaque étape, relancer les captures :\n\n```sh\nnode docs/mockups/shots.mjs workspace --theme dark,light\n```\n';
const PIA: Session = session('pia', { name: 'Pia', project: 'ledge', cwd: '/w/ledge', state: 'waiting_permission', pending: { kind: 'plan', text: '# Plan : captures du relais', body: PLAN, source: 'hook' } } as Partial<Session>);
const THREAD: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: at(-120), turn: 1, text: 'Prépare les captures du relais.' } as ThreadItem,
  { kind: 'reply', id: 'r1', at: at(-90), turn: 1, text: 'Le mode d’emploi est dans [docs/relay.md](docs/relay.md).' } as ThreadItem,
  { kind: 'tool', id: 'x1', at: at(-60), turn: 1, tool: 'ExitPlanMode', label: '# Plan : captures du relais', input: JSON.stringify({ plan: PLAN }), status: 'running', files: [] } as ThreadItem
];
const WORKSPACE = { version: 1, windows: ['main'], focus: 'g1', next: 2,
  groups: [{ id: 'g1', window: 'main', tabs: [{ kind: 'session', ref: 'local:pia' }], active: 0, link: null }] };

async function boot(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(([t, w]) => { try {
    localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t!); localStorage.setItem('ledge.ide.workspace', w!);
  } catch { /* ignore */ } }, [theme, JSON.stringify(JSON.stringify(WORKSPACE))]);
  await fakeDaemon(page, [PIA], { daemon: { version: '0.81.0', install: 'npm', systemd: true, openrig: true, openrigAsks: true, openrigBoard: true } as never,
    openrig: RUNNING, board: BOARD, asks: { channel: READY, asks: [ASK] }, threads: { pia: THREAD }, documents: { 'docs/relay.md': DOC } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
}

/** A block's frame scrolled sideways to its end: how far the end of its code stays left of the button (> 0: the corner is free). */
const endGap = (frame: Locator) => frame.evaluate(f => {
  const pre = f.querySelector('pre')!; pre.scrollLeft = pre.scrollWidth;
  const range = document.createRange(); range.selectNodeContents(pre.querySelector('code') ?? pre);
  return f.querySelector('button')!.getBoundingClientRect().left - Math.max(...[...range.getClientRects()].map(r => r.right));
});

for (const theme of ['dark', 'light'] as const) {
  test(`question card — ${theme}`, async ({ page }) => {
    // The drawer is up to 620 px wide: at 1280 px the first line fits. A narrower window (Desktop opens down to 640 px) makes it wider
    // than the card again, the case this test is about.
    await page.setViewportSize({ width: 760, height: 900 });
    await boot(page, theme);
    await page.getByRole('navigation', { name: /activité|Activity/ }).getByRole('button', { name: /^(Rigs OpenRig|OpenRig rigs)$/ }).click();
    await page.getByRole('navigation', { name: 'Sections d’OpenRig' }).getByRole('button', { name: /^Missions/ }).click();
    await page.locator('.orb .kc').filter({ hasText: 'Port du relais local' }).click();
    const card = page.locator('.orb-drawer .orb-ask');
    await expect(card).toBeVisible({ timeout: 20_000 });
    const more = card.getByRole('button', { name: 'Tout lire' });
    if (await more.count()) await more.click();
    await card.getByRole('button', { name: 'Détails' }).click();
    const frames = card.locator('.md-code');
    await expect(frames).toHaveCount(2);
    await card.scrollIntoViewIfNeeded();
    await card.screenshot({ path: shot(`ask-rest-${theme}.png`) });
    const wide = frames.nth(0);
    expect(await wide.evaluate(f => { const pre = f.querySelector('pre')!; return pre.scrollWidth - pre.clientWidth; })).toBeGreaterThan(20);
    const button = wide.getByRole('button', { name: 'Copier le code' });
    const before = await button.boundingBox();
    await wide.screenshot({ path: shot(`ask-block-start-${theme}.png`) });
    const gap = await endGap(wide);
    await wide.screenshot({ path: shot(`ask-block-end-${theme}.png`) });
    expect(gap).toBeGreaterThan(0);
    expect(await button.boundingBox()).toEqual(before);
    await button.click();
    await expect(button).toHaveAttribute('title', 'Copié');
    await wide.screenshot({ path: shot(`ask-block-copied-${theme}.png`) });
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PORT);
  });

  test(`reader: a document, then the plan — ${theme}`, async ({ page }) => {
    await boot(page, theme);
    await page.getByRole('link', { name: 'docs/relay.md' }).click();
    const side = page.getByRole('complementary', { name: 'Volet de lecture' });
    const doc = side.locator('.ledge-document');
    await expect(doc.locator('.md-code')).toHaveCount(2, { timeout: 20_000 });
    await side.screenshot({ path: shot(`reader-doc-rest-${theme}.png`) });
    const first = doc.locator('.md-code').nth(0);
    await first.screenshot({ path: shot(`reader-doc-block-${theme}.png`) });
    await first.getByRole('button', { name: 'Copier le code' }).hover();
    await first.screenshot({ path: shot(`reader-doc-block-hover-${theme}.png`) });
    await first.getByRole('button', { name: 'Copier le code' }).click();
    await expect(first.getByRole('button', { name: 'Copier le code' })).toHaveAttribute('title', 'Copié');
    await first.screenshot({ path: shot(`reader-doc-block-copied-${theme}.png`) });
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PORT);
    expect(await endGap(first)).toBeGreaterThan(0);
    // The plan, read beside after « Lire le plan »: the same button on its block; the plan card in the thread has none.
    await page.getByRole('region', { name: 'Plan à approuver' }).getByRole('button', { name: 'Lire le plan' }).click();
    const plan = side.locator('.plan-doc .ledge-document');
    await expect(plan.locator('.md-code')).toHaveCount(1, { timeout: 20_000 });
    await expect(page.locator('.plan-card .md-code')).toHaveCount(0);
    await side.screenshot({ path: shot(`reader-plan-rest-${theme}.png`) });
    await plan.locator('.md-code').screenshot({ path: shot(`reader-plan-block-${theme}.png`) });
  });
}
