// Issue #126: where Desktop spends its time, in Chromium on the production build, with a realistic fleet: 30 sessions on
// 3 machines (10 each), 10 agents at work, a 2,000-item thread, terminals streaming. The daemon is the e2e fake; the load
// follows the real daemon's cadence (a `session.preview` and a `session.updated` per working agent per second).
// Each scene writes its numbers to PERF_OUT/<scene>.json. PERF_COUNT=1 counts React's rendered components (slower: run apart
// from the timings). PERF_CPU=<n> slows the CPU n times (CDP), as a weaker laptop.
import { mkdirSync, writeFileSync } from 'node:fs';
import { test, expect, type CDPSession, type Page } from '@playwright/test';
import type { Machines, Projects, Session, ThreadItem } from '@ledge/protocol';
import { fakeDaemon, fakeRemote, session } from '../e2e/daemon';
import { probe, type Probe } from './probe';

const OUT = process.env.PERF_OUT ?? '/tmp/ledge-perf';
const COUNT = process.env.PERF_COUNT === '1';
const CPU = Number(process.env.PERF_CPU ?? 1);
const ARCHIVED = Number(process.env.PERF_ARCHIVED ?? 60);
/** The open thread's length: the daemon sends at most 400 items (history.ts MAX_ITEMS); 2,000 is the issue's stress case. */
const THREAD = Number(process.env.PERF_THREAD ?? 2000);
/** Items that arrive live after the thread opened, as in a session followed all day: the daemon sends 400, Desktop keeps adding. */
const GROW = Number(process.env.PERF_GROW ?? 0);
/** Mascots still: Desktop's own setting and the system's reduced motion, to price the animations. */
const REDUCED = process.env.PERF_REDUCED === '1';
/** An experiment's stylesheet, injected into the test browser only (never the product): PERF_CSS=nofilter|paused. */
const CSS: Record<string, string> = {
  nofilter: '.bot, .bot * { filter: none !important; }',
  paused: '.bot, .bot * { animation-play-state: paused !important; transition: none !important; }'
};
const EXPERIMENT = process.env.PERF_CSS ?? '';
const TAG = `${COUNT ? 'count' : 'time'}-cpu${CPU}${REDUCED ? '-still' : ''}${EXPERIMENT ? `-${EXPERIMENT}` : ''}${process.env.PERF_ZOOM ? `-zoom${process.env.PERF_ZOOM}` : ''}`;
mkdirSync(OUT, { recursive: true });

