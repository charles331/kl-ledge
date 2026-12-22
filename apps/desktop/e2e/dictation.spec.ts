import type { Page } from '@playwright/test';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { fakeVoice, voiceCalls, type FakeVoice } from './voice';
import type { VoiceStatus } from '../src/voice/types';

// Local dictation end to end, with a fake engine that plays the shell's side by itself (e2e/voice.ts): Settings › Dictée turned
// on, the model downloaded, then the reply field dictated into with Ctrl+Space held. The finer states of each screen are
// settings-dictation.spec.ts and voice-dictation.spec.ts; this spec checks that they chain.
test.setTimeout(90_000);

const OFF: VoiceStatus = { available: true, models: { turbo: false, small: false }, loaded: null, accel: null, accelReason: null, download: null };
const READY: VoiceStatus = { ...OFF, models: { turbo: true, small: false }, loaded: 'turbo', accel: 'gpu' };
const PROBE = { gpu: 'AMD Radeon RX 7900 XTX', freeBytes: 210e9, needBytes: 0, metered: false, folder: 'C:\\Users\\me\\AppData\\Local\\Ledge\\models' };
const ENGINE: NonNullable<FakeVoice['engine']> = {
  download: { steps: 4, everyMs: 150, bps: 38e6 },
  dictation: { partials: [{ stable: '', tail: 'relance' }, { stable: 'relance les', tail: ' tests' }], final: 'relance les tests e2e', everyMs: 120 },
};

const otto = session('otto', { name: 'Otto', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'main', state: 'idle' });

async function open(page: Page, o: { enabled: boolean; status: VoiceStatus }) {
  await seedAtelier(page);
  await page.addInitScript(enabled => {
    try {
      localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark');
      localStorage.setItem('ledge.dictation', JSON.stringify({ enabled, seen: true }));
    } catch { /* ignore */ }
  }, o.enabled);
  await fakeVoice(page, { status: o.status, probe: PROBE, engine: ENGINE });
  await fakeDaemon(page, [otto]);
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
}

async function openOtto(page: Page) {
  await page.locator('.ide-explorer').getByRole('button', { name: /^Otto/ }).first().dblclick();
  await expect(page.locator('.session-page')).toBeVisible({ timeout: 20_000 });
}

const field = (page: Page) => page.locator('.session-reply textarea');

/** Holds Ctrl+Space (both keys: letting go of either ends the dictation) until `until` holds, then lets go. */
async function hold(page: Page, until: () => Promise<void>) {
  await page.keyboard.down('Control');
  await page.keyboard.down('Space');
  await until();
  await page.keyboard.up('Space');
  await page.keyboard.up('Control');
}

test('dictation flow from settings to text', async ({ page }) => {
  await open(page, { enabled: false, status: OFF });
  await page.keyboard.press('Control+,');
  await page.locator('.settings-nav').getByRole('button', { name: /^Dictée/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dictée' })).toBeVisible();
  await page.getByRole('switch', { name: 'Activer la dictée' }).click();
  const dialog = page.getByRole('dialog', { name: 'Télécharger le modèle de dictée ?' });
  await dialog.getByRole('button', { name: 'Télécharger et activer' }).click();
  await expect(page.getByText(/^Téléchargement du modèle · \d+ %$/)).toBeVisible();
  await expect(page.getByText('Précis · large-v3-turbo · 1,6 Go')).toBeVisible();
  await expect.poll(() => voiceCalls(page)).toContain('voice_load');

  await openOtto(page);
  const ta = field(page);
  await ta.click();
  await page.keyboard.type('Peux-tu ');
  await hold(page, async () => {
    await expect(page.locator('.cw-listen')).toBeVisible();
    // The last partial: its tail is still revisable, drawn paler, until the final replaces it.
    await expect(ta).toHaveValue('Peux-tu relance les tests');
    await expect(page.locator('.cw-dict-mirror .cw-tail')).toHaveText(' tests');
  });
  await expect(ta).toHaveValue('Peux-tu relance les tests e2e');
  await expect(page.locator('.cw-listen')).toHaveCount(0);
  await expect(ta).toBeFocused();
});

test('one undo removes the whole dictation', async ({ page }) => {
  await open(page, { enabled: true, status: READY });
  await openOtto(page);
  const ta = field(page);
  await ta.click();
  await page.keyboard.type('Peux-tu ');
  await hold(page, () => expect(ta).toHaveValue('Peux-tu relance les tests'));
  await expect(ta).toHaveValue('Peux-tu relance les tests e2e');
  await page.keyboard.press('Control+z');
  await expect(ta).toHaveValue('Peux-tu ');
});

test('Escape cancels', async ({ page }) => {
  await open(page, { enabled: true, status: READY });
  await openOtto(page);
  const ta = field(page);
  await ta.click();
  await page.keyboard.type('Peux-tu ');
  await page.keyboard.down('Control');
  await page.keyboard.down('Space');
  await expect(ta).toHaveValue('Peux-tu relance les tests');
  await page.keyboard.press('Escape');
  await page.keyboard.up('Space');
  await page.keyboard.up('Control');
  await expect(ta).toHaveValue('Peux-tu ');
  await expect(page.locator('.cw-listen')).toHaveCount(0);
  await expect.poll(() => voiceCalls(page)).toContain('voice_cancel');
  // Nothing the engine still had in flight reaches the field once cancelled.
  await page.waitForTimeout(500);
  await expect(ta).toHaveValue('Peux-tu ');
  await expect(page.locator('.session-page')).toBeVisible();
});
