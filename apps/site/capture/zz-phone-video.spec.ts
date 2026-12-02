// TEMPORARY: the phone app for the marketing site: phone.mp4 (its frames and frames.txt, which run-phone.sh assembles) and the
// stills phone-poster.png (the video's poster, an open session), phone-a-toi.png, phone-sessions.png, phone-forge.png and phone-rig-detail.png, 1170×2532.
// Master copy in apps/site/capture; run-phone.sh copies it into apps/mobile/e2e with zz-rec.ts, runs it and removes them.
// The phone since #40: Sessions is home under three tabs (Sessions, MR/PR, Rigs), no « À toi » and no chat with Ledge; a session's
// request is answered from its thread, OpenRig's requests head the Rigs tab. ZZ_LANG=en: the app and every fixture text in English.
import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import type { HumanAsk, PhoneClientMessage, PhoneHarnessUsage, PhoneProject, PhoneServerMessage, PhoneSession, ThreadItem } from '@ledge/protocol';
import { copyFor } from '../src/copy';
import { forgeState, mr, pr } from '../test/model/forge-fixtures';
import { goal, kernelGraph, ledgeGraph, openrig, routing } from '../test/model/openrig-fixtures';
import { createDeviceCheck } from '../test/fakePc';
import { startHarness, type Harness } from './harness';
import { EN, L, LEDGE_VERSION, VIDEO } from './zz-rec';

const copy = copyFor(EN ? 'en' : 'fr');
const FRAMES = `${VIDEO}phone-frames`;

const { defaultBrowserType: _p, ...iPhone13 } = devices['iPhone 13'];
test.skip(({ browserName }) => browserName !== 'chromium', 'chromium only');

const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const monday = () => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0, 0, 0); return d.toISOString(); };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** A time as OpenRig's queue and snapshots write it (`YYYY-MM-DD HH:MM:SS`), so the rig's rows read as of today. */
const sql = (min: number) => at(min).slice(0, 19).replace('T', ' ');

const projects: PhoneProject[] = [{ id: 'ledge', name: 'Ledge', color: 'blue' }, { id: 'website', name: 'Website', color: 'green' }];
const s = (id: string, name: string, extra: Partial<PhoneSession>): PhoneSession => ({
  id, name, tool: 'claude', project: 'ledge', projectId: 'ledge', repo: 'ledge', title: `${name} · ledge`, state: 'working', helpers: [],
  startedAt: at(-95), lastActivityAt: at(-1), unread: false, model: 'claude-opus-5-5', effort: 'high',
  context: { used: 74_000, window: 200_000, at: at(0) }, ...extra
} as PhoneSession);
const web = { project: 'website', projectId: 'website', repo: 'website' };
const OPTIONS = L(['L’ancien, raccourci', 'Le nouveau, avec la capture', 'Les deux, en test A/B'], ['The old one, shortened', 'The new one, with the screenshot', 'Both, as an A/B test']);

const sessions = (): PhoneSession[] => [
  s('otto', 'Otto', { state: 'waiting_permission', topic: L('Préparer la 0.71', 'Prepare 0.71'), branch: 'release/0.71.0', unread: true, lastActivityAt: at(-2),
    pending: { key: 'h1', kind: 'permission', tool: 'Bash', text: 'git push origin main', source: 'hook', risk: 'high', riskReason: 'pushes' } }),
  s('nova', 'Nova', { state: 'waiting_permission', topic: L('Reconnexion SSH', 'SSH reconnect'), branch: 'fix/ssh-reconnect', unread: true, lastActivityAt: at(-4), context: { used: 121_000, window: 200_000, at: at(0) },
    pending: { key: 'p1', kind: 'permission', tool: 'Bash', text: 'pnpm --filter @ledge/desktop test', source: 'hook', risk: 'low', riskReason: 'read_only_command' } }),
  s('luna', 'Luna', { ...web, title: 'Luna · website', state: 'waiting_input', topic: L('Page d’accueil', 'Homepage'), branch: 'feat/homepage', unread: true, lastActivityAt: at(-6), model: 'fable',
    pending: { key: 'q1', kind: 'question', text: L('Quel bandeau garder sur la page d’accueil ?', 'Which banner should the homepage keep?'), source: 'hook', risk: 'low', riskReason: 'question', options: OPTIONS } }),
  s('bix', 'Bix', { state: 'working', topic: L('Pagination de /invoices', 'Paginate /invoices'), branch: 'feat/invoices-pagination', lastActivityAt: at(0), context: { used: 92_000, window: 200_000, at: at(0) },
    doing: { tool: 'Bash', label: 'pnpm --filter api test', since: at(-1) } }),
  s('mira', 'Mira', { ...web, title: 'Mira · website', tool: 'codex', state: 'working', topic: L('Mise en page mobile', 'Mobile layout'), branch: 'fix/mobile-layout', model: undefined, effort: undefined, context: undefined, lastActivityAt: at(0),
    doing: { tool: 'Edit', label: 'src/components/Hero.astro', since: at(0) } }),
  s('pim', 'Pim', { state: 'idle', topic: L('Documenter le protocole', 'Document the protocol'), branch: 'docs/protocol', lastActivityAt: at(-18), context: { used: 31_000, window: 200_000, at: at(0) } }),
  s('rio', 'Rio', { ...web, title: 'Rio · website', state: 'idle', topic: L('Accessibilité', 'Accessibility'), branch: 'feat/accessibility', lastActivityAt: at(-42), model: 'fable' })
];

