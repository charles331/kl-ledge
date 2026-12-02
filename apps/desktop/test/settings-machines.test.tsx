import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ProbeResult } from '@ledge/fleet';
import type { ClientMessage, Machines } from '@ledge/protocol';
import { boot, closeDaemons, recordToasts, savedNotices, TWO_PROJECTS, type MockDaemon } from './helpers';
import { SAVE_TIMEOUT_MS } from '../src/settings/useMachineEditor';
import { PEER_ANSWER_MS } from '@ledge/fleet';
import type { PeerStatus } from '@ledge/protocol';
import { IdentityChange } from '../src/settings/IdentityChange';
import type { SettingsContext } from '../src/settings/SettingsPage';
import { LangProvider } from '../src/i18n/lang';

let log: string[] = [];
beforeEach(() => { log = recordToasts(); localStorage.clear(); });
afterEach(async () => { vi.useRealTimers(); cleanup(); await closeDaemons(); });

const THREE: Machines = [{ id: 'local', label: 'Local' }, { id: 'dev', label: 'Dev SSH', ssh: 'dev' }, { id: 'nas', label: 'NAS', ssh: 'nas' }];
const saved = () => savedNotices(log);
const nav = () => within(screen.getByRole('navigation', { name: 'Settings sections' }));
const names = () => screen.getAllByRole('article').map(a => a.getAttribute('aria-label'));
const entry = (name: string) => within(screen.getByRole('article', { name }));
const form = () => within(screen.getByRole('form'));
const sets = (d: MockDaemon) => d.received.filter((m): m is Extract<ClientMessage, { type: 'machines.set' }> => m.type === 'machines.set');

async function open(machines?: Machines, before?: (env: Awaited<ReturnType<typeof boot>>) => Promise<void>) {
  const env = await boot({ projects: TWO_PROJECTS, ...(machines ? { machines } : {}) });
  await before?.(env);
  await env.user.keyboard('{Control>},{/Control}');
  await screen.findByRole('heading', { level: 1, name: 'General' });
  await env.user.click(nav().getByRole('button', { name: /^Machines/ }));
  await screen.findByRole('heading', { level: 2, name: 'Your machines' });
  return env;
}
async function fill(user: Awaited<ReturnType<typeof boot>>['user'], label: string, alias: string) {
  await user.click(screen.getByRole('button', { name: 'Add a machine' }));
  if (label) await user.type(form().getByRole('textbox', { name: 'Machine name' }), label);
  if (alias) await user.type(form().getByRole('textbox', { name: 'SSH alias' }), alias);
}

