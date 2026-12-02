import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_ISLAND_PREFS, type ClientMessage, type IslandPrefs } from '@ledge/protocol';
import { boot, closeDaemons, recordToasts, savedNotices, TWO_PROJECTS, type MockDaemon } from './helpers';
import { comboOf, shownKeys } from '../src/settings/Island';
import { sameIsland, useIslandSave } from '../src/settings/useIslandSave';
import { UNCONFIRMED_MS } from '../src/projects/useProjectSave';
import { setDnd } from '../src/notify/prefs';
import { SHORTCUT_TRIED_KEY, SHORTCUT_TRY_KEY, SHORTCUTS_STATUS_KEY, type ShortcutsStatus } from '@ledge/ui/globalShortcuts';
import { TRY_WAIT_MS } from '../src/settings/globalShortcuts';

let log: string[] = [];
beforeEach(() => { log = recordToasts(); localStorage.clear(); });
afterEach(async () => { vi.useRealTimers(); vi.restoreAllMocks(); cleanup(); await closeDaemons(); });

type IslandSet = Extract<ClientMessage, { type: 'island.set' }>;
const setsOf = (d: MockDaemon) => d.received.filter((m): m is IslandSet => m.type === 'island.set');
const saved = () => savedNotices(log);
const nav = () => within(screen.getByRole('navigation', { name: 'Settings sections' }));
const sw = (name: string) => screen.getByRole('switch', { name });
const group = (name: string) => within(screen.getByRole('radiogroup', { name }));
const recorder = () => screen.getByRole('button', { name: /^Shortcut to reopen a request: / });
const caption = () => document.querySelector('.island-preview figcaption > span')!.textContent;

/** What the island publishes it holds: the reopen shortcut, and Ctrl Alt N / Ctrl Alt T (`others`), active or not. */
const held = (reopen: string, active = true, others = true): ShortcutsStatus =>
  ({ reopen: { keys: reopen, active }, newSession: { keys: 'Ctrl Alt N', active: others }, theme: { keys: 'Ctrl Alt T', active: others } });
/**
 * Plays the island (another window of the app): it answers Ledge Desktop's tries, refusing the keys in `taken` as Windows would, or
 * never answering (`silent`), and publishes what it holds when told. jsdom fires no `storage` event in the window that wrote, so a
 * try is caught at its write and the answers come as the events another window would send.
 */
function fakeIsland(o: { taken?: string[]; silent?: boolean } = {}) {
  const tries: string[] = [];
  const write = Storage.prototype.setItem;
  const tell = (key: string, value: string) => { write.call(localStorage, key, value); window.dispatchEvent(new StorageEvent('storage', { key, newValue: value })); };
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    write.call(this, key, value);
    if (key !== SHORTCUT_TRY_KEY) return;
    const ask = JSON.parse(value) as { id: string; keys: string };
    tries.push(ask.keys);
    if (!o.silent) setTimeout(() => tell(SHORTCUT_TRIED_KEY, JSON.stringify({ id: ask.id, keys: ask.keys, ok: !o.taken?.includes(ask.keys) })), 0);
  });
  return { tries, publish: (status: ShortcutsStatus) => act(() => tell(SHORTCUTS_STATUS_KEY, JSON.stringify(status))) };
}

/** Plays the daemon: the last `island.set` it received comes back as its `island` broadcast. */
async function confirm(d: MockDaemon, count: number): Promise<IslandPrefs> {
  await waitFor(() => expect(setsOf(d)).toHaveLength(count));
  const prefs = setsOf(d).at(-1)!.prefs;
  d.push({ type: 'island', prefs });
  return prefs;
}

/** The app on a daemon that holds `prefs` for the island (null: none set; 'unknown': a daemon that never speaks of them), then Settings › Island. */
async function open(prefs: IslandPrefs | null | 'unknown' = null) {
  const env = await boot({ projects: TWO_PROJECTS });
  if (prefs !== 'unknown') env.d.push({ type: 'island', prefs });
  await env.user.keyboard('{Control>},{/Control}');
  await screen.findByRole('heading', { level: 1, name: 'General' });
  await env.user.click(nav().getByRole('button', { name: /^Island/ }));
  await screen.findByRole('heading', { level: 1, name: 'Island' });
  return env;
}

