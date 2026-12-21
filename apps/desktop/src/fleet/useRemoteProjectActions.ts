import { useMemo, useRef } from 'react';
import { withKeptApart, withRemoteBroughtIn, withRemoteHidden, withRemoteShown, withRemoteTakenOver, type Fleet, type MachineState } from '@ledge/fleet';
import { sameRepository, type Projects } from '@ledge/protocol';
import type { ToastAction } from '../shell/Toast';
import { useI18n } from '../i18n/lang';
import type { FleetProjects, RemoteProjectRef } from './remoteProjects';

/** A project of another machine as the tree's menus and rows name it: its ref and its machine's label. */
export interface RemoteProjectInfo extends RemoteProjectRef { label: string }

/**
 * What this PC does with another machine's project (#160 follow-up, option A, docs/mockups/ledge-remote-projects.html, cards 2
 * and 3), by its key. Hiding, bringing in, keeping apart and taking over are this PC's own projects (setProjects), nothing is
 * sent to that machine; « Réunir » says so in a toast whose « Annuler » sends back the state from before.
 */
export interface RemoteProjectActions {
  of(key: string): RemoteProjectInfo | null;
  /** This PC's project on the same repository, to offer « Réunir » (null: none, or kept apart). */
  sameAs(key: string): string | null;
  hide(key: string): void;
  showAll(): void;
  takeOver(key: string): void;
  bringIn(key: string, target: string): void;
  keepBoth(key: string, target: string): void;
}

export function useRemoteProjectActions(o: {
  fleet: Pick<Fleet, 'projects' | 'setProjects'> | null | undefined; projects: FleetProjects; machines: readonly MachineState[];
  notify(text: string, action?: ToastAction): void;
  /** A project taken over: its new id on this PC, whose row the tree rings a moment (design-ux, qitem-20261221185830). */
  onTakenOver?(id: string): void;
}): RemoteProjectActions {
  const { t } = useI18n();
  const latest = useRef(o);
  latest.current = o;
  const tr = useRef(t);
  tr.current = t;
  return useMemo<RemoteProjectActions>(() => {
    const of = (key: string): RemoteProjectInfo | null => {
      const ref = latest.current.projects.remoteOf.get(key);
      if (!ref) return null;
      return { ...ref, label: latest.current.machines.find(m => m.id === ref.machine)?.label ?? ref.machine };
    };
    // This PC's projects, changed and sent; a daemon that cannot take them leaves the tree as it was.
    const change = (next: (pc: Projects) => Projects | null): Projects | null => {
      const pc = latest.current.fleet?.projects();
      if (!pc) return null;
      const after = next(pc);
      if (!after) return null;
      try { latest.current.fleet!.setProjects(after); } catch { return null; }
      return pc;
    };
    return {
      of,
      sameAs: key => { const r = of(key); return r ? sameRepository(latest.current.fleet?.projects() ?? null, r.machine, r.project) : null; },
      hide: key => { const r = of(key); if (r) change(pc => withRemoteHidden(pc, r.machine, r.id)); },
      showAll: () => { change(pc => withRemoteShown(pc)); },
      takeOver: key => {
        const r = of(key);
        if (!r) return;
        let id: string | null = null;
        const sent = change(pc => { const done = withRemoteTakenOver(pc, r.machine, r.label, r.project); id = done?.id ?? null; return done?.next ?? null; });
        if (sent && id) latest.current.onTakenOver?.(id);
      },
      keepBoth: (key, target) => { const r = of(key); if (r) change(pc => withKeptApart(pc, r.machine, r.id, target)); },
      bringIn: (key, target) => {
        const r = of(key);
        if (!r) return;
        const before = change(pc => withRemoteBroughtIn(pc, r.machine, r.project, target));
        if (!before) return;
        const into = before.projects.find(p => p.id === target)?.name ?? target;
        latest.current.notify(tr.current.side.remote.merged(r.project.name, r.label, into),
          { label: tr.current.manage.undo, run: () => { try { latest.current.fleet?.setProjects(before); } catch { /* the tree stays as it is */ } } });
      }
    };
  }, []);
}