describe('Settings › Machines', () => {
  it('lists the daemon’s machines, the local one first, « This machine » and without any action', async () => {
    await open(THREE);
    expect(names()).toEqual(['Local', 'Dev SSH', 'NAS']);
    expect(entry('Local').getByText('This machine')).toBeVisible();
    expect(entry('Local').queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByRole('article', { name: 'Local' })).toHaveTextContent('Local · WSL · Unknown version · 3 sessions');
    expect(entry('Local').getByText('Connected')).toBeVisible();
    // The mock's remotes never connect (its snapshot names no SSH alias): offline, so « Reconnect » is there.
    expect(screen.getByRole('article', { name: 'NAS' })).toHaveTextContent('SSH · nas · Unknown version · 0 sessions');
    expect(entry('NAS').getByText('Offline')).toBeVisible();
    expect(entry('NAS').getAllByRole('button').map(b => b.textContent)).toEqual(['Reconnect', 'Test', 'Edit', 'Disable', 'Remove']);
    expect(screen.getByText('3 machines · 20 at most')).toBeVisible();
    expect(saved()).toEqual([]);
  });

  it('« Disable » keeps the machine listed, sends it disabled, and « Enable » brings it back', async () => {
    const { d, user } = await open(THREE);
    await user.click(entry('NAS').getByRole('button', { name: 'Disable' }));
    await waitFor(() => expect(sets(d)).toHaveLength(1));
    const off = sets(d)[0]!.machines;
    expect(off).toEqual([THREE[0], THREE[1], { ...THREE[2], disabled: true }]);
    expect(saved()).toEqual([]);   // nothing optimistic
    act(() => d.machines(off));
    await waitFor(() => expect(saved()).toEqual(['Setting saved · NAS disabled']));
    expect(names()).toEqual(['Local', 'Dev SSH', 'NAS']);
    expect(entry('NAS').getByText('Disabled')).toBeVisible();
    expect(screen.getByRole('article', { name: 'NAS' })).toHaveTextContent('Ledge no longer connects to it.');
    expect(entry('NAS').getAllByRole('button').map(b => b.textContent)).toEqual(['Enable', 'Test', 'Edit', 'Remove']);
    // Editing a disabled machine keeps it disabled.
    await user.click(entry('NAS').getByRole('button', { name: 'Edit' }));
    await user.clear(form().getByRole('textbox', { name: 'Machine name' }));
    await user.type(form().getByRole('textbox', { name: 'Machine name' }), 'Nas box');
    await user.click(form().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sets(d)).toHaveLength(2));
    expect(sets(d)[1]!.machines[2]).toEqual({ id: 'nas', label: 'Nas box', ssh: 'nas', disabled: true });
    act(() => d.machines(sets(d)[1]!.machines));
    await screen.findByRole('article', { name: 'Nas box' });
    await user.click(entry('Nas box').getByRole('button', { name: 'Enable' }));
    await waitFor(() => expect(sets(d)).toHaveLength(3));
    expect(sets(d)[2]!.machines[2]).toEqual({ id: 'nas', label: 'Nas box', ssh: 'nas' });
    act(() => d.machines(sets(d)[2]!.machines));
    await waitFor(() => expect(saved()).toContain('Setting saved · Nas box enabled'));
    expect(entry('Nas box').queryByText('Disabled')).toBeNull();
  });

  it('« Reconnect » asks the fleet to reconnect that machine now', async () => {
    const { client, user } = await open(THREE);
    const retry = vi.spyOn(client.fleet!, 'retry');
    await user.click(entry('NAS').getByRole('button', { name: 'Reconnect' }));
    expect(retry).toHaveBeenCalledWith('nas');
  });

  it('adds « nas »: machines.set is sent, and « Setting saved » comes only once the daemon’s list comes back', async () => {
    const { d, user } = await open();
    await fill(user, 'Nas', 'nas');
    expect(form().getByRole('button', { name: 'Before adding a server' })).toHaveAttribute('aria-expanded', 'true');
    expect(form().getAllByRole('listitem')).toHaveLength(4);
    await user.click(form().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sets(d)).toHaveLength(1));
    const sent = sets(d)[0]!.machines;
    expect(sent).toEqual([{ id: 'local', label: 'Local' }, { id: 'dev', label: 'Dev SSH', ssh: 'dev' }, { id: expect.stringMatching(/^remote-[a-z0-9]+$/), label: 'Nas', ssh: 'nas' }]);
    // Nothing optimistic: the list, the form and the notices wait for the daemon.
    expect(form().getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(names()).toEqual(['Local', 'Dev SSH']);
    expect(saved()).toEqual([]);
    act(() => d.machines(sent));
    expect(await screen.findByRole('article', { name: 'Nas' })).toHaveTextContent('SSH · nas');
    expect(names()).toEqual(['Local', 'Dev SSH', 'Nas']);
    expect(screen.queryByRole('form')).toBeNull();
    expect(saved()).toEqual(['Setting saved · Nas added']);
  });

  it('an alias already in the list: « already added », and nothing is sent', async () => {
    const { client, user } = await open();
    const configure = vi.spyOn(client.fleet!, 'configure');
    await fill(user, 'Other', 'dev');
    expect(form().getByRole('alert')).toHaveTextContent('This alias is already added.');
    expect(form().getByRole('textbox', { name: 'SSH alias' })).toHaveAttribute('aria-invalid', 'true');
    expect(form().getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(form().getByRole('textbox', { name: 'Machine name' }), '{Enter}');   // the form's own submit
    expect(form().getByRole('alert')).toHaveTextContent('This alias is already added.');
    expect(configure).not.toHaveBeenCalled();
    expect(saved()).toEqual([]);
  });

  it('a disabled Save says why: a name and an alias are missing, until both are there', async () => {
    const { client, user } = await open();
    const configure = vi.spyOn(client.fleet!, 'configure');
    await user.click(screen.getByRole('button', { name: 'Add a machine' }));
    const why = 'Check the name and SSH alias: letters, digits, dot, dash or underscore, no spaces.';
    expect(form().getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(form().getByRole('button', { name: 'Save' })).toHaveAccessibleDescription(why);
    expect(form().getByText(why)).toBeVisible();
    await user.type(form().getByRole('textbox', { name: 'SSH alias' }), 'nas');
    expect(form().getByRole('button', { name: 'Save' })).toHaveAccessibleDescription(why);   // still no name
    await user.type(form().getByRole('textbox', { name: 'Machine name' }), 'Nas');
    expect(form().getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(form().queryByText(why)).toBeNull();
    expect(form().getByRole('button', { name: 'Save' })).not.toHaveAccessibleDescription(why);
    // A malformed alias says so beside its field, once: not again beside Save.
    await user.type(form().getByRole('textbox', { name: 'SSH alias' }), ' x');
    expect(form().getByRole('alert')).toHaveTextContent('Letters, digits, dot, dash or underscore, no spaces.');
    expect(form().queryByText(why)).toBeNull();
    expect(configure).not.toHaveBeenCalled();
    expect(saved()).toEqual([]);
  });

  it('edits a machine in place, keeping its id and its own alias', async () => {
    const { d, user } = await open();
    await user.click(entry('Dev SSH').getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('heading', { level: 3, name: 'Edit Dev SSH' })).toBeVisible();
    expect(screen.queryByRole('article', { name: 'Dev SSH' })).toBeNull();
    await user.clear(form().getByRole('textbox', { name: 'Machine name' }));
    await user.type(form().getByRole('textbox', { name: 'Machine name' }), 'Dev box');
    await user.click(form().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sets(d)).toHaveLength(1));
    expect(sets(d)[0]!.machines).toEqual([{ id: 'local', label: 'Local' }, { id: 'dev', label: 'Dev box', ssh: 'dev' }]);
    act(() => d.machines(sets(d)[0]!.machines));
    expect(await screen.findByRole('article', { name: 'Dev box' })).toBeVisible();
    expect(saved()).toEqual(['Setting saved · Dev box edited']);
  });

  it('the local daemon offline: the page opens with the offline message, and a save says offline with the list unchanged (Review Focus 2)', async () => {
    const { user } = await open(undefined, async ({ d, client }) => {
      await d.close();
      await waitFor(() => expect(client.fleet!.machines().find(m => m.id === 'local')?.ready).toBe(false));
    });
    // The IDE says it elsewhere too (its sidebar): the one of the Settings page.
    await waitFor(() => expect(screen.getAllByText('The local daemon is offline.').find(e => e.closest('.settings-scroll'))).toBeVisible());
    expect(names()).toEqual(['Local', 'Dev SSH']);
    await fill(user, 'Nas', 'nas');
    await user.click(form().getByRole('button', { name: 'Save' }));
    expect(await form().findByRole('alert')).toHaveTextContent('The local daemon is not connected: try again in a moment.');
    expect(form().getByRole('textbox', { name: 'Machine name' })).toHaveValue('Nas');
    expect(form().getByRole('textbox', { name: 'SSH alias' })).toHaveValue('nas');
    expect(form().getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(names()).toEqual(['Local', 'Dev SSH']);
    expect(saved()).toEqual([]);
  });

  it('a test run on « nas » shows its result under « nas » only (Review Focus 2)', async () => {
    const { client, user } = await open(THREE);
    const answers: ((r: ProbeResult) => void)[] = [];
    const probe = vi.spyOn(client.fleet!, 'probe').mockImplementation(() => new Promise<ProbeResult>(r => { answers.push(r); }));
    await user.click(entry('NAS').getByRole('button', { name: 'Test' }));
    expect(probe).toHaveBeenCalledWith('nas');
    expect(entry('NAS').getByRole('status')).toHaveTextContent('Connecting to nas…');
    expect(entry('Dev SSH').queryByRole('status')).toBeNull();
    expect(entry('Dev SSH').getByRole('button', { name: 'Test' })).toBeDisabled();   // one test at a time
    await act(async () => answers[0]!({ ok: true, version: '0.5.4', sessions: 2 }));
    expect(entry('NAS').getByRole('status')).toHaveTextContent('Ledge 0.5.4 answers · 2 sessions');
    expect(entry('Dev SSH').queryByRole('status')).toBeNull();
    // Testing Dev SSH next: its result shows under it, and NAS's goes.
    await user.click(entry('Dev SSH').getByRole('button', { name: 'Test' }));
    await act(async () => answers[1]!({ ok: false, error: 'ssh: Could not resolve hostname dev: Name or service not known' }));
    expect(entry('Dev SSH').getByRole('status')).toHaveTextContent('Alias not found. Add a Host block for this alias to ~/.ssh/config in WSL.');
    expect(entry('NAS').queryByRole('status')).toBeNull();
    expect(saved()).toEqual([]);
  });

  it('« Remove », then confirm: the list without « NAS » once the daemon’s list comes back', async () => {
    const { d, user } = await open(THREE);
    await user.click(entry('NAS').getByRole('button', { name: 'Remove' }));
    const confirm = within(entry('NAS').getByRole('alert'));
    expect(entry('NAS').getByRole('alert')).toHaveTextContent('Remove NAS? Its sessions leave the list, in the island as here. Nothing is stopped or deleted on the server.');
    await user.click(confirm.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(sets(d)).toHaveLength(1));
    expect(sets(d)[0]!.machines).toEqual(THREE.slice(0, 2));
    expect(names()).toEqual(['Local', 'Dev SSH', 'NAS']);
    expect(saved()).toEqual([]);
    act(() => d.machines(sets(d)[0]!.machines));
    await waitFor(() => expect(names()).toEqual(['Local', 'Dev SSH']));
    expect(saved()).toEqual(['Setting saved · NAS removed']);
  });

  it('a save the daemon never confirms times out: the values stay in the form, the list is unchanged, nothing is said saved', async () => {
    const { d, user } = await open();
    await fill(user, 'Nas', 'nas');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(form().getByRole('button', { name: 'Save' }));
    expect(form().getByRole('button', { name: 'Saving…' })).toBeDisabled();
    await act(async () => { vi.advanceTimersByTime(SAVE_TIMEOUT_MS); });
    vi.useRealTimers();
    expect(form().getByRole('alert')).toHaveTextContent('The local daemon did not answer. Nothing changed.');
    expect(form().getByRole('textbox', { name: 'Machine name' })).toHaveValue('Nas');
    expect(form().getByRole('textbox', { name: 'SSH alias' })).toHaveValue('nas');
    expect(form().getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(names()).toEqual(['Local', 'Dev SSH']);
    await waitFor(() => expect(sets(d)).toHaveLength(1));
    expect(saved()).toEqual([]);
  });

  it('an errored machine: « Reconnect » asks the fleet again, and the entry says « Connecting… » until its answer, not « Offline »', async () => {
    const { client } = await open(THREE);
    await waitFor(() => expect(client.fleet!.machines().find(m => m.id === 'nas')?.error).toBeTruthy());
    expect(entry('NAS').getByText('Offline')).toBeVisible();
    const retry = vi.spyOn(client.fleet!, 'retry');
    fireEvent.click(entry('NAS').getByRole('button', { name: 'Reconnect' }));
    expect(retry).toHaveBeenCalledWith('nas');
    expect(entry('NAS').getByText('Connecting…')).toBeVisible();
    expect(entry('NAS').queryByText('Offline')).toBeNull();
    expect(entry('NAS').queryByRole('button', { name: 'Reconnect' })).toBeNull();
    // The mock's answer (a snapshot naming no SSH alias) is an error again: offline once it comes.
    await waitFor(() => expect(entry('NAS').getByText('Offline')).toBeVisible());
    expect(saved()).toEqual([]);
  });

  it('« Cancel » in the confirmation keeps the machine and sends nothing', async () => {
    const { client, user } = await open(THREE);
    const configure = vi.spyOn(client.fleet!, 'configure');
    await user.click(entry('NAS').getByRole('button', { name: 'Remove' }));
    await user.click(within(entry('NAS').getByRole('alert')).getByRole('button', { name: 'Cancel' }));
    expect(entry('NAS').queryByRole('alert')).toBeNull();
    expect(configure).not.toHaveBeenCalled();
  });
});

describe('Settings › Machines: Escape closes what is open before it leaves Settings', () => {
  const inSettings = () => screen.queryByRole('navigation', { name: 'Settings sections' });

  it('Escape in the form closes it (the draft goes, nothing is sent); the next Escape leaves the Settings tab where it is', async () => {
    const { client, user } = await open();
    const configure = vi.spyOn(client.fleet!, 'configure');
    await fill(user, 'Nas', 'na');
    expect(form().getByRole('textbox', { name: 'SSH alias' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form')).toBeNull();
    expect(inSettings()).not.toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Your machines' })).toBeVisible();
    expect(names()).toEqual(['Local', 'Dev SSH']);
    // The IDE's Settings tab has no way back: it stays, and nothing is sent.
    await user.keyboard('{Escape}');
    expect(inSettings()).not.toBeNull();
    expect(configure).not.toHaveBeenCalled();
    expect(saved()).toEqual([]);
  });

  it('Escape closes the edit form too, and the machine comes back to the list', async () => {
    const { user } = await open();
    await user.click(entry('Dev SSH').getByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('article', { name: 'Dev SSH' })).toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form')).toBeNull();
    expect(names()).toEqual(['Local', 'Dev SSH']);
    expect(inSettings()).not.toBeNull();
  });

  it('Escape in a remove confirmation cancels it and stays in Settings', async () => {
    const { client, user } = await open(THREE);
    const configure = vi.spyOn(client.fleet!, 'configure');
    await user.click(entry('NAS').getByRole('button', { name: 'Remove' }));
    expect(entry('NAS').getByRole('alert')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(entry('NAS').queryByRole('alert')).toBeNull();
    expect(names()).toEqual(['Local', 'Dev SSH', 'NAS']);
    expect(inSettings()).not.toBeNull();
    expect(configure).not.toHaveBeenCalled();
  });

  it('while a save waits for the daemon, Escape neither closes the form nor leaves Settings: the outcome still shows', async () => {
    const { d, user } = await open();
    await fill(user, 'Nas', 'nas');
    await user.click(form().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sets(d)).toHaveLength(1));
    await user.keyboard('{Escape}');
    expect(inSettings()).not.toBeNull();
    expect(form().getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(form().getByRole('textbox', { name: 'Machine name' })).toHaveValue('Nas');
    act(() => d.machines(sets(d)[0]!.machines));
    expect(await screen.findByRole('article', { name: 'Nas' })).toBeVisible();
    expect(screen.queryByRole('form')).toBeNull();
    expect(saved()).toEqual(['Setting saved · Nas added']);
  });

  it('while a removal waits for the daemon, Escape keeps its confirmation and Settings', async () => {
    const { d, user } = await open(THREE);
    await user.click(entry('NAS').getByRole('button', { name: 'Remove' }));
    await user.click(within(entry('NAS').getByRole('alert')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(sets(d)).toHaveLength(1));
    await user.keyboard('{Escape}');
    expect(inSettings()).not.toBeNull();
    expect(entry('NAS').getByRole('alert')).toBeVisible();
    act(() => d.machines(sets(d)[0]!.machines));
    await waitFor(() => expect(names()).toEqual(['Local', 'Dev SSH']));
    expect(saved()).toEqual(['Setting saved · NAS removed']);
  });
});

/** « This machine » (#81, docs/mockups/ledge-cross-machine.md, scenarios 10-13): the name other machines give this one. */
describe('Settings › Machines › This machine', () => {
  const PEER = { version: '0.73.0', install: 'npm' as const, systemd: true, peer: true };
  async function openPeer(name: string, daemon: typeof PEER | Omit<typeof PEER, 'peer'> = PEER) {
    const env = await boot({ projects: TWO_PROJECTS, machines: THREE, daemon });
    let current = name;
    env.d.onMessage(m => {
      if (m.type === 'peer.status') env.d.reply({ type: 'peer.status.result', requestId: m.requestId, name: current, hostname: 'GCH-LAPTOP', machines: [] });
      if (m.type === 'peer.name.set') {
        current = m.name ?? 'GCH-LAPTOP';
        env.d.push({ type: 'peer.state', name: current, hostname: 'GCH-LAPTOP', machines: [] });
        env.d.reply({ type: 'peer.name.result', requestId: m.requestId, ok: true, name: current });
      }
    });
    await env.user.keyboard('{Control>},{/Control}');
    await screen.findByRole('heading', { level: 1, name: 'General' });
    await env.user.click(nav().getByRole('button', { name: /^Machines/ }));
    await screen.findByRole('heading', { level: 2, name: 'Your machines' });
    return env;
  }
  const field = () => screen.getByRole('textbox', { name: 'Name of this machine' });
  const card = () => screen.getByRole('heading', { level: 2, name: 'This machine' }).closest<HTMLElement>('section, .set-card, div')!;
  const local = () => screen.getAllByRole('article')[0]!;

  it('says the name in force in the field, its hint and the local row', async () => {
    await openPeer('PC');
    await waitFor(() => expect(field()).toHaveValue('PC'));
    expect(card()).toHaveTextContent('The name other machines give this one.');
    expect(card()).toHaveTextContent('Sessions on other machines write to it as PC:<session name>. Letters without accents, digits, dot, dash or underscore; 32 at most.');
    expect(local()).toHaveAttribute('aria-label', 'PC');
    expect(within(local()).getByText('This machine')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('refuses the first character a name does not allow; the name in force does not move', async () => {
    const { d, user } = await openPeer('PC');
    await waitFor(() => expect(field()).toHaveValue('PC'));
    await user.type(field(), '-Hélène');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(within(card()).getByRole('alert')).toHaveTextContent('"é" is not allowed: letters without accents, digits, dot, dash or underscore, no space or ":".');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(card()).toHaveTextContent('write to it as PC:<session name>');
    expect(local()).toHaveAttribute('aria-label', 'PC');
    expect(d.received.some(m => m.type === 'peer.name.set')).toBe(false);
  });

  it('an empty field says the hostname it falls back to; « Save » sends null', async () => {
    const { d, user } = await openPeer('PC');
    await waitFor(() => expect(field()).toHaveValue('PC'));
    await user.clear(field());
    expect(field()).toHaveAttribute('placeholder', 'GCH-LAPTOP');
    expect(card()).toHaveTextContent('32 at most. Empty: GCH-LAPTOP, the machine\'s host name.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(d.received.filter(m => m.type === 'peer.name.set').map(m => (m as { name: string | null }).name)).toEqual([null]));
    await waitFor(() => expect(local()).toHaveAttribute('aria-label', 'GCH-LAPTOP'));
    expect(card()).toHaveTextContent('write to it as GCH-LAPTOP:<session name>');
  });

  it('a saved name is said in a toast, and the hint and the local row take it', async () => {
    const { d, user } = await openPeer('PC');
    await waitFor(() => expect(field()).toHaveValue('PC'));
    await user.clear(field());
    await user.type(field(), 'Bureau');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(log).toContain('Name saved: Bureau. Other machines will see it at their next link.'));
    expect(d.received.filter(m => m.type === 'peer.name.set').map(m => (m as { name: string | null }).name)).toEqual(['Bureau']);
    await waitFor(() => expect(local()).toHaveAttribute('aria-label', 'Bureau'));
    expect(field()).toHaveValue('Bureau');
    expect(card()).toHaveTextContent('write to it as Bureau:<session name>');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('a daemon without the peer link has no « This machine » card, and asks nothing', async () => {
    const { d } = await openPeer('PC', { version: '0.72.0', install: 'npm', systemd: true });
    expect(screen.queryByRole('heading', { level: 2, name: 'This machine' })).toBeNull();
    expect(d.received.some(m => m.type === 'peer.status')).toBe(false);
    expect(names()).toEqual(['Local', 'Dev SSH', 'NAS']);
  });
});

describe('Settings › Machines › an identity change (#81, scenarios 14-17)', () => {
  const PEER = { version: '0.73.0', install: 'npm' as const, systemd: true, peer: true };
  const changed = (waiting: number): PeerStatus => ({
    address: 'NAS', label: 'NAS', direction: 'out', state: 'identity', waiting, rows: [],
    identity: { was: { name: 'NAS', version: '0.72.0', id6: 'a1b2c3' }, now: { name: 'NAS', version: '0.73.0', id6: 'd4e5f6' } }
  });
  const linked: PeerStatus = { address: 'NAS', label: 'NAS', direction: 'out', state: 'linked', rows: [] };
  type Answer = { ok: boolean; sent: number; dropped: number; code?: string } | null;
  /** Settings › Machines with NAS changed identity; `answer` is what the daemon says to an accept (null: it says nothing),
   *  and an accepted one is followed by the `peer.state` that takes the change away. */
  async function openChanged(waiting: number, answer: () => Answer) {
    const env = await boot({ projects: TWO_PROJECTS, machines: THREE, daemon: PEER });
    env.d.onMessage(m => {
      if (m.type === 'peer.status') env.d.reply({ type: 'peer.status.result', requestId: m.requestId, name: 'PC', hostname: 'GCH-LAPTOP', machines: [changed(waiting)] });
      if (m.type === 'peer.identity.accept') {
        const a = answer();
        if (!a) return;
        env.d.reply({ type: 'peer.identity.result', requestId: m.requestId, ...a });
        if (a.ok) env.d.push({ type: 'peer.state', name: 'PC', hostname: 'GCH-LAPTOP', machines: [linked] });
      }
    });
    await env.user.keyboard('{Control>},{/Control}');
    await screen.findByRole('heading', { level: 1, name: 'General' });
    await env.user.click(nav().getByRole('button', { name: /^Machines/ }));
    await screen.findByRole('heading', { level: 2, name: 'Your machines' });
    await screen.findByText('NAS changed identity. Ledge sends it nothing until you choose.');
    return env;
  }
  const accepts = (d: MockDaemon) => d.received.filter((m): m is Extract<ClientMessage, { type: 'peer.identity.accept' }> => m.type === 'peer.identity.accept').map(m => [m.address, m.mode]);
  const buttons = () => entry('NAS').getAllByRole('button').map(b => b.textContent);

  it('says both identities and what waits; its choice replaces the row’s actions; « send » toasts the daemon’s count', async () => {
    let release: () => void = () => {};
    const { d, user } = await openChanged(3, () => null);
    expect(entry('NAS').getByText('Identity changed')).toBeVisible();
    const well = entry('NAS').getByRole('alert');
    expect(well).toHaveTextContent('BeforeNAS · Ledge 0.72.0 · a1b2c3');
    expect(well).toHaveTextContent('NowNAS · Ledge 0.73.0 · d4e5f6');
    expect(well).toHaveTextContent('3 items are waiting to be sent to NAS. This happens after Ledge is reinstalled');
    expect(buttons()).toEqual(['Accept and send the 3 items', 'Accept and drop the 3 items']);
    // Dev SSH, which did not change, keeps its actions.
    expect(entry('Dev SSH').getByRole('button', { name: 'Edit' })).toBeVisible();
    d.onMessage(m => { if (m.type === 'peer.identity.accept') release = () => {
      d.reply({ type: 'peer.identity.result', requestId: m.requestId, ok: true, sent: 2, dropped: 0 });
      d.push({ type: 'peer.state', name: 'PC', hostname: 'GCH-LAPTOP', machines: [linked] });
    }; });
    await user.click(entry('NAS').getByRole('button', { name: 'Accept and send the 3 items' }));
    expect(accepts(d)).toEqual([['NAS', 'send']]);
    expect(entry('NAS').getByRole('button', { name: 'Accept and send the 3 items' })).toBeDisabled();
    expect(entry('NAS').getByRole('button', { name: 'Accept and drop the 3 items' })).toBeDisabled();
    act(() => release());
    await waitFor(() => expect(log).toContain('NAS’s new identity accepted: 2 items sent.'));
    await waitFor(() => expect(entry('NAS').queryByRole('alert')).toBeNull());
    expect(entry('NAS').queryByText('Identity changed')).toBeNull();
    expect(buttons()).toContain('Edit');
  });

  it('one waiting item: singular buttons, and « drop » toasts what was dropped', async () => {
    const { d, user } = await openChanged(1, () => ({ ok: true, sent: 0, dropped: 1 }));
    expect(entry('NAS').getByRole('alert')).toHaveTextContent('1 item is waiting to be sent to NAS.');
    expect(buttons()).toEqual(['Accept and send the item', 'Accept and drop the item']);
    await user.click(entry('NAS').getByRole('button', { name: 'Accept and drop the item' }));
    await waitFor(() => expect(log).toContain('NAS’s new identity accepted: 1 item dropped.'));
    expect(accepts(d)).toEqual([['NAS', 'drop']]);
  });

  it('nothing waiting: a single « Accept the new identity », which sends', async () => {
    const { d, user } = await openChanged(0, () => ({ ok: true, sent: 0, dropped: 0 }));
    expect(entry('NAS').getByRole('alert')).toHaveTextContent('Nothing is waiting to be sent to NAS.');
    expect(buttons()).toEqual(['Accept the new identity']);
    await user.click(entry('NAS').getByRole('button', { name: 'Accept the new identity' }));
    await waitFor(() => expect(log).toContain('NAS’s new identity accepted.'));
    expect(accepts(d)).toEqual([['NAS', 'send']]);
  });

  it('no answer: a red well under the buttons, which come back; the next click takes the red well away', async () => {
    const { d } = await openChanged(3, () => null);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(entry('NAS').getByRole('button', { name: 'Accept and send the 3 items' }));
    await act(async () => { vi.advanceTimersByTime(PEER_ANSWER_MS); });
    vi.useRealTimers();
    const well = entry('NAS').getAllByRole('alert')[0]!;
    expect(within(well).getByRole('alert')).toHaveTextContent('The local daemon did not answer. Nothing changed.');
    expect(entry('NAS').getByRole('button', { name: 'Accept and send the 3 items' })).toBeEnabled();
    expect(log.filter(x => x.includes('new identity'))).toEqual([]);
    fireEvent.click(entry('NAS').getByRole('button', { name: 'Accept and drop the 3 items' }));
    expect(within(well).queryAllByRole('alert')).toHaveLength(0);
    await waitFor(() => expect(accepts(d)).toEqual([['NAS', 'send'], ['NAS', 'drop']]));
  });

  it('the daemon’s own refusal says nothing: its peer.state is what changes the row', async () => {
    const { user } = await openChanged(3, () => ({ ok: false, sent: 0, dropped: 0, code: 'identity_none' }));
    await user.click(entry('NAS').getByRole('button', { name: 'Accept and send the 3 items' }));
    await waitFor(() => expect(entry('NAS').getByRole('button', { name: 'Accept and send the 3 items' })).toBeEnabled());
    expect(within(entry('NAS').getByRole('alert')).queryAllByRole('alert')).toHaveLength(0);
    expect(log.filter(x => x.includes('new identity'))).toEqual([]);
  });

  it('the local daemon not connected: the card’s offline text, and nothing sent', async () => {
    const send = vi.fn();
    const notify = vi.fn();
    const ctx = { client: { status: () => 'closed', send, onMessage: () => () => {} }, notify } as unknown as SettingsContext;
    render(<LangProvider lang="en"><IdentityChange ctx={ctx} status={changed(3) as Parameters<typeof IdentityChange>[0]['status']} label="NAS" /></LangProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Accept and send the 3 items' }));
    expect(await screen.findByText('The local daemon is not connected: try again in a moment.')).toBeVisible();
    expect(send).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