const threads = (): Record<string, ThreadItem[]> => ({
  bix: [
    { kind: 'prompt', id: 'b1', at: at(-26), turn: 1, text: L('Ajoute une pagination par curseur à GET /invoices, 50 par page.', 'Add cursor pagination to GET /invoices, 50 per page.') },
    { kind: 'tool', id: 'b2', at: at(-25), turn: 1, tool: 'Read', label: 'src/routes/invoices.ts', status: 'success', durationMs: 300, files: [] },
    { kind: 'tool', id: 'b3', at: at(-22), turn: 1, tool: 'Edit', label: 'src/routes/invoices.ts', status: 'success', durationMs: 900, files: [{ path: 'src/routes/invoices.ts', change: 'edit' }] },
    { kind: 'reply', id: 'b4', at: at(-19), turn: 1, text: L('La route prend maintenant `cursor` et `limit` et renvoie `nextCursor`.\n\n- 50 lignes par page, 200 au plus\n- le curseur est l’id de la dernière facture\n\nIl reste les tests à écrire.', 'The route now takes `cursor` and `limit` and returns `nextCursor`.\n\n- 50 rows per page, 200 at most\n- the cursor is the last invoice id\n\nThe tests are still to write.') },
    { kind: 'prompt', id: 'b5', at: at(-12), turn: 2, text: L('Écris les tests, puis vérifie les types.', 'Write the tests, then check the types.') },
    { kind: 'tool', id: 'b6', at: at(-9), turn: 2, tool: 'Write', label: 'test/invoices.pagination.test.ts', status: 'success', durationMs: 600, files: [{ path: 'test/invoices.pagination.test.ts', change: 'add' }] },
    { kind: 'tool', id: 'b7', at: at(-1), turn: 2, tool: 'Bash', label: 'pnpm --filter api test', status: 'running', files: [] }
  ],
  luna: [
    { kind: 'prompt', id: 'l1', at: at(-20), turn: 1, text: L('Refais le bandeau de la page d’accueil avec la nouvelle capture.', 'Redo the homepage banner with the new screenshot.') },
    { kind: 'tool', id: 'l2', at: at(-18), turn: 1, tool: 'Edit', label: 'src/components/Hero.astro', status: 'success', durationMs: 800, files: [{ path: 'src/components/Hero.astro', change: 'edit' }] },
    { kind: 'message', id: 'l3', at: at(-7), turn: 1, text: L('Les deux bandeaux sont prêts : l’ancien raccourci, et le nouveau avec la capture.', 'Both banners are ready: the old one shortened, and the new one with the screenshot.') }
  ],
  nova: [
    { kind: 'prompt', id: 'n1', at: at(-30), turn: 1, text: L('La reconnexion SSH boucle quand la machine revient. Trouve pourquoi.', 'The SSH reconnect loops when the machine comes back. Find out why.') },
    { kind: 'tool', id: 'n2', at: at(-28), turn: 1, tool: 'Edit', label: 'src/fleet/reconnect.ts', status: 'success', durationMs: 400, files: [{ path: 'src/fleet/reconnect.ts', change: 'edit' }] },
    { kind: 'message', id: 'n3', at: at(-5), turn: 1, text: L('Le délai double à chaque essai, plafonné à 30 s. Je lance les tests.', 'The delay doubles on each try, capped at 30 s. Running the tests.') }
  ]
});