// --- The fleet -------------------------------------------------------------------------------------------------------------
const STREAM = { version: '0.80.0', install: 'npm' as const, systemd: true, terminalStream: true };
const MACHINES: Machines = [{ id: 'local', label: 'Local' }, { id: 'vm', label: 'VM', ssh: 'vm' }, { id: 'nas', label: 'NAS', ssh: 'nas' }];
const PROJECTS: Projects = {
  projects: [
    { id: 'ledge', name: 'Ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge' }, { machine: 'vm', path: '/w/ledge' }] },
    { id: 'website', name: 'Website', color: 'green', description: '', repos: [{ machine: 'local', path: '/w/website' }, { machine: 'nas', path: '/w/website' }] },
    { id: 'relay', name: 'Relay', color: 'amber', description: '', repos: [{ machine: 'vm', path: '/w/relay' }, { machine: 'nas', path: '/w/relay' }] }
  ],
  rules: []
};
const NAMES = ['Rex', 'Mila', 'Ivo', 'Otto', 'Nova', 'Pim', 'Bix', 'Luna', 'Milo', 'Echo', 'Rio', 'Kai', 'Zoe', 'Ada', 'Lou', 'Max', 'Eva', 'Tom', 'Ana', 'Leo', 'Ines', 'Hugo', 'Lea', 'Noah', 'Jade', 'Paul', 'Rose', 'Emma', 'Sam', 'Yuna'];
const CWDS: Record<string, string[]> = { local: ['/w/ledge', '/w/website'], vm: ['/w/ledge', '/w/relay'], nas: ['/w/website', '/w/relay'] };
const STATES: Session['state'][] = ['working', 'idle', 'idle', 'working', 'waiting_permission', 'idle', 'working', 'idle', 'idle', 'waiting_input'];
/** A last reply of ~4 KB: every `session.updated` carries the whole session, this included (daemon store.onChange). */
const REPLY = Array.from({ length: 40 }, (_, i) => `- Point ${i}: the relay keeps a lost push and sends it again after a minute.`).join('\n') + '\n\n```ts\nexport const RETRY_MS = 60_000;\n```';
/** Archived sessions the snapshot also carries (the daemon keeps up to 200). */
const archived = (n: number): Session[] => Array.from({ length: n }, (_, i) => session(`old${i}`, { name: `Old${i}`, cwd: '/w/ledge', project: 'ledge', state: 'exited', archivedAt: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(), exitedAt: new Date(Date.now() - (i + 2) * 3_600_000).toISOString(), lastReply: { text: REPLY, at: new Date().toISOString() } }));
function fleetOf(machine: string, k: number): Session[] {
  return Array.from({ length: 10 }, (_, i) => {
    const cwd = CWDS[machine]![i % 2]!;
    return session(`${machine}${i}`, {
      name: NAMES[k * 10 + i]!, cwd, project: cwd.split('/').pop()!, title: `${NAMES[k * 10 + i]} · ${cwd}`, tmuxSession: `ledge-${machine}${i}`,
      state: STATES[i]!, branch: `feat/topic-${machine}-${i}`, topic: `Topic ${i} on ${machine}: refactor the relay push queue`,
      lastReply: { text: REPLY, at: new Date().toISOString() },
      ...(STATES[i] === 'waiting_permission' ? { pending: { kind: 'permission' as const, text: 'pnpm test -- push', tool: 'Bash', source: 'hook' as const } } : {})
    });
  });
}
const local = fleetOf('local', 0), vm = fleetOf('vm', 1), nas = fleetOf('nas', 2);
const working = (list: Session[]) => list.filter(s => s.state === 'working');

/** A long session: 2,000 items over ~110 turns, each a prompt, tools (reads, greps, edits with diffs, commands), messages,
 *  a permission and a markdown reply with a code block. */
function longThread(n = 2000): ThreadItem[] {
  const items: ThreadItem[] = [];
  const base = Date.now() - n * 5000;
  const at = (i: number) => new Date(base + i * 5000).toISOString();
  let turn = 0;
  for (let i = 0; items.length < n; i++) {
    const k = i % 18;
    if (k === 0) turn++;
    const id = `x${i}`;
    const t = at(i);
    if (k === 0) items.push({ kind: 'prompt', id, at: t, turn, text: `Turn ${turn}: fix the retry queue so a lost push is sent again, and add the test that would have caught it.` });
    else if (k === 17) items.push({ kind: 'reply', id, at: t, turn, text: `Done for turn ${turn}.\n\n- The queue keeps a lost push for 24 h.\n- A test sends one twice.\n\n\`\`\`ts\nexport function retry(q: Queue, p: Push) {\n  if (q.has(p.id)) return;\n  q.add(p, Date.now() + 60_000);\n}\n\`\`\`\n\nThe 216 tests pass.` } as ThreadItem);
    else if (k === 5 || k === 11) items.push({ kind: 'message', id, at: t, turn, text: 'I read the queue and its tests; the retry is never scheduled when the socket closes first.' });
    else if (k === 9) items.push({ kind: 'permission', id, at: t, turn, tool: 'Bash', text: 'pnpm --filter @paradow/ledge-relay test -- push', decision: 'accept' } as ThreadItem);
    else {
      const tools = ['Read', 'Grep', 'Edit', 'Bash'] as const;
      const tool = tools[k % 4]!;
      items.push({ kind: 'tool', id, at: t, turn, tool, label: tool === 'Bash' ? 'pnpm test -- push' : `/w/ledge/apps/relay/src/push/file${k}.ts`, status: 'success', durationMs: 300 + k * 40,
        files: tool === 'Edit' ? [{ path: `/w/ledge/apps/relay/src/push/file${k}.ts`, change: 'edit', diff: '- q.add(p)\n+ q.add(p, Date.now() + 60_000)\n  return q' }] : [] } as ThreadItem);
    }
  }
  return items;
}
const SCREEN = Array.from({ length: 24 }, (_, i) => `│ ${i === 0 ? '● Running pnpm test -- push' : `  ✓ relay push retry case ${i} (${10 + i} ms)`}`.padEnd(100, ' '));

