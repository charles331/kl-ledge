import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { boot, closeDaemons, recordToasts, savedNotices, TWO_PROJECTS } from './helpers';
import type { VoiceDownload, VoiceProbe, VoiceStatus } from '../src/voice/types';

// The shell's voice commands, answered here: the page is Settings › Dictation as the Tauri shell would feed it.
const bridge = vi.hoisted(() => ({
  handlers: new Map<string, Set<(p: never) => void>>(),
  calls: [] as string[],
}));
vi.mock('../src/tauri/bridge', async orig => {
  const real = await orig<typeof import('../src/tauri/bridge')>();
  const log = (name: string) => (...a: unknown[]) => { bridge.calls.push(`${name}${a.length ? ` ${a.map(x => JSON.stringify(x)).join(' ')}` : ''}`); };
  return {
    ...real,
    voiceAvailable: () => true,
    voiceStatus: vi.fn(async () => null),
    voiceProbe: vi.fn(async () => null),
    voiceConfigure: vi.fn(),
    voiceLoad: vi.fn(),
    voiceUnload: vi.fn(async () => { log('voiceUnload')(); }),
    voiceStart: vi.fn(), voiceStop: vi.fn(), voiceCancel: vi.fn(),
    voiceDevices: vi.fn(async () => [{ id: 'usb', name: 'Micro USB' }]),
    voiceMeter: vi.fn(async (on: boolean) => { log('voiceMeter')(on); return null; }),
    voiceDownload: vi.fn(async (action: string, model?: string) => { log('voiceDownload')(...(model ? [action, model] : [action])); return null; }),
    voiceDeleteModel: vi.fn(async (model: string) => { log('voiceDeleteModel')(model); return null; }),
    openMicPrivacy: vi.fn(),
    onVoice: vi.fn((event: string, cb: (p: never) => void) => {
      const set = bridge.handlers.get(event) ?? new Set();
      bridge.handlers.set(event, set); set.add(cb);
      return () => { set.delete(cb); };
    }),
  };
});
import * as tauri from '../src/tauri/bridge';
import { resetDictationPrefsForTests, setDictationPrefs, loadDictationPrefs } from '../src/voice/prefs';
import { resetVoiceStoreForTests } from '../src/voice/store';
import { parseCombo } from '../src/voice/useDictation';

const mocked = tauri as unknown as Record<'voiceStatus' | 'voiceProbe' | 'voiceMeter' | 'voiceDownload', ReturnType<typeof vi.fn>>;
const TURBO = 1_624_555_275;
const GIB = 2 ** 30;
const status = (over: Partial<VoiceStatus> = {}): VoiceStatus => ({
  available: true, models: { turbo: false, small: false }, loaded: null, accel: null, accelReason: null, download: null, ...over,
});
const probe = (over: Partial<VoiceProbe> = {}): VoiceProbe => ({
  // 210 GB left once the 1.6 GB model is there.
  gpu: 'AMD Radeon RX 7900 XTX', freeBytes: 210e9 + TURBO, needBytes: TURBO + GIB, metered: false, folder: 'C:\\Users\\me\\AppData\\Local\\Ledge\\models', ...over,
});
const running = (over: Partial<VoiceDownload> = {}): VoiceDownload => ({ model: 'turbo', done: 684e6, total: TURBO, bps: 38e6, state: 'running', ...over });
const emit = (event: string, payload: unknown) => act(() => { bridge.handlers.get(event)?.forEach(cb => cb(payload as never)); });

let log: string[] = [];
beforeEach(() => {
  log = recordToasts(); localStorage.clear(); bridge.handlers.clear(); bridge.calls = [];
  resetDictationPrefsForTests(); resetVoiceStoreForTests();
  vi.clearAllMocks();
  mocked.voiceMeter.mockImplementation(async (on: boolean) => { bridge.calls.push(`voiceMeter ${on}`); return null; });
  mocked.voiceDownload.mockImplementation(async (action: string, model?: string) => { bridge.calls.push(`voiceDownload "${action}"${model ? ` "${model}"` : ''}`); return null; });
  mocked.voiceStatus.mockResolvedValue(status());
  mocked.voiceProbe.mockResolvedValue(probe());
});
afterEach(async () => { cleanup(); await closeDaemons(); });

