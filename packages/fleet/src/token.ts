import { useSyncExternalStore } from 'react';

/** Who looked for a missing token and where: the user and distro `wsl.exe` opened, when the reader knows them. */
export interface TokenAbsence { user?: string; distro?: string }
/** What reading `~/.ledge/token` gave: the token, no file (`absent`), or no answer at all (WSL slow or failing). */
export type TokenRead = { kind: 'token'; token: string } | ({ kind: 'absent' } & TokenAbsence) | { kind: 'unavailable' };
/** A browser cannot set `Authorization` on a WebSocket: it offers the subprotocol `ledge.<token>` instead (the daemon's own constant lives in Node-only code). */
export const DAEMON_PROTOCOL_PREFIX = 'ledge.';

export interface TokenSource {
  /** Cached after the first success; `fresh` forces a new read. Never rejects (a thrown read is `unavailable`). */
  get(fresh: boolean): Promise<TokenRead>;
  /** True after the last read answered `absent`; false after `token` or `unavailable`. */
  missing(): boolean;
  /** The last `absent` answer's user and distro while `missing()`, else null; the same object until the next change. */
  absence(): TokenAbsence | null;
  onMissing(fn: (missing: boolean) => void): () => void;
}

const READ_TIMEOUT_MS = 10_000;

/** A user or distro name as the reader gave it: a short plain name, anything else dropped. */
const plainName = (v: unknown): string | undefined => typeof v === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(v) ? v : undefined;
const sameAbsence = (a: TokenAbsence | null, b: TokenAbsence | null) => a === b || (!!a && !!b && a.user === b.user && a.distro === b.distro);

/** Wraps the app's reader. Concurrent gets share the read in flight, so several connections cost one read. */
export function createTokenSource(read: () => Promise<TokenRead>): TokenSource {
  let cached: string | null = null, absence: TokenAbsence | null = null, inflight: Promise<TokenRead> | null = null;
  const fns = new Set<(missing: boolean) => void>();
  const setAbsence = (a: TokenAbsence | null) => { if (!sameAbsence(a, absence)) { absence = a; fns.forEach(f => f(a !== null)); } };
  const load = async (): Promise<TokenRead> => {
    let r: TokenRead, timer: ReturnType<typeof setTimeout> | undefined;
    const unavailable: TokenRead = { kind: 'unavailable' };
    try {
      // A hung read must not freeze every later get(): the shared in-flight promise gives up after READ_TIMEOUT_MS.
      const got = await Promise.race([read(), new Promise<TokenRead>(res => { timer = setTimeout(() => res(unavailable), READ_TIMEOUT_MS); })]);
      if (got?.kind === 'absent') {
        const user = plainName(got.user), distro = plainName(got.distro);
        r = { kind: 'absent', ...(user ? { user } : {}), ...(distro ? { distro } : {}) };
      } else r = got?.kind === 'token' && typeof got.token === 'string' ? got : unavailable;
    } catch { r = unavailable; } finally { clearTimeout(timer); }
    if (r.kind === 'token') cached = r.token;
    else if (r.kind === 'absent') cached = null; // the file is gone: the old token opens nothing any more
    setAbsence(r.kind === 'absent' ? { ...(r.user ? { user: r.user } : {}), ...(r.distro ? { distro: r.distro } : {}) } : null);
    return r;
  };
  return {
    get(fresh) {
      if (!fresh && cached !== null) return Promise.resolve({ kind: 'token', token: cached });
      inflight ??= load().finally(() => { inflight = null; });
      return inflight;
    },
    missing: () => absence !== null,
    absence: () => absence,
    onMissing(fn) { fns.add(fn); return () => { fns.delete(fn); }; }
  };
}

const noopSubscribe = () => () => {};
const falseSnapshot = () => false;
/** Whether the daemon token file is missing (the daemon never ran, or an old one); false without a source. */
export function useTokenMissing(source: TokenSource | undefined): boolean {
  return useSyncExternalStore(source?.onMissing ?? noopSubscribe, source?.missing ?? falseSnapshot, falseSnapshot);
}

const nullSnapshot = () => null;
/** Who looked for the missing token file and where, or null while it is not missing (and without a source). */
export function useTokenAbsence(source: TokenSource | undefined): TokenAbsence | null {
  return useSyncExternalStore(source?.onMissing ?? noopSubscribe, source?.absence ?? nullSnapshot, nullSnapshot);
}
