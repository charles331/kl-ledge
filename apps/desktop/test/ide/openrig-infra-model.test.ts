import { describe, expect, it } from 'vitest';
import { fr } from '../../src/i18n/fr';
import type { BoardView } from '@ledge/fleet/openrigBoard';
import { COORDINATOR_SEAT, type BoardCard, type InfraFinding, type OpenRigInfra, type OpenRigState, type Rig } from '@ledge/protocol';
import { cardsOf, dotOf, healthCounts, isStopped, orderOf, pointsOf, reportText, tonesOf, type InfraInput, type Tone } from '../../src/ide/openrig/infra/model';

const rig = (name: string, status = 'running'): Rig => ({ id: name, name, status, lifecycleState: status, seats: 1, running: status === 'running' ? 1 : 0, attention: 0, uptime: null, snapshot: null, nodes: [] });
const state = (o: Partial<OpenRigState> = {}): OpenRigState => ({
  installed: true, version: '0.8.3', daemon: { state: 'running', port: 7433, pid: 42 }, kernel: { state: 'stopped' }, at: '2026-12-22T10:00:00.000Z',
  receiver: COORDINATOR_SEAT, coordinator: { state: 'ready' }, rigs: [rig('ledge'), rig('ledge-dev')], ...o
});
const finding = (o: Partial<InfraFinding> = {}): InfraFinding => ({ id: 'f', detector: 'context.pressure', severity: 'warning', status: 'active', summary: 's', ...o });
const infra = (o: Partial<OpenRigInfra> = {}): OpenRigInfra => ({
  at: '2026-12-22T10:00:00.000Z', supervision: { kind: 'unit', unitInstalled: true, pid: 42 }, daemon: { state: 'ready', lagMs: 4, node: 'v24.15.0' },
  tmux: { state: 'ok', sessions: 9, inLedge: false }, health: { findings: [], stuckOpen: 0 }, usage: { hours: 24, seats: [{ seat: 'a@b', tokens: 10 }], unknown: 0 }, failed: [], ...o
});
const card = (o: Partial<BoardCard> = {}): BoardCard => ({ id: 'q', column: 'running', kind: 'working', since: '2026-12-22T09:00:00.000Z', title: 't', asks: [], updates: 0, ...o });
const board = (o: Partial<BoardView> = {}): BoardView => ({ openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true }, missions: [], cards: [], ...o });
const input = (o: Partial<InfraInput> = {}): InfraInput => ({ state: state(), infra: infra(), board: board(), ...o });
const STOPPED = state({ daemon: { state: 'stopped' }, rigs: [] });
const tone = (o: Partial<InfraInput>) => tonesOf(input(o));
const noOk = (o: Partial<InfraInput>) => expect(Object.values(tone(o))).not.toContain('ok');
const CALM = ['supervision', 'daemon', 'coordinator', 'gateway', 'tmux', 'machines', 'health', 'usage'];

const copy = { ...fr.ide.openrigPage.infra.report.lines, when: () => 'à 10:00' };
const report = (o: Partial<InfraInput & { ledge: string; platform: string }> = {}) => reportText({ ...input(), ledge: '0.83.1', ...o }, copy).split('\n');
const seats = (name: string, running: number): Rig => ({ ...rig(name), seats: running, running });

