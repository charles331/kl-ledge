import { useId, useState, type JSX, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { duplicateOpenRigSpec, useOpenRigSpecs } from '@ledge/fleet/openrigSpecs';
import type { RoleSummary, SpecEntry } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { tilde } from '../../../openrig/roles/model';
import { askRoleCopy, freeName, nameProblem } from './acting';
import { Mixed, Refused, useAlive, useSay, Window, type WindowProps } from './window';

/** The editor chosen in Settings, when it can open a folder of this machine. */
export interface SpecEditor { name: string; open(path: string): void }
export interface CopyProps extends WindowProps {
  client: DaemonClient; machine: string; editor: SpecEditor | null; /** OpenRig runs. */ up: boolean;
  /** The list has changed; `specId`: the spec to show in it. */ onChanged(specId?: string): void;
}

/** The folder of the owner's library that a file is in. */
const libraryFolder = (path: string): string[] => /[\\/]\.openrig[\\/]specs[\\/]([^\\/]+)[\\/]/.exec(path)?.slice(1) ?? [];
/** The team specs of the machine, the names and folders known to be taken there, and whether every spec is known. */
export function useTaken(client: DaemonClient, machine: string): { specs: readonly SpecEntry[]; names: string[]; whole: boolean } {
  const { list } = useOpenRigSpecs(client, machine);
  const all = list?.specs ?? [], specs = all.filter(s => s.group !== 'agent');
  return { specs, names: all.flatMap(s => [s.name, ...libraryFolder(s.path)]), whole: list?.library === 'ok' && !list.unread?.length };
}

export interface Copied { path: string; depends: readonly string[] }
/** A copy: asked, then either the window closes or it says what the copy still needs outside its folder. */
export function useSpecCopy({ client, machine, onChanged, onClose, notify }: CopyProps): {
  busy: boolean; failed: string | null; made: Copied | null; forget(): void; run(from: { spec: string } | { role: string }, name: string, then?: (path: string) => void): Promise<void>;
} {
  const c = useI18n().t.ide.openrigPage.specActions;
  const say = useSay(c.copy.errors), alive = useAlive();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [made, setMade] = useState<Copied | null>(null);
  const run = async (from: { spec: string } | { role: string }, name: string, then?: (path: string) => void) => {
    setBusy(true); setFailed(null);
    const r: { ok: boolean; specId?: string; path?: string; depends?: readonly string[]; error?: string } = 'role' in from ? await askRoleCopy(client, machine, from.role, name) : await duplicateOpenRigSpec(client, machine, from.spec, name);
    if (r.ok || r.error === 'uncertain') onChanged(r.ok ? r.specId : undefined);
    const path = r.path ?? `~/.openrig/specs/${name}`, depends = r.depends ?? [];
    if (r.ok && r.path) then?.(r.path);
    if (!alive.current) {
      notify(r.ok ? `${c.copy.done} ${tilde(path)}.${depends.length ? ` ${c.copy.depends} ${depends.map(tilde).join(', ')}.` : ''}` : say(r.error));
      return;
    }
    setBusy(false);
    if (!r.ok) setFailed(say(r.error)); else if (depends.length) setMade({ path, depends }); else onClose();
  };
  return { busy, failed, made, forget: () => setFailed(null), run };
}

/** What a copy still names outside its folder. */
export function CopyDone({ title, made, frame, editor }: { title: string; made: Copied; frame: WindowProps; editor: SpecEditor | null }): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.specActions.copy;
  return (
    <Window title={title} frame={frame} foot={<><Button variant="primary" onClick={frame.onClose}>{t.close}</Button>{editor && <Button onClick={() => { editor.open(made.path); frame.onClose(); }}>{t.ide.openIn.menu(editor.name)}</Button>}</>}>
      <p role="status">{c.done} <code>{tilde(made.path)}</code>.</p>
      <p>{c.depends}</p>
      <ul className="spd-paths">{made.depends.map(d => <li key={d}><code>{tilde(d)}</code></li>)}</ul>
      <p>{c.keep}</p>
    </Window>
  );
}

/** A copy's name, and where it goes or why it cannot have that name. Never said to be free: a removed spec leaves its folder, which no
 *  list shows, and the machine refuses it then. */
export function NameField({ value, names, onChange, focus = false }: { value: string; names: readonly string[]; onChange(v: string): void; focus?: boolean }): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.specActions, id = useId();
  const name = value.trim(), problem = name ? nameProblem(name, names) : null;
  const said: ReactNode = problem === 'name' ? t.ide.launchRig.problems.name : problem ? c[problem] : name ? <>{c.goesTo} <code>{`~/.openrig/specs/${name}`}</code>.</> : null;
  return (
    <div className="spd-f">
      <label htmlFor={id}>{c.name}</label>
      <input id={id} value={value} autoFocus={focus} spellCheck={false} aria-invalid={problem !== null} aria-describedby={`${id}-said`} onChange={e => onChange(e.target.value)} />
      <small id={`${id}-said`} className={problem ? 'bad' : undefined}>{said}</small>
    </div>
  );
}

/** « Dupliquer » (#164, `#spec-dupliquer`): a spec and its folder, copied into the owner's library under another name; or an agent's
 *  `role`. */
export function Duplicate(p: CopyProps & { entry: SpecEntry; role?: RoleSummary }): JSX.Element {
  const { client, machine, entry, role, editor, up } = p;
  const { t } = useI18n();
  const c = t.ide.openrigPage.specActions, k = c.copy;
  const { names } = useTaken(client, machine);
  const [typed, setTyped] = useState<string | null>(null);
  const copy = useSpecCopy(p);
  const value = typed ?? freeName(entry.name, names), name = value.trim();
  if (copy.made) return <CopyDone title={k.title(entry.name)} made={copy.made} frame={p} editor={editor} />;
  const off = copy.busy || !up || nameProblem(name, [...names, entry.name]) !== null;
  // The name stays as it was sent while the list that holds the copy comes.
  const run = (then?: (path: string) => void) => { if (off) return; setTyped(value); void copy.run(role ? { role: role.id } : { spec: entry.id }, name, then); };
  return (
    <Window title={k.title(entry.name)} frame={p} onGo={() => run()} foot={<>
      <Button variant="primary" disabled={off} onClick={() => run()}>{copy.busy ? k.going : k.go}</Button>
      {editor && <Button disabled={off} onClick={() => run(editor.open)}>{k.goOpen(editor.name)}</Button>}
      <Button onClick={p.onClose}>{copy.busy ? t.close : c.cancel}</Button>
    </>}>
      <fieldset className="spd-all" disabled={copy.busy}><NameField value={value} names={copy.busy ? [] : [...names, entry.name]} focus onChange={v => { setTyped(v); copy.forget(); }} /></fieldset>
      <p>{role ? k.whatRole : <Mixed parts={k.what(entry.path.slice(entry.path.lastIndexOf('/') + 1))} />}</p>
      {copy.failed !== null ? <Refused>{copy.failed}</Refused> : !up && <Refused>{c.needsOpenrig}</Refused>}
    </Window>
  );
}
