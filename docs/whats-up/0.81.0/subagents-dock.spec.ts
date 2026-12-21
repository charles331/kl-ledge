import type { Page } from '@playwright/test';
import type { Helper, Projects, Session, ThreadItem } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { installCursor, Pointer, record } from './zz-rec';

// « What's up ? » 0.81.0, item `subagents-dock` (docs/mockups/ledge-subagents-dock.html). Master copy: runs from
// apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.81.0 ID=subagents-dock E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ channel: 'chrome', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const PROJECTS: Projects = { projects: [
  { id: 'boutique', name: 'boutique', color: 'red', description: '', repos: [{ machine: 'local', path: '/w/boutique' }] },
  { id: 'site', name: 'site', color: 'green', description: '', repos: [{ machine: 'local', path: '/w/site' }] }
], rules: [] };

const T = (secAgo: number) => new Date(Date.now() - secAgo * 1000).toISOString();

const HELPERS_LIVE: Helper[] = [
  { id: 'h1', kind: 'Explore', task: 'Cartographier le calcul du panier et ses remises', state: 'working' },
  { id: 'h2', kind: 'verif-tests', task: 'Vérifier les tests unitaires du panier', state: 'working' }
];

const IDA_BASE: Session = session('ida', {
  name: 'Ida', cwd: '/w/boutique', project: 'boutique', title: 'Ida · boutique',
  branch: 'feat/panier', model: 'claude-opus-5-5',
  context: { used: 82_000, window: 200_000, at: T(5) },
  state: 'working', helpers: HELPERS_LIVE
});

const SESSIONS: Session[] = [
  IDA_BASE,
  session('nova', { name: 'Nova', cwd: '/w/site', project: 'site', title: 'Nova · site', state: 'idle' })
];

const IDA_THREAD: ThreadItem[] = [
  { kind: 'prompt', id: 'p0', at: T(320), turn: 1, text: 'Peux-tu vérifier comment les remises sont arrondies dans la page panier ?' },
  { kind: 'tool', id: 't0', at: T(310), turn: 1, tool: 'Read', label: '/w/boutique/src/remises.ts', status: 'success', durationMs: 320, files: [] },
  { kind: 'reply', id: 'r0', at: T(290), turn: 1, text: 'Les remises sont calculées en centimes avant la TVA, puis arrondies à l’entier le plus proche. Les lignes gratuites sont exclues du total.' },
  { kind: 'prompt', id: 'p1', at: T(90), turn: 2, text: 'Parfait. Audite le calcul du panier et vérifie la couverture des tests en parallèle.' },
  { kind: 'message', id: 'm1', at: T(75), turn: 2, text: 'Je lance deux sous-agents en parallèle : `Explore` pour cartographier le calcul du panier et `verif-tests` pour contrôler la suite de tests.' },
  { kind: 'helper', id: 'h1', at: T(48), turn: 2, task: 'Cartographier le calcul du panier et ses remises', agentType: 'Explore', state: 'working' },
  { kind: 'tool', id: 'ht1', at: T(42), turn: 2, helperId: 'h1', tool: 'Read', label: '/w/boutique/src/Panier.tsx', status: 'success', durationMs: 410, files: [] },
  { kind: 'message', id: 'hm1', at: T(30), turn: 2, helperId: 'h1', text: 'Le calcul passe par `totalPanier()` dans `src/Panier.tsx` ; la remise fidélité s’applique avant les frais de port.' },
  { kind: 'tool', id: 'ht2', at: T(14), turn: 2, helperId: 'h1', tool: 'Read', label: '/w/boutique/src/remises.ts', status: 'running', files: [] },
  { kind: 'helper', id: 'h2', at: T(32), turn: 2, task: 'Vérifier les tests unitaires du panier', agentType: 'verif-tests', state: 'working' },
  { kind: 'tool', id: 'ht3', at: T(12), turn: 2, helperId: 'h2', tool: 'Grep', label: 'totalPanier test/', status: 'running', files: [] },
  { kind: 'message', id: 'm2', at: T(20), turn: 2, text: 'Les deux analyses avancent en parallèle. Je rassemble leurs constats dès qu’elles terminent.' }
];

