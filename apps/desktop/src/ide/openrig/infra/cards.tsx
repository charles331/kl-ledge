import { useLayoutEffect, useRef, type JSX, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { useOpenRigActivity, type OpenRigView } from '@ledge/fleet/openrig';
import type { OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import { COORDINATOR_SEAT, type GateStatus, type InfraFinding, type OpenRigAction, type OpenRigInfra, type OpenRigState, type Session } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { coordinationOf, isRunning, kernelLeft, kernelRig, sessionOfSeat } from '../../../openrig/model';
import { cls } from '../../../shell/cls';
import { rigErrorText } from '../../rig/errors';
import { RigConfirm, type RigConfirmControl } from '../../rigs/RigConfirm';
import { GateCard } from '../missions/GateCard';
import { seatName } from '../missions/model';
import { switchSteps } from '../model';
import { DAEMON, isAbout, prefAction, saveDaemonPrefs, type DaemonPrefs, type PowerTarget } from '../prefs';
import { BackConfirm, runtimeName, SwitchCard, switchOffer } from '../sections/Coordination';
import { coordinatorSays, healthCounts, isStopped, partFailed, readingOf, stalledCards, wakeCards, type CardId, type InfraInput, type Tone } from './model';
import { holdsOpenRig } from './updateModel';
import { nodeOf, supervisionLines, tokensOf, upFor, useWhen } from './text';

/** What every card reads: the screen's input, its tones, and how to act on the machine. */
export interface CardsProps {
  client: DaemonClient; input: InfraInput; tones: Record<CardId, Tone>;
  /** The board's read, fresh or not; null before its first answer. */ boardRead: OpenRigBoardState | null;
  view: OpenRigView; conf: RigConfirmControl; prefs: DaemonPrefs;
  machine: string; label: string; sessions: readonly Session[];
  /** Opens a seat: its session, or its rig while Ledge does not follow it. */ onSeat(seat: string): void;
}

const COORDINATOR: PowerTarget = { kind: 'coordinator' };

export function Card({ id, title, tone, pill, wide, dim, children, actions }: {
  id: CardId; title: string; tone: Tone; pill?: string | undefined; wide?: boolean; dim?: boolean; children: ReactNode; actions?: ReactNode;
}): JSX.Element {
  return (
    <section className={cls('inf-card', (tone === 'bad' || tone === 'warn') && tone, wide && 'wide', dim && 'dim')} aria-label={title} data-card={id} tabIndex={id === 'daemon' || id === 'updates' ? -1 : undefined}>
      <header><h4>{title}</h4>{pill && <span className={`inf-pill ${tone}`}>{pill}</span>}</header>
      {children}
      {actions && <div className="inf-acts">{actions}</div>}
    </section>
  );
}

/** Label and value; a value that is not known is left out. */
export function Rows({ rows, mono }: { rows: ReadonlyArray<readonly [string, ReactNode]>; /** The label whose value is an address. */ mono?: string }): JSX.Element {
  return <dl className="inf-dl">{rows.filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => <div key={k}><dt>{k}</dt><dd className={k === mono ? 'mono' : undefined}>{v}</dd></div>)}</dl>;
}

/** Why a part shows nothing, or that it shows only what was read of it. */
function usePartNote({ infra, state, error }: InfraInput): (part: CardId, there: boolean) => string | null {
  const c = useI18n().t.ide.openrigPage.infra;
  return (part, there) => {
    if (partFailed(infra, part)) return there ? c.partial : c.unread;
    if (there || error === 'offline') return null;
    if (error === 'failed' && !infra) return c.unread;
    return state?.daemon.state === 'running' && infra?.daemon?.state === 'starting' ? c.afterStart : c.reading;
  };
}

/** The daemon's confirmation, or its last failure, under the card that asked for it. */
function DaemonAsk({ p, state, wakes }: { p: CardsProps; state: OpenRigState; wakes: string | null }): JSX.Element | null {
  const { t } = useI18n();
  const { confirm } = p.conf;
  if (confirm && isAbout(confirm, DAEMON)) return <RigConfirm action={confirm} state={state} sessions={p.sessions} machine={p.machine} label={p.label} cuts={t.ide.openrigPage.infra.cuts(wakes)} onConfirm={() => p.conf.run(confirm)} onCancel={p.conf.close} />;
  return <Failure p={p} target={DAEMON} />;
}

function Failure({ p, target }: { p: CardsProps; target: PowerTarget }): JSX.Element | null {
  const { t } = useI18n();
  const { last } = p.view;
  if (!last || last.ok || !p.conf.lastAction || !isAbout(p.conf.lastAction, target)) return null;
  // The coordinator's switch says at which step it stopped, with OpenRig's words.
  const at = target.kind === 'coordinator' ? switchSteps(false, last)?.indexOf('failed') ?? -1 : -1, step = t.ide.openrigPage.coord.steps[at];
  return <div className="ide-orp-err" role="alert">{step && <><b>{step.name}</b><br /></>}{rigErrorText(t, last.error ?? '')}{target.kind === 'coordinator' && last.output && <pre className="ide-orp-coord-out">{last.output}</pre>}</div>;
}

/** Supervision and Daemon: they share the daemon's one confirmation, shown in the card whose button asked. */
export function PowerCard({ which, asked, onAsk, ...p }: CardsProps & { which: 'supervision' | 'daemon'; asked: 'supervision' | 'daemon'; onAsk(from: 'supervision' | 'daemon'): void }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.infra;
  const when = useWhen();
  const root = useRef<HTMLDivElement>(null);
  const { state, board, error } = p.input;
  const wakes = board ? wakeCards(board) : [];
  const below = state && asked === which ? <DaemonAsk p={p} state={state} wakes={wakes[0] ? c.cutWakes(wakes.length, when(wakes[0].waitsOn!.at!)) : null} /> : null;
  const confirming = asked === which && p.conf.confirm !== null && isAbout(p.conf.confirm, DAEMON);
  const { running } = useOpenRigActivity(p.client, p.machine);
  // The start's buttons leave while it runs: the focus waits on the card, and goes back to its button if the start failed.
  const pressed = useRef<string | null>(null), starting = p.input.starting === true;
  useLayoutEffect(() => {
    const key = pressed.current, slot = root.current, card = slot?.querySelector<HTMLElement>('[data-card=daemon]');
    if (key === null || !slot || !card) return;
    const at = slot.ownerDocument.activeElement;
    if (starting) { if (at === slot.ownerDocument.body) card.focus(); return; }
    pressed.current = null;
    if (at === card) slot.querySelector<HTMLElement>(`[data-act=${key}]`)?.focus();
  }, [starting]);
  // The buttons leave while the confirmation shows (mockup): the focus comes back to the one that asked, drawn again.
  const button = (key: string, text: string, action: OpenRigAction, primary = false): JSX.Element => (
    <button key={key} type="button" className={cls('ide-orp-btn', primary && 'pri')} data-act={key} 
      disabled={error === 'offline' || holdsOpenRig(p.input.update) || p.view.pending !== null || running !== null || (action.kind !== 'daemon.start' && state?.daemon.state !== 'running')}
      onClick={e => { pressed.current = action.kind === 'daemon.start' && e.currentTarget.ownerDocument.activeElement === e.currentTarget ? key : null; onAsk(which); p.conf.ask(action, e.currentTarget, () => root.current?.querySelector<HTMLElement>(`[data-act=${key}]`)); }}>{text}</button>
  );
  return (
    <div ref={root} className={cls('inf-slot', which === 'supervision' && 'wide')}>
      {which === 'supervision' ? <Supervision p={p} below={below} button={confirming ? null : button} /> : <Daemon p={p} below={below} button={confirming ? null : button} />}
    </div>
  );
}
type PowerButton = ((key: string, text: string, action: OpenRigAction, primary?: boolean) => JSX.Element) | null;

function Supervision({ p, below, button }: { p: CardsProps; below: ReactNode; button: PowerButton }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.infra, s = c.supervision;
  const note = usePartNote(p.input)('supervision', p.input.infra?.supervision !== undefined);
  const tone = p.tones.supervision, offline = p.input.error === 'offline';
  const infra = readingOf(p.input), sup = infra?.supervision, stopped = isStopped(p.input);
  const inLedge = infra?.tmux?.inLedge ?? null;
  // Offline nothing is judged, but what was last read is still what it was.
  const process = sup?.kind === 'ledge', apart = !process && inLedge === false && sup !== undefined && (stopped || sup.kind !== 'unknown' && sup.kind !== 'none');
  const pill = process || inLedge ? s.inLedge : !sup ? (offline ? c.offline : c.unknown) : stopped ? (sup.unitInstalled ? s.ready : s.noService) : apart ? s.apart : s.check;
  const text = [
    process && s.ledgeText, inLedge && s.tmuxText,
    apart && (sup.kind === 'session' ? s.sessionText : s.apartText),
    sup && !stopped && (sup.kind === 'unknown' || sup.kind === 'none') && s.unknownText,
    sup && inLedge === null && s.tmuxUnknown
  ].filter((x): x is string => typeof x === 'string');
  return (
    <Card id="supervision" title={s.title} tone={tone} pill={pill} dim={offline}
      actions={process && button?.('repair', s.repair, prefAction(DAEMON, 'restart', p.prefs), true)}>
      {infra && (sup || inLedge) && <pre className="inf-code">{supervisionLines(infra, stopped, s, p.input.starting ? c.starting : undefined).join('\n')}</pre>}
      {text.map(x => <p key={x}>{x}</p>)}
      {sup && !sup.unitInstalled && <p>{s.setup.map((x, i) => (i % 2 ? <code key={i}>{x}</code> : x))}</p>}
      {note && <p>{note}</p>}
      {below}
    </Card>
  );
}

function Daemon({ p, below, button }: { p: CardsProps; below: ReactNode; button: PowerButton }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.infra, d = c.daemon;
  const { state, error } = p.input;
  const tone = p.tones.daemon, offline = error === 'offline';
  const starting = p.input.starting === true;
  if (state && isStopped(p.input) && !starting) {
    const { relaunch } = p.prefs;
    return (
      <Card id="daemon" title={d.stoppedTitle} tone={tone} dim={offline}
        actions={button && <>
          {button('start', d.start, prefAction(DAEMON, 'start', p.prefs), true)}
          {relaunch && button('bare', d.startBare, prefAction(DAEMON, 'start', { ...p.prefs, relaunch: false }))}
        </>}>
        <p>{relaunch ? d.relaunch : d.noRelaunch}</p>
        {below}
      </Card>
    );
  }
  const infra = readingOf(p.input), read = infra?.daemon, running = state?.daemon.state === 'running';
  return (
    <Card id="daemon" title={d.title} tone={tone} pill={!state ? (offline ? c.offline : c.unknown) : starting ? c.starting : !running ? c.unknown : read?.state === 'starting' ? c.starting : d.running} dim={offline}
      actions={state && !starting && button && (running
        ? <>{button('restart', d.restart, prefAction(DAEMON, 'restart', p.prefs))}{button('stop', d.stop, prefAction(DAEMON, 'stop', p.prefs))}</>
        : button('start', d.start, prefAction(DAEMON, 'start', p.prefs), true))}>
      {state && <Rows mono={d.address} rows={[
        [d.version, state.version], [d.address, running && state.daemon.port !== undefined ? `127.0.0.1:${state.daemon.port}` : undefined],
        [d.since, running && state.daemon.startedAt ? upFor(state.daemon.startedAt, state.at, c) : undefined],
        [d.lag, read?.lagMs !== undefined ? d.ms(read.lagMs) : undefined], [d.node, read?.node ? nodeOf(read.node, d.supported) : undefined]
      ]} />}
      {partFailed(infra, 'daemon') && <p>{d.silent}</p>}
      {below}
    </Card>
  );
}

export function CoordinatorCard(p: CardsProps): JSX.Element {
  const { t } = useI18n();
  const page = t.ide.openrigPage, c = page.infra, k = c.coordinator;
  const { running: acting } = useOpenRigActivity(p.client, p.machine);
  const { state, error } = p.input;
  const tone = p.tones.coordinator, offline = error === 'offline', stopped = isStopped(p.input);
  if (!state) return <Card id="coordinator" title={k.title} tone={tone} pill={offline ? c.offline : c.unknown} dim={offline}>{null}</Card>;
  const up = state.daemon.state === 'running';
  const offer = offline ? null : switchOffer(state, p.view, p.conf, p.prefs);
  if (offer === 'offer') {
    return <div className="inf-slot wide" data-card="coordinator"><SwitchCard client={p.client} view={p.view} conf={p.conf} state={state} kernel={kernelRig(state)} machine={p.machine} label={p.label} sessions={p.sessions} /></div>;
  }
  const { mode, rig } = coordinationOf(state);
  const kernel = kernelRig(state), left = up && kernelLeft(state) !== undefined;
  const reported = coordinatorSays(state);
  const starting = p.input.starting === true;
  const pill = starting ? c.unknown : stopped ? k.stopped : !up ? c.unknown : reported === 'ready' ? k.ready : reported === 'starting' ? c.starting : reported === 'unknown' ? c.unknown : k.stopped;
  const running = mode === 'coordinator' && ((rig !== undefined && isRunning(rig)) || reported === 'ready');
  const seat = rig?.nodes[0], runtime = state.coordinator?.runtime ?? seat?.runtime, model = state.coordinator?.model ?? seat?.model;
  const session = sessionOfSeat(p.sessions, COORDINATOR_SEAT, p.machine);
  const confirm = p.conf.confirm && isAbout(p.conf.confirm, COORDINATOR) ? p.conf.confirm : null;
  const busy = offline || p.view.pending !== null || acting !== null;
  const verb = running ? 'restart' : reported === 'starting' ? null : 'start';
  return (
    <Card id="coordinator" title={k.title} tone={tone} pill={pill} dim={offline || stopped}
      actions={!stopped && mode === 'coordinator' ? <>
        <button type="button" className="ide-orp-btn" disabled={offline || !session} title={session ? undefined : t.openrig.notFollowedYet} onClick={() => p.onSeat(COORDINATOR_SEAT)}>{k.open}</button>
        {verb && <button type="button" className="ide-orp-btn" disabled={busy} onClick={e => p.conf.ask(prefAction(COORDINATOR, verb, p.prefs), e.currentTarget)}>{k[verb]}</button>}
        <button type="button" className="ide-orp-btn" disabled={busy} onClick={e => p.conf.ask({ kind: 'coordinator.disable' }, e.currentTarget)}>{k.back}</button>
      </> : offer === 'later' && <button type="button" className="ide-orp-lnk" onClick={() => saveDaemonPrefs(p.machine, { coordinatorLater: false })}>{page.coord.again}</button>}>
      {mode === 'none' ? !stopped && up && <p>{k.none}</p> : <Rows mono={k.address} rows={[
        ...(mode === 'coordinator' ? [
          [k.agent, page.coord.seat], [k.address, seat?.session ?? COORDINATOR_SEAT],
          [k.model, [runtime && runtimeName(runtime), model].filter(Boolean).join(' · ') || undefined]
        ] as const : []),
        // Without its rig in the list, Ledge only knows that the kernel is not the one who receives.
        [k.kernel, starting ? undefined : stopped ? k.stopped : kernel && isRunning(kernel) ? k.kernelRuns : mode === 'coordinator' ? k.replaced : k.stopped]
      ]} />}
      {left && <p className="inf-warn">{page.coord.incomplete}</p>}
      {confirm?.kind === 'coordinator.disable' ? <BackConfirm label={p.label} conf={p.conf} />
        : confirm && <RigConfirm action={confirm} state={state} sessions={p.sessions} machine={p.machine} label={p.label} onConfirm={() => p.conf.run(confirm)} onCancel={p.conf.close} />}
      <Failure p={p} target={COORDINATOR} />
    </Card>
  );
}

/** `held`: the gate a step of this card started from, while the step runs or its failure is on screen. */
export function GatewayCard({ held, ...p }: CardsProps & { held: GateStatus | null }): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.infra, g = c.gateway, words = t.ide.openrigPage.missions.gate;
  const when = useWhen();
  const { state, board } = p.input;
  const stopped = isStopped(p.input), tone = p.tones.gateway;
  // The Missions card itself while there is something to press: the same steps, the same confirmation.
  const open = tone === 'warn' && board ? board.gate : held;
  if (open) {
    return <fieldset className="inf-slot inf-gate" role="presentation" data-card="gateway" disabled={p.input.error === 'offline'}><GateCard client={p.client} machine={p.machine} label={p.label} gate={open} state={state} sessions={p.sessions} /></fieldset>;
  }
  const fresh = !stopped && board !== null ? board.gate : null;
  // Just started, a board from before it is on its way.
  const coming = p.input.settling === true && fresh?.state !== 'ready' && fresh?.state !== 'openrig_too_old';
  const refused = !coming && fresh && (fresh.state === 'openrig_too_old' || fresh.state === 'unreachable') ? fresh.state : null;
  return (
    <Card id="gateway" title={g.title} tone={tone} pill={stopped ? g.waiting : refused ? words.state[refused] : tone === 'ok' ? g.ready : c.unknown} dim={stopped}>
      {refused ? <p>{refused === 'openrig_too_old' ? words.tooOld : fresh?.message ?? words.unreachableNote}</p>
        : stopped ? <Rows rows={[[g.person, c.unknown], [g.last, p.boardRead?.read?.gate.lastEventAt && g.beforeStop]]} />
        : !coming && fresh && board?.openrig === 'ok' ? <Rows rows={[
          [g.person, fresh.isDefault ? g.isDefault : 'ledge'],
          [g.last, fresh.lastEventAt ? when.ago(fresh.lastEventAt) : g.none]
        ]} />
        : <p>{!coming && (p.boardRead?.read || p.boardRead?.error) ? c.unread : c.reading}</p>}
    </Card>
  );
}

