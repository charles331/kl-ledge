import { useEffect, useRef, useState } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { readRoleFile, useOpenRigRole, writeRole } from '@ledge/fleet/openrig';
import { COORDINATOR_ID, COORDINATOR_RIG, type RoleDetail, type RoleSeat, type RoleSummary } from '@ledge/protocol';
import { useI18n } from '../../i18n/lang';
import { CopyButton, Seg, forgetRoleFiles } from './bits';
import { pieces, profileOf, roleDocs, seatKey, seatName, seatOf, tilde } from './model';
import { ContextTab, DiffView, ParamsTab, RoleTab, YamlTab, type TabCtx } from './tabs';

type Tab = 'role' | 'params' | 'context' | 'yaml';

export function Loading({ label }: { label: string }) {
  return <div className="orr-state" role="status"><h4><span className="or-dot or-info" />{label}</h4><div className="orr-skel" style={{ width: '80%' }} /><div className="orr-skel" style={{ width: '60%' }} /><div className="orr-skel" style={{ width: '72%' }} /></div>;
}

/** The coordinator's role (#163): the one Ledge installed under `<rigsDir>/ledge/agents/coordinator`, or the one its seat runs. */
export const isCoordinatorRole = (d: RoleDetail): boolean =>
  /\/ledge\/agents\/coordinator\/guidance\/role\.md$/.test(d.role?.absolutePath ?? '') || d.summary.seatRefs.some(s => s.rig === COORDINATOR_RIG && s.logicalId === COORDINATOR_ID);

/** The role.md texts changed and not saved, with what the file held then: leaving the page by any way brings them back with it. */
const drafts = new Map<string, { text: string; base: string }>();
export const forgetRoleDrafts = (): void => drafts.clear();
const draftKey = (machine: string, path: string): string => `${machine}\u0000${path}`;

/** An open role.md that was changed, as its page tells it to what is about to leave it; `save`: true once it is written. */
export interface RoleDirt { save(): Promise<boolean>; discard(): void }

/** The coordinator's role.md in a text field: read when it opens, written whole by « Enregistrer ». The write itself
 *  does not say what it replaces: the file is read again just before, and one that changed is written over only when asked again. */
function RoleEditor({ client, machine, d, refreshed, onClose, onDirt }: { client: DaemonClient; machine: string; d: RoleDetail; /** Another number: a file that could not be read is read again. */ refreshed: number; onClose(saved: boolean): void; onDirt?: ((dirt: RoleDirt | null) => void) | undefined }) {
  const { t } = useI18n();
  const r = t.openrig.roles;
  const path = d.role!.absolutePath, key = draftKey(machine, path);
  const [text, setText] = useState<string | null>(() => drafts.get(key)?.text ?? null);
  const [file, setFile] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const unread = file === null;
  useEffect(() => {
    if (!unread) return;
    let live = true;
    void readRoleFile(client, machine, d.summary.id, path).then(f => { if (!live) return; if (f.content !== undefined) { const read = f.content; setFile(read); setText(x => x ?? read); setError(null); } else setError(r.failed(f.error ?? '')); });
    return () => { live = false; };
  }, [client, machine, d.summary.id, path, refreshed]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (text === null || file === null) return false;
    setSaving(true); setError(null);
    const now = await readRoleFile(client, machine, d.summary.id, path);
    if (now.content !== file) {
      setSaving(false);
      if (now.content === undefined) { setError(r.failed(now.error ?? '')); return false; }
      if (!drafts.has(key)) drafts.set(key, { text, base: file });
      setFile(now.content);
      return false;
    }
    const w = await writeRole(client, machine, text);
    setSaving(false);
    if (w.ok) { drafts.delete(key); onClose(true); } else setError(r.editErrors[w.error ?? ''] ?? r.failed(w.error ?? ''));
    return w.ok;
  };
  const change = (next: string) => {
    const base = drafts.get(key)?.base ?? file ?? '';
    if (next === file) drafts.delete(key); else drafts.set(key, { text: next, base });
    setText(next);
  };
  const discard = () => { drafts.delete(key); onClose(false); };
  const kept = drafts.get(key), dirty = kept !== undefined;
  const acts = useRef({ save, discard });
  acts.current = { save, discard };
  useEffect(() => {
    if (!dirty || !onDirt) return;
    onDirt({ save: () => acts.current.save(), discard: () => acts.current.discard() });
    return () => onDirt(null);
  }, [dirty, onDirt]);
  return (
    <div className="orr-edit">
      <div className="orr-rhead"><h4 className="mono">{d.role!.path}</h4><span className="orr-fill" /><span className="orr-muted mono">{tilde(path)}</span></div>
      {text === null && !error ? <Loading label={r.loadingRole} />
        : text !== null && <textarea className="orr-edit-ta mono" aria-label={d.role!.path} value={text} spellCheck={false} disabled={saving} onChange={e => change(e.target.value)} />}
      {kept && file !== null && kept.base !== file && <p className="orr-muted" role="status">{r.draftOver}</p>}
      {error && <div className="orr-err-box" role="alert">{error}</div>}
      <div className="orr-acts">
        <button type="button" className="orr-btn orr-pri" disabled={text === null || file === null || saving} onClick={() => void save()}>{saving ? r.saving : r.save}</button>
        <button type="button" className="orr-btn" disabled={saving} onClick={discard}>{r.cancel}</button>
      </div>
    </div>
  );
}

