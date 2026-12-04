import type { Page } from '@playwright/test';
import type { DaemonInfo, OperatorNotice, Session } from '@ledge/protocol';
import { test, expect, island, card, surface, received, ready } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { installCursor, Pointer, record, VIDEO, EN, L, LEDGE_VERSION } from './zz-rec';

// TEMPORARY: the dynamic island (the notch since #27), for the marketing site: notch.mp4, its poster and the island-*.png stills.
// Master copy in apps/site/capture; run-overlay.sh copies it into apps/overlay/e2e, runs it and removes it.
// The story: a permission comes out and is allowed, a session's finished turn shows and leaves by itself, a rig's urgent
// question is answered on the island. At rest the island is gone: nothing hangs from the edge.
// ZZ_GPU_OFF=1 launches Chromium with the flags this machine needs when headless screenshots hang.
const GPU_OFF = process.env.ZZ_GPU_OFF ? ['--disable-gpu', '--disable-gpu-compositing', '--disable-software-rasterizer'] : [];
test.use({ launchOptions: { args: GPU_OFF }, lang: EN ? 'en' : 'fr' });
test.setTimeout(180_000);

const DAEMON = { version: LEDGE_VERSION, install: 'npm', systemd: true } as DaemonInfo;
const now = () => new Date().toISOString();
const RIG = L('ledge-equipe', 'ledge-team');
const fleet: Session[] = [
  session('otto', { name: 'Otto', tool: 'claude', project: 'ledge', branch: 'feat/session-list', cwd: '/w/ledge' }),
  session('nova', { name: 'Nova', tool: 'claude', project: 'ledge', branch: 'fix/ssh-reconnect', cwd: '/w/ledge' }),
  session('pim', { name: 'Pim', tool: 'codex', project: 'website', branch: 'feat/mascots', cwd: '/w/website' }),
  session('bix', { name: 'Bix', tool: 'claude', project: 'ledge', branch: 'docs/protocol', cwd: '/w/ledge' })
];
const otto = fleet[0]!, bix = fleet[3]!;
const asking = (): Session => ({ ...otto, state: 'waiting_permission', pending: { kind: 'permission', text: 'pnpm --filter desktop test', tool: 'Bash', source: 'hook' } });
const finished = (): Session => ({ ...bix, state: 'idle', lastActivityAt: now(),
  lastReply: { text: L('Le protocole est documenté : 14 messages, 3 exemples. La PR #312 est prête à relire.', 'The protocol is documented: 14 messages, 3 examples. PR #312 is ready for review.'), at: now() } });
const RIG_ASK = (): OperatorNotice => ({ id: 'rig.ask:q9', kind: 'rig.ask', qitem: 'q9', questionId: 'q', text: L('Fusionner #312 maintenant ?', 'Merge #312 now?'), who: 'pilot-lead', rig: RIG,
  options: [{ id: 'merge', label: L('Fusionner', 'Merge') }, { id: 'wait', label: L('Attendre qa', 'Wait for qa') }], priority: 'urgent', at: now() });