// --- Measuring ------------------------------------------------------------------------------------------------------------
type Metrics = Record<string, number>;
async function metrics(cdp: CDPSession): Promise<Metrics> {
  const { metrics: m } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(m.map(x => [x.name, x.value]));
}
const q = (xs: number[], p: number) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]!; };
const r1 = (x: number) => Math.round(x * 10) / 10;

/** What happened in the page between `from` and `to` (page clock), with the CDP counters' deltas. */
async function summary(page: Page, a: Metrics, b: Metrics, from: number, to: number) {
  const p = await page.evaluate(() => (window as unknown as { __perf: Probe }).__perf);
  const ms = to - from;
  const inWin = <T extends { t: number }>(xs: T[]) => xs.filter(x => x.t >= from && x.t <= to);
  const msgs = inWin(p.msgs), long = inWin(p.long), commits = inWin(p.commits);
  const byType: Record<string, { n: number; bytes: number; ms: number; maxMs: number }> = {};
  for (const m of msgs) { const e = (byType[m.type] ??= { n: 0, bytes: 0, ms: 0, maxMs: 0 }); e.n++; e.bytes += m.bytes; e.ms += m.ms; e.maxMs = Math.max(e.maxMs, m.ms); }
  const top: Record<string, number> = {};
  for (const c of commits) for (const [k, v] of Object.entries(c.names)) top[k] = (top[k] ?? 0) + v;
  const frames = inWin(p.frames).map(f => f.d);
  const d = (k: string) => (b[k]! - a[k]!) * 1000;
  return {
    windowMs: Math.round(ms),
    busyPct: r1(d('TaskDuration') / ms * 100), scriptPct: r1(d('ScriptDuration') / ms * 100), stylePct: r1(d('RecalcStyleDuration') / ms * 100), layoutPct: r1(d('LayoutDuration') / ms * 100),
    domNodes: b.Nodes, jsHeapMB: r1((b.JSHeapUsedSize ?? 0) / 1e6),
    longTasks: { n: long.length, totalMs: Math.round(long.reduce((s, x) => s + x.ms, 0)), maxMs: Math.round(Math.max(0, ...long.map(x => x.ms))) },
    frames: { p50: r1(q(frames, 0.5)), p95: r1(q(frames, 0.95)), max: r1(Math.max(0, ...frames)), over50: frames.filter(f => f > 50).length },
    messages: { perSec: r1(msgs.length / ms * 1000), byType: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, { n: v.n, avgBytes: Math.round(v.bytes / v.n), avgMs: r1(v.ms / v.n), maxMs: r1(v.maxMs) }])) },
    ...(COUNT ? { commits: { perSec: r1(commits.length / ms * 1000), componentsPerCommit: { avg: r1(commits.reduce((s, c) => s + c.n, 0) / Math.max(1, commits.length)), p95: q(commits.map(c => c.n), 0.95) },
      top: Object.fromEntries(Object.entries(top).sort((x, y) => y[1] - x[1]).slice(0, 15)) } } : {})
  };
}
const now = (page: Page) => page.evaluate(() => performance.now());
/** The page time of the first frame painted after `ready` holds, polling each frame. */
const paintedWhen = (page: Page, ready: string, limitMs = 30_000) => page.evaluate(([src, limit]) => new Promise<number>(res => {
  const ok = new Function(`return (${src})`) as () => boolean;
  const end = performance.now() + (limit as number);
  const tick = () => { if (ok()) requestAnimationFrame(() => res(performance.now())); else if (performance.now() > end) res(-1); else requestAnimationFrame(tick); };
  tick();
}), [ready, limitMs] as const);
const save = (scene: string, data: unknown) => writeFileSync(`${OUT}/${scene}.${TAG}.json`, JSON.stringify(data, null, 2));

