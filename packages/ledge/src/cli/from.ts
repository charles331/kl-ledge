import { ExternalNameSchema, HELD_TEXT, PEER_TEXT, externalId, isPeerCode, KEY_REUSED, KEY_REUSED_TEXT, NOT_SAVED, NOT_SAVED_TEXT, notSavedWhy, retryKeyOf } from '@ledge/protocol';
import { defaultLang, loadSettings } from '../tui/settings.js';
import { CODEX_HOOK_VAR } from '../spawn.js';

/** A session's deadline: Codex kills a hook after 5 s, and the hook calls `ledge send`/`task`/`read` in-process. */
export const SESSION_MS = 4000;
/** A program's deadline: no hook limits it, and a message to a seat waits for OpenRig's answer (up to 30 s). */
export const EXTERNAL_MS = 30_000;

export const IN_SESSION = 'dans une session, tu écris en ton nom : retire --from';
export const BAD_NAME = '--from : un nom en minuscules, chiffres et tirets (32 caractères au plus)';
export const ID_WITHOUT_FROM = '--id va avec --from : seul un programme hors Ledge en a besoin';
export const BAD_ID = '--id : lettres, chiffres et . _ : - (64 caractères au plus)';
/** A program's retry key: the same `--from` and `--id` are the same message or give, delivered or made once. */
const RETRY_ID = /^[A-Za-z0-9._:-]{1,64}$/;

/** A refusal's line: a retry key sent again with another recipient or text, or a keyed send not saved to disk, says so
 *  in the user's language (the TUI's setting, else the locale, as `ledge routine`); any other gives the daemon's reason. */
export function refusalLine(r: { reason?: string; code?: string; args?: Record<string, string> }, by: string, rid: string, env: NodeJS.ProcessEnv = process.env): string {
  const lang = () => loadSettings().lang ?? defaultLang(env);
  if (r.code === KEY_REUSED) return KEY_REUSED_TEXT[lang()](retryKeyOf(by, rid));
  if (r.code === NOT_SAVED) return NOT_SAVED_TEXT[lang()](notSavedWhy(r.reason ?? '') ?? r.reason ?? '?');
  // Another machine's refusals (cross-machine sessions): written here, in the reader's language, from their code and values.
  if (isPeerCode(r.code) && r.args) { const l = lang(); const text = PEER_TEXT[r.code][l](r.args); return l === 'en' ? `refused: ${text}` : `refusé : ${text}`; }
  return `refusé : ${r.reason ?? 'raison inconnue'}`;
}

/** A message kept for another machine (`held`): where it waits, in the reader's language. */
export function heldLine(r: { reason?: string; code?: string; args?: Record<string, string> }, env: NodeJS.ProcessEnv = process.env): string {
  const lang = loadSettings().lang ?? defaultLang(env);
  const why = r.code === 'held_down' ? 'down' : r.code === 'held_late' ? 'late' : undefined;
  const text = why && r.args?.machine ? HELD_TEXT[why][lang](r.args.machine) : r.reason ?? '';
  return lang === 'en' ? `held: ${text}` : `en attente : ${text}`;
}

/** The arguments without `<flag> <value>`, and the value when given (an empty string when the flag has no value). */
export function takeOption(args: string[], flag: string): { args: string[]; value?: string } {
  const i = args.indexOf(flag);
  if (i < 0) return { args };
  return { args: [...args.slice(0, i), ...args.slice(i + 2)], value: args[i + 1] ?? '' };
}
export function takeFrom(args: string[]): { args: string[]; from?: string } {
  const { args: rest, value } = takeOption(args, '--from');
  return value === undefined ? { args: rest } : { args: rest, from: value };
}
/** The arguments without `--from` and `--id` and their values: what the command's own usage reads. */
export const bareArgs = (args: string[]): string[] => takeOption(takeFrom(args).args, '--id').args;

/**
 * Who runs `ledge send`, `ledge task` or `ledge read` (`what`): the Ledge session of the environment, or a program outside
 * Ledge naming itself with `--from <nom>`. Inside a session `--from` is refused, so an agent never writes as a program by
 * mistake (not a boundary: the token is the only proof). The line and exit code when neither holds.
 */
export function senderOf(args: string[], env: NodeJS.ProcessEnv, what: string):
  { args: string[]; by: string; external?: string; rid?: string; ms: number } | { line: string; code: number } {
  const { args: afterFrom, from } = takeFrom(args);
  const { args: rest, value: id } = takeOption(afterFrom, '--id');
  const session = env[CODEX_HOOK_VAR] || env.LEDGE_SESSION;
  if (from !== undefined) {
    if (session) return { line: IN_SESSION, code: 1 };
    if (!ExternalNameSchema.safeParse(from).success) return { line: BAD_NAME, code: 1 };
    if (id !== undefined && !RETRY_ID.test(id)) return { line: BAD_ID, code: 1 };
    // Scoped by the program's name: two programs may use the same key.
    return { args: rest, by: externalId(from), external: from, ms: EXTERNAL_MS, ...(id !== undefined ? { rid: `${externalId(from)}:${id}` } : {}) };
  }
  if (id !== undefined) return { line: ID_WITHOUT_FROM, code: 1 };
  if (!session) return { line: `${what} ne marche que dans une session lancée par Ledge, ou avec --from <nom> depuis un programme`, code: 1 };
  return { args: rest, by: session, ms: SESSION_MS };
}