export function TmuxCard(p: CardsProps): JSX.Element {
  const c = useI18n().t.ide.openrigPage.infra, m = c.tmux;
  const tmux = p.input.error === 'outdated' ? undefined : p.input.infra?.tmux;
  const note = usePartNote(p.input)('tmux', tmux !== undefined);
  const n = tmux?.sessions, known = tmux !== undefined && tmux.state !== 'unknown';
  return (
    <Card id="tmux" title={m.title} tone={p.tones.tmux} dim={isStopped(p.input) && !n}
      pill={!known || n === undefined ? c.unknown : tmux.state === 'degraded' ? m.degraded : n > 0 ? m.sessions(n) : m.none}>
      {tmux && <Rows rows={[
        [m.openrig, !known ? c.unknown : tmux.state === 'degraded' ? m.degradedText : n ? m.reachable : m.none],
        [m.ledge, <><span className="mono">tmux -L ledge</span>{tmux.inLedge === false && m.apart}</>]
      ]} />}
      {note && <p>{note}</p>}
    </Card>
  );
}

export function HealthCard({ open, onOpen, ...p }: CardsProps & { open: boolean; onOpen(open: boolean): void }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.infra, h = c.health;
  const when = useWhen();
  const { board } = p.input, stopped = isStopped(p.input), tone = p.tones.health;
  const health = readingOf(p.input)?.health;
  const { stuck, wakes, stalled } = healthCounts(p.input);
  const missing = health !== undefined && (stuck === null || wakes === null || stalled === null);
  // The board has its own read: until its first answer, or its first since OpenRig started, its counts are on their way, not unreadable.
  const coming = missing && stuck !== null && !board && (p.input.settling === true || (!p.boardRead?.read && !p.boardRead?.error));
  const note = usePartNote(p.input)('health', health !== undefined) ?? (coming ? c.reading : missing ? c.partial : null);
  const name = (seat: string | undefined) => (seat ? sessionOfSeat(p.sessions, seat, p.machine)?.name ?? seatName(seat) : null);
  const next = board ? wakeCards(board)[0] : undefined;
  const who = next && name(next.holder?.seat);
  const dropped = board ? [...new Set(stalledCards(board).flatMap(x => name(x.holder?.seat) ?? []))] : [];
  const active = health?.findings.filter(f => f.status === 'active').length ?? 0, check = health ? health.findings.length - active : 0;
  const pill = !health ? h.unknown : active > 0 ? h.remarks(active) : tone === 'warn' ? h.toWatch : check > 0 ? h.toCheck(check) : tone === 'ok' ? h.none : h.unknown;
  return (
    <Card id="health" title={h.title} tone={tone} pill={pill} dim={stopped}
      actions={health && <button type="button" className="ide-orp-btn" aria-expanded={open} onClick={() => onOpen(!open)}>{h.detail}</button>}>
      <Rows rows={[
        [h.stuck, stuck ?? '—'],
        [h.wakes, wakes && next ? h.next(wakes, who ?? null, when(next.waitsOn!.at!)) : wakes ?? '—'],
        [h.stalled, stalled && dropped.length > 0 ? `${stalled} · ${dropped.join(', ')}` : stalled ?? '—']
      ]} />
      {p.input.starting ? <p>{c.afterStart}</p> : !stopped && note && <p>{note}</p>}
    </Card>
  );
}