const saved = () => savedNotices(log);
const nav = () => within(screen.getByRole('navigation', { name: 'Settings sections' }));
const sw = () => screen.getByRole('switch', { name: 'Turn on dictation' });
const page = () => within(document.querySelector('.settings-content') as HTMLElement);
const dialog = () => screen.getByRole('dialog', { name: 'Download the dictation model?' });

async function open(prefs: Parameters<typeof setDictationPrefs>[0] = {}) {
  setDictationPrefs({ seen: true, ...prefs });
  const env = await boot({ projects: TWO_PROJECTS });
  await env.user.keyboard('{Control>},{/Control}');
  await screen.findByRole('heading', { level: 1, name: 'General' });
  await env.user.click(nav().getByRole('button', { name: /^Dictation/ }));
  await screen.findByRole('heading', { level: 1, name: 'Dictation' });
  await waitFor(() => expect(mocked.voiceProbe).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
  return env;
}

describe('Settings › Dictation, off (board 1)', () => {
  it('off shows the warnings with probe values', async () => {
    await open();
    expect(sw()).toHaveAttribute('aria-checked', 'false');
    const facts = screen.getByRole('region', { name: 'Before you turn it on' });
    expect(facts).toHaveTextContent('A download of about 1.6 GB, once: the Whisper transcription model (large-v3-turbo).');
    expect(facts).toHaveTextContent('210 GB will be left free on C:. The model is kept in %LOCALAPPDATA%\\Ledge\\models and is deleted from here.');
    expect(facts).toHaveTextContent('The graphics card will do the work: AMD Radeon RX 7900 XTX found (Vulkan).');
    expect(facts).toHaveTextContent('Nothing is recorded or sent.');
    expect(screen.getByText('While off, the reply field’s mic stays visible but greyed, and clicking it leads here.')).toBeVisible();
    expect(mocked.voiceMeter).not.toHaveBeenCalled();
  });

  it('without a Vulkan card the processor does the work', async () => {
    mocked.voiceProbe.mockResolvedValue(probe({ gpu: null }));
    await open();
    expect(screen.getByRole('region', { name: 'Before you turn it on' })).toHaveTextContent('The processor will do the work. No Vulkan graphics card found. A sentence takes a few seconds.');
  });

  it('a model already on disk drops the download line', async () => {
    mocked.voiceStatus.mockResolvedValue(status({ models: { turbo: true, small: false } }));
    await open();
    await waitFor(() => expect(screen.getByRole('region', { name: 'Before you turn it on' })).not.toHaveTextContent('A download of about'));
  });

  it('an engine-less build cannot be turned on, and the facts drop what the probe could not say', async () => {
    mocked.voiceStatus.mockResolvedValue(status({ available: false }));
    mocked.voiceProbe.mockResolvedValue(null);
    await open();
    await waitFor(() => expect(sw()).toBeDisabled());
    expect(screen.getByText('Dictation is not available in this version of Ledge.')).toBeVisible();
    const facts = screen.getByRole('region', { name: 'Before you turn it on' });
    expect(facts).not.toHaveTextContent('will be left free');
    expect(facts).not.toHaveTextContent('will do the work');
    expect(facts).toHaveTextContent('The model is kept in %LOCALAPPDATA%\\Ledge\\models');
  });

  it('present model turns on without a dialog', async () => {
    mocked.voiceStatus.mockResolvedValue(status({ models: { turbo: true, small: false } }));
    const { user } = await open();
    await waitFor(() => expect(sw()).toBeEnabled());
    await user.click(sw());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(loadDictationPrefs().enabled).toBe(true);
    expect(saved()).toEqual(['Setting saved · Dictation on']);
    expect(bridge.calls.filter(c => c.startsWith('voiceDownload'))).toEqual([]);
  });
});

describe('the confirm dialog (board 2)', () => {
  it('switch on opens the confirm with the recommended model; confirming downloads it and turns dictation on', async () => {
    const { user } = await open();
    await user.click(sw());
    const d = within(dialog());
    expect(d.getByRole('radio', { name: /Accurate · 1.6 GB · recommended/ })).toBeChecked();
    expect(d.getByRole('radio', { name: /Light · 490 MB/ })).not.toBeChecked();
    expect(dialog()).toHaveTextContent('Free space on C: after210 GB');
    expect(dialog()).toHaveTextContent('AccelerationRX 7900 XTX · Vulkan');
    expect(d.queryByText(/Metered connection/)).toBeNull();
    await user.click(d.getByRole('button', { name: 'Download and turn on' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(loadDictationPrefs()).toMatchObject({ enabled: true, model: 'turbo' });
    await waitFor(() => expect(bridge.calls).toContain('voiceDownload "start" "turbo"'));
    expect(saved()).toEqual(['Setting saved · Dictation on']);
  });

  it('not enough space disables the download and says how much is missing', async () => {
    mocked.voiceProbe.mockResolvedValue(probe({ freeBytes: 2e9 }));
    const { user } = await open();
    await user.click(sw());
    await waitFor(() => expect(within(dialog()).getByRole('alert')).toHaveTextContent(`${Math.round((TURBO + GIB - 2e9) / 1e6)} MB missing`));
    expect(within(dialog()).getByRole('button', { name: 'Download and turn on' })).toBeDisabled();
  });

  it('metered connection shows the warning', async () => {
    mocked.voiceProbe.mockResolvedValue(probe({ metered: true }));
    const { user } = await open();
    await user.click(sw());
    expect(await within(dialog()).findByText('Metered connection detected. The download may count against your plan.')).toBeVisible();
  });

  it('Cancel and Escape close it, dictation stays off', async () => {
    const { user } = await open();
    await user.click(sw());
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(sw());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Dictation' })).toBeVisible();
    expect(loadDictationPrefs().enabled).toBe(false);
  });
});

describe('the confirm dialog and the keyboard', () => {
  it('Escape and Annuler give the focus back to what opened it', async () => {
    const { user } = await open();
    sw().focus();
    await user.keyboard('{Enter}');
    expect(dialog()).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sw()).toHaveFocus();
    await user.click(sw());
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(sw()).toHaveFocus();
  });

  it('confirming gives the focus back too, and « Changer » gets it back after Annuler', async () => {
    mocked.voiceStatus.mockResolvedValue(status({ models: { turbo: true, small: true }, loaded: 'turbo', accel: 'gpu' }));
    const { user } = await open({ enabled: true });
    const change = await screen.findByRole('button', { name: 'Change' });
    await user.click(change);
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(change).toHaveFocus();
    await user.click(change);
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Download and turn on' })).toBeEnabled());
    await user.click(within(dialog()).getByRole('button', { name: 'Download and turn on' }));
    expect(change).toHaveFocus();
  });

  it('Tab and Shift+Tab stay inside the dialog', async () => {
    const { user } = await open();
    await user.click(sw());
    const d = within(dialog());
    const go = d.getByRole('button', { name: 'Download and turn on' });
    await waitFor(() => expect(go).toBeEnabled());
    go.focus();
    await user.tab();
    expect(d.getByRole('radio', { name: /Accurate/ })).toHaveFocus();
    await user.tab({ shift: true });
    expect(go).toHaveFocus();
    // From the dialog box itself (where the focus lands on opening), Shift+Tab goes to its last control, not to the page behind.
    (dialog() as HTMLElement).focus();
    await user.tab({ shift: true });
    expect(go).toHaveFocus();
  });
});

describe('the download (board 3)', () => {
  it('downloading shows percent, MB, speed and time left; Pause and Annuler call the bridge', async () => {
    mocked.voiceStatus.mockResolvedValue(status({ download: running() }));
    const { user } = await open({ enabled: true });
    expect(await screen.findByText('Downloading the model · 42%')).toBeVisible();
    expect(screen.getByText('684 MB of 1.6 GB · 38 MB/s · about 25s left')).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Downloading the model' })).toHaveAttribute('aria-valuenow', '42');
    expect(screen.getByText('The model is downloading. Dictation will be ready when it ends.')).toBeVisible();
    // The options are shown, dimmed, until the model is ready.
    expect(screen.getByRole('region', { name: 'Use' })).toHaveTextContent('Available once the model is ready.');
    expect(screen.getByRole('combobox', { name: 'Microphone' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(bridge.calls).toContain('voiceDownload "pause"');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(bridge.calls).toContain('voiceDownload "cancel"'));
    await waitFor(() => expect(loadDictationPrefs().enabled).toBe(false));
    expect(mocked.voiceMeter).not.toHaveBeenCalled();
  });

  it('paused offers Resume, and verifying shows a full bar and no button', async () => {
    mocked.voiceStatus.mockResolvedValue(status({ download: running({ state: 'paused' }) }));
    const { user } = await open({ enabled: true });
    expect(await screen.findByText('Downloading the model · paused · 42%')).toBeVisible();
    expect(screen.getByText('684 MB of 1.6 GB')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Resume' }));
    expect(bridge.calls).toContain('voiceDownload "start" "turbo"');
    emit('download', running({ done: TURBO, state: 'verifying' }));
    expect(await screen.findByText('Checking the file…')).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Downloading the model' })).toHaveAttribute('aria-valuenow', '100');
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('checksum error offers Réessayer', async () => {
    mocked.voiceStatus.mockResolvedValue(status({ download: running({ state: 'error', error: 'checksum' }) }));
    const { user } = await open({ enabled: true });
    expect(await screen.findByText('Downloading the model · failed')).toBeVisible();
    expect(page().getByRole('alert')).toHaveTextContent('The file received does not match the expected model. It was deleted.');
    expect(screen.queryByRole('progressbar')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(bridge.calls).toContain('voiceDownload "start" "turbo"');
  });

  it('a refused start says why in the catalogue\'s words, in the same place', async () => {
    mocked.voiceDownload.mockImplementation(async (a: string) => (a === 'start' ? 'another download is running' : null));
    const { user } = await open();
    await user.click(sw());
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Download and turn on' })).toBeEnabled());
    await user.click(within(dialog()).getByRole('button', { name: 'Download and turn on' }));
    expect(await page().findByRole('alert')).toHaveTextContent('Another model download is still finishing. Try again in a moment.');
    expect(page().queryByText(/another download is running/)).toBeNull();
    expect(screen.getByText('Downloading the model · failed')).toBeVisible();
  });

  it('a start refused with words the page does not know shows the generic line, never the shell\'s English', async () => {
    mocked.voiceDownload.mockImplementation(async (a: string) => (a === 'start' ? 'Access is denied. (os error 5)' : null));
    const { user } = await open();
    await user.click(sw());
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Download and turn on' })).toBeEnabled());
    await user.click(within(dialog()).getByRole('button', { name: 'Download and turn on' }));
    expect(await page().findByRole('alert')).toHaveTextContent('Dictation did not respond. Try again in a moment.');
    expect(page().queryByText(/os error/)).toBeNull();
  });
});

describe('ready (boards 4 and 4b)', () => {
  const READY = () => status({ models: { turbo: true, small: false }, loaded: 'turbo', accel: 'gpu' });

  it('ready shows the options and saves each change', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    setDictationPrefs({ vocabulary: ['kl-ledge', 'OpenRig'] });
    const { user } = await open({ enabled: true });
    expect(await screen.findByText(/Accurate · large-v3-turbo · 1.6 GB/)).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Graphics card · RX 7900 XTX' })).toBeChecked();
    expect(sw().closest('.set-row')).toHaveTextContent('Ready. Hold Ctrl Space in a text field, or click the mic.');
    expect(screen.getByText('Talk while the key is held, release to finish. Works in the reply field and the launch field.')).toBeVisible();
    await waitFor(() => expect(bridge.calls).toContain('voiceMeter true'));

    await user.click(screen.getByRole('radio', { name: 'Processor' }));
    await user.click(screen.getByRole('radio', { name: 'Hold' }));
    await user.click(screen.getByRole('radio', { name: 'Français' }));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Microphone' }), 'Micro USB');
    await user.click(screen.getByRole('switch', { name: 'Send on release' }));
    await user.type(screen.getByRole('textbox', { name: 'Add a word' }), 'pnpm{Enter}');
    await user.click(screen.getByRole('button', { name: 'Remove OpenRig' }));
    expect(loadDictationPrefs()).toMatchObject({ accel: 'cpu', clickMode: 'hold', lang: 'fr', deviceId: 'usb', sendOnRelease: true, vocabulary: ['kl-ledge', 'pnpm'] });
    expect(saved()).toEqual([
      'Setting saved · Acceleration: Processor', 'Setting saved · Clicking the mic: Hold', 'Setting saved · Dictation language: Français',
      'Setting saved · Microphone: Micro USB', 'Setting saved · Send on release on', 'Setting saved · Vocabulary: pnpm added', 'Setting saved · Vocabulary: OpenRig removed',
    ]);
    expect(screen.getByText('Keep the click held while you talk, release to finish.')).toBeVisible();
    // The session and project names the engine is told about.
    expect(screen.getByText(/^\+ \d+ session and project names$/)).toBeVisible();

    // Leaving the section stops the meter.
    await user.click(nav().getByRole('button', { name: /^Sounds/ }));
    await waitFor(() => expect(bridge.calls.at(-1)).toBe('voiceMeter false'));
  });

  it('Modifier records Ctrl+Space in the form the hold key is read in', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    const { user } = await open({ enabled: true, holdKey: 'Alt+D' });
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByText('Press…')).toBeVisible();
    // A key without Ctrl, Alt or ⊞ is not taken.
    fireEvent.keyDown(window, { key: 'a', code: 'KeyA' });
    expect(screen.getByText('Press…')).toBeVisible();
    fireEvent.keyDown(window, { key: ' ', code: 'Space', ctrlKey: true });
    const stored = loadDictationPrefs().holdKey;
    expect(stored).toBe('Ctrl+Space');
    expect(parseCombo(stored)).toEqual({ ctrl: true, alt: false, shift: false, meta: false, key: 'Space' });
    expect(saved()).toEqual(['Setting saved · Hold to talk: Ctrl Space']);
  });

  it('Modifier refuses the keys the text fields use, and keeps listening', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    const { user } = await open({ enabled: true });
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    for (const [e, shown] of [
      [{ key: 'v', code: 'KeyV', ctrlKey: true }, 'Ctrl V'],
      [{ key: 'Enter', code: 'Enter', ctrlKey: true }, 'Ctrl Enter'],
      [{ key: 'z', code: 'KeyZ', ctrlKey: true, shiftKey: true }, 'Ctrl Shift Z'],
      [{ key: 'ArrowLeft', code: 'ArrowLeft', ctrlKey: true, shiftKey: true }, 'Ctrl Shift ArrowLeft'],
      [{ key: 'Backspace', code: 'Backspace', ctrlKey: true }, 'Ctrl Backspace'],
    ] as const) {
      fireEvent.keyDown(window, e);
      expect(screen.getByText(`${shown} is already used in text fields. Press another combination.`)).toBeVisible();
      expect(screen.getByText('Press…')).toBeVisible();
    }
    expect(loadDictationPrefs().holdKey).toBe('Ctrl+Space');
    expect(saved()).toEqual([]);
    // Another combination is still taken.
    fireEvent.keyDown(window, { key: 'd', code: 'KeyD', altKey: true });
    expect(loadDictationPrefs().holdKey).toBe('Alt+D');
  });

  it('turning dictation off during a model switch cancels that download', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    const { user } = await open({ enabled: true });
    await screen.findByText(/Accurate · large-v3-turbo · 1.6 GB/);
    emit('download', { model: 'small', done: 284e6, total: 487_601_967, bps: 41e6, state: 'running' });
    await screen.findByText('Switching to the Light model · 58%');
    await user.click(sw());
    await waitFor(() => expect(bridge.calls).toContain('voiceDownload "cancel"'));
    expect(loadDictationPrefs().enabled).toBe(false);
  });

  it('turning dictation off with no switch running cancels nothing', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    const { user } = await open({ enabled: true });
    await screen.findByText(/Accurate · large-v3-turbo · 1.6 GB/);
    await user.click(sw());
    expect(loadDictationPrefs().enabled).toBe(false);
    expect(bridge.calls.filter(c => c.startsWith('voiceDownload'))).toEqual([]);
  });

  it('a microphone Windows blocks replaces the level hint with the way to its settings', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    mocked.voiceMeter.mockImplementation(async (on: boolean) => (on ? 'mic-blocked' : null));
    const { user } = await open({ enabled: true });
    const row = (await screen.findByRole('combobox', { name: 'Microphone' })).closest('.set-row') as HTMLElement;
    await waitFor(() => expect(row).toHaveTextContent('Windows does not let desktop apps use the microphone.'));
    expect(row).not.toHaveTextContent('The level moves when you speak.');
    expect(row.querySelector('.dict-meter.off')).not.toBeNull();
    await user.click(within(row).getByRole('button', { name: 'Open Windows settings' }));
    expect(tauri.openMicPrivacy).toHaveBeenCalled();
  });

  it('choosing another microphone after « no microphone » takes the shell\'s new answer: the hint clears and the meter lights', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    mocked.voiceMeter.mockImplementation(async (on: boolean) => (on ? 'no-device' : null));
    const { user } = await open({ enabled: true });
    const select = await screen.findByRole('combobox', { name: 'Microphone' });
    const row = select.closest('.set-row') as HTMLElement;
    await waitFor(() => expect(row).toHaveTextContent('No microphone found.'));
    expect(row.querySelector('.dict-meter.off')).not.toBeNull();
    await waitFor(() => expect(within(select).getByRole('option', { name: 'Micro USB' })).toBeInTheDocument());
    await user.selectOptions(select, 'usb');
    // The page sends the new microphone with its config; the shell reopens the meter once that config is in, and says so.
    expect(tauri.voiceConfigure).toHaveBeenLastCalledWith(expect.objectContaining({ deviceId: 'usb' }));
    emit('meter', { refusal: null });
    await waitFor(() => expect(row).toHaveTextContent('The level moves when you speak.'));
    expect(row).not.toHaveTextContent('No microphone found.');
    expect(row.querySelector('.dict-meter.off')).toBeNull();
    expect(row.querySelector('.dict-meter')).not.toBeNull();
  });

  it('a microphone that exists but does not open is not « no microphone »', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    mocked.voiceMeter.mockImplementation(async (on: boolean) => (on ? 'mic-error: AUDCLNT_E_DEVICE_IN_USE' : null));
    await open({ enabled: true, deviceId: 'usb' });
    const row = (await screen.findByRole('combobox', { name: 'Microphone' })).closest('.set-row') as HTMLElement;
    await waitFor(() => expect(row).toHaveTextContent('Dictation did not respond. Try again in a moment.'));
    expect(row).not.toHaveTextContent('No microphone found.');
    expect(row).not.toHaveTextContent('AUDCLNT');
    // A later change of microphone that fails the same way is said the same way.
    emit('meter', { refusal: null });
    await waitFor(() => expect(row).not.toHaveTextContent('Dictation did not respond.'));
    emit('meter', { refusal: 'no-device' });
    await waitFor(() => expect(row).toHaveTextContent('No microphone found.'));
  });

  it('without a GPU the acceleration offers only the processor', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    mocked.voiceProbe.mockResolvedValue(probe({ gpu: null }));
    await open({ enabled: true });
    const group = await screen.findByRole('radiogroup', { name: 'Acceleration' });
    expect(within(group).getAllByRole('radio').map(r => r.closest('label')?.textContent)).toEqual(['Processor']);
  });

  it('a model that fell back to the CPU shows Processor chosen, here and in the switch dialog', async () => {
    mocked.voiceStatus.mockResolvedValue(status({ models: { turbo: true, small: false }, loaded: 'turbo', accel: 'cpu', accelReason: 'Vulkan is not available on this PC' }));
    const { user } = await open({ enabled: true, accel: 'gpu' });
    await screen.findByText(/Accurate · large-v3-turbo · 1.6 GB/);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Processor' })).toBeChecked());
    expect(screen.getByRole('radio', { name: 'Graphics card · RX 7900 XTX' })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await waitFor(() => expect(within(dialog()).getByText('Processor')).toBeVisible());
    expect(within(dialog()).queryByText(/RX 7900 XTX/)).toBeNull();
  });

  it('a model still loaded for the processor right after choosing the graphics card shows the card chosen', async () => {
    mocked.voiceStatus.mockResolvedValue(status({ models: { turbo: true, small: false }, loaded: 'turbo', accel: 'cpu', accelReason: null }));
    await open({ enabled: true, accel: 'gpu' });
    await screen.findByText(/Accurate · large-v3-turbo · 1.6 GB/);
    expect(screen.getByRole('radio', { name: 'Graphics card · RX 7900 XTX' })).toBeChecked();
  });

  it('Changer reopens the confirm with the other model and shows the switch progress', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    const { user } = await open({ enabled: true });
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    expect(within(dialog()).getByRole('radio', { name: /Light · 490 MB/ })).toBeChecked();
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Download and turn on' })).toBeEnabled());
    await user.click(within(dialog()).getByRole('button', { name: 'Download and turn on' }));
    await waitFor(() => expect(bridge.calls).toContain('voiceDownload "start" "small"'));
    // The prefs keep the current model: the shell switches when the new one is checked, and VoiceSync follows it.
    expect(loadDictationPrefs().model).toBe('turbo');
    emit('download', { model: 'small', done: 284e6, total: 487_601_967, bps: 41e6, state: 'running' });
    expect(await screen.findByText('Switching to the Light model · 58%')).toBeVisible();
    expect(screen.getByText('Accurate · large-v3-turbo · still used meanwhile')).toBeVisible();
    expect(screen.getByText('Once the Light model is checked, Ledge uses it and deletes the Accurate model (1.6 GB freed).')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete the model' })).toBeDisabled();
    // Cancel keeps the current model and dictation on.
    mocked.voiceStatus.mockResolvedValue(READY());
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(bridge.calls).toContain('voiceDownload "cancel"'));
    await waitFor(() => expect(screen.queryByText(/Switching to the Light model/)).toBeNull());
    expect(loadDictationPrefs()).toMatchObject({ enabled: true, model: 'turbo' });
  });

  it('a refused delete says so in the catalogue\'s words', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    vi.mocked(tauri.voiceDeleteModel).mockResolvedValueOnce('The process cannot access the file because it is being used by another process. (os error 32)');
    const { user } = await open({ enabled: true });
    await user.click(await screen.findByRole('button', { name: 'Delete the model' }));
    expect(await page().findByText('The model could not be deleted. Try again in a moment.')).toBeVisible();
    expect(page().queryByText(/os error/)).toBeNull();
  });

  it('a meter the shell refuses in its own words shows the catalogue\'s line on the Microphone row', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    mocked.voiceMeter.mockImplementation(async (on: boolean) => (on ? 'engine unavailable' : null));
    await open({ enabled: true });
    const row = (await screen.findByRole('combobox', { name: 'Microphone' })).closest('.set-row') as HTMLElement;
    await waitFor(() => expect(row).toHaveTextContent('Dictation is not available in this version of Ledge.'));
    expect(row).not.toHaveTextContent('engine unavailable');
  });

  it('a model that fails to load says so on the Model row, with what to do', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    await open({ enabled: true });
    const row = (await screen.findByText(/Accurate · large-v3-turbo · 1.6 GB/)).closest('.set-row') as HTMLElement;
    expect(row).not.toHaveTextContent('The model does not load.');
    emit('state', { phase: 'error', error: 'engine', detail: 'invalid model file' });
    expect(row).toHaveTextContent('The model does not load. Delete it, then download it again.');
    expect(row).not.toHaveTextContent('invalid model file');
    emit('state', { phase: 'idle' });
    expect(row).not.toHaveTextContent('The model does not load.');
  });

  it('a switch whose new model does not load says the current one stays', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    await open({ enabled: true });
    await screen.findByText(/Accurate · large-v3-turbo · 1.6 GB/);
    // The shell keeps the failed download in its status, as for any download error.
    const failed: VoiceDownload = { model: 'small', done: 487_601_967, total: 487_601_967, bps: 0, state: 'error', error: 'engine' };
    mocked.voiceStatus.mockResolvedValue({ ...READY(), models: { turbo: true, small: true }, download: failed });
    emit('download', failed);
    expect(await page().findByRole('alert')).toHaveTextContent('The new model does not load. The current one stays in use: try again, or cancel.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  it('Supprimer le modèle turns dictation off', async () => {
    mocked.voiceStatus.mockResolvedValue(READY());
    const { user } = await open({ enabled: true });
    await user.click(await screen.findByRole('button', { name: 'Delete the model' }));
    await waitFor(() => expect(bridge.calls).toContain('voiceDeleteModel "turbo"'));
    expect(loadDictationPrefs().enabled).toBe(false);
    // The model leaves memory before its file is deleted.
    const calls = bridge.calls.filter(c => /^voice(Unload|DeleteModel)/.test(c));
    expect(calls[0]).toBe('voiceUnload');
    expect(calls.at(-1)).toBe('voiceDeleteModel "turbo"');
    expect(saved()).toEqual(['Setting saved · Dictation off']);
  });
});

describe('the section in the nav', () => {
  it('nouveau pill disappears after the first visit', async () => {
    const { user } = await boot({ projects: TWO_PROJECTS });
    await user.keyboard('{Control>},{/Control}');
    await screen.findByRole('heading', { level: 1, name: 'General' });
    const tab = () => nav().getByRole('button', { name: /^Dictation/ });
    expect(tab()).toHaveTextContent('Dictationnew');
    await user.click(tab());
    await screen.findByRole('heading', { level: 1, name: 'Dictation' });
    // Still there while the section is open, as board 1 draws it.
    expect(tab()).toHaveTextContent('Dictationnew');
    await user.click(nav().getByRole('button', { name: /^Sounds/ }));
    await waitFor(() => expect(tab()).toHaveTextContent(/^Dictation$/));
    expect(loadDictationPrefs().seen).toBe(true);
  });
});
