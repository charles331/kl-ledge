import type { Page } from '@playwright/test';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';

// Settings › Dictée (docs/mockups/voice-dictation, boards 1 to 4b, approved by the owner on 2026-12-21, with the owner's rulings
// of the same day for the states the boards do not draw). The page is given a stand-in for the Tauri shell: its voice commands
// answer from `window.__voice`, and the test emits the shell's `ledge://voice-*` events. SHOTS=<dir> saves each state, zoomed,
// light and dark, to compare with the boards.
test.use({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2 });
test.setTimeout(120_000);

const TURBO = 1_624_555_275;
const SMALL = 487_601_967;
const GIB = 2 ** 30;
type Status = { available: boolean; models: { turbo: boolean; small: boolean }; loaded: string | null; accel: string | null; accelReason: null; download: unknown };
type Probe = { gpu: string | null; freeBytes: number; needBytes: number; metered: boolean; folder: string };
const OFF: Status = { available: true, models: { turbo: false, small: false }, loaded: null, accel: null, accelReason: null, download: null };
const READY: Status = { ...OFF, models: { turbo: true, small: false }, loaded: 'turbo', accel: 'gpu' };
const PROBE: Probe = { gpu: 'AMD Radeon RX 7900 XTX', freeBytes: 210e9 + TURBO, needBytes: TURBO + GIB, metered: false, folder: 'C:\\Users\\me\\AppData\\Local\\Ledge\\models' };
const running = (over: Record<string, unknown> = {}) => ({ model: 'turbo', done: 684e6, total: TURBO, bps: 38e6, state: 'running', ...over });

/** The shell's stand-in: event listeners by name, the voice commands, and quiet answers for every other command. */
async function fakeShell(page: Page, status: Status, probe: Probe | null) {
  await page.addInitScript(([initial, p]) => {
    const w = window as unknown as Record<string, unknown>;
    const callbacks = new Map<number, (data: unknown) => void>();
    const listeners = new Map<string, number[]>();
    let next = 1;
    const voice = { status: initial, probe: p, calls: [] as string[] };
    w.__voice = voice;
    w.__voiceEmit = (event: string, payload: unknown) => {
      for (const id of listeners.get(`ledge://voice-${event}`) ?? []) callbacks.get(id)?.({ event: `ledge://voice-${event}`, id, payload });
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (event: string, id: number) => { listeners.set(event, (listeners.get(event) ?? []).filter(x => x !== id)); },
    };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      transformCallback: (cb: (data: unknown) => void) => { const id = next++; callbacks.set(id, cb); return id; },
      unregisterCallback: (id: number) => { callbacks.delete(id); },
      convertFileSrc: (s: string) => s,
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        if (cmd === 'plugin:event|listen') {
          const event = args.event as string;
          listeners.set(event, [...(listeners.get(event) ?? []), args.handler as number]);
          return args.handler;
        }
        if (cmd.startsWith('voice_')) voice.calls.push(cmd);
        if (cmd === 'voice_status') return voice.status;
        if (cmd === 'voice_probe') {
          if (!voice.probe) throw 'unavailable';
          const v = voice.probe as Probe;
          return { ...v, needBytes: (args.model === 'small' ? 487_601_967 : 1_624_555_275) + 2 ** 30 };
        }
        if (cmd === 'voice_devices') return [{ id: 'usb', name: 'Micro USB' }];
        if (cmd === 'daemon_token') return { kind: 'token', token: 'e2e' };
        return null;
      },
    };
  }, [status, probe] as const);
}

async function open(page: Page, o: { theme: 'dark' | 'light'; prefs?: Record<string, unknown>; status?: Status; probe?: Probe | null }) {
  await seedAtelier(page);
  await page.addInitScript(([theme, prefs]) => {
    try {
      localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', theme as string);
      localStorage.setItem('ledge.dictation', JSON.stringify(prefs));
    } catch { /* ignore */ }
  }, [o.theme, { enabled: false, vocabulary: ['kl-ledge', 'OpenRig', 'Tauri', 'worktree', 'pnpm', 'vitest'], ...o.prefs }] as const);
  await fakeShell(page, o.status ?? OFF, o.probe === undefined ? PROBE : o.probe);
  await fakeDaemon(page, [session('otto', { name: 'Otto', project: 'ledge', cwd: '/w/ledge', state: 'idle' })]);
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Control+,');
  await page.locator('.settings-nav').getByRole('button', { name: /^Dictée/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dictée' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const emit = (page: Page, event: string, payload: unknown) =>
  page.evaluate(([e, p]) => (window as unknown as { __voiceEmit(e: string, p: unknown): void }).__voiceEmit(e as string, p), [event, payload] as const);
const setStatus = (page: Page, s: Status) => page.evaluate(v => { (window as unknown as { __voice: { status: unknown } }).__voice.status = v; }, s);

/** The settings page (nav and content), or the dialog over it. */
async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  const box = (await page.locator('.settings-page').boundingBox())!;
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, clip: { x: box.x, y: box.y, width: Math.min(box.width, 1040), height: Math.min(box.height, 940) } });
}

