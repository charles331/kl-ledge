import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { shellCommand, type MachineState } from '@ledge/fleet';
import type { useOpenRigUpdate } from '@ledge/fleet/openrigUpdate';
import { daemonDown, OPENRIG_UPDATE_STEPS, type OpenRigBackupEntry, type OpenRigState, type OpenRigUpdateAsk, type OpenRigUpdateRun, type OpenRigUpdateView } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import type { Messages } from '../../../i18n/messages';
import { openTerminal, openUrl } from '../../../tauri/bridge';
import { rigErrorText } from '../../rig/errors';
import { DAEMON, prefAction, type DaemonPrefs } from '../prefs';
import { Card, Rows, type CardsProps } from './cards';
import { Copy, Dialog, type Frame } from './dialogs';
import { checkedBeforeStop, isActive, mayAsk, powerOf, teamsMissing, releaseUrl, seatsOf, updateCardOf } from './updateModel';
import { lastedOf, sizeOf, useWhen } from './text';

/** OpenRig's update and backups (#164; docs/mockups/ledge-openrig-screens-complete.html `infra-maj*`, `infra-sauvegardes`, and
 *  docs/superpowers/specs/2026-12-22-openrig-update-design.md): the daemon does the work, these say where it is and ask. */

type Words = Messages['ide']['openrigPage']['infra']['updates'];
export type UpdateRead = ReturnType<typeof useOpenRigUpdate>;

// ---- Asking ------------------------------------------------------------------------------------------------------------

export interface UpdateActs {
  /** The ask waited for; one at a time. */ busy: OpenRigUpdateAsk | null;
  /** What the last one answered, when that is to be said. */ said: { kind: OpenRigUpdateAsk['kind']; code: string } | null;
  /** An action may have been done without its answer: nothing is offered until the machine's state is read again. */ unsure: boolean;
  /** What it became, or null when nobody waits for it any more. */ act(a: OpenRigUpdateAsk): Promise<string | null>;
  /** Its answer was seen: said no more. `kinds`: only for these asks. */ hush(kinds: readonly OpenRigUpdateAsk['kind'][]): void;
}
/** The asks each place speaks for: a backup's failure stays said until its own dialog showed it. */
export const BACKUP_ASKS = ['backup', 'removeBackup'] as const, UPDATE_ASKS = ['check', 'start', 'retryStart', 'comeBack'] as const;
/** While its result is not known, how often the state is asked for again. */
const AGAIN_MS = 15_000;

/** The actions on one machine's update, kept by the screen so that a dialog closed and opened again still knows of them. */
export function useUpdateActs(machine: string, read: UpdateRead): UpdateActs {
  const [busy, setBusy] = useState<OpenRigUpdateAsk | null>(null);
  const [said, setSaid] = useState<UpdateActs['said']>(null);
  const [doubt, setDoubt] = useState<{ view: OpenRigUpdateView | null } | null>(null);
  const turn = useRef(0), view = useRef(read.view);
  view.current = read.view;
  const { ask } = read;
  // An answer that comes after the machine changed, or the screen left, is dropped.
  useEffect(() => { setBusy(null); setSaid(null); setDoubt(null); return () => { turn.current++; }; }, [machine]);
  const unsure = doubt !== null && doubt.view === read.view;
  useEffect(() => {
    if (!unsure) return;
    void ask({ kind: 'read' });
    const timer = setInterval(() => void ask({ kind: 'read' }), AGAIN_MS);
    return () => clearInterval(timer);
  }, [unsure, ask]);
  // The state read again says what became of it.
  useEffect(() => { if (doubt && !unsure) { setDoubt(null); setSaid(s => (s?.code === 'unsure' ? null : s)); } }, [doubt, unsure]);
  const act = async (a: OpenRigUpdateAsk): Promise<string | null> => {
    const mine = ++turn.current;
    setBusy(a); setSaid(null);
    const r = await ask(a);
    if (mine !== turn.current) return null;
    const lost = a.kind !== 'check' && (r.error === 'uncertain' || r.error === 'timeout');
    const code = lost ? 'unsure' : r.error ?? r.result ?? 'read';
    setBusy(null);
    if (lost) setDoubt({ view: view.current });
    // What shows by itself is not said: the steps, the list, a check's answer.
    setSaid(['started', 'removed', 'not_found', 'saved', 'read'].includes(code) ? null : { kind: a.kind, code });
    return code;
  };
  return { busy, said, unsure, act, hush: kinds => setSaid(s => (s && kinds.includes(s.kind) ? null : s)) };
}

