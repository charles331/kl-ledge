import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { readOpenRigSpec, useOpenRigSpecs, validateOpenRigSpec } from '@ledge/fleet/openrigSpecs';
import { RigNameSchema } from '@ledge/protocol';
import type { OpenRigLaunched, RigLaunch, SpecCheck, SpecDetail, SpecEntry } from '@ledge/protocol';
import { cwdOf, planOf, type Checked } from './model';

/** How often the spec on show is read again, one ask at a time. */
export const SPEC_POLL_MS = 2000;
/** A check whose answer never comes ends by itself: longer than the daemon gives `rig`. */
const PLAN_WAIT_MS = 180_000;

const keyOf = (machine: string, id: string): string => `${machine}\u0000${id}`;

/** The machine's list, asked again when the screen comes back, when OpenRig starts or stops (its library needs it), and every
 *  `SPEC_POLL_MS` while a project has not answered. */
export function useSpecList(client: DaemonClient, machine: string | null, onScreen: boolean, running: boolean | null): ReturnType<typeof useOpenRigSpecs> {
  const read = useOpenRigSpecs(client, machine);
  const { list, error, reload } = read;
  const before = useRef({ machine, onScreen, running });
  useEffect(() => {
    const was = before.current;
    before.current = { machine, onScreen, running: running ?? (was.machine === machine ? was.running : null) };
    if (was.machine !== machine) return;
    if ((onScreen && !was.onScreen) || (running !== null && was.running !== null && running !== was.running)) reload();
  }, [machine, onScreen, running, reload]);
  const waiting = onScreen && !!list?.unread?.length;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(reload, SPEC_POLL_MS);
    return () => clearTimeout(timer);
  }, [waiting, list, error, reload]);
  return read;
}

export interface SpecReading {
  detail: SpecDetail | null;
  /** The last read's: `unknown_spec` (the list no longer has it), `failed`, `timeout`, `offline`; the detail read before stays. */ error?: string;
  /** What `rig spec validate` said of the file as it is now; undefined while it says nothing. */ valid?: SpecCheck;
  /** Why the last validation of that file gave no verdict (a code). */ unchecked?: string;
}

/** One spec, read again while `asking` and at once for another `again`, and validated when it is opened and each time its file changes. An answer is kept under the
 *  machine, the spec and the file date it was asked for, so that a late one never speaks for another. */
export function useSpecReading(client: DaemonClient, machine: string, entry: SpecEntry | null, asking: boolean, running: boolean, again?: number): SpecReading {
  const id = entry?.id ?? null, key = id === null ? null : keyOf(machine, id);
  const [read, setRead] = useState<{ key: string; detail: SpecDetail | null; error?: string } | null>(null);
  useEffect(() => {
    if (id === null || key === null || !asking) return;
    let wanted = true, out = false;
    const ask = async () => {
      if (out) return;
      out = true;
      const r = await readOpenRigSpec(client, machine, id);
      out = false;
      if (!wanted) return;
      setRead(was => {
        const former = was?.key === key ? was : null;
        const now = { key, detail: r.detail ?? former?.detail ?? null, ...(r.detail ? {} : { error: r.error ?? 'failed' }) };
        // The same answer again redraws nothing.
        return former && JSON.stringify(former) === JSON.stringify(now) ? former : now;
      });
    };
    void ask();
    const timer = setInterval(() => void ask(), SPEC_POLL_MS);
    return () => { wanted = false; clearInterval(timer); };
  }, [client, machine, id, key, asking, again]);
  const mine = read && read.key === key ? read : null;

  const about = mine?.detail?.entry;
  const file = about && !about.unreadable && about.group !== 'agent' ? `${key}\u0000${about.mtime ?? ''}` : null;
  const [valid, setValid] = useState<{ file: string; check?: SpecCheck; error?: string } | null>(null);
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (file === null || id === null || !asking) return;
    // Asked again once OpenRig has started: it may answer now.
    const ask = `${file}\u0000${running}`;
    if (asked.current === ask) return;
    asked.current = ask;
    void validateOpenRigSpec(client, machine, id).then(r => {
      if (asked.current !== ask) return;
      // Without a verdict it is asked again the next time this runs: the machine is back, the screen too, the file has changed.
      if (!r.check) asked.current = null;
      setValid(v => (r.check ? { file, check: r.check } : { file, ...(v?.file === file && v.check ? { check: v.check } : {}), error: r.error ?? 'failed' }));
    });
  }, [client, machine, id, file, asking, running]);
  useEffect(() => () => { asked.current = null; }, [key]);

  return { detail: mine?.detail ?? null, ...(mine?.error ? { error: mine.error } : {}), ...(valid?.check && valid.file === file ? { valid: valid.check } : {}), ...(valid?.error && valid.file === file ? { unchecked: valid.error } : {}) };
}

