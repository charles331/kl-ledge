import type { Page } from '@playwright/test';
import type { Projects, Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { realFonts } from './fonts';
import { installCursor, Pointer, record } from './zz-rec';

// « What's up ? » 0.81.1, item `decision-card` (issue #64 lot 1, docs/mockups/ledge-decision-mode.md §1). Rex's thread is the
// mockup's, as in e2e/decision-card.spec.ts. Master copy: runs from apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.81.1 ID=decision-card E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ channel: 'chrome', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const LONG = 'pnpm --filter @paradow/ledge-relay exec vitest run test/push/retry.test.ts test/push/send.test.ts test/push/subscriptions.test.ts --reporter verbose --coverage';
const PC = { kind: 'pc' } as const;
const PHONE = { kind: 'device', id: 'd1', name: 'iPhone de Sam' } as const;
const NOTE = 'Ne supprime pas dist : le relais de test s’en sert. Relance seulement le build.';

const PROJECTS: Projects = { projects: [
  { id: 'relais', name: 'relais', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/relais' }] }
], rules: [] };

const SESSIONS: Session[] = [
  session('rex', { name: 'Rex', tool: 'claude', project: 'relais', cwd: '/w/relais', branch: 'fix/relay-push', state: 'idle', topic: 'Relancer les notifications perdues' })
];

const tool = (id: string, s: number, name: string, label: string, durationMs: number): ThreadItem =>
  ({ kind: 'tool', id, at: at(s), turn: 1, tool: name, label, status: 'success', files: [], durationMs });
const asked = (id: string, s: number, name: string, text: string, extra: Partial<Extract<ThreadItem, { kind: 'permission' }>>): ThreadItem =>
  ({ kind: 'permission', id, at: at(s), turn: 1, tool: name, text, ...extra }) as ThreadItem;

const REX: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: at(-2400), turn: 1, text: 'Les notifications perdues pendant une coupure du relais ne repartent jamais. Trouve pourquoi et corrige, avec un test.' },
  tool('t1', -2390, 'Grep', 'deliveries', 300),
  asked('d1', -2380, 'Bash', 'git fetch origin main', { decision: 'always', by: PHONE, toolId: 't2' }),
  tool('t2', -2375, 'Bash', 'git fetch origin main', 1200),
  asked('d2', -2300, 'Edit', 'apps/relay/src/push/send.ts', { decision: 'always', by: PC, toolId: 't3' }),
  tool('t3', -2295, 'Edit', '/w/relais/apps/relay/src/push/send.ts', 200),
  asked('d3', -2200, 'Bash', 'rm -rf apps/relay/dist', { decision: 'deny', by: PC, note: NOTE }),
  { kind: 'prompt', id: 'p2', at: at(-2199), turn: 2, text: NOTE, noteOf: 'd3' },
  asked('d4', -2100, 'Bash', 'pnpm install', { terminal: true, toolId: 't4' }),
  tool('t4', -2095, 'Bash', 'pnpm install', 9000),
  asked('d5', -2000, 'Bash', LONG, { decision: 'accept', by: PC, toolId: 't5' }),
  tool('t5', -1995, 'Bash', LONG, 21000),
  { kind: 'reply', id: 'r1', at: at(-1950), turn: 2, text: 'Un envoi en échec était marqué comme remis. Il reste maintenant en file ; les 18 tests du relais passent.' }
];

test('what\'s up: decision-card', async ({ page }) => {
  await seedAtelier(page);
  await realFonts(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* about:blank */ } });
  await installCursor(page, { x: 900, y: 450 });
  await fakeDaemon(page, SESSIONS, { projects: PROJECTS, threads: { rex: REX } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.locator('.ide-explorer').getByRole('button', { name: /^Rex/ }).first().dblclick();
  await expect(page.locator('.dc-card').first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => { for (const el of document.querySelectorAll('.session-thread')) el.scrollTop = 0; });

  const card = (id: string) => page.locator(`.decision-row[data-permission="${id}"] .dc-card`);
  const p = new Pointer(page, 900, 450);
  await p.park();
  await page.waitForTimeout(400);

  const stop = await record(page, 'decision-card', { crf: 21 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  // Scrolls the thread with the wheel, a little at a time, until the element sits in the middle of the window.
  const bring = async (l: ReturnType<Page['locator']>, to = 470) => {
    // Over the thread's empty right margin: the wheel scrolls it and no row lights up.
    const t = (await page.locator('.session-thread').first().boundingBox())!;
    await p.to(t.x + t.width - 40, t.y + t.height / 2, 500);
    for (let i = 0; i < 40; i++) {
      const b = (await l.boundingBox())!, dy = b.y + b.height / 2 - to;
      if (Math.abs(dy) < 60) break;
      await page.mouse.wheel(0, Math.sign(dy) * Math.min(Math.abs(dy), 90));
      await pause(40);
    }
    await pause(300);
  };

  // 1. The thread: each decision is a card.
  await caption(page, 'Chaque décision reste dans le fil, en carte');
  await pause(2300);

  // 2. What was decided, on what, from where, and how far it goes.
  await caption(page, 'Ce qui a été décidé, d’où, et jusqu’où ça vaut');
  await p.over(card('d1').locator('.dc-head'), 800);
  await pause(1300);
  await p.over(card('d1').locator('.dc-scope'), 600);
  await pause(1400);

  // 3. A refusal keeps the note the agent read.
  await caption(page, 'Un refus garde ta note, celle que Rex a lue');
  await bring(card('d3'));
  await p.over(card('d3').locator('.dc-note'), 800);
  await pause(2300);

  // 4. A long command is folded.
  await caption(page, 'Une commande longue se replie : « Tout voir » la déplie');
  await bring(card('d5'));
  await pause(600);
  await p.click(card('d5').getByRole('button', { name: 'Tout voir' }), 800);
  await expect(card('d5').locator('.dc-text')).not.toHaveClass(/folded/);
  await pause(1800);

  // 5. « Voir le résultat → » leads to the action that ran.
  await caption(page, '« Voir le résultat » te mène à l’action qui a tourné');
  // Rex's second card, high in the window: the « Aller au dernier message » pill then leaves the refusal's note clear.
  await bring(card('d2'), 230);
  await pause(600);
  await p.click(card('d2').getByRole('button', { name: 'Voir le résultat →' }), 800);
  await expect(page.locator('[data-tool="t3"]')).toHaveClass(/flash/);
  await pause(2200);

  await stop();
});

/** The step's caption, burned into the frames, in the empty right part of the tab strip: it never covers the thread. */
async function caption(page: Page, text: string): Promise<void> {
  await page.evaluate(t => {
    let el = document.getElementById('zz-caption');
    if (!el) {
      el = Object.assign(document.createElement('div'), { id: 'zz-caption' });
      el.style.cssText = 'position:fixed;left:64%;top:37px;transform:translateX(-50%);z-index:2147483646;max-width:62%;' +
        'padding:7px 16px;border-radius:10px;background:rgba(20,18,16,.88);color:#fff;font:500 19px/1.3 system-ui,sans-serif;' +
        'text-align:center;pointer-events:none;transition:opacity .2s;white-space:nowrap;box-shadow:0 4px 16px rgba(0,0,0,.35)';
      document.body.append(el);
    }
    el.textContent = t; el.style.opacity = t ? '1' : '0';
  }, text);
}