async function boot(page: Page, threads: Record<string, ThreadItem[]> = {}) {
  await page.addInitScript(probe, COUNT);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'en'); } catch { /* about:blank */ } });
  if (EXPERIMENT) await page.addInitScript(css => { document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st); }); }, CSS[EXPERIMENT]!);
  if (REDUCED) { await page.addInitScript(() => { try { localStorage.setItem('desktop.reducedMotion', 'true'); } catch { /* about:blank */ } }); await page.emulateMedia({ reducedMotion: 'reduce' }); }
  const atelier = JSON.stringify(JSON.stringify({ version: 1, windows: ['main'], groups: [{ id: 'g1', window: 'main', tabs: [{ kind: 'atelier', ref: 'main' }], active: 0, link: null }], focus: 'g1', next: 2 }));
  await page.addInitScript(w => { try { if (localStorage.getItem('ledge.ide.workspace') === null) localStorage.setItem('ledge.ide.workspace', w); } catch { /* about:blank */ } }, atelier);
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const daemon = await fakeDaemon(page, [...local, ...archived(ARCHIVED)], { projects: PROJECTS, machines: MACHINES, daemon: STREAM, threads });
  const remotes = { vm: await fakeRemote(page, 'vm', vm, { daemon: STREAM }), nas: await fakeRemote(page, 'nas', nas, { daemon: STREAM }) };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  return { daemon, remotes, cdp };
}

/** The real daemon's cadence for `working` agents: each second, per agent, its screen's last lines and its lastActivityAt,
 *  spread over the second as the poller captures one pane after another. Returns a stop function. */
function activity(push: { local: (m: unknown) => void; vm: (m: unknown) => void; nas: (m: unknown) => void }, extra?: () => void) {
  const agents = [...working(local).map(s => ['local', s] as const), ...working(vm).map(s => ['vm', s] as const), ...working(nas).map(s => ['nas', s] as const)];
  let i = 0, tick = 0;
  const step = 1000 / agents.length;
  const timer = setInterval(() => {
    const [m, s] = agents[i % agents.length]!;
    i++;
    const lines = SCREEN.map((l, k) => (k === 1 ? `│   ✓ case ${i}`.padEnd(100) : l));
    push[m]({ type: 'session.preview', id: s.id, lines });
    push[m]({ type: 'session.updated', session: { ...s, lastActivityAt: new Date().toISOString() } });
    // Tool items of the agents at work (~4/s over the fleet), sent to every client whether or not it shows that thread.
    if (i % 3 === 0) push[m]({ type: 'session.thread.item', id: s.id, item: { kind: 'tool', id: `bg${i}`, at: new Date().toISOString(), turn: 1, tool: 'Bash', label: 'pnpm test', status: 'success', output: SCREEN.join('\n').slice(0, 2400), files: [] } });
    if (i % agents.length === 0) { tick++; extra?.(); }
  }, step);
  return () => clearInterval(timer);
}

