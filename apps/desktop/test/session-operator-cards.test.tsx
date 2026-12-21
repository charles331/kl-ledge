import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { DaemonClient } from '@ledge/fleet';
import type { ClientMessage, Mission, OpenRigMissionsChanged, ServerMessage, Session } from '@ledge/protocol';
import { LangProvider } from '../src/i18n/lang';
import { OperatorCards, isOperatorThread } from '../src/session/OperatorCards';

// #54: the operator's thread, « Missions » (docs/mockups/ledge-operator-rigs-panel.html, version C); « Échanges » was removed (#65).

afterEach(() => cleanup());

const NOW = Date.parse('2026-11-27T18:40:00');
const at = (hhmm: string) => new Date(`2026-11-27T${hhmm}:00`).toISOString();
const operator = { id: 'local:max', name: 'Max', rig: { seat: 'operator-agent@kernel', name: 'kernel', role: 'operator.agent' } } as unknown as Session;

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), status = new Set<(s: string) => void>(), sent: ClientMessage[] = [];
  let current = 'open';
  const client = {
    status: () => current,
    send: (m: ClientMessage) => { sent.push(m); },
    onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
    onStatus: (f: (s: string) => void) => { status.add(f); return () => { status.delete(f); }; }
  } as unknown as DaemonClient;
  const asks = () => sent.filter((m): m is Extract<ClientMessage, { type: 'openrig.missions' }> => m.type === 'openrig.missions');
  const answer = (read: Partial<OpenRigMissionsChanged>) => act(() => listeners.forEach(f => f({
    type: 'openrig.missionsChanged', requestId: asks().at(-1)!.requestId, machineId: 'local',
    openrig: 'ok', operator: 'operator-agent@kernel', missions: [], exchanges: [], exchangesMore: false, ...read
  } as ServerMessage)));
  const setStatus = (s: string) => act(() => { current = s; status.forEach(f => f(s)); });
  return { client, sent, asks, answer, setStatus };
}
const show = (client: DaemonClient) => render(<LangProvider lang="fr"><OperatorCards client={client} session={operator} now={NOW} /></LangProvider>);
const card = (title: string) => screen.getByText(title, { selector: 'summary > span' }).closest('details') as HTMLElement;

const m40: Mission = {
  qitemId: 'm40', rootQitemId: 'm40', rig: 'ledge-dev', state: 'blocked', since: at('16:33'), title: 'Commencer #40 : supprimer le chat Ledge et « À toi »',
  from: 'operator-agent@kernel', to: 'pilot-lead@ledge-dev',
  waitsOn: { kind: 'row', qitemId: 'q2b', title: 'la PR 2b', holder: 'dev-front2@ledge-dev', state: 'in-progress' },
  lastNote: { at: at('18:37'), by: 'pilot-lead@ledge-dev', text: '2a acceptée ; attend la 2b.' },
  children: [{ qitemId: 'q2b', title: 'PR 2b, téléphone', holder: 'dev-front2@ledge-dev', state: 'in-progress', since: at('17:09'), by: 'blocked_on' }],
  closed: { count: 9, titles: ['inventaires', 'PR 1'] }
};