const usage: PhoneHarnessUsage[] = [{
  harness: 'claude', status: 'ok', readAt: at(-1),
  windows: [{ kind: 'five_hour', pct: 64, resetsAt: at(60) }, { kind: 'seven_day', pct: 58, resetsAt: monday() }, { kind: 'model', model: 'Opus', pct: 41, resetsAt: monday() }, { kind: 'model', model: 'Fable', pct: 20, resetsAt: monday() }]
}];

/** OpenRig's request to the person, at the top of the Rigs tab. */
const ASKS = (): HumanAsk[] => [{
  id: 'qitem-312', kind: 'decision', alert: false, priority: 'urgent', from: { seat: 'pilot-lead@ledge-dev', rig: 'ledge-dev', role: null },
  summary: L('Fusionner #312 maintenant ?', 'Merge #312 now?'), body: L('review-qa a accepté la reconnexion SSH ; la CI est verte.', 'review-qa accepted the SSH reconnect; CI is green.'), bodyTruncated: false,
  detail: null, evidenceRef: null, createdAt: at(-8), updatedAt: at(-8),
  questions: [{ id: 'q', question: L('Fusionner #312 maintenant ?', 'Merge #312 now?'), options: [{ id: 'merge', label: L('Fusionner', 'Merge'), recommended: true }, { id: 'wait', label: L('Attendre', 'Wait'), recommended: false }], answer: null }]
}];

const rigState = () => ({
  state: openrig(), graphs: { 'ledge-dev': ledgeGraph(), kernel: kernelGraph() },
  queues: { 'ledge-dev': { rows: [
    { id: 'qitem-20261111084549-0e470a9b31291e54', state: 'in-progress', summary: L('Pagination de /invoices', 'Paginate /invoices'), from: 'pilot-lead@ledge-dev', to: 'dev-front@ledge-dev', createdAt: sql(-95), claimedAt: sql(-94), updatedAt: sql(-40), at: at(0) },
    { id: 'qitem-20261111104745-a24c6c604ba41ec6', state: 'pending', summary: L('Relire la maquette du bandeau', 'Review the banner mockup'), from: 'dev-front@ledge-dev', to: 'design-ux@ledge-dev', createdAt: sql(-12), updatedAt: sql(-12), at: at(0) }
  ], closed: [] } },
  permissions: { 'ledge-dev': openrig().rigs[1]!.nodes.map(n => ({ logicalId: n.logicalId, session: n.session, policySource: 'member_policy', policy: 'builtin:auto' })) },
  snapshots: { 'ledge-dev': [{ id: '01JC0000000000000000000001', kind: 'manual', status: 'complete', createdAt: sql(-30) }] },
  routing: routing().entries, goals: [goal()]
});