async function window_(page: Page, cdp: CDPSession, ms: number) {
  const a = await metrics(cdp); const from = await now(page);
  await page.waitForTimeout(ms);
  const b = await metrics(cdp); const to = await now(page);
  return summary(page, a, b, from, to);
}
/** What keeps the page busy with nothing arriving: the animations running, by name, what they animate and where. */
const animationsOf = (page: Page) => page.evaluate(() => {
      const by: Record<string, number> = {};
      for (const a of document.getAnimations()) {
        const fx = a.effect as KeyframeEffect | null;
        const el = fx?.target as Element | null;
        const props = [...new Set((fx?.getKeyframes() ?? []).flatMap(k => Object.keys(k).filter(x => !['offset', 'easing', 'composite', 'computedOffset'].includes(x))))].join('+');
        const key = `${(a as CSSAnimation).animationName ?? a.constructor.name} [${props}] on ${el?.tagName.toLowerCase()}.${String(el?.getAttribute('class') ?? '').split(' ')[0]} in ${el?.closest('.session-thread') ? 'thread' : el?.closest('.ide-atelier') ? 'atelier' : el?.closest('[role=tree]') ? 'tree' : 'other'}`;
        by[key] = (by[key] ?? 0) + 1;
      }
      // Which mascots a person can see: inside the window and inside every scrolling box around them.
      const seen = (el: Element) => {
        let r = el.getBoundingClientRect();
        if (r.width === 0 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
        for (let p = el.parentElement; p; p = p.parentElement) {
          const o = getComputedStyle(p).overflowY;
          if (o === 'auto' || o === 'scroll' || o === 'hidden') { const q = p.getBoundingClientRect(); if (r.bottom <= q.top || r.top >= q.bottom) return false; }
        }
        return true;
      };
      const bots = [...document.querySelectorAll('svg.bot')];
      const where = (el: Element) => el.closest('.ide-atelier') ? 'atelier' : el.closest('[role=tree]') ? 'tree' : 'other';
      const botsBy: Record<string, string> = {};
      for (const b of bots) { const k = where(b); const [n, v] = (botsBy[k] ?? '0/0').split('/').map(Number); botsBy[k] = `${n! + (seen(b) ? 1 : 0)}/${v! + 1}`; }
      return { running: document.getAnimations().filter(a => a.playState === 'running').length, by, botsSeenOfTotal: botsBy, seats: document.querySelectorAll('.agent-seat').length, unassigned: document.querySelectorAll('.unassigned-card').length };
});
const tree = (page: Page) => page.getByRole('tree');
async function showProjects(page: Page) {
  const button = page.getByRole('navigation', { name: 'Activity bar' }).getByRole('button', { name: 'Projects', exact: true });
  if (!(await button.getAttribute('class'))?.includes('on')) await button.click();
}

// --- Scenes ---------------------------------------------------------------------------------------------------------------
test('boot: 30 sessions on 3 machines, Atelier', async ({ page }) => {
  const { cdp } = await boot(page);
  const a = await metrics(cdp);
  await page.goto('/');
  await expect(page.locator('.ide-atelier')).toBeVisible({ timeout: 30_000 });
  // Every table's seats drawn in the Atelier (18: three rooms of six; the others wait behind « +N »).
  const ready = await paintedWhen(page, `document.querySelectorAll('.ide-atelier .agent-seat').length >= 18`);
  const b = await metrics(cdp);
  const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming; return { domContentLoaded: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) }; });
  save('boot', { readyMs: Math.round(ready), nav, ...(await summary(page, a, b, 0, ready)) });
});

for (const view of ['atelier', 'projects'] as const) {
  test(`activity: 10 agents at work, ${view} shown`, async ({ page }) => {
    const { daemon, remotes, cdp } = await boot(page);
    await page.goto('/');
    await expect(page.locator('.ide-atelier')).toBeVisible({ timeout: 30_000 });
    if (view === 'projects') await showProjects(page);
    await page.waitForTimeout(2000);
    // PERF_ZOOM=100: the Atelier at 100 % (its « 100 % » button), where part of it is out of view; else as it fitted itself.
    if (process.env.PERF_ZOOM === '100') { await page.locator('.zoom-level').first().click(); await page.waitForTimeout(1500); }
    const rest = await window_(page, cdp, 5000);
    const animations = await animationsOf(page);
    if (process.env.PERF_SHOT) await page.screenshot({ path: `${OUT}/${view}.${TAG}.png` });
    const zoom = await page.locator('.zoom-level').first().textContent().catch(() => null);
    const stop = activity({ local: daemon.push, vm: remotes.vm.push, nas: remotes.nas.push });
    await page.waitForTimeout(1000);
    const busy = await window_(page, cdp, 15_000);
    stop();
    save(`activity-${view}`, { rest, animations: { ...animations, zoom }, busy });
  });
}