/** An answer that began nothing, in words; `kinds`: the asks this place speaks for. */
function Said({ acts, kinds, label }: { acts: UpdateActs; kinds: readonly OpenRigUpdateAsk['kind'][]; label: string }): JSX.Element | null {
  const { t } = useI18n();
  const c = t.ide.openrigPage.infra, u = c.updates;
  if (!acts.said || !kinds.includes(acts.said.kind)) return null;
  const { kind, code } = acts.said;
  if (code === 'made') return <p role="status">{u.list.done}</p>;
  const text = code === 'busy' ? rigErrorText(t, 'busy') : code === 'offline' ? c.offlineTitle(label) : code === 'outdated' ? rigErrorText(t, 'outdated')
    : kind === 'removeBackup' && code === 'kept' ? u.list.kept
    : kind === 'backup' && code !== 'unsure' ? own(u.whyBackup, code) ?? u.whyBackupOther
    : own(u.said, code) ?? u.said.failed;
  return <p className="inf-refused" role="alert">{text}</p>;
}
const own = (words: Record<string, string>, key: string | undefined): string | undefined => (key !== undefined && Object.hasOwn(words, key) ? words[key] : undefined);

/** A command to run by hand, with its « Copier ». */
function Command({ text }: { text: string }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.infra;
  const [refused, setRefused] = useState(false);
  return <><div className="inf-cmd"><code>{text}</code><Copy shown={text} text={() => text} onRefused={setRefused} /></div>{refused && <p className="inf-refused" role="alert">{c.refused}</p>}</>;
}

/** Why Ledge cannot update this OpenRig, and what to run. */
function Refusal({ view }: { view: OpenRigUpdateView }): JSX.Element | null {
  const u = useI18n().t.ide.openrigPage.infra.updates;
  if (!view.refused) return null;
  return <><p>{own(u.refused, view.refused) ?? u.refusedOther}</p>{view.command && <Command text={view.command} />}</>;
}

// ---- The card ----------------------------------------------------------------------------------------------------------

export type UpdatesDialogKind = 'update' | 'backups';
/** The install itself is what Ledge cannot change, whether or not a version is out. */
const NOT_OURS = ['not_npm', 'not_writable'];
/** How long an update that failed is still told of once nothing is left to offer. */
const TOLD_MS = 24 * 3600_000;