/** « Voir le détail »: OpenRig's findings in its own words under a French title; those it is not sure of are apart. */
export function Findings({ findings, ...p }: CardsProps & { findings: readonly InfraFinding[] }): JSX.Element {
  const h = useI18n().t.ide.openrigPage.infra.health;
  const row = (f: InfraFinding): JSX.Element => {
    const what = Object.hasOwn(h.detectors, f.detector) ? h.detectors[f.detector]! : h.otherDetector;
    const name = f.seat ? sessionOfSeat(p.sessions, f.seat, p.machine)?.name ?? seatName(f.seat) : f.rig;
    const text = <><b>{name ? h.of(name, what) : what.charAt(0).toUpperCase() + what.slice(1)}</b><small>{f.seat && f.rig && `${f.rig} · `}<span lang="en">{f.summary}</span></small></>;
    return <li key={f.id}>{f.seat ? <button type="button" className="inf-it" onClick={() => p.onSeat(f.seat!)}>{text}</button> : <div className="inf-it">{text}</div>}</li>;
  };
  const active = findings.filter(f => f.status === 'active'), check = findings.filter(f => f.status !== 'active');
  return (
    <section className="inf-card wide" aria-label={h.list}>
      <header><h4>{h.list}</h4></header>
      {active.length > 0 && <ul className="inf-list" aria-label={h.list}>{active.map(row)}</ul>}
      {check.length > 0 && <><h5>{h.listCheck}</h5><ul className="inf-list" aria-label={h.listCheck}>{check.map(row)}</ul></>}
      {findings.length === 0 && <p>{partFailed(p.input.infra, 'health') ? '—' : h.empty}</p>}
    </section>
  );
}

