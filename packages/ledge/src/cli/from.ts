import { ExternalNameSchema, externalId } from '@ledge/protocol';
import { CODEX_HOOK_VAR } from '../spawn.js';

/** A session's deadline: Codex kills a hook after 5 s, and the hook calls `ledge send`/`task`/`read` in-process. */
export const SESSION_MS = 4000;
/** A program's deadline: no hook limits it, and a message to a seat waits for OpenRig's answer (up to 30 s). */
export const EXTERNAL_MS = 30_000;

export const IN_SESSION = 'dans une session, tu écris en ton nom : retire --from';
export const BAD_NAME = '--from : un nom en minuscules, chiffres et tirets (32 caractères au plus)';

/** The arguments without `--from <nom>`, and the name when given (an empty string when the flag has no value). */
export function takeFrom(args: string[]): { args: string[]; from?: string } {
  const i = args.indexOf('--from');
  if (i < 0) return { args };
  return { args: [...args.slice(0, i), ...args.slice(i + 2)], from: args[i + 1] ?? '' };
}

/**
 * Who runs `ledge send`, `ledge task` or `ledge read` (`what`): the Ledge session of the environment, or a program outside
 * Ledge naming itself with `--from <nom>`. Inside a session `--from` is refused, so an agent never writes as a program by
 * mistake (not a boundary: the token is the only proof). The line and exit code when neither holds.
 */
export function senderOf(args: string[], env: NodeJS.ProcessEnv, what: string):
  { args: string[]; by: string; external?: string; ms: number } | { line: string; code: number } {
  const { args: rest, from } = takeFrom(args);
  const session = env[CODEX_HOOK_VAR] || env.LEDGE_SESSION;
  if (from !== undefined) {
    if (session) return { line: IN_SESSION, code: 1 };
    if (!ExternalNameSchema.safeParse(from).success) return { line: BAD_NAME, code: 1 };
    return { args: rest, by: externalId(from), external: from, ms: EXTERNAL_MS };
  }
  if (!session) return { line: `${what} ne marche que dans une session lancée par Ledge, ou avec --from <nom> depuis un programme`, code: 1 };
  return { args: rest, by: session, ms: SESSION_MS };
}
