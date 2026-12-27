// The notifications' words, written by the phone in its own language (Q29, QUESTIONS.md « Q29 et M5 §9 », design-ux 06057f63):
// the PC sends what happened (`kind`) and who it is about (`name`), the phone writes the title, in « tu ». Kept apart from
// copy.ts: the pinned service worker imports it, and must stay small.
import type { PushPayload } from '@ledge/protocol';

export type NotifyLang = 'fr' | 'en';

type Titles = Record<PushPayload['kind'], (name: string) => string>;

export const NOTIFY: Record<NotifyLang, { title: Titles; terminal: Record<'permission' | 'question', string>; ended: (name: string) => string; fallbackTitle: string; fallbackBody: string }> = {
  fr: {
    title: {
      request: () => 'Ledge',
      question: () => 'Ledge',
      finished: (name) => `${name} a terminé`,
      resolved: (name) => `${name} · traitée`,
      decision: (name) => `${name} attend ta décision`,
      point: () => 'Ledge'
    },
    terminal: { permission: 'attend ton accord dans le terminal', question: 'te pose une question dans le terminal' },
    ended: (name) => `${name} · n’attend plus`,
    fallbackTitle: 'Ledge',
    fallbackBody: 'Une demande attend'
  },
  en: {
    title: {
      request: () => 'Ledge',
      question: () => 'Ledge',
      finished: (name) => `${name} has finished`,
      resolved: (name) => `${name} · handled`,
      decision: (name) => `${name} needs your decision`,
      point: () => 'Ledge'
    },
    terminal: { permission: 'needs your approval in the terminal', question: 'asks you a question in the terminal' },
    ended: (name) => `${name} · no longer waiting`,
    fallbackTitle: 'Ledge',
    fallbackBody: 'A request is waiting'
  }
};

/** A language the worker was told, or French when it was told none it knows. */
export const notifyLang = (v: unknown): NotifyLang => (v === 'en' ? 'en' : 'fr');

/**
 * A push's title and body in `lang`: the phone's title from `kind` and `name`; without `name` (an older PC), the PC's title as
 * is. The body stays the PC's. Ledge speaks for the sessions (docs/mockups/ledge-operator.html,
 * board 7): a request, a question and a point are titled « Ledge », and a session is named once, at the head of the body.
 */
export function notifyText(p: Pick<PushPayload, 'kind' | 'name' | 'title' | 'body' | 'terminal'>, lang: NotifyLang): { title: string; body: string } {
  const t = NOTIFY[lang];
  if (p.kind === 'point') return { title: t.title.point(''), body: p.body };
  // One the PC never read whole, now over: nothing says it was handled.
  if (p.kind === 'resolved' && p.name && p.terminal) return { title: t.ended(p.name), body: p.body };
  const title = p.name ? t.title[p.kind](p.name) : p.title;
  // Only the terminal answers it (docs/mockups/ledge-agy-waiting.html): said in the phone's words, never the agent's own.
  if (p.name && (p.terminal === 'permission' || p.terminal === 'question')) return { title, body: `${p.name} · ${t.terminal[p.terminal]}` };
  const named = (p.kind === 'request' || p.kind === 'question') && p.name && !p.body.startsWith(`${p.name} · `) ? `${p.name} · ${p.body}` : p.body;
  return { title, body: named };
}