describe('reportText', () => {
  const rigs = [seats('ledge', 1), seats('one', 5), seats('two', 3), seats('three', 1)];
  it('gives the mockup’s lines', () => {
    expect(report({ state: state({ rigs }), infra: infra({ system: 'wsl2' }) })).toEqual([
      'Ledge 0.83.1 · OpenRig 0.8.3 · Node 24.15',
      'Machine : WSL2, systemd utilisateur',
      'Supervision : openrig-daemon.service',
      'Coordinateur : prêt · Passerelle : branchée',
      'Rigs : 3 en marche, 9 sièges',
      'Santé : rien à signaler'
    ]);
  });
  it('carries no name, path, token, title, message or summary', () => {
    const bad = 'SECRET /home/x orapp_x';
    const marked: Rig = { ...rig(bad), nodes: [{ logicalId: bad, session: bad, runtime: 'claude-code', model: bad, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 1 }] };
    for (const error of [undefined, 'offline', 'failed'] as const) {
      const text = report({
        ledge: bad, ...(error ? { error } : {}),
        state: { ...state({ rigs: [marked, rig('ledge-SECRET')], receiver: bad, version: bad, coordinator: { state: 'ready', model: bad } }), daemon: { state: 'running', message: bad }, specPath: bad } as OpenRigState,
        infra: infra({ at: bad, daemon: { state: 'ready', node: bad }, failed: [bad], health: { findings: [finding({ id: bad, detector: bad, summary: bad, seat: bad, rig: bad }), finding({ detector: 'context.pressure', summary: bad, status: 'indeterminate' })], stuckOpen: 1 }, usage: { hours: 24, seats: [{ seat: bad, tokens: 1 }], unknown: 0 } }),
        board: board({ gate: { state: 'ready', isDefault: true, appAnswers: true, message: bad } as BoardView['gate'], cards: [card({ kind: 'stalled', title: bad, holder: { seat: bad } })] })
      }).join('\n');
      expect(text).not.toMatch(/SECRET|\/home\/x|orapp_x/);
    }
  });
  it('what is unknown reads « inconnu », never a healthy default', () => {
    expect(report({ ledge: '', state: null, infra: null, board: null })).toEqual([
      'Ledge inconnu · OpenRig inconnu · Node inconnu',
      'Machine : inconnu',
      'Supervision : inconnu',
      'Coordinateur : inconnu · Passerelle : inconnu',
      'Rigs : inconnu',
      'Santé : inconnue'
    ]);
    expect(report({ error: 'failed' })).toContain('Santé : inconnue');
    expect(report({ board: null }).at(-1)).toBe('Santé : inconnue');
    expect(report({ infra: infra({ tmux: { state: 'ok', sessions: 9, inLedge: null } }) })[2]).toBe('Supervision : openrig-daemon.service · tmux des sièges : inconnu');
  });
  it('says what is wrong: the seats’ tmux in Ledge, remarks by detector id, a stopped OpenRig', () => {
    expect(report({ infra: infra({ tmux: { state: 'ok', sessions: 9, inLedge: true } }) })[2]).toBe('Supervision : openrig-daemon.service · tmux des sièges : dépend de Ledge');
    expect(report({ infra: infra({ health: { findings: [finding(), finding({ id: 'g' }), finding({ id: 'h', detector: 'governance.stale-directive', status: 'indeterminate' })], stuckOpen: 1 } }) }).at(-1))
      .toBe('Santé : 2 remarques (context.pressure), 1 à vérifier (governance.stale-directive), 1 siège bloqué');
    const stopped = report({ state: STOPPED });
    expect(stopped[2]).toBe('Supervision : OpenRig arrêté');
    const starting = report({ state: STOPPED, starting: true });
    expect(starting[2]).toBe('Supervision : démarre');
    expect(starting.join()).not.toMatch(/arrêté/);
    expect(stopped.slice(3)).toEqual(['Coordinateur : arrêté · Passerelle : en attente', 'Rigs : inconnu', 'Santé : inconnue']);
  });
  it('names the machine’s system, or « inconnu »', () => {
    const machine = (o: Partial<OpenRigInfra>) => report({ infra: infra(o) })[1];
    expect(machine({ system: 'linux' })).toBe('Machine : Linux, systemd utilisateur');
    expect(machine({ system: 'macos', supervision: { kind: 'session', unitInstalled: false } })).toBe('Machine : macOS');
    expect(machine({ system: 'other', supervision: { kind: 'session', unitInstalled: false } })).toBe('Machine : inconnu');
    expect(machine({})).toBe('Machine : inconnu, systemd utilisateur');
    expect(report({ state: STOPPED, infra: infra({ system: 'wsl2' }) })[1]).toBe('Machine : WSL2, systemd utilisateur');
  });
  it('names Windows without WSL, where OpenRig is absent and nothing was read of it', () => {
    const absent = state({ installed: false, daemon: { state: 'unknown' }, rigs: [] });
    expect(report({ state: absent, infra: null, board: null, platform: 'win32' })).toEqual([
      'Ledge 0.83.1 · OpenRig pas installé · Node inconnu', 'Machine : Windows', 'Supervision : inconnu',
      'Coordinateur : inconnu · Passerelle : inconnu', 'Rigs : inconnu', 'Santé : inconnue'
    ]);
    expect(report({ state: absent, infra: { at: 'x', system: 'windows', failed: [] }, board: null })[1]).toBe('Machine : Windows');
    // Another platform's name does not tell WSL2 from Linux.
    expect(report({ state: absent, infra: null, board: null, platform: 'linux' })[1]).toBe('Machine : inconnu');
  });
  it('says the machine is offline even when nothing was ever read', () => {
    expect(report({ error: 'offline', state: null, infra: null, board: null }).at(-1)).toBe('Machine hors ligne');
  });
  it('dates a reading that is not current', () => {
    expect(report({ error: 'offline', board: null }).at(-1)).toBe('Machine hors ligne : dernière lecture à 10:00');
    expect(report({ old: true }).at(-1)).toBe('Dernière lecture : à 10:00');
  });
});

