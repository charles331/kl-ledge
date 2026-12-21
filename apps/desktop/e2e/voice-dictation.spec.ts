import type { Page } from '@playwright/test';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';

// Local dictation in the reply field (docs/mockups/voice-dictation, board 5, approved by the owner on 2026-12-21). The page is
// given a stand-in for the Tauri shell: its voice commands answer from `window.__voice`, and the test emits the shell's
// `ledge://voice-*` events. In Chromium, the final text goes in with execCommand('insertText'), which jsdom only stubs: here
// one Ctrl+Z must give the field back as it was before the dictation. SHOTS=<dir> saves each state of the field, zoomed,
// light and dark, to compare with board 5.
test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
test.setTimeout(90_000);

const otto = session('otto', { name: 'Otto', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'main', state: 'idle' });

type Status = { available: boolean; models: { turbo: boolean; small: boolean }; loaded: string | null; accel: string | null; accelReason: null; download: unknown };
const READY: Status = { available: true, models: { turbo: true, small: false }, loaded: 'turbo', accel: 'gpu', accelReason: null, download: null };

/** The shell's stand-in: event listeners by name, the voice commands, and quiet answers for every other command. */
async function fakeShell(page: Page, status: Status) {
  await page.addInitScript(initial => {
    const w = window as unknown as Record<string, unknown>;
    const callbacks = new Map<number, (data: unknown) => void>();
    const listeners = new Map<string, number[]>();
    let next = 1;
    const voice = { status: initial, calls: [] as string[] };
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
      convertFileSrc: (p: string) => p,
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        if (cmd === 'plugin:event|listen') {
          const event = args.event as string;
          listeners.set(event, [...(listeners.get(event) ?? []), args.handler as number]);
          return args.handler;
        }
        if (cmd.startsWith('voice_') || cmd === 'open_mic_privacy') voice.calls.push(cmd);
        if (cmd === 'voice_status') return voice.status;
        if (cmd === 'voice_devices') return [];
        if (cmd === 'daemon_token') return { kind: 'token', token: 'e2e' };
        return null;
      },
    };
  }, status);
}

async function open(page: Page, o: { theme?: 'dark' | 'light'; enabled?: boolean; status?: Status; projects?: boolean } = {}) {
  await seedAtelier(page);
  await page.addInitScript(([theme, enabled]) => {
    try {
      localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', theme as string);
      localStorage.setItem('ledge.dictation', JSON.stringify({ enabled, seen: true }));
    } catch { /* ignore */ }
  }, [o.theme ?? 'dark', o.enabled ?? true] as const);
  await fakeShell(page, o.status ?? READY);
  await fakeDaemon(page, [otto], o.projects ? { projects: twoProjects } : undefined);
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.locator('.ide-explorer').getByRole('button', { name: /^Otto/ }).first().dblclick();
  await expect(page.locator('.session-page')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
}

const emit = (page: Page, event: string, payload: unknown) =>
  page.evaluate(([e, p]) => (window as unknown as { __voiceEmit(e: string, p: unknown): void }).__voiceEmit(e as string, p), [event, payload] as const);
const field = (page: Page) => page.locator('.session-reply textarea');
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __voice: { calls: string[] } }).__voice.calls);

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(250);
  const box = (await page.locator('.ide-reply.session-reply').boundingBox())!;
  // The tooltip rises above the field: the shot takes 60 px over it.
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, clip: { x: box.x, y: box.y - 60, width: box.width, height: box.height + 60 } });
}

test('a final dictated over a selection is one undo step: Ctrl+Z gives the field back as it was', async ({ page }) => {
  await open(page);
  const ta = field(page);
  await ta.click();
  await page.keyboard.type('Bonjour le monde');
  await ta.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(8, 16));
  await page.keyboard.down('Control');
  await page.keyboard.press('Space');
  await expect(page.locator('.cw-listen')).toBeVisible();
  await emit(page, 'state', { phase: 'listening' });
  await emit(page, 'partial', { stable: 'tout', tail: ' le' });
  await expect(ta).toHaveValue('Bonjour tout le');
  await expect(page.locator('.cw-dict-mirror .cw-tail')).toHaveText(' le');
  await page.keyboard.up('Control');
  await expect.poll(() => calls(page)).toContain('voice_stop');
  await emit(page, 'state', { phase: 'transcribing' });
  await emit(page, 'final', { text: 'tout le monde' });
  await emit(page, 'state', { phase: 'idle' });
  await expect(ta).toHaveValue('Bonjour tout le monde');
  await expect(page.locator('.cw-listen')).toHaveCount(0);
  await expect(ta).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(ta).toHaveValue('Bonjour le monde');
  expect(await ta.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([8, 16]);
});