async function world(): Promise<Harness> {
  const h = await startHarness();
  const d = h.daemon;
  d.device = createDeviceCheck(h.url);
  Object.assign(d, { sessions: sessions(), projects, terminal: true, sessionClose: true, usage, threads: threads(), asks: ASKS(), taskAnswer: true });
  const open = pr({ sessions: ['otto'], title: L('Lot 9 : fenêtres détachées', 'Batch 9: detached windows'), updatedAt: at(-12) });
  const review = pr({ id: 'github.com/acme/ledge#229', number: 229, ref: '#229', url: 'https://github.com/acme/ledge/pull/229', title: L('Reconnexion SSH après une coupure Wi-Fi', 'SSH reconnect after a Wi-Fi drop'), branch: 'fix/ssh-reconnect', pipeline: 'run', approvals: { given: 0, required: 1 }, mergeable: false, openThreads: 2, sessions: ['nova'], updatedAt: at(-30) });
  const failed = mr({ sessions: ['luna'], title: L('Page d’accueil : nouveau bandeau', 'Homepage: new banner'), branch: 'feat/homepage', repo: 'team/website', id: 'gitlab.acme.dev/team/website#41', url: 'https://gitlab.acme.dev/team/website/-/merge_requests/41', updatedAt: at(-50) });
  const merged = pr({ id: 'github.com/acme/ledge#222', number: 222, ref: '#222', title: L('Terminal du siège : capture et copie', 'Seat terminal: capture and copy'), state: 'merged', branch: 'feat/seat-term', url: 'https://github.com/acme/ledge/pull/222', sessions: [] });
  d.forge = { state: forgeState({ prs: [failed, open, review, merged], followed: [{ session: 'otto', forge: 'github', host: 'github.com', repo: 'acme/ledge' }, { session: 'luna', forge: 'gitlab', host: 'gitlab.acme.dev', repo: 'team/website' }] }), details: {}, logs: {} };
  d.openrig = rigState() as never;

  // The harness's PC does not answer OpenRig's asks: the story plays the daemon. An answer carries the device's check, so its
  // challenge is issued here (bound to a live session: the fake gateway checks nothing more for this story).
  const device = d.device!;
  const prepare = device.prepare.bind(device);
  device.prepare = (m, live) => {
    if (m.purpose !== 'rig') return prepare(m, live);
    const r = prepare({ ...m, purpose: 'terminal', id: 'bix' }, true);
    return typeof r === 'string' ? r : { ...r, purpose: 'rig' } as PhoneServerMessage;
  };
  const raw = h.pc.send.bind(h.pc);
  // The PC announces the release this capture films, and the features a current daemon has.
  h.pc.send = async (m: PhoneServerMessage) => {
    if (m.type === 'snapshot') return raw({ ...m, daemon: { ...m.daemon, version: LEDGE_VERSION, launch: true, models: true, projectFolders: true }, ...(m.device ? { device: { ...m.device, recover: true as const } } : {}) });
    return raw(m);
  };
  // What the harness's daemon leaves to the story: a question answered with one of its options takes the session back to work.
  const back = (id: string): PhoneSession | undefined => {
    const was = d.sessions.find(x => x.id === id);
    if (!was) return undefined;
    const { pending: _answered, ...rest } = was;
    const after: PhoneSession = { ...rest, state: 'working', unread: false, lastActivityAt: new Date().toISOString() };
    d.sessions = d.sessions.map(x => (x.id === id ? after : x));
    return after;
  };
  let seen = 0;
  const timer = setInterval(() => {
    while (seen < h.pc.received.length) {
      const m = JSON.parse(h.pc.received[seen++]!) as PhoneClientMessage;
      if (m.type === 'openrig.answer') {
        void (async () => {
          await sleep(450);
          await raw({ type: 'openrig.answered', op: m.op, qitemId: m.qitemId, ok: true, outcome: 'answered' });
          await raw({ type: 'operation.result', op: m.op, status: 'applied' });
          await sleep(900);
          d.asks = [];
          await raw({ type: 'openrig.asks', channel: { state: 'ready', person: null, slack: false }, asks: [] });
        })().catch(() => {});
        continue;
      }
      if (m.type === 'session.reply') {
        const after = back(m.id);
        if (!after) continue;
        void (async () => {
          await sleep(350);
          await raw({ type: 'operation.result', op: m.op, status: 'applied' });
          await raw({ type: 'session.updated', session: after });
          // The answer lands in the thread as the session's next prompt (an option's number, written as its label).
          await raw({ type: 'session.thread.item', id: m.id, item: { kind: 'prompt', id: `answer-${m.op}`, at: new Date().toISOString(), turn: 2, text: /^\d+$/.test(m.text) ? OPTIONS[Number(m.text) - 1] ?? m.text : m.text } });
        })().catch(() => {});
      }
      // An allowed command starts running in the thread.
      if (m.type === 'session.decide' && m.decision !== 'deny') {
        const command = d.sessions.find(x => x.id === m.id)?.pending?.text ?? m.expect?.text;
        void (async () => {
          await sleep(700);
          if (command) await raw({ type: 'session.thread.item', id: m.id, item: { kind: 'tool', id: `run-${m.op}`, at: new Date().toISOString(), turn: 1, tool: 'Bash', label: command, status: 'running', files: [] } });
        })().catch(() => {});
      }
    }
  }, 20);
  const close = h.close.bind(h);
  h.close = async () => { clearInterval(timer); await close(); };
  return h;
}

/** Pairs the phone with the fake PC (a passkey stands for Face ID) and lands on Sessions. */
async function paired(page: Page, h: Harness) {
  await page.addInitScript(l => { try { localStorage.setItem('ledge.theme', 'dark'); localStorage.setItem('mobile.lang', l); } catch { /* ignore */ } }, EN ? 'en' : 'fr');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
  await page.goto(h.url, { waitUntil: 'domcontentloaded' });
  await page.getByRole('link', { name: copy.login.github }).click();
  await page.getByRole('button', { name: copy.recover.code }).click();
  await h.pc.code();
  await page.getByRole('button', { name: copy.compare.same }).click();
  h.pc.ok();
  await page.getByRole('button', { name: copy.enroll.go }).click();
  await expect(page.getByText(copy.enroll.done)).toBeVisible();
  await page.getByRole('link', { name: copy.compare.seePending }).click();
  await expect(page.locator('[data-route]')).toHaveAttribute('data-route', 'sessions');
  await expect(page.getByRole('link', { name: /Bix/ }).first()).toBeVisible();
  await page.evaluate(() => Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))]));
  return cdp;
}