describe('#54: the operator thread\'s card', () => {
  it('only the kernel operator\'s thread has it', () => {
    expect(isOperatorThread(operator, undefined)).toBe(true);
    expect(isOperatorThread({ ...operator, rig: { seat: 'pilot-lead@ledge-dev', name: 'ledge-dev', role: 'pilot.lead' } } as Session, undefined)).toBe(false);
    expect(isOperatorThread({ id: 'local:x', name: 'x' } as Session, undefined)).toBe(false);
  });

  it('#163: is true for coord-agent@ledge when it is the receiver, false for Max then', () => {
    const coord = { id: 'local:coord', name: 'Ledge', rig: { seat: 'coord-agent@ledge', name: 'ledge', role: 'coord.agent' } } as unknown as Session;
    expect(isOperatorThread(coord, 'coord-agent@ledge')).toBe(true);
    expect(isOperatorThread(operator, 'coord-agent@ledge')).toBe(false);
    // No receiver (an older daemon): Max, as before.
    expect(isOperatorThread(coord, undefined)).toBe(false);
    expect(isOperatorThread(operator, undefined)).toBe(true);
  });

  it('asks its machine once shown; nothing before the answer', () => {
    const f = fake();
    show(f.client);
    expect(f.asks()).toEqual([{ type: 'openrig.missions', requestId: expect.any(String), machineId: 'local' }]);
    expect(screen.queryByText('Missions')).toBeNull();
  });

  it('a mission as the mockup draws it: state and since, rig, title, who to whom, what it waits on, the last note, its rows, the closed ones', () => {
    const f = fake();
    show(f.client);
    f.answer({ missions: [m40] });
    const c = within(card('Missions'));
    expect(c.getByText('1')).toBeTruthy();
    expect(c.getByText('bloquée')).toBeTruthy();
    expect(c.getByText('depuis 16:33')).toBeTruthy();
    expect(c.getByText('ledge-dev')).toBeTruthy();
    expect(c.getByText(/Commencer #40/)).toBeTruthy();
    expect(c.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === 'operator-agent → pilot-lead · attend la PR 2b de dev-front2')).toBeTruthy();
    expect(c.getByText('18:37 · « 2a acceptée ; attend la 2b. »')).toBeTruthy();
    expect(c.getByText('PR 2b, téléphone')).toBeTruthy();
    expect(c.getByText('1 h 31')).toBeTruthy();
    expect(c.getByText('9 lignes fermées')).toBeTruthy();
    expect(c.getByText(/inventaires, PR 1/)).toBeTruthy();
  });

  it('says why it is empty: OpenRig stopped, no operator, no mission; a partial read and a partial mission are said', () => {
    const f = fake();
    show(f.client);
    f.answer({ openrig: 'stopped', operator: null });
    expect(within(card('Missions')).getByText('OpenRig est arrêté.')).toBeTruthy();
    f.answer({ operator: null });
    expect(within(card('Missions')).getByText('L’opérateur du kernel ne tourne pas : les missions ne sont pas connues.')).toBeTruthy();
    f.answer({});
    expect(within(card('Missions')).getByText('Aucune mission en cours.')).toBeTruthy();
    f.answer({ partial: true, missions: [{ ...m40, partial: true, waitsOn: { kind: 'row', qitemId: 'x', title: null, holder: null, state: null } }] });
    expect(within(card('Missions')).getByText(/Liste peut-être incomplète/)).toBeTruthy();
    expect(within(card('Missions')).getByLabelText('Lecture incomplète : des lignes manquent peut-être.')).toBeTruthy();
    expect(within(card('Missions')).getByText(/attend une ligne illisible/)).toBeTruthy();
  });

  it('#65: no « Échanges » card, even from an older daemon that still sends exchanges', () => {
    const f = fake();
    show(f.client);
    f.answer({ missions: [m40], exchangesMore: true, exchanges: [{ id: 'm:o1', at: at('17:05'), kind: 'message', from: 'dev-front@ledge-dev', to: ['operator-agent@kernel'], rigs: ['ledge-dev', 'kernel'], text: 'Tests verts.' }] });
    expect(card('Missions')).toBeTruthy();
    expect(screen.queryByText('Échanges')).toBeNull();
    expect(screen.queryByText('Tests verts.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Voir plus ancien' })).toBeNull();
  });

  it('an older read is said as such: the machine answered offline after it, or the connection closed; a fresh read clears it', () => {
    const f = fake();
    show(f.client);
    f.answer({ missions: [m40] });
    expect(screen.queryByText(/Liste peut-être incomplète/)).toBeNull();
    f.answer({ error: 'offline', openrig: 'unreachable', operator: null } as Partial<OpenRigMissionsChanged>);
    // The last read stays, with the amber line.
    expect(within(card('Missions')).getByText(/Commencer #40/)).toBeTruthy();
    expect(within(card('Missions')).getByText(/Liste peut-être incomplète/)).toBeTruthy();
    f.answer({ missions: [m40] });
    expect(screen.queryByText(/Liste peut-être incomplète/)).toBeNull();
    // The connection closes with nothing in flight: said too; it comes back: asked again.
    const n = f.asks().length;
    f.setStatus('closed');
    expect(within(card('Missions')).getByText(/Liste peut-être incomplète/)).toBeTruthy();
    f.setStatus('open');
    expect(f.asks().length).toBe(n + 1);
    f.answer({ missions: [m40] });
    expect(screen.queryByText(/Liste peut-être incomplète/)).toBeNull();
  });

  it('a daemon that predates #54: no card', () => {
    const f = fake();
    show(f.client);
    act(() => { /* the fleet answers outdated */ });
    f.answer({ error: 'outdated', openrig: 'unreachable', operator: null } as Partial<OpenRigMissionsChanged>);
    expect(screen.queryByText('Missions')).toBeNull();
  });
});
