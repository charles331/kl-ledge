// Antigravity CLI's account limits (docs/superpowers/specs/2026-12-28-agy-usage-design.md), read from `agy usage --json`.
// Ledge never reads, refreshes or writes Antigravity's credentials: it invokes the official CLI read-only with the user's
// login environment, as `models.ts` does for `agy models`.
import { execFile } from 'node:child_process';
import type { UsageWindow } from '@ledge/protocol';

/** `agy usage --json` takes ~3 s nominally; 20 s leaves room for cold starts and slow networks. */
export const AGY_TIMEOUT_MS = 20_000;

export type AgyUsageResult =
  | { kind: 'ok'; body: unknown }
  | { kind: 'missing' }
  | { kind: 'auth' }
  | { kind: 'error'; reason: string };

export type AgyUsageRunner = (env: NodeJS.ProcessEnv, timeoutMs: number) => Promise<AgyUsageResult>;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined);

const AUTH_RE = /not logged in|unauthenticated|authentication required|please sign in|sign in again|agy login|(?:no|invalid|missing|expired)\s+credentials|(?:http|status|code)\s*:?\s*401\b/i;

function isAuthText(text: string): boolean {
  return AUTH_RE.test(text);
}

/** Finds the matching `}` for an opening `{` at `start`, respecting JSON string literals and escapes. */
function findMatchingCloseBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
    } else if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Extracts the JSON object from `agy usage --json` stdout, tolerating leading/trailing text, CR spinners, and indented `{`. */
function parseJsonOutput(stdout: string): unknown | undefined {
  const trimmed = stdout.trim();
  if (!trimmed) return undefined;
  try { return JSON.parse(trimmed); } catch { /* fall through to scan for JSON object */ }

  const parseCandidates = (candidates: number[]): unknown | undefined => {
    let result: unknown = undefined;
    let skipUntil = -1;
    for (const start of candidates) {
      if (start < skipUntil) continue;
      const end = findMatchingCloseBrace(trimmed, start);
      if (end === -1) {
        if (start === 0) return undefined;
        continue;
      }
      try {
        result = JSON.parse(trimmed.slice(start, end + 1));
        skipUntil = end + 1;
      } catch { /* keep trying later candidates */ }
    }
    return result;
  };

  // Candidate `{` starts at string start or after `\n`/`\r` (with optional indentation or ANSI escapes).
  const starts: number[] = [];
  const lineStartRe = /(?:^|[\r\n])(?:[ \t]|\x1b\[[0-9;]*[A-Za-z])*(\{)/g;
  for (let m = lineStartRe.exec(trimmed); m !== null; m = lineStartRe.exec(trimmed)) {
    starts.push(m.index + m[0].length - 1);
  }
  const fromLineStarts = parseCandidates(starts);
  if (fromLineStarts !== undefined) return fromLineStarts;

  // Fallback for inline spinner/progress text before `{` on the same line.
  if (!trimmed.startsWith('{')) {
    const inlineStarts: number[] = [];
    for (let i = trimmed.indexOf('{'); i !== -1; i = trimmed.indexOf('{', i + 1)) inlineStarts.push(i);
    return parseCandidates(inlineStarts);
  }
  return undefined;
}

/** Runs `agy usage --json` in the given environment and classifies the outcome without leaking secrets. */
export function runAgyUsage(env: NodeJS.ProcessEnv, timeoutMs: number = AGY_TIMEOUT_MS): Promise<AgyUsageResult> {
  const childEnv: NodeJS.ProcessEnv = { ...env, NO_COLOR: '1', CLICOLOR: '0' };
  return new Promise(resolve => {
    execFile('agy', ['usage', '--json'], { env: childEnv, timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const errno = err as NodeJS.ErrnoException | null;
      const code = errno?.code;
      if (code === 'ENOENT') {
        resolve({ kind: 'missing' });
        return;
      }
      if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        resolve({ kind: 'error', reason: 'output too large' });
        return;
      }
      const killed = (err as { killed?: boolean } | null)?.killed === true;
      if (err && (killed || code === 'ETIMEDOUT')) {
        resolve({ kind: 'error', reason: 'timeout' });
        return;
      }

      const out = String(stdout ?? '');
      const errOut = String(stderr ?? '');
      const parsed = parseJsonOutput(out);
      const parsedObj = obj(parsed);

      if (err) {
        if (isAuthText(errOut) || isAuthText(out)) {
          resolve({ kind: 'auth' });
          return;
        }
        const reason =
          typeof code === 'number'
            ? `exit ${code}`
            : typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code)
              ? `spawn error (${code})`
              : 'spawn error';
        resolve({ kind: 'error', reason });
        return;
      }

      if (parsed !== undefined) {
        const isNonSuccess = parsedObj !== undefined && (
          (parsedObj.status !== undefined && parsedObj.status !== 'SUCCESS') ||
          (parsedObj.status === undefined && parsedObj.error !== undefined)
        );
        if (isNonSuccess && (isAuthText(errOut) || isAuthText(JSON.stringify(parsedObj)))) {
          resolve({ kind: 'auth' });
          return;
        }
        resolve({ kind: 'ok', body: parsed });
        return;
      }

      if (isAuthText(errOut) || isAuthText(out)) {
        resolve({ kind: 'auth' });
        return;
      }
      resolve({ kind: 'error', reason: 'invalid json' });
    });
  });
}