test.describe('video', () => {
  // A CDP screencast ignores deviceScaleFactor, so the page itself is drawn twice as large (the body scaled by 2 and pulled back to
  // the centre in a 2000×1200 viewport, as a 1000×600 screen at 2x): the video is the 1240×460 crop of its top centre, 620×230 CSS px.
  const W = 2000, H = 1200, Z = 2, CW = 620, CH = 230;
  test.use({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });

  test('notch', async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('ledge.theme', 'dark'); } catch { /* ignore */ } });
    const START = { x: W / 2 + 190 * Z, y: 185 * Z, k: Z };
    await installCursor(page, START);
    const d = await fakeDaemon(page, fleet, { daemon: DAEMON });
    await ready(page);
    await page.addStyleTag({ content: `html, body { background: #1b1c17 !important; } body { transform: translate(${-W / 2}px, 0) scale(${Z}); transform-origin: 0 0; margin: 0; }` });
    const pointer = new Pointer(page, START.x, START.y);
    await pointer.park();
    await page.waitForTimeout(1500);
    const stop = await record(page, 'notch', { crop: { x: (W - CW * Z) / 2, y: 0, w: CW * Z, h: CH * Z } });
    const wait = (ms: number) => page.waitForTimeout(ms);
    const gone = () => expect(island(page)).toHaveCount(0, { timeout: 15_000 });
    await wait(1200);
    // A permission comes out at once: Otto's command, Allow / Deny.
    d.upsert(asking());
    await expect(island(page)).toHaveAttribute('data-phase', 'open', { timeout: 20_000 });
    const allow = card(page).getByRole('button', { name: new RegExp(`^${L('Autoriser', 'Allow')}`) });
    await expect(allow).toBeVisible();
    await wait(1900);
    // The poster (an empty frame until #68): the permission card, open and settled, before it is answered.
    stop.poster();
    await pointer.click(allow, 750);
    await expect.poll(() => d.received.some(m => m.type === 'session.decide')).toBe(true);
    await wait(700);
    // The terminal took the answer: « Received », and the island leaves.
    d.upsert({ ...otto, state: 'working', lastActivityAt: now() });
    await pointer.to(START.x, START.y, 650);
    await gone();
    await wait(1300);
    // Bix finished its turn: the card shows what it said, then leaves by itself (the pointer stays away).
    d.upsert(finished());
    await expect(island(page)).toHaveAttribute('data-kind', 'finished', { timeout: 20_000 });
    await gone();
    await wait(1200);
    // The rig's urgent question, answered on the island: the answer goes to OpenRig.
    d.notices([RIG_ASK()]);
    await expect(island(page)).toHaveAttribute('data-kind', 'rig', { timeout: 20_000 });
    const merge = card(page).getByRole('button', { name: L('Fusionner', 'Merge') });
    await expect(merge).toBeVisible();
    await wait(2000);
    await pointer.click(merge, 750);
    await received(d.received, 'openrig.answer');
    d.notices([]);
    await pointer.to(START.x, START.y, 650);
    await gone();
    await wait(1300);
    await stop();
  });
});

test.describe('stills', () => {
  // Sharp stills on a transparent background: the island alone, at deviceScaleFactor 2.
  test.use({ viewport: { width: 1000, height: 400 }, deviceScaleFactor: 2 });
  async function open(page: Page) {
    await page.addInitScript(() => { try { localStorage.setItem('ledge.theme', 'dark'); } catch { /* ignore */ } });
    const d = await fakeDaemon(page, fleet, { daemon: DAEMON });
    await ready(page);
    await page.addStyleTag({ content: 'html, body { background: transparent !important; }' });
    return d;
  }
  async function shot(page: Page, name: string) {
    await page.mouse.move(500, 380); // away: the ring runs, the card is drawn as it comes out
    await page.waitForTimeout(900); // the size transition and the text's fade settle
    const s = (await island(page).boundingBox())!;
    const pad = 16;
    await page.screenshot({ path: `${VIDEO}${name}.png`, omitBackground: true, clip: { x: Math.max(0, s.x - pad), y: 0, width: s.width + 2 * pad, height: s.y + s.height + pad } });
  }
  test('permission', async ({ page }) => {
    const d = await open(page);
    d.upsert(asking());
    await expect(island(page)).toHaveAttribute('data-phase', 'open', { timeout: 20_000 });
    await shot(page, 'island-permission');
  });
  test('finished', async ({ page }) => {
    const d = await open(page);
    d.upsert(finished());
    await expect(island(page)).toHaveAttribute('data-kind', 'finished', { timeout: 20_000 });
    await expect(island(page)).toHaveAttribute('data-phase', 'open', { timeout: 20_000 });
    await shot(page, 'island-finished');
  });
  test('rig', async ({ page }) => {
    const d = await open(page);
    d.notices([RIG_ASK()]);
    await expect(island(page)).toHaveAttribute('data-kind', 'rig', { timeout: 20_000 });
    await expect(island(page)).toHaveAttribute('data-phase', 'open', { timeout: 20_000 });
    await shot(page, 'island-rig');
  });
  test('seed', async ({ page }) => {
    // The page's clock is held, so the island stays in its seed: the 72 × 36 pill it comes out as, before it opens.
    await page.clock.install({ time: new Date('2026-12-02T09:00:00.000Z') });
    const d = await open(page);
    await page.clock.pauseAt(new Date('2026-12-02T09:01:00.000Z'));
    d.upsert(asking());
    await page.clock.runFor(50);
    await expect(surface(page)).toHaveAttribute('data-phase', 'seed');
    await page.waitForTimeout(700);
    const s = (await island(page).boundingBox())!;
    const pad = 16;
    await page.screenshot({ path: `${VIDEO}island-seed.png`, omitBackground: true, clip: { x: s.x - pad, y: 0, width: s.width + 2 * pad, height: s.y + s.height + pad } });
  });
});