describe('tonesOf', () => {
  it('nothing read is never ok', () => noOk({ state: null, infra: null, board: null }));
  it('all well: every card is ok but the machines, which Ledge does not judge', () => {
    const { machines, updates, ...rest } = tone({});
    expect([machines, updates]).toEqual(['quiet', 'quiet']);
    expect(new Set(Object.values(rest))).toEqual(new Set(['ok']));
  });
  it.each<[OpenRigInfra['supervision'] | undefined, OpenRigInfra['tmux'] | undefined, Tone]>([
    [{ kind: 'ledge', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: false }, 'bad'],
    [{ kind: 'unit', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: true }, 'bad'],
    [undefined, { state: 'ok', sessions: 1, inLedge: true }, 'bad'],
    [{ kind: 'unit', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: null }, 'quiet'],
    [{ kind: 'unit', unitInstalled: true }, undefined, 'quiet'],
    [{ kind: 'unknown', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: false }, 'quiet'],
    [{ kind: 'none', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: false }, 'quiet'],
    [{ kind: 'session', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: false }, 'ok'],
    [{ kind: 'scope', unitInstalled: false }, { state: 'ok', sessions: 1, inLedge: false }, 'ok']
  ])('supervision %j with tmux %j is %s', (supervision, tmux, expected) => {
    const { supervision: _s, tmux: _t, ...rest } = infra();
    expect(tone({ infra: { ...rest, ...(supervision ? { supervision } : {}), ...(tmux ? { tmux } : {}) } }).supervision).toBe(expected);
  });
  it.each<[OpenRigInfra['tmux'], Tone]>([
    [{ state: 'ok', sessions: 9, inLedge: false }, 'ok'], [{ state: 'ok', sessions: 0, inLedge: false }, 'quiet'], [{ state: 'ok', inLedge: false }, 'quiet'],
    [{ state: 'unknown', sessions: 9, inLedge: false }, 'quiet'], [{ state: 'degraded', sessions: 9, inLedge: false }, 'warn'], [{ state: 'degraded', sessions: 0, inLedge: false }, 'warn']
  ])('tmux %j is %s', (tmux, expected) => expect(tone({ infra: infra({ tmux }) }).tmux).toBe(expected));
  it('the daemon is ok only when it answers: starting, or silent to the read, is quiet', () => {
    expect(tone({ infra: infra({ daemon: { state: 'starting' } }) }).daemon).toBe('quiet');
    expect(tone({ infra: infra({ daemon: { state: 'unknown' } }) }).daemon).toBe('quiet');
    const { daemon: _d, ...silent } = infra({ failed: ['daemon'] });
    expect(tone({ infra: silent }).daemon).toBe('quiet');
    expect(tone({ state: state({ daemon: { state: 'unknown' } }) }).daemon).toBe('quiet');
  });
  it('the gateway is amber when there is something to press, never ok when it is not known', () => {
    const gate = (s: BoardView['gate']['state']) => tone({ board: board({ gate: { state: s, isDefault: false, appAnswers: false } }) }).gateway;
    expect([gate('not_set_up'), gate('needs_restart'), gate('openrig_too_old'), gate('unreachable')]).toEqual(['warn', 'warn', 'quiet', 'quiet']);
    expect(tone({ board: null }).gateway).toBe('quiet');
    expect(tone({ board: board({ openrig: 'unreachable' }) }).gateway).toBe('quiet');
  });
  it('health is amber with an active finding, a dropped task or a stuck seat', () => {
    expect(tone({ infra: infra({ health: { findings: [finding()], stuckOpen: 0 } }) }).health).toBe('warn');
    expect(tone({ infra: infra({ health: { findings: [], stuckOpen: 1 } }) }).health).toBe('warn');
    expect(tone({ board: board({ cards: [card({ kind: 'stalled' })] }) }).health).toBe('warn');
  });
  it('health is quiet when it is not read whole: failed, absent, in part, with a finding to check or a count not known', () => {
    const { health: _h, ...none } = infra();
    expect(tone({ infra: none }).health).toBe('quiet');
    expect(tone({ infra: { ...none, failed: ['health'] } }).health).toBe('quiet');
    expect(tone({ infra: infra({ failed: ['health'] }) }).health).toBe('quiet');
    expect(tone({ infra: infra({ health: { findings: [finding({ status: 'indeterminate' })], stuckOpen: 0 } }) }).health).toBe('quiet');
    expect(tone({ infra: infra({ health: { findings: [], stuckOpen: null } }) }).health).toBe('quiet');
    expect(tone({ board: null }).health).toBe('quiet');
    // In part, but what was read already asks for attention.
    expect(tone({ infra: infra({ failed: ['health'], health: { findings: [finding()], stuckOpen: 0 } }) }).health).toBe('warn');
  });
  it('a part named in `failed` is never ok, though it is there', () => {
    const t = tone({ infra: infra({ failed: ['supervision', 'daemon', 'tmux', 'health', 'usage'] }) });
    expect([t.supervision, t.daemon, t.tmux, t.health, t.usage]).toEqual(['quiet', 'quiet', 'quiet', 'quiet', 'quiet']);
  });
  it('the coordinator is ok when it is ready, amber while the kernel still runs beside it', () => {
    expect(tone({ state: state({ coordinator: { state: 'stopped' } }) }).coordinator).toBe('quiet');
    expect(tone({ state: state({ coordinator: { state: 'starting' } }) }).coordinator).toBe('quiet');
    expect(tone({ state: state({ rigs: [rig('ledge'), rig('kernel')] }) }).coordinator).toBe('warn');
    const { receiver: _r, ...kernel } = state({ kernel: { state: 'ready' }, rigs: [rig('kernel')] });
    expect(tone({ state: kernel }).coordinator).toBe('ok');
    expect(tone({ state: { ...kernel, rigs: [] } }).coordinator).toBe('quiet');
  });
  it('stopped: what infra said of the daemon, its health and its usage is ignored, whatever its age', () => {
    const t = tone({ state: STOPPED, infra: infra({ health: { findings: [finding()], stuckOpen: 3 }, supervision: { kind: 'ledge', unitInstalled: true } }), board: board({ cards: [card({ kind: 'stalled' })] }) });
    expect(t).toMatchObject({ daemon: 'warn', supervision: 'quiet', coordinator: 'quiet', gateway: 'quiet', health: 'quiet', usage: 'quiet' });
    // The seats' server can outlive OpenRig: what depends on Ledge there still does.
    expect(tone({ state: STOPPED, infra: infra({ tmux: { state: 'ok', sessions: 9, inLedge: true } }) }).supervision).toBe('bad');
  });
  it('offline, nothing is judged; a failed read keeps its warnings but nothing is ok from it', () => {
    expect(new Set(Object.values(tone({ error: 'offline', infra: infra({ supervision: { kind: 'ledge', unitInstalled: true } }) })))).toEqual(new Set(['quiet']));
    const t = tone({ error: 'failed', infra: infra({ health: { findings: [finding()], stuckOpen: 0 } }) });
    expect(t).toMatchObject({ supervision: 'quiet', daemon: 'quiet', tmux: 'quiet', usage: 'quiet', health: 'warn' });
  });
  it('a reading kept from an earlier visit keeps its warnings but nothing is ok from it', () => {
    const t = tone({ old: true, infra: infra({ health: { findings: [finding()], stuckOpen: 0 } }) });
    expect(t).toMatchObject({ supervision: 'quiet', daemon: 'quiet', tmux: 'quiet', usage: 'quiet', health: 'warn', coordinator: 'ok', gateway: 'ok' });
  });
  it('outdated: a reading kept from before says nothing', () => {
    expect(tone({ error: 'outdated' })).toMatchObject({ daemon: 'ok', coordinator: 'ok', supervision: 'quiet', tmux: 'quiet', health: 'quiet', usage: 'quiet' });
  });
});