/** The finger: a translucent dot that glides to each tap and ripples there. */
async function finger(page: Page) {
  await page.evaluate(() => {
    // Styles through the CSSOM: the app's CSP refuses an injected <style>.
    const dot = document.createElement('div');
    dot.id = 'zz-finger';
    Object.assign(dot.style, { position: 'fixed', left: '0', top: '0', width: '34px', height: '34px', margin: '-17px 0 0 -17px', borderRadius: '50%', zIndex: '2147483647', pointerEvents: 'none',
      background: 'rgba(255,255,255,.42)', border: '1.5px solid rgba(255,255,255,.75)', boxShadow: '0 2px 10px rgba(0,0,0,.45)', opacity: '0',
      transform: 'translate(195px, 760px)', transitionProperty: 'transform, opacity, background-color', transitionTimingFunction: 'cubic-bezier(.4,0,.2,1)', transitionDuration: '500ms, 300ms, 120ms' });
    document.body.append(dot);
    const w = window as unknown as { zz: { at: [number, number]; move(x: number, y: number, ms?: number): void; ripple(): void; show(on: boolean): void; down(on: boolean): void } };
    w.zz = {
      at: [195, 760],
      move(x, y, ms = 500) { w.zz.at = [x, y]; dot.style.transitionDuration = `${ms}ms, 300ms, 120ms`; dot.style.transform = `translate(${x}px, ${y}px)`; },
      ripple() {
        const r = document.createElement('div');
        Object.assign(r.style, { position: 'fixed', left: `${w.zz.at[0]}px`, top: `${w.zz.at[1]}px`, width: '34px', height: '34px', margin: '-17px 0 0 -17px', borderRadius: '50%', zIndex: '2147483646', pointerEvents: 'none', border: '2px solid rgba(255,255,255,.85)' });
        document.body.append(r);
        r.animate([{ transform: 'scale(.7)', opacity: 0.9 }, { transform: 'scale(2.4)', opacity: 0 }], { duration: 500, easing: 'ease-out', fill: 'forwards' });
        setTimeout(() => r.remove(), 600);
      },
      show(on) { dot.style.opacity = on ? '1' : '0'; },
      down(on) { dot.style.backgroundColor = on ? 'rgba(255,255,255,.66)' : 'rgba(255,255,255,.42)'; }
    };
  });
}
type ZZ = { zz: { move(x: number, y: number, ms?: number): void; ripple(): void; show(on: boolean): void; down(on: boolean): void } };
const zz = (page: Page, fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => { ((window as unknown as ZZ).zz as unknown as Record<string, (...x: unknown[]) => void>)[f as string]!(...(a as unknown[])); }, [fn, args] as const);

async function tap(page: Page, target: Locator, after = 900) {
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  const b = (await target.boundingBox())!;
  const x = Math.round(b.x + b.width / 2), y = Math.round(b.y + b.height / 2);
  await zz(page, 'show', true);
  await zz(page, 'move', x, y);
  await page.waitForTimeout(560);
  await zz(page, 'down', true);
  await zz(page, 'ripple');
  await page.waitForTimeout(90);
  await target.click();
  await zz(page, 'down', false);
  await page.waitForTimeout(after);
}

const GPU = ['--disable-gpu', '--disable-gpu-compositing', '--disable-software-rasterizer'];
const base = { ...iPhone13, locale: EN ? 'en-GB' : 'fr-FR', timezoneId: 'Europe/Paris', colorScheme: 'dark' as const, viewport: { width: 390, height: 844 } };
const only = process.env.ONLY ?? '';
test.use({ launchOptions: { args: ['--force-device-scale-factor=2', ...GPU] } });

