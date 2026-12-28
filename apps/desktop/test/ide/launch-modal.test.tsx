import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, useRef, useState, type ComponentProps } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { ClientMessage, ServerMessage } from '@ledge/protocol';
import { LangProvider } from '../../src/i18n/lang';
import { LaunchModal } from '../../src/launch/LaunchModal';
import { LaunchModalPlace, loadComposer } from '../../src/launch/lazy';
import { forgetModels } from '../../src/launch/useModels';
import type { UsageGroup } from '../../src/usage/model';
import { machine } from '../fleet-helpers';
import { LAUNCH_PROJECTS } from '../helpers';
import { resetVoiceStoreForTests } from '../../src/voice/store';
import { resetDictationPrefsForTests, setDictationPrefs } from '../../src/voice/prefs';
import { useDictation } from '../../src/voice/useDictation';
import type { VoiceStatus } from '../../src/voice/types';

/** The shell's voice side: commands are spies, and events are emitted by the test (`voice`). */
const bridge = vi.hoisted(() => {
  const handlers = new Map<string, Set<(p: never) => void>>();
  return {
    handlers,
    voiceStatus: vi.fn(), voiceDownload: vi.fn(), voiceStart: vi.fn(), voiceStop: vi.fn(), voiceCancel: vi.fn(), openMicPrivacy: vi.fn(),
    onVoice: vi.fn((event: string, cb: (p: never) => void) => {
      const set = handlers.get(event) ?? new Set();
      handlers.set(event, set); set.add(cb);
      return () => { set.delete(cb); };
    }),
  };
});
vi.mock('../../src/tauri/bridge', async importOriginal => ({ ...(await importOriginal<object>()), ...bridge }));
const voice = (event: string, payload: unknown) => act(() => { bridge.handlers.get(event)?.forEach(cb => cb(payload as never)); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const ready = (): VoiceStatus => ({ available: true, models: { turbo: true, small: false }, loaded: 'turbo', accel: 'gpu', accelReason: null, download: null });

beforeEach(() => {
  localStorage.clear(); forgetModels();
  bridge.handlers.clear(); resetVoiceStoreForTests(); resetDictationPrefsForTests();
  for (const f of [bridge.voiceStart, bridge.voiceStop, bridge.voiceCancel, bridge.openMicPrivacy]) f.mockReset();
  bridge.voiceStatus.mockResolvedValue(ready());
});

function fakeClient() {
  const sent: ClientMessage[] = [];
  const fns = new Set<(m: ServerMessage) => void>();
  const client = { send: (m: ClientMessage) => { sent.push(m); }, onMessage: (fn: (m: ServerMessage) => void) => { fns.add(fn); return () => { fns.delete(fn); }; } } as unknown as DaemonClient;
  return { client, sent, emit: (m: ServerMessage) => fns.forEach(fn => fn(m)) };
}
const down = (m: MachineState): MachineState => ({ ...m, status: 'unreachable', ready: false });
const soon = new Date(Date.now() + 3_600_000).toISOString();
const groups: UsageGroup[] = [{ key: 'c', harness: 'claude', machines: ['local'], status: 'ok', readAt: null, windows: [{ kind: 'five_hour', pct: 84, resetsAt: soon }] }];
type Props = ComponentProps<typeof LaunchModal>;
const props = (over: Partial<Props> = {}): Props => ({
  client: fakeClient().client, projects: LAUNCH_PROJECTS.projects, machines: [machine('local'), down(machine('nas'))], sessions: [], projectIdOf: () => null,
  wanted: {}, usage: { groups, threshold: 0.8, now: Date.now() }, where: 'active', launch: { status: 'idle' }, onLaunch: vi.fn(), onNewProject: vi.fn(), onCancel: vi.fn(), onDictationSettings: vi.fn(), ...over
});
const ui = (p: Props) => <LangProvider lang="fr"><LaunchModal {...p} /></LangProvider>;
const labels = () => [...document.querySelectorAll('.launch-modal-fld > .launch-modal-lbl')].map(l => l.textContent);
const projectButton = () => screen.getByRole('button', { name: /^Projet / });
const ctrlEnter = '{Control>}{Enter}{/Control}';

describe('LaunchModal', () => {
  it('the mockup’s fields in order; Permissions only for omp, with its three modes', async () => {
    const user = userEvent.setup();
    const local = machine('local', { daemon: { version: '0.50.0', install: 'npm', systemd: true, models: true, omp: true, ompApproval: true } });
    render(ui(props({ machines: [local] })));
    expect(labels()).toEqual(['Projet', 'Où travailler', 'Agent', 'Modèle', 'Premier message', 'Ouvrir']);
    expect(screen.getByRole('textbox', { name: 'Premier message' })).toHaveFocus();
    expect(screen.getByRole('button', { name: /^Claude Code/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: /^OMP/ }));
    expect(screen.getByRole('button', { name: /^OMP/ })).toHaveAttribute('aria-pressed', 'true');
    expect(labels()).toEqual(['Projet', 'Où travailler', 'Agent', 'Modèle', 'Permissions', 'Premier message', 'Ouvrir']);
    const modes = within(screen.getByRole('radiogroup', { name: 'Permissions' }));
    expect(modes.getAllByRole('radio').map(r => r.closest('label')!.textContent)).toEqual(['Demander', 'Fichiers auto', 'Auto']);
    expect(screen.getByRole('button', { name: /Lancer/ })).toHaveTextContent('Ctrl Entrée');
    expect(screen.getByRole('button', { name: 'Annuler' })).toBeVisible();
  });

  it('each agent’s 5 h limit on the chosen machine, amber past the threshold; none read says so', () => {
    render(ui(props()));
    const claude = screen.getByRole('button', { name: /^Claude Code/ });
    expect(claude).toHaveTextContent('Anthropic');
    expect(claude).toHaveTextContent(/Limite 5 h 84 % · réinit\. \S/);
    expect(within(claude).getByText('84 %').tagName).toBe('B');
    expect(within(claude).getByText('84 %')).toHaveClass('amber');
    expect(screen.getByRole('button', { name: /^OMP/ })).toHaveTextContent('Limite non lue');
    expect(screen.getByRole('button', { name: /^Codex/ })).toHaveTextContent('OpenAI');
    expect(screen.getByRole('button', { name: /^Cursor/ })).toHaveTextContent('Cursor');
  });

  it('the Cursor tile shows its monthly limit, its weekly one without a month', () => {
    const cursor: UsageGroup = { key: 'k', harness: 'cursor', machines: ['local'], status: 'ok', readAt: null, windows: [{ kind: 'month', pct: 42, resetsAt: soon }] };
    const view = render(ui(props({ usage: { groups: [cursor], threshold: 0.8, now: Date.now() } })));
    const tile = screen.getByRole('button', { name: /^Cursor/ });
    expect(tile).toHaveTextContent(/Limite du mois 42 % · réinit\. \S/);
    expect(within(tile).getByText('42 %').tagName).toBe('B');
    view.rerender(ui(props({ usage: { groups: [{ ...cursor, windows: [{ kind: 'seven_day', pct: 9, resetsAt: null }] }], threshold: 0.8, now: Date.now() } })));
    expect(screen.getByRole('button', { name: /^Cursor/ })).toHaveTextContent(/Limite de la semaine 9 %$/);
  });

  it('under the threshold the percent has no tone; at 100 % it is red, as in the usage footer', () => {
    const view = render(ui(props({ usage: { groups, threshold: 0.9, now: Date.now() } })));
    expect(within(screen.getByRole('button', { name: /^Claude Code/ })).getByText('84 %')).not.toHaveClass('amber');
    const full: UsageGroup[] = [{ ...groups[0]!, windows: [{ kind: 'five_hour', pct: 100, resetsAt: null }] }];
    view.rerender(ui(props({ usage: { groups: full, threshold: 0.8, now: Date.now() } })));
    const claude = screen.getByRole('button', { name: /^Claude Code/ });
    expect(claude).toHaveTextContent(/Limite 5 h 100 %$/);
    expect(within(claude).getByText('100 %')).toHaveClass('red');
    expect(within(claude).getByText('100 %')).not.toHaveClass('amber');
  });

  it('the English line puts the percent where its sentence says, bold', () => {
    render(<LangProvider lang="en"><LaunchModal {...props()} /></LangProvider>);
    const claude = within(screen.getByRole('group', { name: 'Agent' })).getByRole('button', { name: /^Claude Code/ });
    expect(claude).toHaveTextContent(/5 h limit 84 % · resets \S/);
    expect(within(claude).getByText('84 %').tagName).toBe('B');
  });

  it('a machine no account lists: « Limite non lue », not another machine\'s limit', async () => {
    const user = userEvent.setup();
    render(ui(props({ machines: [machine('local'), machine('nas')] })));
    await user.click(projectButton());
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /\/srv\/ledge/ }));
    expect(screen.getByRole('button', { name: /^Claude Code/ })).toHaveTextContent('Limite non lue');
  });

  it('« Lancer » looks disabled while a field is missing (the empty message at opening), then not', async () => {
    const user = userEvent.setup();
    render(ui(props()));
    const go = screen.getByRole('button', { name: /Lancer/ });
    expect(go).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('Go');
    expect(go).toHaveAttribute('aria-disabled', 'false');
  });

  it('OMP unavailable on the machine blocks sending: the reason shows, Ctrl+Entrée sends nothing', async () => {
    const user = userEvent.setup();
    const { client, sent, emit } = fakeClient();
    const p = props({ client });
    render(ui(p));
    await user.click(screen.getByRole('button', { name: /^OMP/ }));
    const ask = sent.filter((m): m is Extract<ClientMessage, { type: 'models.list' }> => m.type === 'models.list').at(-1)!;
    expect(ask).toMatchObject({ tool: 'omp', machineId: 'local' });
    await act(async () => { emit({ type: 'models.listing', requestId: ask.requestId, tool: ask.tool, models: [], error: 'not installed' } as ServerMessage); });
    expect(screen.getByRole('alert')).toHaveTextContent('OMP ne peut pas être lancé sur cette machine (not installed)');
    expect(screen.getByRole('button', { name: /Lancer/ })).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('textbox', { name: 'Premier message' }));
    await user.keyboard('Go' + ctrlEnter);
    expect(p.onLaunch).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^OMP/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('« Ouvrir » starts from `where`, its choice changes the help line; « Nouvelle fenêtre » is not offered', async () => {
    const user = userEvent.setup();
    render(ui(props({ where: 'right' })));
    expect(screen.getByText('S’ouvre dans un groupe à droite. Ctrl+Entrée lance, Échap ferme.')).toBeVisible();
    expect(screen.getByRole('radio', { name: 'À droite' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Dans le groupe actif' }));
    expect(screen.getByText('S’ouvre dans le groupe actif. Ctrl+Entrée lance, Échap ferme.')).toBeVisible();
    expect(screen.queryByText(/Nouvelle fenêtre/)).toBeNull();
  });

  it('« Où travailler » says the folder’s branch, the project folder alone while it is unknown', async () => {
    const { client, sent, emit } = fakeClient();
    const { container } = render(ui(props({ client })));
    const where = () => container.querySelector('.launch-modal-txt')!;
    expect(where()).toHaveTextContent(/^Dans le dossier du projet$/);
    const ask = sent.find(m => m.type === 'repos.inspect') as Extract<ClientMessage, { type: 'repos.inspect' }>;
    expect(ask).toMatchObject({ paths: ['/w/ledge/app', '/w/ledge/docs'], machineId: 'local' });
    await act(async () => { emit({ type: 'repos.info', requestId: ask.requestId, repos: [{ path: '/w/ledge/app', exists: true, branch: 'desktop' }, { path: '/w/ledge/docs', exists: true, branch: null }] }); });
    expect(where()).toHaveTextContent(/^Sur ⎇ desktop, dans le dossier du projet$/);
  });

  it('a chosen folder the machine does not find is let go for one it finds', async () => {
    const { client, sent, emit } = fakeClient();
    render(ui(props({ client })));
    const ask = sent.find(m => m.type === 'repos.inspect') as Extract<ClientMessage, { type: 'repos.inspect' }>;
    await act(async () => { emit({ type: 'repos.info', requestId: ask.requestId, repos: [{ path: '/w/ledge/app', exists: false, branch: null }, { path: '/w/ledge/docs', exists: true, branch: 'main' }] }); });
    expect(projectButton()).toHaveTextContent('/w/ledge/docs');
  });

  it('LaunchModalPlace renders the modal from the New session chunk', async () => {
    await loadComposer();
    render(<LangProvider lang="fr"><LaunchModalPlace {...props()} /></LangProvider>);
    expect(screen.getByRole('textbox', { name: 'Premier message' })).toBeVisible();
  });

  it('Ctrl+Entrée sends once, with the row’s folder and where it opens; a launch in flight sends nothing more', async () => {
    const user = userEvent.setup();
    const p = props({ where: 'right' });
    const view = render(ui(p));
    await user.keyboard('Corrige les tests');
    await user.keyboard(ctrlEnter);
    expect(p.onLaunch).toHaveBeenCalledTimes(1);
    const [msg, preview, where] = vi.mocked(p.onLaunch).mock.calls[0]!;
    expect(msg).toMatchObject({ type: 'session.launch', tool: 'claude', cwd: '/w/ledge/app', prompt: 'Corrige les tests', machineId: 'local' });
    expect(preview).toMatchObject({ project: 'Ledge', projectId: 'ledge' });
    expect(where).toBe('right');
    view.rerender(ui({ ...p, launch: { status: 'launching' } }));
    expect(screen.getByRole('button', { name: /Lancement…/ })).toBeVisible();
    await user.keyboard(ctrlEnter);
    expect(p.onLaunch).toHaveBeenCalledTimes(1);
  });

  it('an empty message is named and marked, nothing is sent; Enter alone in the textarea is a newline', async () => {
    const user = userEvent.setup();
    const p = props();
    render(ui(p));
    await user.keyboard(ctrlEnter);
    expect(p.onLaunch).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Premier message' })).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Écrivez la consigne');
    await user.keyboard('a{Enter}b');
    expect(screen.getByRole('textbox', { name: 'Premier message' })).toHaveValue('a\nb');
    expect(p.onLaunch).not.toHaveBeenCalled();
  });

  it('the Project menu: rows « projet · dossier · machine », an offline one disabled, choosing one moves the folder', async () => {
    const user = userEvent.setup();
    const p = props();
    render(ui(p));
    expect(projectButton()).toHaveTextContent('Ledge· /w/ledge/app · Local');
    await user.click(projectButton());
    const menu = within(screen.getByRole('menu'));
    const offline = menu.getByRole('menuitem', { name: /\/srv\/ledge/ });
    expect(offline).toBeDisabled();
    expect(offline).toHaveTextContent('hors ligne');
    await user.click(menu.getByRole('menuitem', { name: /\/w\/ledge\/docs/ }));
    expect(projectButton()).toHaveTextContent('/w/ledge/docs');
    await user.click(screen.getByRole('textbox', { name: 'Premier message' }));
    await user.keyboard('Go' + ctrlEnter);
    expect(vi.mocked(p.onLaunch).mock.calls[0]![0]).toMatchObject({ cwd: '/w/ledge/docs', machineId: 'local' });
  });

  it('the chosen machine going offline moves the form to a row online, in the same project first', async () => {
    const user = userEvent.setup();
    const p = props({ machines: [machine('local'), machine('nas')] });
    const view = render(ui(p));
    await user.click(projectButton());
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /\/srv\/ledge/ }));
    expect(projectButton()).toHaveTextContent('Ledge· /srv/ledge · Nas');
    view.rerender(ui({ ...p, machines: [machine('local'), down(machine('nas'))] }));
    expect(projectButton()).toHaveTextContent('Ledge· /w/ledge/app · Local');
  });

  it('Escape with the Project menu open closes the menu only, not the modal', async () => {
    const user = userEvent.setup();
    const p = props();
    // The app's global keys (routeNav 'escape') close the Modal: played here by a window listener.
    const global = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onCancel(); };
    window.addEventListener('keydown', global);
    try {
      render(ui(p));
      await user.click(projectButton());
      expect(screen.getByRole('menu')).toBeVisible();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('menu')).toBeNull();
      expect(p.onCancel).not.toHaveBeenCalled();
      await user.keyboard('{Escape}');
      expect(p.onCancel).toHaveBeenCalledTimes(1);
    } finally { window.removeEventListener('keydown', global); }
  });

  it('no project: the existing text and « Nouveau projet »', async () => {
    const user = userEvent.setup();
    const p = props({ projects: [] });
    render(ui(p));
    expect(screen.getByText('Aucun projet pour l’instant.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Nouveau projet' }));
    expect(p.onNewProject).toHaveBeenCalled();
  });
  describe('the model field wears its provider\'s logo (mockup launchPage() .inp)', () => {
    type ModelsList = Extract<ClientMessage, { type: 'models.list' }>;
    const answer = async (f: ReturnType<typeof fakeClient>, models: unknown[]) => {
      const ask = f.sent.filter((m): m is ModelsList => m.type === 'models.list').at(-1)!;
      await act(async () => { f.emit({ type: 'models.listing', requestId: ask.requestId, tool: ask.tool, models } as ServerMessage); });
    };
    const trigger = () => document.querySelector('.launch-modal .model-trigger')!;

    it('Claude: the trigger shows the Anthropic logo, not the chip; Codex: OpenAI\'s', async () => {
      const user = userEvent.setup();
      const f = fakeClient();
      render(ui(props({ client: f.client })));
      await answer(f, [{ id: 'opus', label: 'Opus', efforts: ['low', 'high'], isDefault: true }]);
      expect(trigger().querySelector('.logo')).toHaveAttribute('title', 'Anthropic');
      expect(trigger().querySelector('.logo svg')).toHaveAttribute('width', '14');
      expect(trigger().querySelectorAll(':scope > svg')).toHaveLength(1); // the caret alone, no chip
      await user.click(screen.getByRole('button', { name: /^Codex/ }));
      await answer(f, [{ id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol', isDefault: true }]);
      expect(trigger().querySelector('.logo')).toHaveAttribute('title', 'OpenAI');
    });

    it('every row of the list wears its model\'s provider; Cursor\'s « Par défaut » wears Cursor\'s', async () => {
      const user = userEvent.setup();
      const f = fakeClient();
      render(ui(props({ client: f.client })));
      await user.click(screen.getByRole('button', { name: /^Cursor/ }));
      await answer(f, [{ id: 'claude-4.5-sonnet', label: 'Sonnet 4.5' }, { id: 'gpt-5', label: 'GPT-5' }, { id: 'gemini-3-pro', label: 'Gemini 3 Pro' }]);
      expect(trigger().querySelector('.logo')).toHaveAttribute('title', 'Cursor');
      await user.click(trigger());
      const rows = screen.getAllByRole('option');
      expect(rows.map(r => r.querySelector('.logo')?.getAttribute('title'))).toEqual(['Cursor', 'Anthropic', 'OpenAI', 'Google']);
    });
  });
});

it('offers Antigravity after Cursor with its Google identity, shows its limit, and says it starts in agy\'s own mode (Auto)', async () => {
  const user = userEvent.setup();
  render(ui(props()));
  const buttons = within(screen.getByRole('group', { name: 'Agent' })).getAllByRole('button');
  expect(buttons.map(b => b.querySelector('.an')?.textContent)).toEqual(['Claude Code', 'Codex', 'Cursor Agent', 'Antigravity CLI', 'OMP']);
  const agy = buttons[3]!;
  expect(agy).toHaveTextContent('Google');
  expect(agy).toHaveTextContent('Limite non lue');
  await user.click(agy);
  expect(screen.getByText('Démarre dans le mode d’agy (Auto) ; ledge agy --mode plan pour un autre.')).toBeVisible();
});

it('shows Antigravity CLI\'s 5 h or weekly limit on its tile', () => {
  const now = Date.now();
  const agyGroup: UsageGroup = {
    key: 'agy|@local', harness: 'agy', machines: ['local'], status: 'ok', readAt: new Date(now - 60_000).toISOString(),
    windows: [{ kind: 'five_hour', pct: 86, resetsAt: soon }, { kind: 'seven_day', pct: 44, resetsAt: null }]
  };
  render(ui(props({ usage: { groups: [agyGroup], threshold: 0.8, now } })));
  const agy = within(screen.getByRole('group', { name: 'Agent' })).getAllByRole('button')[3]!;
  expect(agy).toHaveTextContent('Limite 5 h 86 %');
});

describe('local dictation in the first message (docs/mockups/voice-dictation, board 5b)', () => {
  const message = () => screen.getByRole('textbox', { name: 'Premier message' }) as HTMLTextAreaElement;
  const ctrlSpace = (el: Element) => fireEvent.keyDown(el, { key: ' ', code: 'Space', ctrlKey: true });
  async function on(over: Partial<Props> = {}) {
    setDictationPrefs({ enabled: true });
    const p = props(over);
    render(ui(p));
    await flush();
    return p;
  }

  it('launch field dictates into the prompt', async () => {
    const p = await on();
    const mic = screen.getByRole('button', { name: 'Dicter' });
    expect(screen.getByRole('tooltip')).toHaveTextContent('Dicter · maintenir Ctrl Espace');
    expect(message()).toHaveFocus();
    expect(ctrlSpace(message())).toBe(false);
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
    expect(mic).toHaveAccessibleName('Arrêter la dictée');
    expect(document.querySelector('.launch-modal .cw-listen')).toHaveTextContent('Relâchez pour finir · Échap annule');
    voice('state', { phase: 'listening' });
    voice('partial', { stable: 'corrige', tail: ' le test' });
    expect(message()).toHaveValue('corrige le test');
    expect(message()).toHaveClass('cw-dictating');
    expect(document.querySelector('.launch-modal .cw-tail')).toHaveTextContent('le test');
    fireEvent.keyUp(window, { key: 'Control', code: 'ControlLeft' });
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
    voice('state', { phase: 'transcribing' });
    voice('final', { text: 'corrige le test e2e' });
    voice('state', { phase: 'idle' });
    expect(message()).toHaveValue('corrige le test e2e');
    expect(document.querySelector('.launch-modal .cw-listen')).toBeNull();
    expect(p.onLaunch).not.toHaveBeenCalled();
    await userEvent.setup().keyboard(ctrlEnter);
    expect(p.onLaunch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(p.onLaunch).mock.calls[0]![0]).toMatchObject({ prompt: 'corrige le test e2e' });
  });

  it('a click on the mic listens until the next click, and says so', async () => {
    await on();
    fireEvent.click(screen.getByRole('button', { name: 'Dicter' }));
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
    expect(message()).toHaveFocus();
    expect(document.querySelector('.launch-modal .cw-listen')).toHaveTextContent('Cliquez pour finir · Échap annule');
    fireEvent.click(screen.getByRole('button', { name: 'Arrêter la dictée' }));
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
  });

  it('Escape while listening does not close the modal', async () => {
    // The app's global keys (routeNav 'escape') close the Modal: played here by a window listener.
    const p = props();
    const global = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onCancel(); };
    window.addEventListener('keydown', global);
    try {
      await on(p);
      const user = userEvent.setup();
      await user.keyboard('Bonjour');
      ctrlSpace(message());
      voice('partial', { stable: 'relance', tail: '' });
      expect(message()).toHaveValue('Bonjour relance');
      await user.keyboard('{Escape}');
      expect(bridge.voiceCancel).toHaveBeenCalledTimes(1);
      expect(message()).toHaveValue('Bonjour');
      expect(message()).toHaveFocus();
      expect(p.onCancel).not.toHaveBeenCalled();
      await user.keyboard('{Escape}');
      expect(p.onCancel).toHaveBeenCalledTimes(1);
    } finally { window.removeEventListener('keydown', global); }
  });

  it('Enter while listening stops, then launches with the final text, not the partial', async () => {
    const p = await on();
    ctrlSpace(message());
    voice('partial', { stable: 'relance', tail: ' les' });
    expect(fireEvent.keyDown(message(), { key: 'Enter', ctrlKey: true })).toBe(false);
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
    expect(p.onLaunch).not.toHaveBeenCalled();
    voice('state', { phase: 'transcribing' });
    voice('final', { text: 'relance les tests' });
    await flush();
    expect(p.onLaunch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(p.onLaunch).mock.calls[0]![0]).toMatchObject({ prompt: 'relance les tests' });
  });

  it('« Lancer » while listening stops, then launches once with the final text', async () => {
    const p = await on();
    fireEvent.click(screen.getByRole('button', { name: 'Dicter' }));
    voice('partial', { stable: 'relance', tail: ' les' });
    fireEvent.click(screen.getByRole('button', { name: /Lancer/ }));
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
    expect(p.onLaunch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Lancer/ }));
    voice('state', { phase: 'transcribing' });
    voice('final', { text: 'relance les tests' });
    voice('state', { phase: 'idle' });
    await flush();
    expect(p.onLaunch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(p.onLaunch).mock.calls[0]![0]).toMatchObject({ prompt: 'relance les tests' });
  });

  it('Ctrl+Entrée from another control while listening waits for the final text; an empty one launches nothing', async () => {
    const p = await on();
    fireEvent.click(screen.getByRole('button', { name: 'Dicter' }));
    voice('partial', { stable: '', tail: 'euh' });
    const other = screen.getAllByRole('radio')[0]!;
    other.focus();
    fireEvent.keyDown(other, { key: 'Enter', ctrlKey: true });
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
    expect(p.onLaunch).not.toHaveBeenCalled();
    voice('final', { text: '' });
    await flush();
    expect(p.onLaunch).not.toHaveBeenCalled();
    expect(message()).toHaveValue('');
  });

  it('dictation off: the mic is greyed and leads to Settings › Dictée', async () => {
    const p = props();
    render(ui(p));
    await flush();
    expect(screen.getByRole('tooltip')).toHaveTextContent('Dictée désactivée · l’activer dans Réglages');
    fireEvent.click(screen.getByRole('button', { name: 'Dictée désactivée' }));
    expect(p.onDictationSettings).toHaveBeenCalledTimes(1);
    expect(bridge.voiceStart).not.toHaveBeenCalled();
  });

  it('a blocked microphone shows the notice above the field', async () => {
    await on();
    ctrlSpace(message());
    voice('state', { phase: 'error', error: 'mic-blocked' });
    expect(screen.getByRole('status')).toHaveTextContent('Windows ne laisse pas les applications de bureau utiliser le micro.');
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir les réglages de Windows' }));
    expect(bridge.openMicPrivacy).toHaveBeenCalledTimes(1);
  });

  it('with the reply field mounted too, only the field that started the session takes the text', async () => {
    // The reply field behind the modal: the same hook on another textarea of the window.
    function Behind() {
      const ref = useRef<HTMLTextAreaElement>(null);
      const [value, setValue] = useState('');
      const d = useDictation(ref, { value, setValue, onSubmit: () => {} });
      return createElement('textarea', { 'aria-label': 'Répondre', ref, value, onChange: (e: { target: HTMLTextAreaElement }) => setValue(e.target.value),
        onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => { d.onKeyDown(e); } });
    }
    setDictationPrefs({ enabled: true });
    render(<LangProvider lang="fr"><Behind /><LaunchModal {...props()} /></LangProvider>);
    await flush();
    const reply = screen.getByRole('textbox', { name: 'Répondre' });
    ctrlSpace(message());
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
    reply.focus();
    ctrlSpace(reply);
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
    voice('partial', { stable: 'mot', tail: '' });
    voice('final', { text: 'mot' });
    expect(message()).toHaveValue('mot');
    expect(reply).toHaveValue('');
  });
});