describe('Settings › Island', () => {
  it('sits between Appearance and Notifications; the banner, then the mockup’s rows in order, the defaults while none was set', async () => {
    await open();
    expect(nav().getAllByRole('button').map(b => b.textContent).slice(0, 5)).toEqual(['General', 'Workspace', 'Appearance', 'Island', 'Notifications']);
    expect(screen.getByRole('region', { name: 'Island' })).toHaveTextContent('The island at the top of the screen: where it sits and what it signals.');
    expect(screen.getByRole('note')).toHaveTextContent('The island has no settings of its own any more.');
    expect([...document.querySelectorAll('.set-card .set-label')].map(l => l.textContent)).toEqual([
      'Show the island', 'Screen', 'Island position', 'Island size',
      'Allow and answer from the island', 'Notice when an agent is done', 'Shortcut to reopen a request'
    ]);
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['What the island does']);
    for (const name of ['Show the island', 'Allow and answer from the island', 'Notice when an agent is done']) expect(sw(name)).toHaveAttribute('aria-checked', 'true');
    expect(group('Screen').getByRole('radio', { name: 'Main' })).toBeChecked();
    expect(group('Island position').getByRole('radio', { name: 'Centre' })).toBeChecked();
    expect(group('Island position').getAllByRole('radio').map(r => r.parentElement!.textContent)).toEqual(['Left', 'Centre', 'Right']);
    // Auto at the main screen's size (the browser's stand-in, 2560 × 1440): the island 125 %, its windows 100 %.
    expect(group('Island size').getAllByRole('radio').map(r => r.parentElement!.textContent)).toEqual(['Auto (125%)', '100%', '125%', '150%', '200%']);
    expect(screen.queryByRole('radiogroup', { name: 'Island windows size' })).toBeNull();
    expect(screen.getByText('The island sits at the top of this screen (2560 × 1440).')).toBeVisible();
    expect(recorder()).toHaveAccessibleName('Shortcut to reopen a request: Ctrl Alt L. Edit');
    // The preview: both screens, and on the main one the island open on a request, centred; no mascot, no words.
    expect([...document.querySelectorAll('.preview-caption')].map(c => c.textContent)).toEqual(['Main 2560 × 1440', 'Screen 2 1920 × 1080']);
    expect(document.querySelector('.preview-screen.here .preview-island.pos-center')).not.toBeNull();
    expect(document.querySelector('.preview-notch, .preview-bubble, .preview-mascot')).toBeNull();
    expect(caption()).toBe('At rest, nothing is on screen. The island opens here on a request.');
    expect(screen.getByRole('note')).toHaveTextContent('It lets you know when an agent needs you: allow or answer in one gesture, or open the session in Ledge Desktop.');
    expect(screen.queryByRole('switch', { name: 'Agents’ words' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Subagents in the island' })).toBeNull();
    expect(document.querySelector('.set-well')).toBeNull();
    expect(saved()).toEqual([]);
  });

  it('under Do not disturb the preview draws no island and says that nothing opens', async () => {
    setDnd(true);
    try {
      await open();
    expect(document.querySelector('.preview-screen.here')).not.toBeNull();
    expect(document.querySelector('.preview-island')).toBeNull();
      expect(caption()).toBe('Do not disturb: nothing opens, requests wait in Ledge Desktop.');
    } finally { setDnd(false); }
  });

  it('« Show the island » off: island.set carries visible false, « Setting saved » only once the daemon broadcasts it, and every other control is disabled', async () => {
    const { d, user } = await open();
    await user.click(sw('Show the island'));
    await waitFor(() => expect(setsOf(d)).toHaveLength(1));
    expect(setsOf(d)[0]!.prefs).toEqual({ ...DEFAULT_ISLAND_PREFS, visible: false });
    expect(saved()).toEqual([]);
    await confirm(d, 1);
    await waitFor(() => expect(saved()).toEqual(['Setting saved · Island hidden']));
    expect(sw('Show the island')).toHaveAttribute('aria-checked', 'false');
    expect(sw('Show the island')).toBeEnabled();
    for (const name of ['Allow and answer from the island', 'Notice when an agent is done']) expect(sw(name)).toBeDisabled();
    for (const name of ['Screen', 'Island position', 'Island size']) {
      expect(screen.getByRole('radiogroup', { name })).toHaveAttribute('aria-disabled', 'true');
      for (const r of group(name).getAllByRole('radio')) expect(r).toBeDisabled();
    }
    expect(recorder()).toBeDisabled();
    expect(document.querySelector('.preview-screen.here')).toBeNull();
    expect(caption()).toBe('The island is hidden. Ledge Desktop still lets you know.');
    // Back on: everything comes back.
    await user.click(sw('Show the island'));
    await confirm(d, 2);
    await waitFor(() => expect(saved()).toEqual(['Setting saved · Island hidden', 'Setting saved · Island shown']));
    expect(sw('Notice when an agent is done')).toBeEnabled();
  });

  it('screen, position, sizes and what the island does: each change sends the whole settings and is said once confirmed; the preview follows', async () => {
    const { d, user } = await open();
    await user.click(group('Island position').getByRole('radio', { name: 'Right' }));
    expect((await confirm(d, 1)).position).toBe('right');
    await waitFor(() => expect(document.querySelector('.preview-island.pos-right')).not.toBeNull());
    await user.click(group('Screen').getByRole('radio', { name: 'Screen 2' }));
    expect((await confirm(d, 2))).toMatchObject({ screen: '#1', position: 'right' });
    await waitFor(() => expect(screen.getByText('The island sits at the top of this screen (1920 × 1080).')).toBeVisible());
    expect(document.querySelector('.preview-screen.here .preview-caption')).toHaveTextContent('Screen 2 1920 × 1080');
    // Auto now reads the 1080 px screen.
    expect(group('Island size').getByRole('radio', { name: 'Auto (100%)' })).toBeChecked();
    await user.click(group('Island size').getByRole('radio', { name: '150%' }));
    expect((await confirm(d, 3)).islandScale).toBe(1.5);
    await waitFor(() => expect(document.querySelector<HTMLElement>('.preview-island')!.style.getPropertyValue('--k')).toBe('1.5'));
    await user.click(sw('Allow and answer from the island'));
    await confirm(d, 4);
    await user.click(sw('Notice when an agent is done'));
    // The retired words and subagents travel as the daemon held them (older daemons require them).
    expect((await confirm(d, 5)).shows).toEqual({ quick: false, finished: false, say: true, helpers: true });
    // Discreet left with the floating island (#27): neither its switch nor the preview's maximised window remain.
    expect(screen.queryByRole('switch', { name: 'Discreet under a window' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Simulate a maximised window' })).toBeNull();
    await waitFor(() => expect(saved()).toHaveLength(5));
    expect(saved()).toEqual([
      'Setting saved · Position: Right', 'Setting saved · Screen 2', 'Setting saved · Island size 150%',
      'Setting saved · Answers in Ledge Desktop only', 'Setting saved · No task finished notice'
    ]);
  });

  it('the shortcut recorder: Edit listens, a key without Ctrl, Alt or ⊞ says why, Escape cancels without leaving Settings, Ctrl Alt K is saved', async () => {
    const { d, user } = await open();
    await user.click(recorder());
    expect(recorder()).toHaveTextContent('Press…Cancel');
    expect(screen.getByText('Press the combination you want. Esc to cancel.')).toBeVisible();
    await user.keyboard('k');
    expect(log).toContain('Add Ctrl, Alt or ⊞: the shortcut has to work anywhere in Windows.');
    await user.keyboard('{Escape}');
    expect(recorder()).toHaveTextContent('Ctrl Alt LEdit');
    expect(screen.getByRole('heading', { level: 1, name: 'Island' })).toBeVisible();
    expect(setsOf(d)).toHaveLength(0);
    const island = fakeIsland();
    await user.click(recorder());
    await user.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
    // Tried by the island with Windows first, then saved.
    expect((await confirm(d, 1)).shortcut).toBe('Ctrl Alt K');
    expect(island.tries).toEqual(['Ctrl Alt K']);
    // The daemon holds it, but « Setting saved » waits for the island to have swapped it in with Windows.
    await new Promise(r => setTimeout(r, 50));
    expect(saved()).toEqual([]);
    island.publish(held('Ctrl Alt K'));
    await waitFor(() => expect(saved()).toEqual(['Setting saved · Reopen a request: Ctrl Alt K']));
    expect(recorder()).toHaveAccessibleName('Shortcut to reopen a request: Ctrl Alt K. Edit');
    // Ctrl K was taken by the recorder, not by the search.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a combination Ledge already uses is refused on the row, and the recorder keeps listening; the next one goes (state 6)', async () => {
    const { d, user } = await open();
    const island = fakeIsland();
    await user.click(recorder());
    await user.keyboard('{Control>}{Alt>}n{/Alt}{/Control}');
    expect(screen.getByText('Ctrl Alt N is already used for “New session”. Press another combination.')).toBeVisible();
    expect(recorder()).toHaveTextContent('Press…Cancel');
    await user.keyboard('{Control>}k{/Control}');
    expect(screen.getByText('Ctrl K is already used for “Search and open a session”. Press another combination.')).toBeVisible();
    expect(island.tries).toEqual([]);
    expect(setsOf(d)).toHaveLength(0);
    await user.keyboard('{Control>}{Alt>}j{/Alt}{/Control}');
    expect((await confirm(d, 1)).shortcut).toBe('Ctrl Alt J');
    expect(screen.queryByText(/is already used for/)).toBeNull();
  });

  it('a combination Windows or another app holds: said in red, the recorder closes on the old one, nothing is sent (state 7)', async () => {
    const { d, user } = await open();
    const island = fakeIsland({ taken: ['Ctrl Alt K'] });
    await user.click(recorder());
    await user.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
    expect(await screen.findByText('Ctrl Alt K is already taken by Windows or another app. Ctrl Alt L stays active.')).toBeVisible();
    expect(island.tries).toEqual(['Ctrl Alt K']);
    expect(recorder()).toHaveTextContent('Ctrl Alt LEdit');
    expect(setsOf(d)).toHaveLength(0);
    expect(saved()).toEqual([]);
    // Edit again: the red line goes.
    await user.click(recorder());
    expect(screen.queryByText(/already taken by Windows/)).toBeNull();
  });

  it('an island that does not answer: the old one stays, said under the row, nothing is sent (complement)', async () => {
    const { d, user } = await open();
    fakeIsland({ silent: true });
    await user.click(recorder());
    await user.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
    expect(await screen.findByText('The island did not answer: Ctrl Alt L stays active. Try again in a moment.', undefined, { timeout: TRY_WAIT_MS + 2000 })).toBeVisible();
    expect(recorder()).toHaveTextContent('Ctrl Alt LEdit');
    expect(setsOf(d)).toHaveLength(0);
  });

  it('a key no global shortcut can take is refused by a toast, and the recorder keeps listening (complement)', async () => {
    const { d, user } = await open();
    const island = fakeIsland();
    await user.click(recorder());
    await user.keyboard('{Control>}{Alt>}é{/Alt}{/Control}');
    expect(log).toContain('This key cannot be a shortcut across Windows: choose a letter, a digit or a function key.');
    expect(recorder()).toHaveTextContent('Press…Cancel');
    expect(island.tries).toEqual([]);
    expect(setsOf(d)).toHaveLength(0);
  });

  it('a reopen shortcut Windows did not give the island at startup: « Not active » in the recorder, the sentence, a dot on Island and Keyboard shortcuts, no toast (state 8)', async () => {
    localStorage.setItem(SHORTCUTS_STATUS_KEY, JSON.stringify(held('Ctrl Alt L', false)));
    await open();
    expect(recorder()).toHaveTextContent('Ctrl Alt LNot activeEdit');
    expect(screen.getByText('Ctrl Alt L is not active: Windows or another app already uses it. Choose another one.')).toBeVisible();
    for (const name of [/^Island/, /^Keyboard shortcuts/]) expect(within(nav().getByRole('button', { name })).getByRole('img', { name: 'A shortcut is not active' })).toBeInTheDocument();
    expect(nav().getByRole('button', { name: /^Appearance/ }).querySelector('.side-alert')).toBeNull();
    expect(saved()).toEqual([]);
  });

  it('a daemon that never speaks of the island: said at the top, and a change is refused under its row, nothing sent', async () => {
    const { d, user } = await open('unknown');
    expect(document.querySelector('.set-well[role=status]')).toHaveTextContent('The local daemon is too old for the island’s settings: update it.');
    await user.click(sw('Notice when an agent is done'));
    // The IDE has an alert of its own elsewhere (the layouts' hint): the one of the Settings page.
    expect(within(document.querySelector<HTMLElement>('.settings-scroll')!).getByRole('alert')).toHaveTextContent('The local daemon is too old for the island’s settings: update it.');
    expect(sw('Notice when an agent is done')).toHaveAttribute('aria-checked', 'true');
    expect(setsOf(d)).toHaveLength(0);
    expect(saved()).toEqual([]);
  });

  it('the daemon’s settings are shown as it holds them, and follow its broadcasts (set from elsewhere)', async () => {
    const { d } = await open({ ...DEFAULT_ISLAND_PREFS, position: 'left', shortcut: 'Ctrl Shift Win J' });
    expect(group('Island position').getByRole('radio', { name: 'Left' })).toBeChecked();
    expect(recorder()).toHaveAccessibleName('Shortcut to reopen a request: Ctrl Shift ⊞ J. Edit');
    act(() => d.push({ type: 'island', prefs: { ...DEFAULT_ISLAND_PREFS, visible: false } }));
    await waitFor(() => expect(sw('Show the island')).toHaveAttribute('aria-checked', 'false'));
    expect(saved()).toEqual([]);
  });
});

describe('the overview’s footer', () => {
  it('shows the island’s state once the daemon speaks of it; « Island hidden » opens Settings › Island', async () => {
    const { d, user } = await boot({ projects: TWO_PROJECTS });
    const footer = within(screen.getByRole('contentinfo'));
    expect(footer.queryByRole('button', { name: /^Island/ })).toBeNull();
    act(() => d.push({ type: 'island', prefs: null }));
    expect(await footer.findByRole('button', { name: 'Island active' })).toBeVisible();
    act(() => d.push({ type: 'island', prefs: { ...DEFAULT_ISLAND_PREFS, visible: false } }));
    const hidden = await footer.findByRole('button', { name: 'Island hidden' });
    expect(hidden).toHaveClass('off');
    await user.click(hidden);
    expect(await screen.findByRole('heading', { level: 1, name: 'Island' })).toBeVisible();
    expect(nav().getByRole('button', { name: /^Island/ })).toHaveAttribute('aria-current', 'page');
  });
});

describe('useIslandSave', () => {
  const fleet = (error?: string) => ({ sent: [] as IslandPrefs[], setIsland(next: IslandPrefs) { if (error) throw Object.assign(new Error(error), { name: error }); this.sent.push(next); } });

  it('shows the change while it waits, says it once the broadcast holds it; two quick changes build on each other', () => {
    const f = fleet();
    const said: string[] = [];
    const { result, rerender } = renderHook(({ island }) => useIslandSave(f, island, w => said.push(w)), { initialProps: { island: null as IslandPrefs | null } });
    expect(result.current.shown).toEqual(DEFAULT_ISLAND_PREFS);
    act(() => result.current.send('position', { ...result.current.shown, position: 'left' }, 'left'));
    act(() => result.current.send('islandScale', { ...result.current.shown, islandScale: 1.5 }, 'larger'));
    expect(f.sent.at(-1)).toMatchObject({ position: 'left', islandScale: 1.5 });
    expect(result.current.shown).toMatchObject({ position: 'left', islandScale: 1.5 });
    expect(said).toEqual([]);
    // Both broadcasts reach one render: the second holds the first too.
    rerender({ island: { ...DEFAULT_ISLAND_PREFS, position: 'left', islandScale: 1.5 } });
    expect(said).toEqual(['left', 'larger']);
    expect(result.current.saving).toBe(false);
  });

  it('a refusal names its reason under its key; a silence of UNCONFIRMED_MS is a timeout, and the daemon’s settings come back', () => {
    vi.useFakeTimers();
    for (const [name, reason] of [['DaemonOffline', 'offline'], ['DaemonOutdated', 'outdated'], ['ZodError', 'invalid']] as const) {
      const { result } = renderHook(() => useIslandSave(fleet(name), null, () => {}));
      act(() => result.current.send('say', { ...DEFAULT_ISLAND_PREFS, visible: false }, 'x'));
      expect(result.current.refused).toEqual({ key: 'say', reason });
      expect(result.current.shown).toEqual(DEFAULT_ISLAND_PREFS);
    }
    const said: string[] = [];
    const { result } = renderHook(() => useIslandSave(fleet(), null, w => said.push(w)));
    act(() => result.current.send('visible', { ...DEFAULT_ISLAND_PREFS, visible: false }, 'hidden'));
    expect(result.current.shown.visible).toBe(false);
    act(() => { vi.advanceTimersByTime(UNCONFIRMED_MS); });
    expect(result.current.refused).toEqual({ key: 'visible', reason: 'timeout' });
    expect(result.current.shown.visible).toBe(true);
    expect(said).toEqual([]);
  });

  it('compares the settings whatever their keys’ order', () => {
    const { shows, ...rest } = DEFAULT_ISLAND_PREFS;
    expect(sameIsland(DEFAULT_ISLAND_PREFS, { shows: { helpers: true, say: true, finished: true, quick: true }, ...rest })).toBe(true);
    expect(sameIsland(DEFAULT_ISLAND_PREFS, { ...DEFAULT_ISLAND_PREFS, shows: { ...shows, finished: false } })).toBe(false);
    // The fields retired with the floating island (#27) are never compared: a daemon may hold them or not.
    const { discreet: _d, panelScale: _p, ...current } = DEFAULT_ISLAND_PREFS;
    expect(sameIsland(DEFAULT_ISLAND_PREFS, { ...current, shows: { quick: true, finished: true } })).toBe(true);
  });
});

describe('the shortcut’s keys', () => {
  const ev = (key: string, code: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  it('stores the modifiers in order and the letter by its place on the keyboard; shows them in the language', () => {
    expect(comboOf(ev('€', 'KeyE', { ctrlKey: true, altKey: true }))).toBe('Ctrl Alt E');
    expect(comboOf(ev('!', 'Digit1', { shiftKey: true, metaKey: true, ctrlKey: true }))).toBe('Ctrl Win Shift 1');
    expect(comboOf(ev('F5', 'F5', { altKey: true }))).toBe('Alt F5');
    expect(comboOf(ev(' ', 'Space', { ctrlKey: true }))).toBe('Ctrl Space');
    expect(comboOf(ev('Control', 'ControlLeft', { ctrlKey: true }))).toBeNull();
    expect(shownKeys('Ctrl Win Shift L', { Shift: 'Maj', Win: '⊞' })).toBe('Ctrl ⊞ Maj L');
  });
});