test.describe('stills', () => {
  test.use({ ...base, deviceScaleFactor: 3, reducedMotion: 'reduce' });
  test('stills', async ({ page }) => {
    test.skip(only !== '' && only !== 'stills');
    test.setTimeout(180_000);
    mkdirSync(VIDEO, { recursive: true });
    const h = await world();
    try {
      h.daemon.usage = [{ ...usage[0]!, windows: usage[0]!.windows.map(w => (w.kind === 'five_hour' ? { ...w, pct: 84 } : w)) }];
      await paired(page, h);
      const go = async (hash: string) => { await page.evaluate(x => { location.hash = x; }, hash); };
      const snap = async (name: string) => { await page.evaluate(() => Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))])); await page.waitForTimeout(500); await page.screenshot({ path: `${VIDEO}${name}.png` }); };
      // phone-a-toi.png: the Sessions home with three requests waiting (the name is the old « À toi » poster's, kept because
      // the approved mockup's assets.json maps it).
      await page.evaluate(() => window.scrollTo(0, 0));
      await snap('phone-a-toi');
      // The video's poster: an open session, Luna's thread with its question, so it differs from phone-sessions.png.
      await page.getByRole('link', { name: /Luna/ }).first().click();
      await expect(page.getByRole('button', { name: OPTIONS[1]!, exact: true })).toBeVisible();
      await snap('phone-poster');
      await go('#/sessions');
      await expect(page.getByRole('link', { name: /Bix/ }).first()).toBeVisible();
      await snap('phone-sessions');
      await go('#/prs');
      await expect(page.locator('[data-pr]')).toHaveCount(3);
      await snap('phone-forge');
      await go('#/rigs/ledge-dev');
      await expect(page.getByRole('button', { name: copy.rigs.seatLabel('dev-front', copy.rigs.seatState.work) })).toBeVisible();
      await snap('phone-rig-detail');
    } finally { await h.close(); }
  });
});

test.describe('video', () => {
  test.use({ ...base, deviceScaleFactor: 2 });
  test('video', async ({ page }) => {
    test.skip(only !== '' && only !== 'video');
    test.setTimeout(180_000);
    rmSync(FRAMES, { recursive: true, force: true });
    mkdirSync(FRAMES, { recursive: true });
    const h = await world();
    try {
      const cdp = await paired(page, h);
      await finger(page);
      await page.waitForTimeout(800);

      // Record: every frame the compositor makes, with its time.
      const frames: { file: string; ts: number }[] = [];
      cdp.on('Page.screencastFrame', (f) => {
        const file = `f${String(frames.length).padStart(5, '0')}.jpg`;
        writeFileSync(`${FRAMES}/${file}`, Buffer.from(f.data, 'base64'));
        frames.push({ file, ts: f.metadata.timestamp ?? Date.now() / 1000 });
        void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
      });
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: 780, maxHeight: 1688, everyNthFrame: 1 });
      const nav = page.getByRole('navigation', { name: copy.nav.label });
      await page.waitForTimeout(900);
      // 1 · Luna's question, answered from its thread.
      await tap(page, page.getByRole('link', { name: /Luna/ }).first(), 900);
      await tap(page, page.getByRole('button', { name: OPTIONS[1]!, exact: true }), 1200);
      await tap(page, page.getByRole('link', { name: copy.nav.backTo.sessions! }), 700);
      // 2 · Nova's ordinary command, allowed.
      await tap(page, page.getByRole('link', { name: /Nova/ }).first(), 900);
      await tap(page, page.getByRole('button', { name: copy.cards.allow, exact: true }), 1200);
      await tap(page, page.getByRole('link', { name: copy.nav.backTo.sessions! }), 700);
      // 3 · Bix at work: its thread.
      await tap(page, page.getByRole('link', { name: /Bix/ }).first(), 1400);
      await tap(page, page.getByRole('link', { name: copy.nav.backTo.sessions! }), 600);
      // 4 · The Rigs tab: the pilot's urgent question, answered on the spot.
      await tap(page, nav.getByRole('link', { name: new RegExp(`^${copy.nav.rigs}`) }), 1100);
      const block = page.getByRole('region', { name: copy.rigs.requests });
      await tap(page, block.getByRole('button', { name: L('Fusionner', 'Merge') }).first(), 1400);
      // 5 · Back to Sessions, calmer.
      await tap(page, nav.getByRole('link', { name: new RegExp(`^${copy.nav.sessions}`) }), 500);
      await zz(page, 'show', false);
      await page.waitForTimeout(1100);

      await cdp.send('Page.stopScreencast');
      await page.waitForTimeout(200);
      const end = frames.at(-1)!.ts + 0.1;
      const list = frames.map((f, i) => `file '${FRAMES}/${f.file}'\nduration ${Math.max(0.001, (frames[i + 1]?.ts ?? end) - f.ts).toFixed(4)}`).join('\n') + `\nfile '${FRAMES}/${frames.at(-1)!.file}'\n`;
      writeFileSync(`${VIDEO}phone-frames.txt`, list);
      console.log(`frames: ${frames.length}, seconds: ${(end - frames[0]!.ts).toFixed(2)}`);
    } finally { await h.close(); }
  });
});
