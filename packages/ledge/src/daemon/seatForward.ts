import { createHash } from 'node:crypto';
import type { RigRun } from './openrig.js';

/**
 * Messages and tasks for OpenRig seats (external senders spec §5.5): a message to a seat Ledge cannot type into goes
 * through `rig send`, and every task to a seat becomes an OpenRig queue row, followed with `rig queue show` (fire and
 * forget: nothing comes back to its giver when the seat closes it). `rig` runs with an argument list, never a shell.
 */
/** A give's row: made (or the same give's row, already there), or not, with why; `reused`: OpenRig holds that row id for
 *  another seat or another body, so this give is another send under the same key, and nothing was made. */
export type SeatTaskOutcome = { ok: true; qitem: string } | { ok: false; reason: string; code?: string; reused?: true };

export interface SeatForwarder {
  message(seat: string, sender: string, text: string): Promise<{ ok: true; retained?: true } | { ok: false; reason: string }>;
  /** `id`: the row's id, stable for one give (`rig queue create --id`), so a retry finds the same row instead of making another. */
  task(seat: string, sender: { name: string; source: string }, title: string, text: string | undefined, id: string): Promise<SeatTaskOutcome>;
}

/** How long one `rig` call may take, as Ledge's other `rig queue create` (openrigGoals.ts). */
export const FORWARD_MS = 30_000;

/** A declared source for OpenRig: lowercase, any other character a dash, never the user's own `ledge`. */
export function sourceSlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '') || 'ledge-session';
  return slug === 'ledge' ? 'ledge-session' : slug;
}

/** The OpenRig row id of one give: the same giver and rid always make the same id. */
export const rowId = (by: string, rid: string): string => `qitem-ledge-task-${createHash('sha1').update(`${by}\n${rid}`).digest('hex').slice(0, 24)}`;

/** `rig queue create` prints this note on stderr before any answer, success or not: it is never the reason. */
const REQUEST_NOTE = /^Queue create request ID:/;
const firstLine = (t: string): string => t.split(/\r?\n/).map(l => l.trim()).find(l => l && !REQUEST_NOTE.test(l)) ?? '';
/** OpenRig's own refusal, when `--json` printed it on stdout (`{"error": "qitem_id_reuse", "message": "…"}`). */
function jsonError(stdout: string): string | undefined {
  try {
    const e = JSON.parse(stdout.slice(stdout.indexOf('{'))) as { error?: unknown; message?: unknown };
    return typeof e.message === 'string' && e.message ? e.message : typeof e.error === 'string' && e.error ? e.error : undefined;
  } catch { return undefined; }
}
/** Why `rig` failed, in the refusal's words. */
function failure(r: { code: number | null; stdout: string; stderr: string }): string {
  if (r.code === null) return "OpenRig n'est pas joignable (rig introuvable)";
  const out = `${r.stderr}\n${r.stdout}`;
  if (/ECONNREFUSED|daemon (is )?not running/i.test(out)) return "OpenRig n'est pas joignable (son daemon ne répond pas)";
  return `OpenRig a refusé : ${jsonError(r.stdout) || firstLine(r.stderr) || firstLine(r.stdout) || `rig a fini en erreur (${r.code})`}`;
}

export function createSeatForwarder(run: RigRun): SeatForwarder {
  return {
    async message(seat, sender, text) {
      const r = await run(['send', seat, `${sender} via Ledge : ${text}`], FORWARD_MS);
      // OpenRig keeps a message it could not type yet: accepted, it is OpenRig's to deliver.
      if (/Retained, not delivered/i.test(`${r.stdout}\n${r.stderr}`) && r.code !== null) return { ok: true, retained: true };
      return r.code === 0 ? { ok: true } : { ok: false, reason: failure(r) };
    },
    async task(seat, sender, title, text, id) {
      const body = `${title}\n\n${text ?? ''}`.trim() + `\n\n(confiée via Ledge par ${sender.name})`;
      const r = await run(['queue', 'create', '--source', `${sourceSlug(sender.source)}@external`, '--destination', seat, '--id', id, '--summary', title, '--body', body, '--json'], FORWARD_MS);
      // OpenRig answers an earlier try of the same give (same seat, source and body) with its row, as a success. It refuses
      // the id for another seat (`qitem_id_reuse`), and keeps the row unchanged for another body (`qitem_body_not_saved`).
      const reused = { ok: false as const, reason: `OpenRig garde la ligne ${id} pour un autre envoi`, reused: true as const };
      if (r.code !== 0 && /qitem_id_reuse/.test(`${r.stdout}\n${r.stderr}`)) return reused;
      if (r.code !== 0) return { ok: false, reason: failure(r) };
      let row: { qitemId?: unknown; createWarning?: { code?: unknown } } = {};
      try { row = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))) as typeof row; } catch { /* not JSON */ }
      if (row.createWarning?.code === 'qitem_body_not_saved' || /qitem_body_not_saved|already exists with a different body/.test(r.stderr)) return reused;
      return { ok: true, qitem: typeof row.qitemId === 'string' && row.qitemId ? row.qitemId : id };
    }
  };
}

/** The environment `rig` runs in for a forward: Ledge's, never a seat's (its env would win over `--source`), and no proxy
 *  (the corporate proxy answers for 127.0.0.1). */
export function forwardEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const e = { ...base };
  for (const k of Object.keys(e)) if (k.startsWith('OPENRIG_SESSION') || /^(http|https)_proxy$/i.test(k)) delete e[k];
  return e;
}