export function UpdatesCard({ read, acts, covered, onOpen, ...p }: CardsProps & { read: UpdateRead; acts: UpdateActs; /** The backups' dialog is open, and says its own answers. */ covered: boolean; onOpen(kind: UpdatesDialogKind, asking: boolean, from: HTMLElement): void }): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.infra, u = c.updates;
  const when = useWhen();
  const { view, error } = read, { state, since } = p.input;
  const card = updateCardOf(view, state, since), run = view?.run;
  const tone = p.tones.updates;
  const offline = error === 'offline';
  const iso = (ms: number) => new Date(ms).toISOString();
  const saved = view?.backups.filter(b => b.by !== 'aside') ?? [];
  const lastSaved = saved.length > 0 ? when(iso(Math.max(...saved.map(b => b.at)))) : u.none;
  // Each button keeps its own element: the focus given back to one never lands on another that took its place.
  const backups = <button key="backups" type="button" className="ide-orp-btn" disabled={!view} onClick={e => onOpen('backups', false, e.currentTarget)}>{u.open}</button>;
  const steps = (text: string) => <button key="steps" type="button" className="ide-orp-btn" onClick={e => onOpen('update', false, e.currentTarget)}>{text}</button>;
  const checking = acts.busy?.kind === 'check';
  const check = <button key="check" type="button" className="ide-orp-btn" disabled={acts.busy !== null || offline} onClick={() => void acts.act({ kind: 'check' })}>{checking ? u.checking : u.check}</button>;
  const said = <Said acts={acts} kinds={covered || acts.said?.code === 'made' ? ['check'] : ['check', ...BACKUP_ASKS]} label={p.label} />;

  if (view && run && card.kind === 'running') {
    return <Card id="updates" title={u.newTitle} tone={tone} pill={u.running} actions={<>{steps(u.steps)}</>}><div role="status"><Steps run={run} only="current" /></div>{said}</Card>;
  }
  if (view && run && card.kind === 'attention') {
    return <Card id="updates" title={u.newTitle} tone={tone} pill={u.attention} actions={<>{steps(u.detail)}{backups}</>}><p>{endTitle(run, view, state, u)}</p>{said}</Card>;
  }
  // An update that failed or was undone while nobody watched is still told.
  const ended = view && run && (run.phase === 'failed' || run.phase === 'returned') && (view.available || Date.now() - run.startedAt < TOLD_MS) ? run : null;
  const former = ended && <p className="inf-warn">{ended.phase === 'returned' ? u.returnedTitle(ended.from) : own({ journal_unreadable: u.unreadEnded, changed_by_hand: u.byHandUnknown }, ended.reason) ?? u.lastFailed(ended.to)}</p>;
  const missing = run && Date.now() - run.startedAt < TOLD_MS ? teamsMissing(run, state) : null;
  const teams = missing !== null && <p className="inf-warn">{u.rigsNotBack(missing)}</p>;
  if (view && card.kind === 'available') {
    const { latest } = view;
    return (
      <Card id="updates" title={u.newTitle} tone={tone} pill={u.available(latest!)} actions={<>
        {!view.refused && <button key="update" type="button" className="ide-orp-btn pri" disabled={acts.unsure || acts.busy !== null || offline} onClick={e => onOpen('update', true, e.currentTarget)}>{u.update}</button>}
        {view.refused && check}
        <button key="news" type="button" className="ide-orp-btn" onClick={() => openUrl(releaseUrl(latest!))}>{u.news}</button>
        {ended && steps(u.detail)}{backups}
      </>}>
        {view.refused ? <Refusal view={view} /> : view.installed && <p>{u.offer(view.installed)}</p>}
        <Rows rows={[[u.backup, lastSaved]]} />
        {former}{teams}{said}
      </Card>
    );
  }
  return (
    <Card id="updates" title={u.title} tone={tone} pill={card.pill === 'current' ? u.current : u.unchecked} actions={<>{check}{ended && steps(u.detail)}{backups}</>}>
      {view ? <>
        <Rows rows={[
          [u.version, view.installed], [u.checked, view.checkedAt === undefined ? u.never : checkedBeforeStop(view, state, since) ? u.beforeStop : when.ago(iso(view.checkedAt))],
          [u.backup, lastSaved], [u.room, `${sizeOf(view.bytes, t.time.locale, u)}, ${u.backups(saved.length)}`]
        ]} />
        {view.checkFailed && <p>{u.noAnswer}</p>}
        {view.refused && NOT_OURS.includes(view.refused) && <Refusal view={view} />}
      </> : <p>{error ? c.unread : c.reading}</p>}
      {former}{teams}{said}
    </Card>
  );
}

// ---- The steps ---------------------------------------------------------------------------------------------------------

type Mark = 'w' | 'r' | 'd' | 'k';
const GLYPH: Record<Mark, string> = { w: '○', r: '◐', d: '✓', k: '✕' };
const MARK = { waiting: 'w', running: 'r', done: 'd', failed: 'k' } as const, SAYS = { w: 'wait', r: 'run', d: 'done', k: 'fail' } as const;

