import type { CDPSession, Page } from '@playwright/test';
import type { BrowserLive, ClientMessage, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { installCursor, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? » 0.92.0, item `browser-take-control` (story approved by Guillaume 2026-12-29, register « vous »:
// shared-docs browser-take-control/design-answers.md, « What's up clip »).
// Master copy: it runs from apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.92.0 ID=browser-take-control E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/frame.ts $E2E/zz-frame.ts
//   cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-frame.ts $E2E/zz-whats-up-$ID.spec.ts
// The agent's page is a real page of this run: Desktop's input is played on it as the daemon does (CDP), and its screenshots
// come back as the film's frames, so what is typed shows in the image. Invented site, user and password only.
test.use({ viewport: { width: 1200, height: 760 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const SITE = 'https://intranet.exemple.be';
const W = 1280, H = 800;

/** The agent's page: a sign-in, then the intranet once signed in (the page's own script, as a real site's). */
const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;height:100vh;font:24px/1.45 system-ui,sans-serif;background:#eef1f6;color:#1b2230;display:grid;place-items:center}
form,.in{width:620px;background:#fff;border:1px solid #d9dfea;border-radius:18px;padding:40px 46px;display:flex;flex-direction:column;gap:16px}
h1{margin:0 0 6px;font-size:34px}label{font-size:20px;color:#58627a}input{width:100%;height:60px;margin-top:6px;padding:0 16px;font:inherit;border:2px solid #c3cbdb;border-radius:10px;outline:none}
input:focus{border-color:#3459c9}button{height:62px;margin-top:10px;border:0;border-radius:10px;background:#3459c9;color:#fff;font:600 24px system-ui}
.in{width:900px;display:none}.row{display:flex;justify-content:space-between;padding:14px 0;border-top:1px solid #e3e8f1}.row span{color:#58627a}.row b{color:#3459c9}</style></head><body>
<form id="f"><h1>Intranet · Connexion</h1><label>Identifiant<input id="u" autocomplete="off"></label><label>Mot de passe<input id="p" type="password"></label><button>Se connecter</button></form>
<div class="in" id="i"><h1>Tableau de bord · sam.exemple</h1><div class="row"><b id="nov">Rapport de novembre</b><span>prêt</span></div><div class="row">Rapport de décembre<span>en préparation</span></div><div class="row">Exports<span>12</span></div></div>
<script>f.onsubmit=e=>{e.preventDefault();f.style.display='none';i.style.display='flex';document.title='Tableau de bord';window.signedIn=true}</script></body></html>`;

const OTTO = session('otto', { name: 'Otto', project: 'ledge', cwd: '/w/intranet', title: 'Otto · Rapport de novembre', topic: 'Rapport de novembre', state: 'waiting_input' });
const tool = (id: string, s: number, short: string, label: string, input: object): ThreadItem =>
  ({ kind: 'tool', id, at: ago(s), turn: 1, tool: `mcp__playwright__${short}`, label, input: JSON.stringify(input, null, 2), status: 'success', files: [] }) as ThreadItem;
const thread: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: ago(200), turn: 1, text: 'Récupère le rapport de novembre sur l’intranet.' },
  tool('n1', 190, 'browser_navigate', 'intranet.exemple.be/rapports', { url: `${SITE}/rapports` }),
  tool('s1', 185, 'browser_snapshot', 'page', {}),
  { kind: 'reply', id: 'r1', at: ago(180), turn: 1, text: 'L’intranet demande une connexion. La page est ouverte : prenez la main dans l’onglet Navigateur, connectez-vous, puis dites-moi quand c’est fait.' } as ThreadItem
];
const live = (extra: Partial<BrowserLive> = {}): Omit<BrowserLive, 'type'> => ({ id: 'otto', state: 'live', tabs: 1, url: `${SITE}/connexion`, title: 'Connexion', since: ago(190), ...extra });

test('what\'s up: browser-take-control', async ({ page, browser }) => {
  // The agent's browser.
  const agent: Page = await browser.newPage({ viewport: { width: W, height: H } });
  await agent.setContent(PAGE);
  const cdp: CDPSession = await agent.context().newCDPSession(agent);
  const still = async () => (await agent.screenshot({ type: 'jpeg', quality: 82 })).toString('base64');

  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 700, y: 400 });
  const d = await fakeDaemon(page, [OTTO], { projects: twoProjects, threads: { otto: thread },
    daemon: { version: '0.92.0', install: 'npm', systemd: true, browserLive: true, browserHand: true }, browsers: { otto: { live: live(), frame: await still() } } });

  // The daemon's side of the hand: who holds it, the input played on the agent's page, a frame after it (with the page's CSS size).
  let seen = 0, held = false, dirty = false, busy = false, replied = false;
  const frame = async () => d.push({ type: 'browser.frame', id: 'otto', data: await still(), at: new Date().toISOString(), width: W, height: H, live: true });
  const pump = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      for (; seen < d.received.length; seen++) {
        const m = d.received[seen] as ClientMessage;
        if (m.type === 'browser.take') { held = true; d.push({ type: 'browser.hand', id: 'otto', holder: 'you' }); dirty = true; }
        if (m.type === 'browser.give') { held = false; d.push({ type: 'browser.hand', id: 'otto', holder: 'none', ended: 'given' }); }
        if (m.type === 'session.reply') replied = true;
        if (m.type === 'browser.input' && held) {
          const { kind, ...params } = m.input as { kind: string } & Record<string, unknown>;
          if (kind === 'mouse') await cdp.send('Input.dispatchMouseEvent', params as never);
          if (kind === 'key') await cdp.send('Input.dispatchKeyEvent', params as never);
          if (kind === 'text') await cdp.send('Input.insertText', params as never);
          dirty = true;
        }
      }
      if (dirty) { dirty = false; await frame(); }
    } finally { busy = false; }
  }, 60);

  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  // The screen people know: Otto's session, its thread (the Atelier, open at start, closed; the sidebar hidden for room).
  const atelier = page.locator('.ide-dockview .dv-tab').filter({ hasText: 'Atelier' });
  await page.getByRole('tree').getByRole('button', { name: /^Otto/ }).first().dblclick();
  await atelier.hover();
  await atelier.locator('.dv-default-tab-action').click();
  await expect(page.locator('.session-page').first()).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Control+b');
  const pill = page.locator('.ide-pane:visible .ide-bar-browser');
  await pill.click();
  await expect(page.locator('.browser-screen.live img')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);

  const pane = page.locator('aside.side-pane');
  const reply = page.locator('.session-thread').getByText('L’intranet demande une connexion', { exact: false });
  const box = async () => (await pane.boundingBox())!;
  const threadAt = async () => { const r = (await reply.boundingBox())!; return { x: r.x - 20, y: r.y - 140, width: 860, height: 520 }; };
  const rest = await restPoint(page, await threadAt());
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  await page.waitForTimeout(600);
  const shot = await shoot(page, 'browser-take-control', await threadAt(), { crf: 23 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  /** A point of the agent's page (an element's centre) where Desktop draws it, letterbox included. */
  const onScreen = async (sel: string) => {
    const r = (await agent.locator(sel).boundingBox())!;
    const img = (await page.locator('.browser-screen.hand img').boundingBox())!;
    const k = Math.min(img.width / W, img.height / H), ox = img.x + (img.width - W * k) / 2, oy = img.y + (img.height - H * k) / 2;
    return { x: ox + (r.x + r.width / 2) * k, y: oy + (r.y + r.height / 2) * k };
  };
  const clickAt = async (pt: { x: number; y: number }, ms = 800) => { await p.to(pt.x, pt.y, ms); await pause(200); await page.mouse.down(); await pause(90); await page.mouse.up(); };

  // 1. Otto asks for a sign-in, in its thread.
  await shot.caption('Otto vous demande de vous connecter');
  await pause(2800);

  // 2. The Navigateur tab: « Prendre la main », then the badge and the band.
  await shot.caption('Prenez la main dans son navigateur');
  const b0 = await box();
  await shot.look({ x: b0.x, y: b0.y, width: b0.width, height: 420 }, 900);
  await p.click(pane.getByRole('button', { name: 'Prendre la main' }), 900);
  await expect(page.locator('.browser-screen.hand img')).toBeVisible();
  await page.waitForTimeout(500);
  const b1 = await box();
  await shot.look({ x: b1.x, y: b1.y, width: b1.width, height: 420 }, 700);
  await pause(2200);

  // 3. The sign-in typed in the agent's page.
  await shot.caption('Tapez vous-même : vos clics et votre frappe vont à sa page');
  const form = page.locator('.browser-screen.hand');
  const fb = (await form.boundingBox())!;
  await shot.look({ x: fb.x, y: fb.y + fb.height / 2 - 260, width: fb.width, height: 520 }, 900);
  await clickAt(await onScreen('#u'));
  await pause(300);
  await page.keyboard.type('sam.exemple', { delay: 110 });
  await pause(300);
  await clickAt(await onScreen('#p'), 600);
  await pause(300);
  await page.keyboard.type('motdepasse', { delay: 90 });
  await pause(400);
  await clickAt(await onScreen('button'), 700);
  await expect.poll(() => agent.evaluate(() => (window as unknown as { signedIn?: boolean }).signedIn === true)).toBe(true);
  // The page's new address comes with its image, as the daemon sends them: Desktop shows a page's frames only.
  d.browser(live({ url: `${SITE}/rapports`, title: 'Tableau de bord' }), await still());
  await pause(1800);

  // 4. The hand given back, and Otto told.
  await shot.caption('Rendez la main et prévenez Otto');
  await shot.look({ x: b1.x, y: b1.y, width: b1.width, height: 420 }, 800);
  await p.click(pane.getByRole('button', { name: 'Rendre la main' }), 800);
  await expect(page.getByText('Main rendue. Prévenir Otto ?')).toBeVisible();
  await page.waitForTimeout(400);
  const tell = (await page.locator('.browser-tell').boundingBox())!;
  const b2 = await box();
  await shot.look({ x: b2.x, y: tell.y + tell.height - 520, width: b2.width, height: 520 }, 900);
  // The box sits at the frame's foot: the caption goes to its top.
  await shot.caption('Rendez la main et prévenez Otto', { top: true });
  await pause(1600);
  await p.click(pane.getByRole('button', { name: 'Envoyer' }), 800);
  await expect.poll(() => replied).toBe(true);

  // 5. Otto goes on, signed in: the message in the thread, its next click on the live page.
  await shot.caption('Otto continue, connecté');
  d.item('otto', { kind: 'prompt', id: 'p2', at: new Date().toISOString(), turn: 2, text: 'C’est fait, je suis connecté.' } as ThreadItem);
  await pause(700);
  const sent = page.locator('.session-thread').getByText('C’est fait, je suis connecté.');
  const s = (await sent.boundingBox())!;
  await Promise.all([shot.look({ x: s.x + s.width - 520, y: s.y - 200, width: 860, height: 520 }, 900), p.to(s.x + s.width - 300, s.y + 220, 900)]);
  d.item('otto', tool('c1', 0, 'browser_click', 'Rapport de novembre', { element: 'Rapport de novembre', ref: 'e7' }));
  await agent.evaluate(() => { const n = document.getElementById('nov'); if (n) n.style.textDecoration = 'underline'; });
  await frame();
  shot.poster();
  await pause(3200);
  await shot.stop();
  clearInterval(pump);
  await agent.close();
});
