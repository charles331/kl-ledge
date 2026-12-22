// Windows without WSL, lot 3 (docs/mockups/ledge-windows-native.md, approved 2026-12-22): Ledge Desktop's native mode, its scenes
// as the mockup draws them. Outside Tauri the bridge reads the e2e stand-ins (`__ledgeNative`, `__ledgeNativeDaemon`). Captures,
// zoomed, light and dark, go to e2e/.results/windows-native-*.png.
import type { Page } from '@playwright/test';
import type { AgentStatus, DaemonInfo, InstallableTool, Machines, Projects, ThreadItem } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, fakeRemote, session } from './daemon';

// Zoomed captures, as the mockup's (2x).
test.use({ deviceScaleFactor: 2 });

const WIN: DaemonInfo = {
  version: '0.83.0', install: 'unknown', systemd: false, platform: 'win32', home: 'C:\\Users\\alex',
  // What a native daemon announces (lot 2): the page offers only what works there.
  agents: true, terminalStream: true, terminalStreamSeats: true, adopt: true, omp: true, agy: true, mobile: true, models: true, ping: true
} as DaemonInfo;
const HOME = 'C:\\Users\\alex';
const projects: Projects = {
  projects: [{ id: 'atlas', name: 'Atlas', color: 'blue', description: '', repos: [{ machine: 'local', path: `${HOME}\\work\\atlas` }] }],
  rules: []
};
const sessions = [
  session('a1', { name: 'Rex', cwd: `${HOME}\\work\\atlas`, project: 'atlas', title: 'Rex · atlas', state: 'working' }),
  session('a2', { name: 'Nova', tool: 'codex', cwd: `${HOME}\\work\\atlas`, project: 'atlas', title: 'Nova · atlas', state: 'idle' })
];
const MISSING: AgentStatus[] = [{ tool: 'claude', found: true, version: '2.1.318' }, { tool: 'codex', found: false }];

/** Rex said where its plan is: a document card and a link in WSL mode, plain text here (mockup §7). */
// Times relative to the run, so the thread's « ça cogite » timer reads a minute or two, not hours.
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const rexThread = [
  { kind: 'prompt', id: 'p1', at: ago(120), turn: 1, text: 'Écris le plan' },
  { kind: 'message', id: 'm1', at: ago(60), turn: 1, text: 'Le plan est dans [docs/plan.md](docs/plan.md).' }
] as ThreadItem[];