for (const theme of ['dark', 'light'] as const) {
  test(`the reply field's dictation states, as board 5 draws them (${theme})`, async ({ page }) => {
    await open(page, { theme });
    const ta = field(page);
    const mic = page.locator('.cw-tools .cw-mic');
    // 01 Idle: the tooltip says the shortcut.
    await mic.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Dicter · maintenir Ctrl Espace');
    await expect(page.getByRole('tooltip')).toBeVisible();
    await shot(page, `01-idle-${theme}`);
    // 02 Listening: confirmed words in ink, the tail paler, the time, the level and the hint.
    await ta.click();
    await page.keyboard.type('Peux-tu relancer les tests vitest sur le worktree kl-ledge et');
    await page.keyboard.down('Control');
    await page.keyboard.press('Space');
    await emit(page, 'state', { phase: 'listening' });
    await emit(page, 'level', { rms: 0.08 });
    await emit(page, 'partial', { stable: '', tail: 'me dire lesquels échouent' });
    await expect(page.locator('.cw-listen')).toContainText('Relâchez pour finir · Échap annule');
    await expect(page.getByRole('button', { name: 'Arrêter la dictée' })).toBeVisible();
    await page.mouse.move(0, 0);
    await shot(page, `02-listening-${theme}`);
    // 03 After: plain text.
    await page.keyboard.up('Control');
    await emit(page, 'state', { phase: 'transcribing' });
    await emit(page, 'final', { text: 'me dire lesquels échouent ?' });
    await emit(page, 'state', { phase: 'idle' });
    await expect(ta).toHaveValue('Peux-tu relancer les tests vitest sur le worktree kl-ledge et me dire lesquels échouent ?');
    await shot(page, `03-after-${theme}`);
    // 02b A mic click (toggle mode): the hint says to click again.
    await ta.fill('');
    await page.locator('.cw-tools .cw-mic').click();
    await emit(page, 'state', { phase: 'listening' });
    await emit(page, 'partial', { stable: 'Relis', tail: ' la PR' });
    await expect(page.locator('.cw-listen')).toContainText('Cliquez pour finir · Échap annule');
    await page.mouse.move(0, 0);
    await shot(page, `02b-listening-click-${theme}`);
    await page.keyboard.press('Escape');
    await expect(ta).toHaveValue('');
    // 06 Windows blocks the microphone: the notice above the field that tried.
    const tryDictation = async () => { await page.keyboard.down('Control'); await page.keyboard.press('Space'); await page.keyboard.up('Control'); };
    await emit(page, 'state', { phase: 'error', error: 'mic-blocked' });
    await expect(page.locator('.cw-notice')).toHaveCount(0);
    await tryDictation();
    await emit(page, 'state', { phase: 'error', error: 'mic-blocked' });
    await expect(page.getByRole('status').filter({ hasText: 'Windows ne laisse pas' })).toBeVisible();
    await shot(page, `06-blocked-${theme}`);
    await page.getByRole('button', { name: 'Ouvrir les réglages de Windows' }).click();
    await expect.poll(() => calls(page)).toContain('open_mic_privacy');
    await expect(page.locator('.cw-notice')).toHaveCount(0);
    await ta.click();
    await tryDictation();
    await emit(page, 'state', { phase: 'error', error: 'no-device' });
    await expect(page.getByRole('status').filter({ hasText: 'Aucun micro trouvé' })).toBeVisible();
    await shot(page, `06b-no-device-${theme}`);
  });

  test(`the mic while the model downloads, and while dictation is off (${theme})`, async ({ page }) => {
    await open(page, { theme, status: { ...READY, models: { turbo: false, small: false }, loaded: null, download: { model: 'turbo', done: 42, total: 100, bps: 1, state: 'running' } } });
    const mic = page.locator('.cw-tools .cw-mic');
    await expect(mic).toBeDisabled();
    await page.locator('.cw-tools .cw-mic-wrap').hover();
    await expect(page.getByRole('tooltip')).toHaveText('Dictée : préparation du modèle, 42 %');
    await expect(page.getByRole('tooltip')).toBeVisible();
    await shot(page, `04-preparing-${theme}`);
    // The download stopped with the model still missing: greyed, and the tooltip says where to download it.
    await page.evaluate(() => { const v = (window as unknown as { __voice: { status: { download: unknown } } }).__voice; v.status = { ...v.status, download: null }; });
    await emit(page, 'download', { model: 'turbo', done: 42, total: 100, bps: 0, state: 'error', error: 'network' });
    await expect(page.getByRole('button', { name: 'Modèle absent' })).toBeVisible();
    await page.getByRole('button', { name: 'Modèle absent' }).hover();
    await expect(page.getByRole('tooltip')).toHaveText('Modèle absent · le télécharger dans Réglages');
    await shot(page, `05b-missing-${theme}`);
    // Dictation turned off: greyed; the tooltip's link and the mic both go to Settings › Dictée.
    await page.evaluate(() => { localStorage.setItem('ledge.dictation', JSON.stringify({ enabled: false, seen: true })); });
    await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'ledge.dictation' })));
    await expect(page.getByRole('button', { name: 'Dictée désactivée' })).toBeVisible();
    await page.getByRole('button', { name: 'Dictée désactivée' }).hover();
    await expect(page.getByRole('tooltip')).toHaveText('Dictée désactivée · l’activer dans Réglages');
    await shot(page, `05-off-${theme}`);
    await page.getByRole('button', { name: 'l’activer dans Réglages' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Dictée' })).toBeVisible();
  });
}

