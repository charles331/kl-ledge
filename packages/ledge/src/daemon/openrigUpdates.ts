import { homedir } from 'node:os';
import { join } from 'node:path';
import type { OpenRigUpdateAsk, OpenRigUpdateState, OpenRigUpdateView } from '@ledge/protocol';
import { log } from '../log.js';
import { findRig, type OpenRig } from './openrig.js';
import { createOpenRigBackups, type OpenRigBackups } from './openrigBackups.js';
import { createOpenRigPackage } from './openrigPackage.js';
import { createOpenRigUpdater, type OpenRigUpdater, type OpenRigUpdaterDeps } from './openrigUpdate.js';

/** OpenRig's update as the fronts ask for it (#164): the package, the backups and the updater put together, and the answer to each ask. */

type Answer = Omit<OpenRigUpdateState, 'type' | 'requestId' | 'machineId'>;
export interface OpenRigUpdates {
  /** Never rejects: a failure is `error: 'failed'`, its detail (which may name a path) in Ledge's log only. */
  answer(ask: OpenRigUpdateAsk): Promise<Answer>;
  recover(): Promise<void>;
  running(): boolean;
  onChange(l: (v: OpenRigUpdateView) => void): () => void;
  close(): void;
}
/** Makes them for a server, from what it alone has. */
export type OpenRigUpdatesFor = (o: { openrig: OpenRig; env(): Promise<NodeJS.ProcessEnv>; platform: NodeJS.Platform; /** Ledge is updating itself. */ ledgeUpdating(): boolean }) => OpenRigUpdates | undefined;

export function openRigUpdatesOf(updater: OpenRigUpdater, backups: Pick<OpenRigBackups, 'folder'>): OpenRigUpdates {
  let last: OpenRigUpdateView | undefined, told = 0;
  updater.onChange(v => { last = v; told++; });
  /** The view `read` gives, never older than the last change told: a front takes what comes last for the newest. */
  const newest = async (read: () => Promise<OpenRigUpdateView>): Promise<OpenRigUpdateView> => {
    const before = told, view = await read();
    return told === before ? view : last!;
  };
  const view = () => newest(() => updater.view());
  /** What was done is told even when the view cannot be read. */
  const withView = async (result: string): Promise<Answer> => {
    try { return { result, view: await view() }; } catch (e) { log(`openrig: update view not read: ${(e as Error).message}`); return { result }; }
  };
  async function answer(ask: OpenRigUpdateAsk): Promise<Answer> {
    switch (ask.kind) {
      case 'read': return { view: await view() };
      case 'check': return { view: await newest(() => updater.check()) };
      case 'notify': await updater.setNotify(ask.on); return withView('saved');
      case 'start': return withView(await updater.start({ to: ask.to, start: { kind: 'daemon.start', restore: ask.restore, ...(ask.noKernel !== undefined ? { noKernel: ask.noKernel } : {}) } }));
      case 'retryStart': return withView(await updater.retryStart());
      case 'comeBack': return withView(await updater.comeBack());
      case 'backup': { const made = await updater.backup(); return withView(made === 'busy' ? 'busy' : made.ok ? 'made' : made.reason); }
      case 'removeBackup': return withView(await updater.removeBackup(ask.id));
      case 'folder': { const folder = await backups.folder(ask.id); return folder === null ? { result: 'not_found' } : { folder }; }
    }
  }
  return {
    answer: ask => answer(ask).catch((e: unknown) => { log(`openrig: update ${ask.kind} failed: ${e instanceof Error ? e.message : String(e)}`); return { error: 'failed' }; }),
    recover: () => updater.recover(), running: () => updater.running(), onChange: l => updater.onChange(l),
    close: () => updater.close()
  };
}

/** The daemon's own; none on native Windows, where OpenRig does not run: nothing is offered, asked of npm or written. `over`: for tests. */
export function createOpenRigUpdates({ openrig, env, platform, ledgeUpdating }: Parameters<OpenRigUpdatesFor>[0], over: Partial<OpenRigUpdaterDeps> = {}): OpenRigUpdates | undefined {
  const { exclusive } = openrig;
  if (!exclusive || platform === 'win32') return undefined;
  const openrigHome = over.openrigHome ?? process.env.OPENRIG_HOME ?? join(homedir(), '.openrig');
  let backups!: OpenRigBackups;
  const updater = createOpenRigUpdater({
    openrig: { exclusive }, package: createOpenRigPackage({ env, findRig: e => findRig(e), platform }), ledgeUpdating,
    backups: keep => (backups = createOpenRigBackups({ openrigHome, keep })), ...over, openrigHome
  });
  return openRigUpdatesOf(updater, { folder: id => backups.folder(id) });
}