describe('orderOf, cardsOf, pointsOf', () => {
  const t = (o: Partial<Record<string, Tone>> = {}) => ({ ...tone({}), ...o }) as ReturnType<typeof tonesOf>;
  it('keeps the list when nothing is wrong; the red ones then the amber ones come first', () => {
    expect(orderOf(t(), false)).toEqual(CALM);
    expect(orderOf(t({ health: 'warn', gateway: 'warn', tmux: 'bad' }), false)).toEqual(['tmux', 'gateway', 'health', 'supervision', 'daemon', 'coordinator', 'machines', 'usage']);
  });
  it('stopped puts the daemon first, before a red card', () => {
    expect(orderOf(t({ supervision: 'bad' }), true).slice(0, 2)).toEqual(['daemon', 'supervision']);
  });
  it('an offline or older machine shows only what is known of it', () => {
    expect(cardsOf(input({ error: 'offline' }))).toEqual(['daemon', 'supervision', 'coordinator', 'machines']);
    expect(cardsOf(input({ error: 'outdated' }))).toEqual(['daemon', 'coordinator', 'machines']);
    expect(cardsOf(input({ error: 'failed' }))).toEqual(CALM);
  });
  it('counts what there is to settle, without the health remarks or a stopped OpenRig', () => {
    expect(pointsOf(input())).toBe(0);
    expect(pointsOf(input({ infra: infra({ supervision: { kind: 'ledge', unitInstalled: true }, health: { findings: [finding()], stuckOpen: 0 } }) }))).toBe(1);
    expect(pointsOf(input({ state: STOPPED }))).toBe(0);
  });
  it('neither counts nor dots a card an older Ledge does not draw', () => {
    const i = input({ error: 'outdated', board: board({ gate: { state: 'not_set_up', isDefault: false, appAnswers: false } }) });
    expect(pointsOf(i)).toBe(0);
    expect(dotOf(i)).toBeNull();
  });
});