for (const theme of ['dark', 'light'] as const) {
  test(`board 1, 2 and 3: off, confirm, download (${theme})`, async ({ page }) => {
    await open(page, { theme });
    await expect(page.getByText('Il restera 210 Go libres sur C:.')).toBeVisible();
    await shot(page, `1-off-${theme}`);
    await page.getByRole('switch', { name: 'Activer la dictée' }).click();
    const dialog = page.getByRole('dialog', { name: 'Télécharger le modèle de dictée ?' });
    await expect(dialog.getByRole('button', { name: 'Télécharger et activer' })).toBeEnabled();
    await shot(page, `2-confirm-${theme}`);
    await dialog.getByRole('button', { name: 'Télécharger et activer' }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __voice: { calls: string[] } }).__voice.calls)).toContain('voice_download_start');
    await setStatus(page, { ...OFF, download: running() });
    await emit(page, 'download', running());
    await expect(page.getByText('Téléchargement du modèle · 42 %')).toBeVisible();
    await shot(page, `3-download-${theme}`);
    await emit(page, 'download', running({ state: 'paused' }));
    await expect(page.getByText('Téléchargement du modèle · en pause · 42 %')).toBeVisible();
    await shot(page, `3-paused-${theme}`);
    await emit(page, 'download', running({ done: TURBO, state: 'verifying' }));
    await expect(page.getByText('Vérification du fichier…')).toBeVisible();
    await shot(page, `3-verifying-${theme}`);
    await setStatus(page, { ...OFF, download: running({ state: 'error', error: 'checksum' }) });
    await emit(page, 'download', running({ state: 'error', error: 'checksum' }));
    await expect(page.getByText('Téléchargement du modèle · échec')).toBeVisible();
    await shot(page, `3-error-${theme}`);
  });

  test(`board 2 with too little space, and metered (${theme})`, async ({ page }) => {
    await open(page, { theme, probe: { ...PROBE, freeBytes: 2e9, metered: true } });
    await page.getByRole('switch', { name: 'Activer la dictée' }).click();
    await expect(page.getByRole('dialog').getByText(/^Il manque/)).toBeVisible();
    await shot(page, `2-space-metered-${theme}`);
  });

  test(`board 2 metered only (${theme})`, async ({ page }) => {
    await open(page, { theme, probe: { ...PROBE, metered: true } });
    await page.getByRole('switch', { name: 'Activer la dictée' }).click();
    await expect(page.getByRole('dialog').getByText(/Connexion limitée/)).toBeVisible();
    await shot(page, `2-metered-${theme}`);
  });

  test(`board 4 and 4b: ready, switching (${theme})`, async ({ page }) => {
    await open(page, { theme, prefs: { enabled: true }, status: READY });
    await expect(page.getByText('Précis · large-v3-turbo · 1,6 Go')).toBeVisible();
    await emit(page, 'level', { rms: 0.08 });
    await shot(page, `4-ready-${theme}`);
    await page.getByRole('button', { name: 'Changer' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Télécharger et activer' })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Télécharger et activer' }).click();
    const sw = { model: 'small', done: 284e6, total: SMALL, bps: 41e6, state: 'running' };
    await setStatus(page, { ...READY, download: sw });
    await emit(page, 'download', sw);
    await expect(page.getByText('Passage au modèle Léger · 58 %')).toBeVisible();
    await shot(page, `4b-switch-${theme}`);
  });

  test(`no graphics card, and an engine-less build (${theme})`, async ({ page }) => {
    await open(page, { theme, probe: { ...PROBE, gpu: null } });
    await expect(page.getByText('Le processeur fera le travail.')).toBeVisible();
    await shot(page, `1-no-gpu-${theme}`);
  });

  test(`ready without a graphics card (${theme})`, async ({ page }) => {
    await open(page, { theme, prefs: { enabled: true }, status: READY, probe: { ...PROBE, gpu: null } });
    await expect(page.getByRole('radiogroup', { name: 'Accélération' })).toBeVisible();
    await shot(page, `4-no-gpu-${theme}`);
  });

  test(`unavailable (${theme})`, async ({ page }) => {
    await open(page, { theme, status: { ...OFF, available: false }, probe: null });
    await expect(page.getByText('La dictée n’est pas disponible sur cette version de Ledge.')).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Activer la dictée' })).toBeDisabled();
    await shot(page, `1-unavailable-${theme}`);
  });
}
