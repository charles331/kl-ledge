import type { Page } from '@playwright/test';
import type { Projects, Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { realFonts } from './fonts';
import { fakeVoice } from './voice';
import { installCursor, Pointer, record } from './zz-rec';

// « What's up ? » 0.82.0, item `dictation` (spec docs/superpowers/specs/2026-12-21-voice-dictation-design.md §5.8, mockup
// docs/mockups/voice-dictation): Settings › Dictée off with what turning it on will do, the confirmation, the download, ready;
// then the reply field, Ctrl+Espace held, the words coming in, released. The engine is e2e/voice.ts's fake, which plays the
// download and the dictation by itself. Master copy: runs from apps/desktop/e2e/ (README):
//   V=0.82.0 ID=dictation E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

const PROJECTS: Projects = { projects: [
  { id: 'relais', name: 'relais', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/relais' }] }
], rules: [] };

const MILA: Session = session('mila', {
  name: 'Mila', tool: 'claude', project: 'relais', cwd: '/w/relais', branch: 'feat/retry-queue', model: 'claude-opus-5-5',
  context: { used: 48_000, window: 200_000, at: at(0) }, state: 'idle', topic: 'File de nouvelles tentatives'
});

const THREAD: ThreadItem[] = [
  { kind: 'prompt', id: 'm1', at: at(-900), turn: 1, text: 'Ajoute une file de nouvelles tentatives pour les envois en échec, avec ses tests.' },
  { kind: 'tool', id: 'm2', at: at(-890), turn: 1, tool: 'Read', label: '/w/relais/apps/relay/src/push/send.ts', status: 'success', files: [], durationMs: 200 },
  { kind: 'reply', id: 'm3', at: at(-860), turn: 1, text: 'C’est fait : les envois en échec sont gardés en mémoire et retentés trois fois, espacés. Trois tests couvrent la file.' }
];

const FINAL = 'Relance les tests du relais et dis-moi lesquels échouent.';
const WORDS = FINAL.replace(/\.$/, '').split(' ');
/** What Whisper hears as the words come: the confirmed start, then a revisable tail of two words. */
const PARTIALS = WORDS.map((_, i) => {
  const heard = WORDS.slice(0, i + 1);
  const cut = Math.max(0, heard.length - 2);
  return { stable: heard.slice(0, cut).join(' '), tail: (cut ? ' ' : '') + heard.slice(cut).join(' ') };
});

test('what\'s up: dictation', async ({ page }) => {
  await seedAtelier(page);
  await realFonts(page);
  await page.addInitScript(() => {
    try {
      localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark');
      localStorage.setItem('ledge.dictation', JSON.stringify({ enabled: false, seen: true }));
    } catch { /* about:blank */ }
  });
  await installCursor(page, { x: 900, y: 650 });
  await fakeVoice(page, {
    status: { available: true, models: { turbo: false, small: false }, loaded: null, accel: null, accelReason: null, download: null },
    probe: { gpu: 'Radeon RX 7800', freeBytes: 212e9, needBytes: 0, metered: false, folder: 'C:\\Users\\moi\\AppData\\Local\\Ledge\\models' },
    devices: [{ id: 'usb', name: 'Micro USB' }],
    engine: { download: { steps: 14, everyMs: 220, bps: 62e6 }, dictation: { partials: PARTIALS, final: FINAL, everyMs: 330 } },
  });
  await fakeDaemon(page, [MILA], { projects: PROJECTS, threads: { mila: THREAD } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Control+,');
  await page.locator('.settings-nav').getByRole('button', { name: /^Dictée/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dictée' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const p = new Pointer(page, 900, 650);
  await p.park();
  await page.waitForTimeout(400);

  // The caption sits in the empty right part of the tab strip: it never covers the page, the dialog or the reply field.
  const cap = { x: Math.round(1440 * 0.64), y: 37, px: 19 };
  const stop = await record(page, 'dictation', { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // 1. Off by default, and the page says what turning it on will do.
  await caption(page, 'La dictée est éteinte : la page dit ce que l’activer va faire', cap);
  await p.over(page.getByText('Avant d’activer'), 900);
  await pause(2600);

  // 2. The confirmation, with the model to download.
  await caption(page, 'Active-la et confirme le téléchargement du modèle', cap);
  await pause(900);
  await p.click(page.getByRole('switch', { name: 'Activer la dictée' }), 800);
  const dialog = page.getByRole('dialog', { name: 'Télécharger le modèle de dictée ?' });
  await expect(dialog).toBeVisible();
  await pause(1600);
  await p.click(dialog.getByRole('button', { name: 'Télécharger et activer' }), 800);

  // 3. The download, then ready.
  await caption(page, 'Le modèle se télécharge, une seule fois', cap);
  await expect(page.getByText(/^Téléchargement du modèle · \d+ %$/)).toBeVisible();
  await expect(page.getByText('Précis · large-v3-turbo · 1,6 Go')).toBeVisible({ timeout: 15_000 });
  await caption(page, 'La dictée est prête', cap);
  await pause(1800);

  // 4. The reply field: Ctrl+Espace held, the words come in as they are heard.
  await caption(page, 'Dans le champ de réponse, maintiens Ctrl+Espace et parle', cap);
  await p.to(130, 200, 700);
  await page.locator('.ide-explorer').getByRole('button', { name: /^Mila/ }).first().dblclick();
  const field = page.locator('.session-reply textarea');
  await expect(field).toBeVisible({ timeout: 20_000 });
  await p.click(field, 800);
  await pause(1600);
  await page.keyboard.down('Control');
  await page.keyboard.down('Space');
  await expect(field).toHaveValue(PARTIALS.at(-1)!.stable + PARTIALS.at(-1)!.tail, { timeout: 15_000 });
  await pause(500);

  // 5. Released: the final text, transcribed on this PC.
  await page.keyboard.up('Space');
  await page.keyboard.up('Control');
  await caption(page, 'Relâche : le texte est là, transcrit sur ce PC', cap);
  await expect(field).toHaveValue(FINAL);
  await pause(2400);

  await stop();
});

/** The step's caption, burned into the frames at the top of the filmed frame, above what it explains. */
async function caption(page: Page, text: string, at: { x: number; y: number; px: number }): Promise<void> {
  await page.evaluate(([t, a]) => {
    let el = document.getElementById('zz-caption');
    if (!el) {
      el = Object.assign(document.createElement('div'), { id: 'zz-caption' });
      el.style.cssText = `position:fixed;left:${a.x}px;top:${a.y}px;transform:translateX(-50%);z-index:2147483646;` +
        `padding:5px 13px;border-radius:9px;background:rgba(20,18,16,.88);color:#fff;font:500 ${a.px}px/1.3 system-ui,sans-serif;` +
        'text-align:center;pointer-events:none;transition:opacity .2s;white-space:nowrap;box-shadow:0 4px 16px rgba(0,0,0,.35)';
      document.body.append(el);
    }
    el.textContent = t; el.style.opacity = t ? '1' : '0';
  }, [text, at] as const);
}