describe('dotOf', () => {
  it('hollow when stopped, red when OpenRig depends on Ledge, amber for the gateway or the health, else none', () => {
    expect(dotOf(input())).toBeNull();
    expect(dotOf(input({ state: STOPPED }))).toBe('off');
    expect(dotOf(input({ state: STOPPED, starting: true }))).toBeNull();
    expect(dotOf(input({ infra: infra({ supervision: { kind: 'ledge', unitInstalled: true } }) }))).toBe('bad');
    expect(dotOf(input({ state: STOPPED, infra: infra({ tmux: { state: 'ok', sessions: 2, inLedge: true } }) }))).toBe('bad');
    expect(dotOf(input({ board: board({ gate: { state: 'not_set_up', isDefault: false, appAnswers: false } }) }))).toBe('warn');
    expect(dotOf(input({ infra: infra({ health: { findings: [finding()], stuckOpen: 0 } }) }))).toBe('warn');
  });
  it('nothing to say of a machine without OpenRig, offline or not read', () => {
    expect(dotOf(input({ state: state({ installed: false, daemon: { state: 'stopped' } }), infra: null, board: null }))).toBeNull();
    expect(dotOf(input({ error: 'offline' }))).toBeNull();
    expect(dotOf({ state: null, infra: null, board: null })).toBeNull();
  });
});