/** The role as last read, while its role.md is open. */
const keptFor = (machine: string, d: RoleDetail | null, editing: boolean | null): RoleDetail | null =>
  (d?.role && (editing ?? drafts.has(draftKey(machine, d.role.absolutePath))) ? d : null);

/** What the role's page opens on: one of its tabs, or `skills`, what its profile uses, in the parameters. */
export type RolePart = Tab | 'skills';

/** One role, whole, seen from its spec or from one of its seats (`seat`, `rig/logicalId`); `onSeat` changes from where. Keyed by the role. */
export function RoleDetailView({ client, machine, summary: listed, seat: seatKeyNav, refreshed = 0, openrigVersion, part = 'role', onSeat, onDirt }: { client: DaemonClient; machine: string; summary: RoleSummary; seat?: string; refreshed?: number; openrigVersion?: string; part?: RolePart; onSeat(seat: string | undefined): void; /** Told of a changed role.md, and null once it no longer is. */ onDirt?(dirt: RoleDirt | null): void }) {
  const { t } = useI18n();
  const r = t.openrig.roles;
  const view = useOpenRigRole(client, machine, listed.id);
  // « Actualiser » reads the open role again, not only the list: the detail never mixes old parameters with a file read anew.
  const { reload } = view;
  const first = useRef(refreshed);
  useEffect(() => { if (refreshed !== first.current) reload(); }, [refreshed, reload]);
  // An open role.md outlives a read that failed: its text is not lost for it.
  const [editing, setEditing] = useState<boolean | null>(null);
  const last = useRef(view.role);
  if (view.role) last.current = view.role;
  const d = view.role ?? keptFor(machine, last.current, editing);
  // Opened on its skills: what the profile uses, once it is drawn.
  const panel = useRef<HTMLDivElement>(null), read = d !== null;
  useEffect(() => { if (read && part === 'skills') panel.current?.querySelector('[data-part=uses]')?.scrollIntoView?.({ block: 'start' }); }, [read, part]);
  // The header follows the role as last read, not the list's line about it.
  const summary = d?.summary ?? listed;
  const seat = d ? seatOf(d, seatKeyNav) : undefined;
  const [tab, setTab] = useState<Tab>(summary.importOnly || part === 'skills' ? 'params' : part);
  const [profileName, setProfile] = useState<string | undefined>(undefined);
  const [raw, setRaw] = useState(false);
  const [copy, setCopy] = useState<'library' | 'repo'>('library');
  const [diff, setDiff] = useState(false);
  // Changing « Vu » keeps the tab; arriving from the Rigs page mounts the view afresh, on the role's words.
  const head = (
    <div className="orr-dtitle">
      <h2>{summary.name}</h2>{summary.version && <span className="orr-ver mono">v{summary.version}</span>}
      <span className={`or-pill ${summary.source === 'builtin' ? 'or-off' : 'or-info'}`}>{summary.source === 'builtin' ? r.filters.builtin : r.filters.mine}</span>
      {summary.importOnly && <span className="or-pill or-off">{r.importOnly}</span>}
      {d?.error && <span className="or-pill or-err">{d.error.kind === 'missing' ? r.missingFile : r.invalid}</span>}
    </div>
  );
  if (view.status !== 'ready' && !d) return <div className="orr-dhead">{head}<Loading label={r.loadingRole} /></div>;
  if (!d) return <div className="orr-dhead">{head}<div className="orr-err-box">{view.error === 'role_not_found' ? r.missingFile : r.failed(view.error ?? '')}</div></div>;
  const editable = !!d.role && isCoordinatorRole(d);
  // A text left unsaved opens again with the role.
  if (editable && (editing ?? drafts.has(draftKey(machine, d.role!.absolutePath)))) return <>
    <div className="orr-dhead">{head}</div>
    <RoleEditor client={client} machine={machine} d={d} refreshed={refreshed} onDirt={onDirt} onClose={saved => { setEditing(false); if (saved) { forgetRoleFiles(); reload(); } }} />
  </>;
  const profile = profileOf(d, profileName, seat);
  const ctx: TabCtx = { client, machine, detail: d, seat, profile, raw, setRaw };
  const tabs: Tab[] = summary.importOnly ? ['params', 'yaml'] : ['role', 'params', 'context', 'yaml'];
  const shownTab = tabs.includes(tab) ? tab : tabs[0]!;
  const count = (k: Tab) => (k === 'role' ? roleDocs(d, profile, seat).length : k === 'context' ? pieces(d, profile, seat).length : null);
  const lens = (s: RoleSeat | null) => onSeat(s ? seatKey(s) : undefined);
  const repo = d.file.copies.find(x => x.kind === 'repo');
  const tabKeys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = tabs.indexOf(shownTab), n = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]!;
    setTab(n);
    e.currentTarget.querySelector<HTMLElement>(`[data-tab=${n}]`)?.focus();
  };
  return <>
    <div className="orr-dhead">
      {editable ? <div className="orr-dtitle-row">{head}<button type="button" className="orr-btn" onClick={() => { setTab('role'); setEditing(true); }}>{r.edit}</button></div> : head}
      {summary.description && <p className="orr-ddesc">{summary.description}</p>}
      <div className="orr-srcline">
        <span>{summary.source === 'builtin' ? r.builtinSrc(openrigVersion) : r.library}</span>
        <span className="orr-path">{tilde(d.file.path)}</span>
        {repo && <span className={repo.identical ? 'orr-same' : 'orr-differs'}>= {r.repo} {tilde(repo.path)} · {repo.identical ? r.identical : r.differs}</span>}
        <CopyButton text={d.file.path} label={r.copyPath} />
      </div>
      {seat?.rigSpecPath && <div className="orr-srcline orr-tight"><span>{r.rigSpec}</span><span className="orr-path">{tilde(seat.rigSpecPath)}</span>{seat.composed && <span>· {r.composed}</span>}</div>}
      {d.error && (
        <div className="orr-err-box">
          {d.error.kind === 'missing' ? <>{r.missingFileP}<code>{d.file.path}</code></> : <>{r.invalidP}<code>{r.invalidAt(d.error.message, d.error.line, d.error.col)}</code></>}
        </div>
      )}
      {repo && !repo.identical && (
        <div className="orr-warn-box">
          <b>{r.divergeT}</b>
          <code>{`${r.library} · ${d.file.modifiedAt ?? ''} · ${tilde(d.file.path)}\n${r.repoCopy} · ${repo.modifiedAt ?? ''} · ${tilde(repo.path)}`}</code>
          <div className="orr-acts">
            <span className="orr-muted">{r.showCopy}</span>
            <Seg label={r.showCopy} value={copy} options={[{ value: 'library', label: r.libUsed }, { value: 'repo', label: r.repoCopy }]} onChange={v => { setCopy(v); setTab('yaml'); }} />
            <button type="button" className="orr-btn orr-ghost" aria-expanded={diff} onClick={() => setDiff(!diff)}>{diff ? r.hideDiff : r.seeDiff}</button>
          </div>
          {diff && <DiffView c={ctx} />}
        </div>
      )}
      {!summary.importOnly && (
        <div className="orr-lens">
          <span>{r.lens}</span>
          <Seg label={r.lens} value={seat ? seatKey(seat) : 'spec'}
            options={[{ value: 'spec', label: r.lensSpec }, ...[...d.seats].sort((a, b) => a.rig.localeCompare(b.rig) || a.logicalId.localeCompare(b.logicalId)).map(s => ({ value: seatKey(s), label: <>{r.lensFrom} <span className="mono">{seatName(d, s)}</span></> }))]}
            onChange={v => lens(v === 'spec' ? null : d.seats.find(s => seatKey(s) === v) ?? null)} />
          {!seat && d.profiles.length > 1 && <><span className="orr-gap">{r.profile}</span><Seg label={r.profile} value={profile?.name ?? ''} options={d.profiles.map(p => ({ value: p.name, label: p.name }))} onChange={setProfile} /></>}
          <span className="orr-lenshint">{seat ? (seat.live ? r.lensSeatHint(seat.session ?? seat.logicalId, d.openrigVersion ?? openrigVersion) : r.lensSeatNoLive(seat.session ?? seat.logicalId)) : r.lensSpecHint}</span>
        </div>
      )}
    </div>
    <div className="orr-dtabs" role="tablist" aria-label={r.tabsLabel} onKeyDown={tabKeys}>
      {tabs.map(k => <button key={k} type="button" role="tab" data-tab={k} aria-selected={k === shownTab} tabIndex={k === shownTab ? 0 : -1} onClick={() => setTab(k)}>{r.tabs[k]}{count(k) !== null && <small>{count(k)}</small>}</button>)}
    </div>
    <div ref={panel} className="orr-panel" role="tabpanel" aria-label={r.tabs[shownTab]}>
      {shownTab === 'role' ? <RoleTab c={ctx} onTab={setTab} />
        : shownTab === 'params' ? <ParamsTab c={ctx} onLens={s => lens(s)} />
        : shownTab === 'context' ? <ContextTab key={seat ? seatKey(seat) : 'spec'} c={ctx} />
        : <YamlTab c={ctx} source={copy} />}
    </div>
  </>;
}