export function UsageCard(p: CardsProps): JSX.Element {
  const { t, lang } = useI18n();
  const c = t.ide.openrigPage.infra, u = c.usage;
  const stopped = isStopped(p.input), usage: OpenRigInfra['usage'] = readingOf(p.input)?.usage;
  const note = usePartNote(p.input)('usage', usage !== undefined);
  const most = Math.max(1, ...(usage?.seats.map(s => s.tokens) ?? []));
  return (
    <Card id="usage" title={u.title(usage?.hours ?? 24)} tone={p.tones.usage} dim={stopped}>
      {stopped ? <p>{p.input.starting ? c.afterStart : u.off}</p> : <>
        {usage && usage.seats.length > 0 && (
          <ul className="inf-use">
            {usage.seats.map(s => (
              <li key={s.seat} title={s.seat}>
                <span>{sessionOfSeat(p.sessions, s.seat, p.machine)?.name ?? seatName(s.seat)}</span>
                <i aria-hidden="true" style={{ width: `${Math.max(1, Math.round(s.tokens / most * 100))}%` }} />
                <span>{tokensOf(s.tokens, lang, u)}</span>
              </li>
            ))}
          </ul>
        )}
        {usage && (usage.seats.length > 0 || !partFailed(p.input.infra, 'usage')) && <p>{[usage.seats.length > 0 ? u.unit : u.empty, usage.unknown > 0 && u.unknown(usage.unknown)].filter(Boolean).join(' ')}</p>}
        {note && <p>{note}</p>}
      </>}
    </Card>
  );
}