test('thread: open a 2,000-item thread, live items and agents at work, scroll it', async ({ page }) => {
  const whole = longThread(THREAD + GROW);
  const thread = whole.slice(0, THREAD);
  const { daemon, remotes, cdp } = await boot(page, { local0: thread });
  await page.goto('/');
  await expect(page.locator('.ide-atelier')).toBeVisible({ timeout: 30_000 });
  await showProjects(page);
  await page.waitForTimeout(1500);
  const a = await metrics(cdp); const from = await now(page);
  await tree(page).getByRole('button', { name: /^Rex/ }).first().dblclick();
  const last = `Done for turn ${Math.floor((THREAD - 1) / 18)}`;
  const opened = await paintedWhen(page, `!!document.querySelector('.session-thread') && document.querySelector('.session-thread').textContent.includes(${JSON.stringify(last)})`).catch(() => -1);
  const b = await metrics(cdp);
  const open = { openMs: Math.round(opened - from), ...(await summary(page, a, b, from, opened)) };
  await page.waitForTimeout(1500);
  // The day's later items, a hundred at a time, then a pause for the page to draw them.
  for (let i = THREAD; i < THREAD + GROW; i += 100) {
    for (const it of whole.slice(i, Math.min(i + 100, THREAD + GROW))) daemon.item('local0', it);
    await page.waitForTimeout(200);
  }
  if (GROW > 0) await page.waitForTimeout(2000);
  const rest = await window_(page, cdp, 5000);
  const animations = await animationsOf(page);
  // The open session's own items arriving (a tool, then its update), with the fleet at work.
  let n = 0;
  const stop = activity({ local: daemon.push, vm: remotes.vm.push, nas: remotes.nas.push }, () => {
    const id = `live${n++}`;
    daemon.item('local0', { kind: 'tool', id, at: new Date().toISOString(), turn: 113, tool: 'Read', label: `/w/ledge/f${n}.ts`, status: 'running', files: [] } as ThreadItem);
  });
  await page.waitForTimeout(1000);
  const live = await window_(page, cdp, 15_000);
  stop();
  await page.waitForTimeout(1000);
  // Scroll to the top and back with the wheel, 40 notches each way.
  const box = await page.locator('.session-thread').boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  const sa = await metrics(cdp); const sf = await now(page);
  for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, -600); await page.waitForTimeout(30); }
  for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 600); await page.waitForTimeout(30); }
  const sb = await metrics(cdp); const st = await now(page);
  const scroll = await summary(page, sa, sb, sf, st);
  const dom = await page.evaluate(() => ({ threadNodes: document.querySelector('.session-thread')?.querySelectorAll('*').length ?? 0 }));
  save(`thread${THREAD}${GROW ? `+${GROW}` : ''}`, { open, rest, animations, live, scroll, dom });
});