describe('healthCounts', () => {
  const wake = (at?: string) => card({ kind: 'held', waitsOn: { kind: 'wake', text: '', ...(at ? { at } : {}) } });
  it('counts the dropped tasks, the waits with a due time and the stuck seats', () => {
    const cards = [wake('2026-12-22T15:00:00.000Z'), wake(), card({ kind: 'stalled' }), card({ kind: 'stalled' }), card({ kind: 'blocked', waitsOn: { kind: 'row', text: '', at: '2026-12-22T15:00:00.000Z' } })];
    expect(healthCounts(input({ board: board({ cards }), infra: infra({ health: { findings: [], stuckOpen: 3 } }) }))).toEqual({ stuck: 3, wakes: 1, stalled: 2 });
  });
  it('not known: no board, no health, a zero of a board read in part, or OpenRig stopped', () => {
    const { health: _h, ...none } = infra();
    expect(healthCounts(input({ board: null, infra: none }))).toEqual({ stuck: null, wakes: null, stalled: null });
    expect(healthCounts(input({ board: board({ partial: true, cards: [card({ kind: 'stalled' })] }) }))).toEqual({ stuck: 0, wakes: null, stalled: 1 });
    expect(healthCounts(input({ state: STOPPED }))).toEqual({ stuck: null, wakes: null, stalled: null });
  });
});

describe('isStopped', () => {
  it('a daemon that died without a clean stop is stopped too; not knowing is not', () => {
    const of = (s: OpenRigState | null, i: OpenRigInfra | null = null) => isStopped({ state: s, infra: i });
    expect(of(STOPPED)).toBe(true);
    expect(of(state({ daemon: { state: 'stale' } }))).toBe(true);
    expect(of(state({ daemon: { state: 'unknown' } }))).toBe(false);
    expect(of(null)).toBe(false);
  });
  it('a stale record is no stop while the machine finds the process: what was read of it stays', () => {
    const stale = state({ daemon: { state: 'stale' } });
    expect(isStopped({ state: stale, infra: infra() })).toBe(false);
    expect(isStopped({ state: STOPPED, infra: infra() })).toBe(true);
    expect(isStopped({ state: stale, infra: infra({ supervision: { kind: 'none', unitInstalled: true }, daemon: undefined } as Partial<OpenRigInfra>) })).toBe(true);
    expect(isStopped({ state: stale, infra: infra({ at: '2026-12-22T09:59:59.000Z' }) })).toBe(true);
    expect(isStopped({ state: { ...stale, at: '2026-12-22T10:01:00.000Z' }, infra: infra(), since: stale.at })).toBe(false);
    const i: InfraInput = { state: stale, infra: infra({ supervision: { kind: 'ledge', unitInstalled: true, pid: 42 } }), board: null };
    expect(dotOf(i)).toBe('bad');
    expect(dotOf({ ...i, infra: infra() })).toBeNull();
    expect(tonesOf(i).daemon).toBe('quiet');
  });
});
