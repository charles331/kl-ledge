import { askedKind, pendingKey, readAtLast, type DecidedBy, type HumanAsk, type Pending, type PushPayload, type Session, type Task } from '@ledge/protocol';

const TAG_MAX = 32;
const TITLE_MAX = 80;
const BODY_MAX = 120;
const NAME_MAX = 100;
/** Codex's stock request text says nothing: the notification shows the command instead. */
const GENERIC_REASONS = new Set(['Allow the requested shell command?']);

/** The push service validates the topic as url-base64: anything else would make every send fail. */
export const safeTag = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, TAG_MAX);

/** At most `n` UTF-16 units (the schema counts those), cut between characters, never inside a surrogate pair. */
export function cut(s: string, n: number): string {
  if (s.length <= n) return s;
  let out = '';
  for (const ch of s) {
    if (out.length + ch.length > n - 1) break;
    out += ch;
  }
  return `${out}…`;
}

function requestBody(s: Session): string {
  const p = s.pending!;
  const text = p.text.trim();
  if (GENERIC_REASONS.has(text) && p.body?.trim()) return p.body.trim();
  return text;
}

/**
 * What the phone should be told about this change of a session, or nothing: a new request or question. A turn that ended
 * is no longer a push of its own. Pure.
 */
export function pushFor(before: Session | undefined, after: Session, all: readonly Session[]): PushPayload | null {
  const badge = Math.min(999, all.filter(s => s.pending).length);
  const tag = safeTag(after.id);
  const p = after.pending;
  // Two unread requests may announce the same words: their alerts tell them apart.
  const same = (was: Pending, now: Pending) => (pendingKey(was) === pendingKey(now) && was.terminal?.alert === now.terminal?.alert) || readAtLast(was, now);
  if (p && (!before?.pending || !same(before.pending, p))) {
    const url = `/#/request/${encodeURIComponent(after.id)}/${encodeURIComponent(pendingKey(p))}`;
    // Ledge speaks for every session: the title is Ledge's, the body names the session.
    if (p.terminal) {
      // An older phone shows this body: what the agent said, or its name alone.
      const asks = askedKind(p) === 'question' ? 'question' : 'permission', said = p.text.trim();
      return { v: 1, kind: asks === 'question' ? 'question' : 'request', title: 'Ledge', name: cut(after.name, NAME_MAX), terminal: asks, body: cut(said ? `${after.name} · ${said}` : after.name, BODY_MAX), url, badge, tag };
    }
    if (p.kind === 'question') return { v: 1, kind: 'question', title: 'Ledge', name: cut(after.name, NAME_MAX), body: cut(`${after.name} · ${p.text.trim()}`, BODY_MAX), url, badge, tag };
    return { v: 1, kind: 'request', title: 'Ledge', name: cut(after.name, NAME_MAX), body: cut(`${after.name} · ${requestBody(after)}`, BODY_MAX), url, badge, tag };
  }
  return null;
}

/**
 * A request or question that left without another one in its place: the push that replaces its notification on the
 * devices that got it. `by` names who answered, when the daemon knows (a decision it typed); else the body says nothing.
 */
export function resolvedFor(before: Session | undefined, after: Session, all: readonly Session[], by?: DecidedBy | null): PushPayload | null {
  if (!before?.pending || after.pending) return null;
  const badge = Math.min(999, all.filter(s => s.pending).length);
  const body = !by ? '' : by.kind === 'pc' ? 'sur le PC' : cut(`sur ${by.name}`, BODY_MAX);
  // The agent does not say whether an unread request was answered.
  const unread = before.pending.terminal?.why === 'unread' ? before.pending.terminal.asks : undefined;
  return { v: 1, kind: 'resolved', ...(unread ? { terminal: unread } : {}), title: cut(`${after.name} · ${unread ? 'n’attend plus' : 'traitée'}`, TITLE_MAX), name: cut(after.name, NAME_MAX), body, url: `/#/thread/${encodeURIComponent(after.id)}`, badge, tag: safeTag(after.id) };
}

/** A decision a session just put to the user (`ledge task give ledge …`): it opens that session's thread, whose foot answers it
 *  (#40 D2, docs/mockups/ledge-remove-chat-d1-d3-d6.html, card 8). */
export function decisionPayload(t: Task, badge: number): PushPayload {
  return {
    v: 1, kind: 'decision', title: cut(`${t.giverName} attend votre décision`, TITLE_MAX), name: cut(t.giverName, NAME_MAX), body: cut(t.title.trim(), BODY_MAX),
    url: `/#/thread/${encodeURIComponent(t.giver)}`, badge: Math.max(0, Math.min(999, badge)), tag: safeTag(t.id)
  };
}

/**
 * An urgent or critical question of a rig, pushed at once: titled « Ledge », the body
 * names the seat, and it opens the ask itself, « Retour » leading to the Rigs tab's requests (#40 D1, card 8). A question with options
 * asks; one without is still a request to read.
 */
export function rigAskPayload(a: HumanAsk, badge: number): PushPayload {
  const kind = a.questions.some(q => q.answer === null) ? 'question' : 'request';
  return {
    v: 1, kind, title: 'Ledge', name: cut(a.from.seat, NAME_MAX), body: cut(`${a.from.seat} · ${a.summary.trim()}`, BODY_MAX),
    url: `/#/ask/${encodeURIComponent(a.id)}`, badge: Math.max(0, Math.min(999, badge)), tag: safeTag(`ask-${a.id}`)
  };
}
