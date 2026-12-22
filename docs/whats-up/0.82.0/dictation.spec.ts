import type { Projects, Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { realFonts } from './fonts';
import { fakeVoice } from './voice';
import { installCursor, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? » 0.82.0, item `dictation` (spec docs/superpowers/specs/2026-12-21-voice-dictation-design.md §5.8, mockup
// docs/mockups/voice-dictation): Settings › Dictée off with what turning it on will do, the confirmation, the download, ready;
// then the reply field, Ctrl+Espace held, the words coming in, released. The engine is e2e/voice.ts's fake, which plays the
// download and the dictation by itself. Master copy: runs from apps/desktop/e2e/ (README):
//   V=0.82.0 ID=dictation E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/frame.ts $E2E/zz-frame.ts
//   cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-frame.ts $E2E/zz-whats-up-$ID.spec.ts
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

  // The frame: the settings page's switch and its explanation, the dialog, the download, then Mila's reply field.
  const toggle = page.getByRole('switch', { name: 'Activer la dictée' });
  const first = [page.getByRole('heading', { level: 1, name: 'Dictée' }), page.getByText('Avant d’activer'), toggle];
  const rest = await restPoint(page, first);
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  await page.waitForTimeout(400);

  const shot = await shoot(page, 'dictation', first, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // 1. Off by default, and the page says what turning it on will do.
  await shot.caption('La dictée est éteinte : la page dit ce que l’activer va faire');
  await p.over(page.getByText('Avant d’activer'), 900);
  await pause(2600);

  // 2. The confirmation, with the model to download.
  await shot.caption('Active-la et confirme le téléchargement du modèle');
  await pause(900);
  await p.click(toggle, 800);
  const dialog = page.getByRole('dialog', { name: 'Télécharger le modèle de dictée ?' });
  await expect(dialog).toBeVisible();
  await shot.look(dialog, 700);
  // The dialog's button sits at its bottom: the caption moves to the frame's top while it is open.
  await shot.caption('Active-la et confirme le téléchargement du modèle', { top: true });
  await pause(1000);
  await p.click(dialog.getByRole('button', { name: 'Télécharger et activer' }), 800);

  // 3. The download, then ready.
  await shot.caption('Le modèle se télécharge, une seule fois');
  const download = page.getByText(/^Téléchargement du modèle · \d+ %$/);
  await expect(download).toBeVisible();
  await shot.look([toggle, download], 700);
  await expect(page.getByText('Précis · large-v3-turbo · 1,6 Go')).toBeVisible({ timeout: 15_000 });
  await shot.caption('La dictée est prête');
  await pause(1800);

  // 4. The reply field: Ctrl+Espace held, the words come in as they are heard.
  await shot.caption('Dans le champ de réponse, maintiens Ctrl+Espace et parle', { top: true });
  const mila = page.locator('.ide-explorer').getByRole('button', { name: /^Mila/ }).first();
  const toMila = shot.look(mila, 800);
  await p.over(mila, 800); await toMila;
  await mila.dblclick();
  const field = page.locator('.session-reply textarea');
  await expect(field).toBeVisible({ timeout: 20_000 });
  await shot.look(page.locator('.session-reply'), 800);
  await p.click(field, 800);
  await pause(1600);
  await page.keyboard.down('Control');
  await page.keyboard.down('Space');
  await expect(field).toHaveValue(PARTIALS.at(-1)!.stable + PARTIALS.at(-1)!.tail, { timeout: 15_000 });
  await pause(500);

  // 5. Released: the final text, transcribed on this PC.
  await page.keyboard.up('Space');
  await page.keyboard.up('Control');
  await shot.caption('Relâche : le texte est là, transcrit sur ce PC', { top: true });
  await expect(field).toHaveValue(FINAL);
  await pause(2400);

  await shot.stop();
});