function Line({ mark, children, side }: { mark: Mark; children: ReactNode; side?: string | undefined }): JSX.Element {
  const u = useI18n().t.ide.openrigPage.infra.updates;
  return <li><span className={`is-${mark}`} aria-hidden="true">{GLYPH[mark]}</span><span className="inf-sr">{u.marks[mark]}</span><span>{children}</span>{side && <span>{side}</span>}</li>;
}
function StepLine({ id, mark, to, side }: { id: string; mark: Mark; to: string; side?: string | undefined }): JSX.Element {
  const u = useI18n().t.ide.openrigPage.infra.updates;
  return <Line mark={mark} side={side}>{u.step[id]![SAYS[mark]](to)}{id === 'install' && mark === 'w' && <code>{`@openrig/cli@${to}`}</code>}</Line>;
}
const known = (id: string): boolean => (OPENRIG_UPDATE_STEPS as readonly string[]).includes(id);

/** The daemon waits four minutes for a start; it gives up sooner only when no process is left. */
const START_WAIT_MS = 240_000;
/** What a failed step says beside its name: npm's line, in a few words when it is a usual one. */
function failure(run: OpenRigUpdateRun, { id, detail, ms }: OpenRigUpdateRun['steps'][number], u: Words): string | undefined {
  if (id === 'start') return run.reason !== 'no_answer' ? undefined : ms === undefined ? u.noReply : ms < START_WAIT_MS ? u.died(lastedOf(ms, u)) : u.silent;
  if (id !== 'prepare' && id !== 'install' || !detail) return undefined;
  return /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONN|ENETUNREACH|EHOSTUNREACH|network/i.test(detail) ? u.npmNetwork : /ENOSPC|EDQUOT|no space left/i.test(detail) ? u.npmSpace : detail;
}

/** The run's steps as they are; `only`: the one being made. What this Ledge does not know is said to go on, and nothing more. */
function Steps({ run, only, after }: { run: OpenRigUpdateRun; only?: 'current'; /** A line after them. */ after?: ReactNode }): JSX.Element {
  const u = useI18n().t.ide.openrigPage.infra.updates;
  const line = (children: ReactNode) => <ul className="inf-steps"><Line mark="r">{children}</Line></ul>;
  if (run.phase === 'returning') return line(u.returning(run.from));
  if (run.phase === 'unknown') return line(u.goesOn);
  const going = run.phase === 'running';
  const steps = run.steps.filter(s => known(s.id) && (going ? !only || s.state === 'running' : s.state !== 'waiting'));
  // In a run that is over, a step left « running » was cut there.
  const lost = going && !steps.some(s => s.state === 'running');
  return (
    <ul className="inf-steps">
      {steps.map(s => <StepLine key={s.id} id={s.id} mark={!going && s.state === 'running' ? 'k' : MARK[s.state]} to={run.to} side={s.state === 'failed' ? failure(run, s, u) : going && s.state === 'done' && s.ms !== undefined ? lastedOf(s.ms, u) : undefined} />)}
      {lost && <Line mark="r">{u.goesOn}</Line>}
      {after}
    </ul>
  );
}

// ---- The update's dialog -----------------------------------------------------------------------------------------------

const silent = (run: OpenRigUpdateRun): boolean => run.steps.some(s => s.id === 'start' && s.state === 'failed');
/** How a run that is over, or that waits for the person, is called. */
function endTitle(run: OpenRigUpdateRun, view: OpenRigUpdateView, state: OpenRigState | null, u: Words): string {
  switch (run.phase) {
    case 'done': return u.doneTitle(run.to);
    case 'returned': return u.returnedTitle(run.from);
    case 'start_failed': return run.halfReturned ? u.halfTitle(run.from) : silent(run) && view.running !== run.to ? u.startTitle(run.to) : u.unfinishedTitle;
    case 'stuck': return run.reason === 'journal_unreadable' ? u.unreadTitle : powerOf(state) === 'stopped' ? u.stuckTitle : powerOf(state) === 'silent' ? u.silentTitle : u.failedTitle;
    case 'returning': return u.returningTitle(run.from);
    case 'failed': return u.failedTitle;
    default: return u.newTitle;
  }
}