const isoOf = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/**
 * Converts `agy usage --json`'s body into `UsageWindow[]` in deterministic order:
 * `five_hour`, `seven_day` (Gemini), then `third_party_5h`, `third_party_week` (Claude and GPT).
 * Returns `[]` on a `SUCCESS` response with empty groups or empty buckets (PAYG / no fixed quota),
 * or `null` when malformed, not `SUCCESS`, or when raw buckets were present but none parsed.
 */
export function parseAgyUsage(body: unknown): UsageWindow[] | null {
  const root = obj(body);
  if (!root || root.status !== 'SUCCESS') return null;
  const cmd = obj(root.command);
  if (!cmd || (cmd.name !== undefined && cmd.name !== 'usage')) return null;
  const data = obj(cmd.data);
  if (!data || !Array.isArray(data.groups)) return null;

  let sawRawBucket = false;
  let fiveHour: UsageWindow | undefined;
  let sevenDay: UsageWindow | undefined;
  let thirdParty5h: UsageWindow | undefined;
  let thirdPartyWeek: UsageWindow | undefined;

  for (const rawGroup of data.groups) {
    const group = obj(rawGroup);
    if (!group || !Array.isArray(group.buckets)) continue;
    if (group.buckets.length > 0) sawRawBucket = true;
    const groupName = typeof group.name === 'string' ? group.name : '';
    for (const rawBucket of group.buckets) {
      const bucket = obj(rawBucket);
      if (!bucket) continue;
      const rem = bucket.remaining_fraction;
      if (typeof rem !== 'number' || !Number.isFinite(rem)) continue;
      const pct = Math.max(0, Math.min(100, Math.round((1 - rem) * 100)));
      const resetsAt = isoOf(bucket.reset_time);
      const id = typeof bucket.id === 'string' ? bucket.id.toLowerCase() : '';
      const isGemini = id.startsWith('gemini-') ? true : id.startsWith('3p-') ? false : /gemini/i.test(groupName);
      const win = typeof bucket.window === 'string' ? bucket.window.trim().toLowerCase() : '';
      if (win === '5h') {
        if (isGemini) {
          if (!fiveHour) fiveHour = { kind: 'five_hour', pct, resetsAt };
        } else {
          if (!thirdParty5h) thirdParty5h = { kind: 'pool', pool: 'third_party_5h', pct, resetsAt };
        }
      } else if (win === 'weekly') {
        if (isGemini) {
          if (!sevenDay) sevenDay = { kind: 'seven_day', pct, resetsAt };
        } else {
          if (!thirdPartyWeek) thirdPartyWeek = { kind: 'pool', pool: 'third_party_week', pct, resetsAt };
        }
      }
    }
  }

  const out = [fiveHour, sevenDay, thirdParty5h, thirdPartyWeek].filter((w): w is UsageWindow => w !== undefined);
  if (sawRawBucket && out.length === 0) return null;
  return out;
}
