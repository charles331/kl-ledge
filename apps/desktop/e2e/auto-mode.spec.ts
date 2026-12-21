import { existsSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';

// « Autoriser et passer en mode auto » (docs/mockups/ledge-claude-auto-mode.md §2.1, approved 1a 2a 3a): Rex's command
// dialog offers it, Mila's file dialog does not, Ivo already chose it. The mockup's invented sessions and commands.
// SHOTS=<dir> saves the card and the thread's decisions, as the mockup's captures do.
test.use({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
test.setTimeout(90_000);

const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const sessions = (fr: boolean): Session[] => [
  session('rex', { name: 'Rex', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'fix/relay-push', state: 'waiting_permission',
    pending: { kind: 'permission', tool: 'Bash', text: 'pnpm --filter @paradow/ledge-relay test -- push', source: 'pane', autoMode: true } }),
  session('mila', { name: 'Mila', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'feat/retry-queue', state: 'waiting_permission',
    pending: { kind: 'diff', tool: 'Write', text: 'apps/relay/src/push/retry.ts', source: 'pane' } }),
  session('ivo', { name: 'Ivo', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'chore/deps', state: 'working', topic: fr ? 'Mettre à jour les dépendances du relais' : 'Update the relay’s dependencies' })
];
const ivo = (fr: boolean): ThreadItem[] => {
  const tool = (id: string, s: number, name: string, label: string): ThreadItem => ({ kind: 'tool', id, at: at(s), turn: 1, tool: name, label, status: 'success', files: [], durationMs: 2000 });
  return [
    { kind: 'prompt', id: 'i1', at: at(-1500), turn: 1, text: fr ? 'Mets à jour les dépendances mineures du relais et vérifie que tout passe.' : 'Update the relay’s minor dependencies and check everything passes.' },
    tool('i2', -1490, 'Read', '/w/ledge/apps/relay/package.json'),
    { kind: 'permission', id: 'i3', at: at(-1480), turn: 1, tool: 'Bash', text: 'pnpm --filter @paradow/ledge-relay up', decision: 'accept', toAuto: true },
    tool('i4', -1470, 'Bash', 'pnpm --filter @paradow/ledge-relay up'),
    tool('i5', -1450, 'Bash', 'pnpm --filter @paradow/ledge-relay test'),
    { kind: 'permission', id: 'i7', at: at(-1390), turn: 1, tool: 'Bash', text: 'git push --force origin chore/deps', decision: 'deny', auto: true, reason: fr ? 'pousser en force réécrit l’historique partagé' : 'a force push rewrites shared history' },
    { kind: 'reply', id: 'i9', at: at(-1330), turn: 1, text: fr ? 'Les 9 dépendances mineures sont à jour et les 216 tests passent.' : 'The 9 minor dependencies are up to date and the 216 tests pass.' }
  ];
};

/** Geist and Geist Mono as Desktop gets them from Google Fonts (index.html), from the mobile app's @fontsource copies: the
 *  fixtures answer Google Fonts with nothing, and a wider system font would wrap a row the mockup keeps on one line. */
const FONT = (pkg: string, file: string) => readFileSync(new URL(`../../mobile/node_modules/@fontsource-variable/${pkg}/files/${file}`, import.meta.url));
const GEIST = FONT('geist', 'geist-latin-wght-normal.woff2');
const GEIST_MONO = FONT('geist-mono', 'geist-mono-latin-wght-normal.woff2');
async function realFonts(page: Page): Promise<void> {
  await page.route(/fonts\.googleapis\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body:
    "@font-face { font-family: 'Geist'; font-style: normal; font-weight: 100 900; src: url(https://fonts.gstatic.com/geist.woff2) format('woff2'); }\n" +
    "@font-face { font-family: 'Geist Mono'; font-style: normal; font-weight: 100 900; src: url(https://fonts.gstatic.com/geist-mono.woff2) format('woff2'); }" }));
  await page.route(/fonts\.gstatic\.com\/geist\.woff2/, r => r.fulfill({ status: 200, contentType: 'font/woff2', body: GEIST }));
  await page.route(/fonts\.gstatic\.com\/geist-mono\.woff2/, r => r.fulfill({ status: 200, contentType: 'font/woff2', body: GEIST_MONO }));
}

/** Desktop runs on Windows only: with Google Fonts out of reach, `Geist, system-ui` falls to Segoe UI there. Read from this
 *  machine's Windows install (WSL), never kept in the repository, and served under Geist's name so the stack lands on it. */
const WINDOWS_FONTS = '/mnt/c/Windows/Fonts';
async function windowsFallback(page: Page): Promise<void> {
  await page.route(/__segoe\/(\w+)\.ttf/, r => r.fulfill({ status: 200, contentType: 'font/ttf', body: readFileSync(`${WINDOWS_FONTS}/${/__segoe\/(\w+)\.ttf/.exec(r.request().url())![1]}.ttf`) }));
  await page.addInitScript(() => {
    const add = () => { const st = document.createElement('style'); st.textContent =
      "@font-face{font-family:'Geist';font-weight:400;src:url(/__segoe/segoeui.ttf)}@font-face{font-family:'Geist';font-weight:600;src:url(/__segoe/seguisb.ttf)}@font-face{font-family:'Geist';font-weight:700;src:url(/__segoe/segoeuib.ttf)}";
      document.head.appendChild(st); };
    if (document.head) add(); else document.addEventListener('DOMContentLoaded', add);
  });
}

async function open(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en', name: string, fonts: 'geist' | 'offline' = 'geist') {
  await seedAtelier(page);
  await (fonts === 'geist' ? realFonts(page) : windowsFallback(page));
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* about:blank */ } }, [theme, lang]);
  const daemon = await fakeDaemon(page, sessions(lang === 'fr'), { threads: { ivo: ivo(lang === 'fr') } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.locator('.ide-explorer').getByRole('button', { name: new RegExp(`^${name}`) }).first().dblclick();
  await expect(page.locator('.session-page')).toBeVisible({ timeout: 20_000 });
  return daemon;
}
const shot = async (l: ReturnType<Page['locator']>, name: string) => { if (process.env.SHOTS) await l.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

for (const [theme, lang] of [['dark', 'fr'], ['light', 'fr'], ['dark', 'en'], ['light', 'en']] as const) {
  const fr = lang === 'fr';
  test(`Rex's dialog offers auto mode: the button after « Toujours », its line, and accept + toAuto on the wire (${theme}, ${lang})`, async ({ page }) => {
    const daemon = await open(page, theme, lang, 'Rex');
    const card = page.locator('.pending-card');
    const buttons = card.locator('.pending-actions button');
    await expect(buttons).toHaveText(fr
      ? ['AutoriserY', 'RefuserN', 'Toujours autoriser dans ce projet', 'Autoriser et passer en mode auto']
      : ['AllowY', 'DenyN', 'Always allow in this project', 'Allow and switch to auto mode']);
    await expect(card.locator('.auto-mode-note')).toHaveText(fr
      ? 'Mode auto : Claude Code décidera seul des prochaines demandes de Rex, commandes comprises. Ledge ne vous les présentera plus.'
      : 'Auto mode: Claude Code will decide Rex’s next requests on its own, commands included. Ledge will no longer show them to you.');
    // The four actions on one row (the mockup's card, 760 px wide), the line under them on a row of its own.
    await page.evaluate(() => document.fonts.ready);
    const rows = new Set(await buttons.evaluateAll(bs => bs.map(b => Math.round(b.getBoundingClientRect().top))));
    expect(rows.size).toBe(1);
    const last = await buttons.last().boundingBox(), note = await card.locator('.auto-mode-note').boundingBox();
    expect(note!.y).toBeGreaterThan(last!.y + last!.height - 1);
    await shot(card, `carte-${theme}-${lang}`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rex-${theme}-${lang}.png` });
    await buttons.last().click();
    await expect.poll(() => (daemon.received as { type: string }[]).filter(m => m.type === 'session.decide')).toEqual([
      expect.objectContaining({ id: 'rex', decision: 'accept', toAuto: true })
    ]);
  });

  test(`Mila's file dialog has no auto mode: the card stays as it was (${theme}, ${lang})`, async ({ page }) => {
    await open(page, theme, lang, 'Mila');
    const card = page.locator('.pending-card');
    await expect(card.locator('.pending-actions button')).toHaveCount(3);
    await expect(card.locator('.auto-mode-note')).toHaveCount(0);
    await shot(card, `mila-carte-${theme}-${lang}`);
  });

  test(`Ivo chose auto mode: his thread reads « Autorisé · mode auto » (${theme}, ${lang})`, async ({ page }) => {
    await open(page, theme, lang, 'Ivo');
    const decisions = page.locator('.cw-decision');
    await expect(decisions.first().locator('.decision-chip b')).toHaveText(fr ? 'Autorisé · mode auto' : 'Allowed · auto mode');
    await expect(decisions.first()).toContainText('pnpm --filter @paradow/ledge-relay up');
    if (process.env.SHOTS) {
      const first = (await decisions.first().boundingBox())!, end = (await decisions.last().boundingBox())!, col = (await page.locator('.cw-col').first().boundingBox())!;
      await page.screenshot({ path: `${process.env.SHOTS}/ivo-fil-${theme}-${lang}.png`, clip: { x: col.x - 8, y: first.y - 12, width: col.width + 16, height: end.y + end.height - first.y + 24 } });
      await page.screenshot({ path: `${process.env.SHOTS}/ivo-${theme}-${lang}.png` });
    }
  });
}

for (const theme of ['dark', 'light'] as const) {
  test(`offline, Segoe UI in place of Geist: the French card still keeps its four actions on one row (${theme})`, async ({ page }) => {
    test.skip(!existsSync(`${WINDOWS_FONTS}/segoeui.ttf`), 'Segoe UI is read from a Windows install (WSL)');
    await open(page, theme, 'fr', 'Rex', 'offline');
    const buttons = page.locator('.pending-card .pending-actions button');
    await expect(buttons).toHaveCount(4);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => [...document.fonts].some(f => f.family === 'Geist' && f.status === 'loaded'))).toBe(true);
    const rows = new Set(await buttons.evaluateAll(bs => bs.map(b => Math.round(b.getBoundingClientRect().top))));
    expect(rows.size).toBe(1);
    await shot(page.locator('.pending-card'), `carte-hors-ligne-${theme}-fr`);
  });
}
