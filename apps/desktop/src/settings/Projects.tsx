import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { Project, Projects as ProjectsState, RepoInfo, Rule } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { isUp } from '../launch/model';
import { useRepoInfo } from '../launch/useRepoInfo';
import { ProjectSwatch } from '../projects/ProjectSwatch';
import { ProjectMachineTag } from '../shell/sidebar/Tree';
import { useProjectSave } from '../projects/useProjectSave';
import { Card } from './controls';
import type { SettingsContext } from './SettingsPage';
import { Suggestions } from './Suggestions';

const NO_STATE: ProjectsState = { projects: [], rules: [] };
const keyOf = (r: { machine: string; path: string }) => `${r.machine}\n${r.path}`;
const sameFolder = (a: { machine: string; path: string }, b: { machine: string; path: string }) => a.machine === b.machine && a.path === b.path;
const basename = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;

/** One machine's repositories, inspected (useRepoInfo, lot 7): the answer goes up to the list. */
function Inspect({ client, machine, paths, onInfos }: { client: DaemonClient; machine: string; paths: readonly string[]; onInfos(machine: string, infos: ReadonlyMap<string, RepoInfo>): void }): null {
  const infos = useRepoInfo(client, machine, paths);
  const report = useRef(onInfos);
  report.current = onInfos;
  useEffect(() => { if (infos.size > 0) report.current(machine, infos); }, [machine, infos]);
  return null;
}

/** Settings › Projects (settings.tsx, `projects`, with Ledge's proposals on top, lot 11): the projects, then the remembered folders. */
export function Projects({ ctx }: { ctx: SettingsContext }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.projects;
  const state = ctx.projects ?? NO_STATE;
  const { machines, sessions, projectIdOf, dispatch } = ctx;
  const labelOf = (id: string) => machines.find(m => m.id === id)?.label ?? id;

  // The repositories' branches, asked of each machine online (one offline would answer « not found » for every path).
  const groups = useMemo(() => {
    const by = new Map<string, string[]>();
    for (const p of [...state.projects, ...[...ctx.remote?.fleet.remoteOf.values() ?? []].map(r => r.project)]) for (const r of p.repos) {
      const m = machines.find(x => x.id === r.machine);
      if (m && isUp(m)) by.set(r.machine, [...(by.get(r.machine) ?? []), r.path]);
    }
    return [...by];
  }, [state.projects, ctx.remote?.fleet.remoteOf, machines]);
  const [branches, setBranches] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  const onInfos = useCallback((machine: string, infos: ReadonlyMap<string, RepoInfo>) => setBranches(prev => {
    const next = new Map(prev);
    for (const [path, info] of infos) next.set(keyOf({ machine, path }), info.exists ? info.branch : null);
    return next;
  }), []);

  // Projects of other machines (#160 follow-up, option A): each machine's shown ones, and a machine whose projects do not show keeps
  // its heading with the tree's line (card 5).
  const remoteFleet = ctx.remote?.fleet;
  const notes = remoteFleet?.notes ?? [];
  const remotes = useMemo(() => {
    const by = new Map<string, [string, Project][]>();
    for (const [key, r] of remoteFleet?.remoteOf ?? []) by.set(r.machine, [...(by.get(r.machine) ?? []), [key, r.project]]);
    for (const n of notes) if (!by.has(n.machine)) by.set(n.machine, []);
    return [...by];
  }, [remoteFleet, notes]);
  const entry = (p: Project, key: string, machine?: string) => {
    const agents = sessions.filter(s => projectIdOf(s) === key).length;
    return (
      <article key={key} className="project-entry" aria-label={p.name}>
        <ProjectSwatch project={p} />
        <div className="project-main">
          <strong title={p.name}>{p.name}</strong>
          <span className="repo-chips">
            {p.repos.length === 0 ? <span className="set-warn project-norepo">{c.noRepo}</span> : p.repos.map(r => {
              const branch = branches.get(keyOf(r)) ?? null;
              return (
                // A clone Ledge found by its origin (#160, option B): dashed, « VM · auto ».
                <span key={keyOf(r)} className={r.auto ? 'set-tag auto' : 'set-tag'} title={`${r.path} · ${labelOf(r.machine)}${branch ? ` · ⎇ ${branch}` : ''}`}>
                  <Icon d={branch ? ICONS.branch.d : ICONS.folder.d} size={11} />{basename(r.path)}<span className="tag-machine">{labelOf(r.machine)}{r.auto ? ` · ${c.autoChip}` : ''}</span>
                </span>
              );
            })}
          </span>
        </div>
        <span className="set-hint project-count">{t.side.agents(agents)}</span>
        <span className="project-actions">
          {/* Issue #2: a project saved without a folder before the rule: « Ajouter un dossier » opens the editor on the browser. */}
          {p.repos.length === 0 && <Button size="sm" variant="outline" aria-label={c.addFolderLabel(p.name)} onClick={() => dispatch({ type: 'modal', modal: { kind: 'project', edit: key, addFolder: true } })}>{c.addFolder}</Button>}
          <Button size="sm" variant="ghost" aria-label={c.editLabel(p.name)} onClick={() => dispatch({ type: 'modal', modal: { kind: 'project', edit: key } })}>{c.edit}</Button>
          {machine !== undefined && <Button size="sm" variant="outline" disabled={!ctx.remote?.ready} onClick={() => ctx.remote?.actions.takeOver(key)}>{c.takeOver}</Button>}
          <Button size="sm" variant="ghost" aria-label={c.deleteLabel(p.name)} onClick={() => dispatch({ type: 'modal', modal: { kind: 'project', edit: key, delete: true } })}>{c.delete}</Button>
        </span>
      </article>
    );
  };

  return (
    <>
      {groups.map(([machine, paths]) => <Inspect key={machine} client={ctx.client} machine={machine} paths={paths} onInfos={onInfos} />)}
      <Suggestions ctx={ctx} />
      <Card title={c.title} hint={c.note}>
        {remotes.length === 0 ? state.projects.map(p => entry(p, p.id)) : <>
          {/* Projects of other machines (docs/mockups/ledge-remote-projects.html, card 6): by machine, this PC first. */}
          <div className="set-grp">{c.onThisPc}</div>
          {state.projects.map(p => entry(p, p.id))}
          {remotes.map(([machine, list]) => (
            <section key={machine} aria-label={c.onMachine(labelOf(machine))}>
              <div className="set-grp"><ProjectMachineTag label={labelOf(machine)} />{c.onMachine(labelOf(machine))}</div>
              {list.map(([key, p]) => entry(p, key, machine))}
              {notes.filter(n => n.machine === machine).map(n => n.kind === 'offline'
                ? <div key={n.kind} className="st-rnote" role="status"><i className="dot" /><span><b>{t.side.remote.offline.title(labelOf(machine))}</b> · {t.side.remote.offline.body}</span></div>
                : <div key={n.kind} className="st-rnote warn" role="status"><Icon d={ICONS.warning.d} size={12} /><span><b>{t.side.remote.outdated.title(labelOf(machine))}</b> · {t.side.remote.outdated.body(labelOf(machine))}</span></div>)}
            </section>
          ))}
        </>}
        <div className="set-row">
          <Button size="sm" onClick={() => dispatch({ type: 'modal', modal: { kind: 'project' } })}><Icon d={ICONS.plus.d} size={14} />{c.add}</Button>
        </div>
      </Card>
      <RememberedFolders ctx={ctx} state={state} labelOf={labelOf} />
    </>
  );
}