test('terminals: attach, switch between two, stream output', async ({ page }) => {
  const { daemon, remotes, cdp } = await boot(page);
  await page.goto('/');
  await expect(page.locator('.ide-atelier')).toBeVisible({ timeout: 30_000 });
  await showProjects(page);
  const pane = (name: string) => page.getByRole('tabpanel', { name: new RegExp(`^${name}`) });
  const openTerm = async (name: string) => {
    await tree(page).getByRole('button', { name: new RegExp(`^${name}`) }).first().dblclick();
    await expect(pane(name).locator('.session-page')).toBeVisible({ timeout: 20_000 });
    await pane(name).locator('.session-thread').focus();
    const from = await now(page);
    await page.keyboard.press('Control+Backquote');
    const t = await paintedWhen(page, `(() => { const m = window.__perf.msgs; return m.some(x => x.type === 'term.opened' && x.t > ${from}); })()`);
    await expect(pane(name).locator('.terminal-screen .xterm')).toBeVisible();
    return Math.round(t - from);
  };
  const attach = [await openTerm('Rex'), await openTerm('Mila')];
  const tab = (name: string) => page.locator('.ide-dockview .dv-tab').filter({ has: page.locator('.tab-name', { hasText: new RegExp(`^${name}`) }) });
  const switches: number[] = [];
  for (const name of ['Rex', 'Mila', 'Rex', 'Mila', 'Rex', 'Mila', 'Rex', 'Mila']) {
    const from = await now(page);
    await tab(name).click();
    const t = await paintedWhen(page, `(() => { const m = window.__perf.msgs; return m.some(x => x.type === 'term.opened' && x.t > ${from}); })()`).catch(() => -1);
    switches.push(Math.round(t - from));
    await page.waitForTimeout(300);
  }
  // Mila shown: her pane streams ~30 KB/s (a busy agent redrawing), the fleet at work.
  const chunk = Buffer.from(Array.from({ length: 12 }, (_, i) => `\x1b[${i + 2};1H\x1b[32m✓\x1b[0m relay push retry case ${i} ${'.'.repeat(40)}`).join('')).toString('base64');
  const out = setInterval(() => daemon.push({ type: 'term.output', id: 'local1', data: chunk }), 33);
  const stop = activity({ local: daemon.push, vm: remotes.vm.push, nas: remotes.nas.push });
  await page.waitForTimeout(1000);
  const stream = await window_(page, cdp, 12_000);
  clearInterval(out); stop();
  const gl = await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const x = g?.getExtension('WEBGL_debug_renderer_info'); return x ? String(g!.getParameter(x.UNMASKED_RENDERER_WEBGL)) : 'none'; });
  save('terminals', { gl, attachMs: attach, switchMs: switches, stream, chunkBytes: chunk.length });
});

test('latency: a daemon push to the screen, at rest and with the fleet at work', async ({ page }) => {
  const { daemon, remotes } = await boot(page);
  await page.goto('/');
  await expect(page.locator('.ide-atelier')).toBeVisible({ timeout: 30_000 });
  await showProjects(page);
  await page.waitForTimeout(2000);
  const sample = async (k: number) => {
    const name = `Renamed${k}`;
    const from = await now(page);
    const s = local[2]!;
    daemon.push({ type: 'session.updated', session: { ...s, name, state: 'waiting_permission', pending: { kind: 'permission', text: `rm -rf build${k}`, tool: 'Bash', source: 'hook' } } });
    const painted = await paintedWhen(page, `!!document.querySelector('[role=tree]')?.textContent?.includes(${JSON.stringify(name)})`);
    const arrived = await page.evaluate(f => (window as unknown as { __perf: Probe }).__perf.msgs.find(m => m.t > f && m.type === 'session.updated')?.t ?? f, from);
    return Math.round(painted - arrived);
  };
  const rest: number[] = [];
  for (let k = 0; k < 10; k++) { rest.push(await sample(k)); await page.waitForTimeout(300); }
  const stop = activity({ local: daemon.push, vm: remotes.vm.push, nas: remotes.nas.push });
  await page.waitForTimeout(1000);
  const busy: number[] = [];
  for (let k = 10; k < 20; k++) { busy.push(await sample(k)); await page.waitForTimeout(300); }
  stop();
  save('latency', { restMs: { p50: q(rest, 0.5), max: Math.max(...rest), all: rest }, busyMs: { p50: q(busy, 0.5), max: Math.max(...busy), all: busy } });
});