export interface PlanControl { /** The check under way is this spec's. */ running: boolean; done: Checked | null; run(): void }

/** `rig up <file> --plan` for one spec, on a click. Its answer is kept under the machine and the spec it was asked for, with the date
 *  the file had: it is there again when one comes back to that spec, and nowhere else. */
export function usePlan(client: DaemonClient, machine: string, detail: SpecDetail | null): PlanControl {
  const [state, setState] = useState<ReadonlyMap<string, { running: boolean; done: Checked | null }>>(new Map());
  const key = detail ? keyOf(machine, detail.entry.id) : null;
  const mine = key === null ? undefined : state.get(key);
  const waits = useRef(new Set<() => void>());
  useEffect(() => { const all = waits.current; return () => { all.forEach(stop => stop()); all.clear(); }; }, []);
  const run = useCallback(() => {
    if (!detail || key === null) return;
    const { name, id, mtime } = detail.entry, at = Date.now();
    const put = (running: boolean, done?: Checked) => setState(s => new Map(s).set(key, { running, done: done ?? s.get(key)?.done ?? null }));
    const end = (r: Pick<OpenRigLaunched, 'ok' | 'error' | 'output' | 'check'>) => put(false, { plan: planOf(r as OpenRigLaunched), at, ...(mtime !== undefined ? { mtime } : {}) });
    if (!RigNameSchema.safeParse(name).success) { end({ ok: false, error: 'bad_name' }); return; }
    put(true);
    const stop = askPlan(client, machine, { spec: name, name, cwd: cwdOf(detail), plan: true, specId: id, ...(mtime !== undefined ? { mtime } : {}) }, r => { waits.current.delete(stop); end(r); });
    waits.current.add(stop);
  }, [client, machine, detail, key]);
  return useMemo(() => ({ running: mine?.running ?? false, done: mine?.done ?? null, run }), [mine, run]);
}

let next = 0;
/** Sends a check and gives its end once, also when the connection drops or nothing comes; what is returned stops waiting for it.
 *  Whichever comes first, nothing keeps listening. */
function askPlan(client: DaemonClient, machine: string, launch: RigLaunch, end: (r: Pick<OpenRigLaunched, 'ok' | 'error' | 'output' | 'check'>) => void): () => void {
  const requestId = `openrig-spec-plan-${++next}`;
  const stop = () => { clearTimeout(timer); off(); offStatus(); };
  const done = (r: Parameters<typeof end>[0]) => { stop(); end(r); };
  const timer = setTimeout(() => done({ ok: false, error: 'timeout' }), PLAN_WAIT_MS);
  const off = client.onMessage(m => { if (m.type === 'openrig.launched' && m.requestId === requestId) done(m); });
  const offStatus = client.onStatus(s => { if (s !== 'open') done({ ok: false, error: 'offline' }); });
  if (client.status() === 'open') client.send({ type: 'openrig.launch', requestId, launch, machineId: machine });
  else queueMicrotask(() => done({ ok: false, error: 'offline' }));
  return stop;
}