type Daemon = { state: unknown };
async function boot(page: Page, o: { theme: 'dark' | 'light'; lang?: 'fr' | 'en'; daemon?: Daemon['state']; gitBash?: boolean; kind?: 'standard' | 'no-wsl'; mode?: 'native' | 'wsl'; none?: boolean; machines?: Machines; agents?: AgentStatus[]; install?: (t: InstallableTool) => 'hold' | { ok: boolean; code: number | null; output?: string; version?: string } }) {
  await page.addInitScript(([lang, theme, state, gitBash, kind, mode]) => {
    try { localStorage.setItem('desktop.lang', lang); localStorage.setItem('desktop.theme', theme); } catch { /* ignore */ }
    const w = window as unknown as Record<string, unknown>;
    w.__ledgeNative = { mode, port: 47831, ...(kind ? { kind } : {}) };
    // Links Desktop opens, kept instead of a new tab.
    w.__ledgeOpened = [];
    window.open = ((url: string) => { (w.__ledgeOpened as string[]).push(url); return null; }) as typeof window.open;
    w.__ledgeNativeDaemon = state;
    w.__ledgeShells = { wsl: null, powershell: true, cmd: true, gitBash };
  }, [o.lang ?? 'fr', o.theme, o.daemon ?? { state: 'running' }, o.gitBash ?? false, o.kind ?? null, o.mode ?? 'native'] as const);
  const d = await fakeDaemon(page, o.none ? [] : sessions, { daemon: WIN, projects, ...(o.machines ? { machines: o.machines } : {}), threads: { a1: rexThread }, agents: { status: o.agents ?? MISSING, ...(o.install ? { install: o.install } : {}) } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 20_000 });
  return d;
}
const emit = (page: Page, raw: unknown) => page.evaluate(r => (window as unknown as { __ledgeNativeEmit?: (x: unknown) => void }).__ledgeNativeEmit?.(r), raw);
const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/.results/windows-native-${name}.png` });
async function settingsGeneral(page: Page) {
  await page.keyboard.press('Control+Comma');
  await expect(page.locator('.set-card').first()).toBeVisible();
}

for (const theme of ['dark', 'light'] as const) {
  test(`first launch: « Ledge démarre sur ce PC » above the editor, gone once it runs (scene 1); ${theme}`, async ({ page }) => {
    await boot(page, { theme, daemon: { state: 'starting' } });
    const notice = page.getByRole('status').filter({ hasText: 'Ledge démarre sur ce PC' });
    await expect(notice).toBeVisible();
    await shot(page, `premier-lancement-${theme}`);
    await emit(page, { state: 'running' });
    await expect(notice).toHaveCount(0);
  });

  test(`home: no PRs view, no island in the footer, « Ce PC » for this machine (scene 2); ${theme}`, async ({ page }) => {
    await boot(page, { theme });
    await expect(page.locator('.ide-abar, .ide-activity').getByRole('button', { name: /MR et PR/ })).toHaveCount(0);
    await expect(page.locator('.workspace-footer .overlay-state')).toHaveCount(0);
    await expect(page.locator('.workspace-footer')).toContainText('Ce PC');
    await expect(page.locator('body')).not.toContainText(/WSL/);
    await shot(page, `accueil-${theme}`);
  });

  test(`Réglages › Général: the Agents card first, Codex missing, its install running then done (scene 4); ${theme}`, async ({ page }) => {
    const d = await boot(page, { theme, install: () => 'hold' });
    await settingsGeneral(page);
    const card = page.locator('.set-card').first();
    await expect(card.getByRole('heading', { name: 'Agents' })).toBeVisible();
    await expect(card).toContainText('Installé · 2.1.318');
    await expect(card).toContainText('Non installé');
    // No island nor phone section in Settings.
    await expect(page.locator('.settings-nav').getByRole('button', { name: /^Île|^Téléphone|^Mobile/ })).toHaveCount(0);
    await shot(page, `agents-${theme}`);
    await card.getByRole('button', { name: 'Installer' }).click();
    await expect(card.getByRole('button', { name: 'Installation…' })).toBeDisabled();
    await card.screenshot({ path: `e2e/.results/windows-native-agents-installation-${theme}.png` });
    expect(d.received.some(m => m.type === 'agents.install' && m.tool === 'codex')).toBe(true);
  });

  test(`the install fails: its code, the output's tail and the publisher's command; « Réessayer » (scene 4); ${theme}`, async ({ page }) => {
    await boot(page, { theme, install: () => ({ ok: false, code: 1, output: 'npm notice\r\nnpm ERR! code ECONNRESET\r\nnpm ERR! network aborted' }) });
    await settingsGeneral(page);
    const card = page.locator('.set-card').first();
    await card.getByRole('button', { name: 'Installer' }).click();
    const alert = card.getByRole('alert');
    await expect(alert).toContainText('L’installation de Codex a échoué (code 1).');
    await expect(alert).toContainText('npm ERR! network aborted');
    await expect(alert).toContainText('Pour l’installer toi-même, lance dans PowerShell :');
    await expect(card.getByRole('button', { name: 'Réessayer' })).toBeEnabled();
    await card.screenshot({ path: `e2e/.results/windows-native-agents-echec-${theme}.png` });
  });

  test(`the install ends: Codex reads installed, sign in from the session's terminal (scene 4); ${theme}`, async ({ page }) => {
    await boot(page, { theme, install: () => ({ ok: true, code: 0, version: '0.80.0' }) });
    await settingsGeneral(page);
    const card = page.locator('.set-card').first();
    await card.getByRole('button', { name: 'Installer' }).click();
    await expect(card).toContainText('Installé · 0.80.0');
    await expect(card).toContainText('Codex est installé. Au premier lancement, connecte-toi dans le terminal de la session.');
    await card.screenshot({ path: `e2e/.results/windows-native-agents-installe-${theme}.png` });
  });

  test(`New session: Claude Code and Codex only; Codex missing says so, « L’installer » opens the card, « Lancer » waits (scene 5); ${theme}`, async ({ page }) => {
    await boot(page, { theme });
    await page.keyboard.press('n');
    const form = page.locator('.launch-modal');
    await expect(form).toBeVisible();
    const tiles = form.locator('.launch-modal-agent');
    await expect(tiles).toHaveCount(2);
    await tiles.filter({ hasText: 'Codex' }).click();
    const alert = form.getByRole('alert');
    await expect(alert).toContainText('Codex n’est pas installé sur ce PC.');
    await expect(form.getByRole('button', { name: /^Lancer/ })).toHaveAttribute('aria-disabled', 'true');
    await shot(page, `lancer-${theme}`);
    await alert.getByRole('button', { name: 'L’installer' }).click();
    await expect(page.locator('.set-card').first().getByRole('heading', { name: 'Agents' })).toBeVisible();
  });

  test(`an npm Codex: « Version npm » with why, and the form says Ledge cannot launch it (sheet §4 bis); ${theme}`, async ({ page }) => {
    await boot(page, { theme, agents: [MISSING[0]!, { tool: 'codex', found: false, shim: 'npm' } as AgentStatus] });
    await settingsGeneral(page);
    const card = page.locator('.set-card').first();
    await expect(card).toContainText('Version npm');
    await expect(card).toContainText('Ledge ne peut pas lancer le Codex installé avec npm. « Installer » ajoute la version officielle, sans toucher à celle de npm.');
    await card.screenshot({ path: `e2e/.results/windows-native-agents-npm-${theme}.png` });
    await page.keyboard.press('Escape');
    await page.locator('.ide-dock').getByRole('button', { name: 'Nouvelle session (N)' }).first().click();
    const form = page.locator('.launch-modal');
    await form.locator('.launch-modal-agent').filter({ hasText: 'Codex' }).click();
    await expect(form.getByRole('alert')).toContainText('Ledge ne peut pas lancer le Codex installé avec npm.');
    await form.screenshot({ path: `e2e/.results/windows-native-lancer-npm-${theme}.png` });
  });

  test(`Réglages › Machines speaks of this PC, never of WSL (scene 6); ${theme}`, async ({ page }) => {
    await boot(page, { theme });
    await settingsGeneral(page);
    await page.locator('.settings-nav').getByRole('button', { name: 'Machines', exact: true }).click();
    await expect(page.getByText('Local · Windows')).toBeVisible();
    // This PC's machine, untouched « Local », reads « Ce PC » as in the mockup's scene 6.
    await expect(page.locator('.machine-entry').first().locator('strong').first()).toHaveText('Ce PC');
    await expect(page.locator('.settings-page, main').first()).not.toContainText(/WSL/);
    await shot(page, `machines-${theme}`);
  });

  test(`a session, « Nouveau terminal »: PowerShell, Invite de commandes, Git Bash and the EC2 over SSH, no WSL, no « Ledge » (scene 3); ${theme}`, async ({ page }) => {
    // The EC2 is a Linux machine reached over SSH, as in the mockup.
    await fakeRemote(page, 'ec2', [], { daemon: { version: '0.83.0', install: 'npm', systemd: true } as DaemonInfo });
    await boot(page, { theme, gitBash: true, machines: [{ id: 'local', label: 'Local' }, { id: 'ec2', label: 'EC2', ssh: 'ec2' }] });
    await page.locator('.ide-explorer').getByRole('button', { name: /^Rex/ }).first().dblclick();
    await expect(page.locator('.cw-say').filter({ hasText: 'Le plan est dans' })).toBeVisible();
    await page.keyboard.press('Control+j');
    const panel = page.getByRole('region', { name: 'Panneau du bas' });
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: 'Nouveau terminal' }).click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText([/PowerShell/, /Invite de commandes/, /Git Bash/, /SSH · EC2/]);
    await shot(page, `session-terminal-${theme}`);
  });

  test(`a session of this PC: no document card, its path is text, no browser pill (mockup §7); ${theme}`, async ({ page }) => {
    await boot(page, { theme });
    await page.locator('.ide-explorer').getByRole('button', { name: /^Rex/ }).first().dblclick();
    const say = page.locator('.cw-say').filter({ hasText: 'Le plan est dans' });
    await expect(say).toBeVisible();
    await expect(say.locator('.document-card')).toHaveCount(0);
    await expect(say.locator('a')).toHaveCount(0);
    await expect(page.locator('.ide-bar-browser')).toHaveCount(0);
    await shot(page, `session-${theme}`);
  });

  test(`the normal installer on a PC without WSL: « Ce PC n’a pas WSL » and the download of the « sans WSL » one (mockup §9, scene 9); ${theme}`, async ({ page }) => {
    await boot(page, { theme, kind: 'standard', none: true, daemon: { state: 'stopped', retryAt: Date.now() + 28_000 } });
    const notice = page.getByRole('alert').filter({ hasText: 'Ce PC n’a pas WSL' });
    await expect(notice).toContainText('Cette version de Ledge Desktop a besoin de WSL. Sans WSL, installe la version sans WSL : elle apporte Ledge, Node et Git.');
    // It replaces the stopped notice the supervisor's retries would otherwise show forever.
    await expect(page.getByText('Ledge s’est arrêté sur ce PC')).toHaveCount(0);
    await shot(page, `sans-wsl-manquant-${theme}`);
    await notice.getByRole('button', { name: 'Télécharger la version sans WSL' }).click();
    expect(await page.evaluate(() => (window as unknown as { __ledgeOpened: string[] }).__ledgeOpened))
      .toEqual(['https://github.com/kl-ledge/ledge/releases/latest/download/Ledge.Desktop_x64-no-wsl-setup.exe']);
  });

  test(`the « sans WSL » build: À propos reads « Ledge Desktop · sans WSL », no notice (mockup §9, scene 10); ${theme}`, async ({ page }) => {
    await boot(page, { theme, kind: 'no-wsl' });
    // No « Ce PC n’a pas WSL »: this build runs Ledge here (the page keeps an empty alert region for its toasts).
    await expect(page.getByRole('alert').filter({ hasText: 'WSL' })).toHaveCount(0);
    await settingsGeneral(page);
    await page.getByRole('navigation', { name: 'Sections des réglages' }).getByRole('button', { name: /^À propos/ }).click();
    await expect(page.locator('.version-list dt').first()).toHaveText('Ledge Desktop · sans WSL');
    await shot(page, `a-propos-sans-wsl-${theme}`);
  });

  test(`Ledge stopped: the countdown, the log, « Relancer maintenant », then « Ledge a redémarré » (scene 8); ${theme}`, async ({ page }) => {
    await boot(page, { theme, daemon: { state: 'running' } });
    await emit(page, { state: 'stopped', retryAt: Date.now() + 30_000 });
    const notice = page.getByRole('alert').filter({ hasText: 'Ledge s’est arrêté sur ce PC' });
    await expect(notice).toContainText(/relance dans (29|30) s/);
    await expect(notice).toContainText('%USERPROFILE%\\.ledge\\desktop.log');
    await shot(page, `ledge-arrete-${theme}`);
    await notice.getByRole('button', { name: 'Relancer maintenant' }).click();
    expect(await page.evaluate(() => (window as unknown as { __ledgeNativeRestarts?: number }).__ledgeNativeRestarts)).toBe(1);
    await emit(page, { state: 'starting' });
    await emit(page, { state: 'running' });
    await expect(notice).toHaveCount(0);
    await expect(page.getByText('Ledge a redémarré sur ce PC. Tes sessions ont continué.')).toBeVisible();
  });
}