/** « 21 décembre, 17:58 », with the year when it is another one. */
function useDay(): (ms: number) => string {
  const { t, lang } = useI18n(), locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  return ms => {
    const d = new Date(ms), year = d.getFullYear() !== new Date().getFullYear();
    return t.ide.openrigPage.infra.updates.list.at(d.toLocaleDateString(locale, { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) }), d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }));
  };
}

/** Why a run did not go through; null when its steps say it. */
function whyOf(run: OpenRigUpdateRun, u: Words): string | null {
  const { reason, detail } = run;
  if (reason === undefined || reason === 'prepare_failed' || reason === 'install_failed' || reason === 'no_answer') return null;
  if (reason === 'not_stopped') return u.notStopped(detail ? ` (${detail})` : '');
  if (reason === 'backup_failed') return own(u.whyBackup, detail ?? run.steps.find(s => s.id === 'backup')?.detail) ?? u.whyBackupOther;
  return own(u.why, reason) ?? u.why.failed!;
}

export interface UpdateDialogProps extends Frame {
  read: UpdateRead; acts: UpdateActs; state: OpenRigState | null; prefs: DaemonPrefs; label: string;
  /** Opened to ask for the update, not to follow one. */ asking: boolean;
  onJournal(tab: 'openrig' | 'commands'): void; onClose(): void;
}