const WORKSPACE = {
  version: 1, windows: ['main'], focus: 'g1', next: 2,
  groups: [{ id: 'g1', window: 'main', tabs: [{ kind: 'session', ref: 'local:ida' }], active: 0, link: null }]
};

test('what\'s up: subagents-dock', async ({ page }) => {
  await page.addInitScript(([w]) => {
    try {
      localStorage.setItem('desktop.lang', 'fr');
      localStorage.setItem('desktop.theme', 'dark');
      localStorage.setItem('ledge.ide.workspace', w!);
    } catch { /* about:blank */ }
  }, [JSON.stringify(JSON.stringify(WORKSPACE))]);
  await installCursor(page, { x: 840, y: 420 });
  const daemon = await fakeDaemon(page, SESSIONS, { projects: PROJECTS, threads: { ida: IDA_THREAD } });
  await page.goto('/');
  await expect(page.locator('.sa-dock')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);

  const p = new Pointer(page, 840, 420);
  await p.park();
  await page.waitForTimeout(300);

  const stop = await record(page, 'subagents-dock', { crf: 21 });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // 1. Show the docked tray above the composer
  await caption(page, 'Tes sous-agents actifs restent posés au-dessus du champ');
  await pause(2300);

  // 2. Scroll the thread up: the dock stays always at hand
  await caption(page, 'Même en parcourant le fil, tu gardes un œil sur eux');
  const thread = page.locator('.session-thread').first();
  await p.over(thread, 450);
  await page.mouse.wheel(0, -320);
  await pause(1900);

  // 3. Click Explore to open its thread in the side pane beside Ida
  await caption(page, 'Clique une ligne : son fil s’ouvre à côté sans quitter Ida');
  await p.click(page.locator('.sa-dock [data-dock-helper="h1"]'), 650);
  await expect(page.locator('.side-pane')).toBeVisible();
  await pause(2200);

  // Close side pane before showing PendingCard auto-fold
  await p.click(page.locator('.side-pane .side-close'), 500);
  await expect(page.locator('.side-pane')).toBeHidden();
  await pause(300);

  // 4. Permission request from verif-tests: dock detaches and auto-folds on 1 line above PendingCard
  await caption(page, 'Une demande d’accord ? Le tiroir se replie sur une ligne');
  daemon.push({
    type: 'snapshot',
    sessions: [
      {
        ...IDA_BASE,
        state: 'waiting_permission',
        pending: { kind: 'permission', tool: 'Bash', text: 'pnpm test panier', source: 'hook', helperId: 'h2' },
        helpers: [HELPERS_LIVE[0]!, { ...HELPERS_LIVE[1]!, state: 'waiting_permission' }]
      },
      SESSIONS[1]!
    ],
    launcher: ['ledge']
  });
  await expect(page.locator('.pending-card')).toBeVisible();
  await expect(page.locator('.sa-dock .sa-head')).toHaveAttribute('aria-expanded', 'false');
  await pause(2400);

  // 5. Answer the permission: dock re-opens cleanly, then disappears once the last subagent finishes
  await caption(page, 'Une fois répondu, il se déplie puis s’efface à la fin');
  await p.click(page.locator('.pending-card button', { hasText: /Autoriser/ }).first(), 600);
  daemon.push({
    type: 'snapshot',
    sessions: [{ ...IDA_BASE, state: 'working', pending: undefined, helpers: HELPERS_LIVE }, SESSIONS[1]!],
    launcher: ['ledge']
  });
  await expect(page.locator('.sa-dock .sa-head')).toHaveAttribute('aria-expanded', 'true');
  await pause(1200);

  daemon.push({
    type: 'snapshot',
    sessions: [{ ...IDA_BASE, state: 'idle', pending: undefined, helpers: HELPERS_LIVE.map(h => ({ ...h, state: 'exited' as const, finishedAt: T(0) })) }, SESSIONS[1]!],
    launcher: ['ledge']
  });
  await expect(page.locator('.sa-dock')).toBeHidden();
  await pause(1200);

  await stop();
});

/** Caption in the empty right portion of the tab strip so it never covers the SidePane header, thread, or bottom dock. */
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
