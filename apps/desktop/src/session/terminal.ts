import type { Session } from '@ledge/protocol';
import type { DaemonClient } from '@ledge/fleet';
import { focusTerminal, openTerminal } from '../tauri/bridge';

/** From feat/desktop (conversation/terminal.ts), as it was. « Ouvrir le terminal » (spec §9.1, island Surface `focusTab` / `openTab`): the session hears it is focused; a remote session
 *  opens a tab titled with its machine running the fleet's command; a local one is first looked for by title, then opened.
 *  False when nothing could be shown (and always for a frozen session, spec §14). `fresh`: the session has just started in Ledge's
 *  tmux (« Rattacher à Ledge »), so no tab holds it yet and one titled like it may be the old terminal: a new tab, never a lookup. */
export async function openSessionTerminal(client: DaemonClient, s: Session, o: { fresh?: boolean } = {}): Promise<boolean> {
  if (s.offline) return false;
  client.send({ type: 'session.focus', id: s.id });
  const command = client.fleet?.terminal(s.id) ?? null;
  const canOpen = !!command && !!s.tmuxSession;
  if (s.machineId && s.machineId !== 'local') return canOpen ? openTerminal(`${s.machineName ?? s.machineId} · ${s.title}`, command!) : false;
  if (!o.fresh && await focusTerminal(s.title)) return true;
  return canOpen ? openTerminal(s.title, command!) : false;
}