// The same mic in the first message of « Nouvelle session » (docs/mockups/voice-dictation, board 5b, not yet approved by the
// owner): idle with its tooltip, then listening, light and dark. Escape cancels the dictation and leaves the dialog open.
for (const theme of ['dark', 'light'] as const) {
  test(`the launch field's mic, idle and listening (${theme})`, async ({ page }) => {
    await open(page, { theme, projects: true });
    await page.locator('.ide-dock').getByRole('button', { name: 'Nouvelle session (N)' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Nouvelle session' });
    const ta = dialog.getByRole('textbox', { name: 'Premier message' });
    await expect(ta).toBeFocused();
    const launchShot = async (name: string) => {
      if (!process.env.SHOTS) return;
      await page.waitForTimeout(250);
      const box = (await dialog.locator('.launch-modal-dict').boundingBox())!;
      const label = (await dialog.locator('.launch-modal-fld > label.launch-modal-lbl').boundingBox())!;
      // The label beside the field, and 60 px over it for the tooltip.
      await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, clip: { x: label.x - 12, y: box.y - 60, width: box.x + box.width - label.x + 24, height: box.height + 72 } });
    };
    await dialog.locator('.launch-modal-msg .cw-mic').hover();
    await expect(page.getByRole('tooltip')).toHaveText('Dicter · maintenir Ctrl Espace');
    await launchShot(`L1-launch-idle-${theme}`);
    await ta.click();
    await page.keyboard.type('Corrige le test e2e du sélecteur de modèle et');
    await page.keyboard.down('Control');
    await page.keyboard.press('Space');
    await emit(page, 'state', { phase: 'listening' });
    await emit(page, 'level', { rms: 0.08 });
    await emit(page, 'partial', { stable: '', tail: 'relance la suite' });
    await expect(dialog.locator('.cw-listen')).toContainText('Relâchez pour finir · Échap annule');
    await expect(dialog.getByRole('button', { name: 'Arrêter la dictée' })).toBeVisible();
    await page.mouse.move(0, 0);
    await launchShot(`L2-launch-listening-${theme}`);
    await page.keyboard.up('Control');
    await page.keyboard.press('Escape');
    await expect(ta).toHaveValue('Corrige le test e2e du sélecteur de modèle et');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });
}