/** The folder rules: each one re-pointed to another project or forgotten through `useProjectSave` (lot 8). Nothing optimistic: the
 *  rule shows what the daemon holds until its broadcast; one change at a time; a refusal shows under the rule it was for, and
 *  « Setting saved » comes once the broadcast holds the change. */
function RememberedFolders({ ctx, state, labelOf }: { ctx: SettingsContext; state: ProjectsState; labelOf(id: string): string }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.projects;
  const { state: save, send } = useProjectSave(ctx.fleet, ctx.projects);
  // The rule the last change was for: its refusal shows under it.
  const [tried, setTried] = useState<string | null>(null);
  const saving = save.status === 'saving';

  const change = (r: Rule, next: ProjectsState, confirm: (p: ProjectsState) => boolean, what: string) => {
    setTried(keyOf(r));
    send(next, confirm, () => ctx.saved(what));
  };
  const repoint = (r: Rule, project: string) => {
    if (project === r.project) return;
    const name = state.projects.find(p => p.id === project)?.name ?? project;
    change(r, { ...state, rules: state.rules.map(x => (sameFolder(x, r) ? { ...x, project } : x)) },
      p => p.rules.some(x => sameFolder(x, r) && x.project === project), c.repointed(r.path, name));
  };
  const forget = (r: Rule) => change(r, { ...state, rules: state.rules.filter(x => !sameFolder(x, r)) }, p => !p.rules.some(x => sameFolder(x, r)), c.forgotten(r.path));

  return (
    <Card title={c.rules} hint={c.rulesNote}>
      {state.rules.length === 0 ? <p className="set-hint empty">{c.empty}</p> : state.rules.map(r => {
        const key = keyOf(r);
        return (
          <article key={key} className="rule-entry" aria-label={c.rule(r.path, labelOf(r.machine))} aria-busy={(saving && tried === key) || undefined}>
            <code className="mono" title={r.path}>{r.path}</code>
            <span className="set-hint">{labelOf(r.machine)}</span>
            <span className="rule-arrow" aria-hidden="true">→</span>
            <select className="set-input" aria-label={c.target(r.path)} value={r.project} disabled={saving} onChange={e => repoint(r, e.target.value)}>
              {state.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <Button size="sm" variant="ghost" aria-label={c.forgetLabel(r.path)} disabled={saving} onClick={() => forget(r)}>{c.forget}</Button>
            {save.status === 'refused' && tried === key && <p className="set-error" role="alert">{save.reason in c.refused ? c.refused[save.reason as keyof typeof c.refused] : c.refused.invalid}</p>}
          </article>
        );
      })}
    </Card>
  );
}