export function UpdateDialog({ read, acts, state, prefs, label, asking, onJournal, onClose, ...frame }: UpdateDialogProps): JSX.Element | null {
  const { t } = useI18n();
  const u = t.ide.openrigPage.infra.updates;
  const when = useWhen(), day = useDay();
  const { view, error } = read, run = view?.run;
  const [confirming, setConfirming] = useState(asking);
  const [returning, setReturning] = useState(false);
  const active = isActive(run), may = mayAsk(view);
  // The view kept can be from before OpenRig answered, or stopped.
  useEffect(() => { void read.ask({ kind: 'read' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A run takes the place of the question, whoever began it and even if it was over before it was seen, and stays on screen at its end.
  const began = useRef(run?.startedAt);
  useEffect(() => { if (active || run?.startedAt !== began.current) { began.current = run?.startedAt; setConfirming(false); setReturning(false); } }, [active, run?.startedAt]);
  const confirm = confirming && !active, askReturn = returning && may.comeBack && !run?.halfReturned;
  // Nothing to follow: the daemon forgot the run.
  const nothing = !view || (!confirm && !run);
  useEffect(() => { if (nothing) onClose(); }, [nothing]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!view || nothing) return null;

  const blocked = acts.busy !== null || acts.unsure || error === 'offline';
  const start = async (to: string) => {
    const { restore, noKernel } = prefAction(DAEMON, 'start', prefs) as { restore: 'last' | 'none'; noKernel?: boolean };
    if (await acts.act({ kind: 'start', to, restore, ...(noKernel ? { noKernel } : {}) }) === 'started') setConfirming(false);
  };
  const said = <><Said acts={acts} kinds={UPDATE_ASKS} label={label} />{error === 'offline' && <p role="status">{u.offline(label)}</p>}</>;
  const journal = (tab: 'openrig' | 'commands') => <><span className="inf-dlg-fill" /><Button onClick={() => onJournal(tab)}>{u.journal}</Button></>;
  // Drawn anew when its question changes: a second Enter never answers the next one.
  const shell = (face: string, title: string, body: ReactNode, foot: ReactNode, onEscape = onClose) => (
    <Dialog title={title} {...frame} onClose={onClose} onEscape={onEscape} face={face}><div key={face} className="inf-dlg inf-upd">{body}{said}<div className="inf-dlg-f">{foot}</div></div></Dialog>
  );
  const close = <Button onClick={onClose}>{t.close}</Button>;

  if (confirm) {
    const to = view.latest ?? '', from = view.installed ?? '', seats = seatsOf(state);
    const offered = view.available === true && !view.refused;
    return shell('confirm', u.confirm.title(label), <>
      {view.available ? <p>{(state && daemonDown(state.daemon.state) ? u.confirm.stopped : u.confirm.text)(from, to)}</p> : <p>{u.confirm.gone}</p>}
      {offered && <>
        <ul className="inf-bullets">{seats && seats.seats > 0 && <li>{u.confirm.seats(seats.seats, seats.working)}</li>}{seats && <li>{u.confirm.cut}</li>}<li>{u.confirm.base}</li></ul>
        <ul className="inf-steps">{OPENRIG_UPDATE_STEPS.map(id => <StepLine key={id} id={id} mark="w" to={to} />)}</ul>
      </>}
      <Refusal view={view} />
    </>, <>
      {offered && <Button variant="primary" disabled={blocked} onClick={() => void start(to)}>{u.confirm.go}</Button>}
      <Button onClick={onClose}>{u.confirm.cancel}</Button><span className="inf-dlg-fill" />
      {to && <Button onClick={() => openUrl(releaseUrl(to))}>{u.news}</Button>}
    </>);
  }

  const r = run!, saved = view.backups.find(b => b.id === r.backupId);
  const savedAt = saved ? ` ${when(new Date(saved.at).toISOString())}` : '';
  const title = endTitle(r, view, state, u), power = powerOf(state);
  // The data went back to the backup, after a failed update too: what was written since is in the entry named.
  const back = r.dataReturned, aside = view.backups.find(b => b.id === back?.aside);
  const since = back?.aside ? u.sinceKept(aside ? day(aside.at) : null) : '';
  const onBackup = (v?: string) => <p>{v === undefined || power === null ? u.dataBack(savedAt) : { running: u.onBackup, stopped: u.onBackupOff, silent: u.onBackupSilent }[power](v, savedAt)} {since}</p>;
  if (active) {
    return shell('active', title, <>
      <div role="status"><Steps run={r} /></div>
      {r.phase === 'unknown' && <p>{u.unknownPhase}</p>}
      <p className="inf-small">{u.follow}</p>
    </>, <Button onClick={onClose}>{u.background}</Button>);
  }
  if (askReturn) {
    return shell('return', u.ask.title(r.from), <><p>{u.ask.text(savedAt)}</p><p>{u.ask.skills(r.to)}</p><p>{u.seatsGoOn}</p></>, <>
      <Button variant="primary" disabled={blocked} onClick={() => void acts.act({ kind: 'comeBack' })}>{u.ask.go(r.from)}</Button>
      <Button autoFocus onClick={() => setReturning(false)}>{u.confirm.cancel}</Button>
    </>, () => setReturning(false));
  }
  const pid = r.detail ? ` (${r.detail})` : '', cause = own(u.causes, r.detail) ?? u.causeOther;
  const why = whyOf(r, u);
  const missing = teamsMissing(r, state), teams = missing !== null && <p>{u.rigsNotBack(missing)}</p>;
  if (r.phase === 'start_failed') {
    const failed = r.reason === 'return_failed' ? u.notReturned + cause : r.reason === 'put_back_failed' ? u.notPutBack(r.from) + cause : r.reason === 'not_stopped' ? u.stillThere(pid) : why;
    return shell('end', title, <>
      <Steps run={r} />
      {view.running === r.to && !r.halfReturned ? <p>{u.answers(r.to)}</p> : r.allowed?.length === 0 && !r.halfReturned ? <p>{u.stopping}</p> : <>
        {failed && <p>{failed}</p>}
        {r.halfReturned ? <><p>{(power === 'stopped' ? u.half : u.halfUp)(r.from)}</p>{since && <p>{since}</p>}{r.kept && (r.kept.backup || r.kept.aside) && <>
          <p>{u.byHandKept}</p>
          <ul className="inf-bullets">{r.kept.backup && <li>{u.keptBackup}<code>{r.kept.backup}</code></li>}{r.kept.aside && <li>{u.keptAside}<code>{r.kept.aside}</code></li>}</ul></>}</> : may.comeBack && <p>{u.back(r.from, savedAt)}</p>}
        <p>{u.seatsGoOn}</p>
      </>}
    </>, <>
      {may.comeBack && (r.halfReturned ? <Button variant="primary" disabled={blocked} onClick={() => void acts.act({ kind: 'comeBack' })}>{u.finishReturn}</Button>
        : <Button variant="primary" disabled={blocked} onClick={() => { acts.hush(UPDATE_ASKS); setReturning(true); }}>{u.comeBack(r.from)}</Button>)}
      {may.retryStart && <Button disabled={blocked} onClick={() => void acts.act({ kind: 'retryStart' })}>{u.retryStart}</Button>}
      {!may.comeBack && !may.retryStart && close}
      {journal('openrig')}
    </>);
  }
  if (r.phase === 'stuck') {
    const lost = r.reason === 'journal_unreadable', down = power !== 'running';
    const text = lost ? (r.detail === 'no_package' ? u.unread.no_package : r.detail === 'no_database' ? u.unread.no_database : r.detail ? u.unread.retrying : power === null ? u.unread.whole : `${u.unread.whole} ${u.now[power]}`)
      : r.reason === 'npm_running' ? u.npmRunning : r.reason === 'put_back_failed' ? u.notPutBack(r.from) + cause : null;
    return shell('end', title, <>
      {!lost && <Steps run={r} />}
      {text ? <p>{text}</p> : <>{why && <p>{why}</p>}{down && <p>{u.stuck(r.from)}</p>}</>}
      {back && onBackup(view.installed === r.from ? r.from : undefined)}
      {view.command && (r.reason === 'put_back_failed' || r.detail === 'no_package') && <>{!lost && <p>{u.repair}</p>}<Command text={view.command} /></>}
      {down && <p>{u.seatsGoOn}</p>}
    </>, <>{close}{journal(r.reason === 'npm_running' || r.reason === 'put_back_failed' ? 'commands' : 'openrig')}</>);
  }
  if (r.phase === 'done') return shell('end', title, <><Steps run={r} />{teams}<p>{u.done}</p></>, close);
  if (r.phase === 'returned') return shell('end', title, <>{power === 'running' && <ul className="inf-steps"><Line mark="d">{u.restarted(r.from)}</Line></ul>}{onBackup(r.from)}{teams}</>, <>{close}{journal('openrig')}</>);

  // Failed: the old version is in place, unless someone else changed it.
  const other = r.reason === 'changed_by_hand' || r.reason === 'journal_unreadable';
  // Whether the old version is there, at work or stopped as it was.
  const old = view.installed === r.from;
  // One that did not stop was not started again.
  const restarted = power === 'running' && r.reason !== 'not_stopped' && r.steps.some(s => s.id === 'stop' && s.state === 'done');
  const again = !other && view.available === true && view.latest === r.to;
  return shell('end', title, <>
    {!other && <Steps run={r} after={restarted && <Line mark="d">{u.restarted(r.from)}</Line>} />}
    {r.reason === 'changed_by_hand' ? <><p>{r.detail ? u.byHand(r.detail) : u.byHandUnknown}</p>{back && onBackup()}</> : r.reason === 'journal_unreadable' ? <p>{u.unreadEnded}{power !== null && ` ${u.now[power]}`}</p> : <>
      {why && <p>{why}</p>}
      {old && (back ? onBackup(r.from) : !teams && power !== null && <p>{{ running: u.unchanged, stopped: u.unchangedOff, silent: u.unchangedSilent }[power](r.from)}</p>)}
    </>}
    {teams}
    {again && <Refusal view={view} />}
  </>, <>
    {again && !view.refused && <Button variant="primary" disabled={blocked} onClick={() => void start(r.to)}>{u.retry}</Button>}
    {close}{journal('commands')}
  </>);
}

// ---- The backups -------------------------------------------------------------------------------------------------------

export function BackupsDialog({ read, acts, label, here, onClose, ...frame }: Frame & {
  read: UpdateRead; acts: UpdateActs; label: string;
  /** This PC's own machine, whose folders a terminal here can open; absent for another one. */ here?: MachineState | undefined;
  onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  const u = t.ide.openrigPage.infra.updates, l = u.list;
  const { view, error, ask } = read;
  const [removing, setRemoving] = useState<string | null>(null);
  const [folderSaid, setFolderSaid] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null), shown = useRef(true), asked = useRef<string | null>(null);
  useEffect(() => { void ask({ kind: 'read' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  const active = isActive(view?.run);
  const blocked = acts.busy !== null || acts.unsure || error === 'offline';
  const list = [...view?.backups ?? []].sort((a, b) => b.at - a.at);
  const former = (view?.bytes ?? 0) - list.reduce((n, b) => n + b.bytes, 0);
  const locale = t.time.locale;
  const dateOf = useDay();
  const origin = (b: OpenRigBackupEntry): string => (b.by === 'aside' ? l.aside : b.by === 'hand' ? l.hand : b.to ? l.before(b.to) : b.from ? l.made(b.from) : l.asked);
  const open = async (id: string) => {
    setFolderSaid(null); acts.hush(BACKUP_ASKS);
    const r = await ask({ kind: 'folder', id });
    if (!shown.current) return;
    const command = here && r.folder ? shellCommand(here, r.folder) : null;
    if (!r.folder) return setFolderSaid(r.result === 'not_found' ? l.noFolder : u.said.failed);
    if (!command || !await openTerminal(l.title, command)) { if (shown.current) setFolderSaid(l.notOpened(r.folder)); }
  };
  /** Leaves the question, and gives the focus back to the button that asked it. */
  const keep = () => {
    asked.current = removing;
    setRemoving(null);
  };
  useEffect(() => {
    const id = asked.current;
    if (removing !== null || id === null) return;
    asked.current = null;
    [...box.current?.querySelectorAll<HTMLElement>('[data-remove]') ?? []].find(e => e.dataset.remove === id)?.focus();
  }, [removing]);
  const making = acts.busy?.kind === 'backup';
  return (
    <Dialog title={l.title} {...frame} onClose={onClose} onEscape={removing !== null ? keep : onClose} face={`${list.length}`}>
      <div ref={box} className="inf-dlg inf-upd">
        {list.length > 0 ? <ul className="inf-list inf-backups">
          {list.map(b => (
            <li key={b.id} className="inf-it">
              <span className="inf-dlg-fill"><b>{dateOf(b.at)}</b><small>{origin(b)} · {sizeOf(b.bytes, locale, u)}</small>{!b.deletable && <small>{l.kept}</small>}</span>
              {removing === b.id ? (
                <span className="inf-ask" role="group" aria-label={l.removeAsk}><span>{l.removeAsk}</span>
                  <Button className="danger" disabled={blocked} onClick={() => { setRemoving(null); void acts.act({ kind: 'removeBackup', id: b.id }); }}>{l.removeGo}</Button>
                  <Button autoFocus onClick={keep}>{l.cancel}</Button></span>
              ) : <>
                {here && <Button title={l.folderTip} disabled={error === 'offline'} onClick={() => void open(b.id)}>{l.folder}</Button>}
                <Button className="danger" data-remove={b.id} disabled={!b.deletable || blocked || active} onClick={() => { acts.hush(BACKUP_ASKS); setRemoving(b.id); }}>{l.remove}</Button>
              </>}
            </li>
          ))}
        </ul> : <p>{l.empty}</p>}
        {former > 0 && <p className="inf-small">{l.former(sizeOf(former, locale, u))}</p>}
        <p className="inf-small">{l.note}</p>
        {folderSaid && <p className="inf-refused" role="alert">{folderSaid}</p>}
        <Said acts={acts} kinds={BACKUP_ASKS} label={label} />
        {error === 'offline' && <p role="status">{u.offline(label)}</p>}
        <div className="inf-dlg-f">
          <Button variant="primary" disabled={blocked || active} onClick={() => { setFolderSaid(null); void acts.act({ kind: 'backup' }); }}>{making ? l.making : l.now}</Button>
          <Button onClick={onClose}>{t.close}</Button>
        </div>
      </div>
    </Dialog>
  );
}
