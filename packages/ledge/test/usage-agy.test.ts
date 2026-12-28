import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAgyUsage, runAgyUsage } from '../src/daemon/usage/agy.js';
import { linuxOnly } from './platform.js';

const REAL_PRO = {
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.9853, reset_time: '2027-01-04T17:12:22Z' },
            { id: 'gemini-5h', window: '5h', remaining_fraction: 0.9512, reset_time: '2026-12-29T01:18:12Z' }
          ]
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            { id: '3p-weekly', window: 'weekly', remaining_fraction: 1 },
            { id: '3p-5h', window: '5h', remaining_fraction: 1 }
          ]
        }
      ]
    }
  }
};

describe('parseAgyUsage', () => {
  it('parses a real Pro/Ultra payload into deterministic window order (remaining -> consumed)', () => {
    expect(parseAgyUsage(REAL_PRO)).toEqual([
      { kind: 'five_hour', pct: 5, resetsAt: '2026-12-29T01:18:12.000Z' },
      { kind: 'seven_day', pct: 1, resetsAt: '2027-01-04T17:12:22.000Z' },
      { kind: 'pool', pool: 'third_party_5h', pct: 0, resetsAt: null },
      { kind: 'pool', pool: 'third_party_week', pct: 0, resetsAt: null }
    ]);
  });

  it('handles Free/Starter weekly-only payload', () => {
    const free = {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            { name: 'Gemini Models', buckets: [{ id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.42, reset_time: '2027-01-04T17:12:22Z' }] }
          ]
        }
      }
    };
    expect(parseAgyUsage(free)).toEqual([
      { kind: 'seven_day', pct: 58, resetsAt: '2027-01-04T17:12:22.000Z' }
    ]);
  });

  it('returns [] for PAYG (SUCCESS with empty groups or empty buckets)', () => {
    expect(parseAgyUsage({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [] } } })).toEqual([]);
    expect(parseAgyUsage({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ name: 'Gemini', buckets: [] }] } } })).toEqual([]);
  });

  it('returns null when raw buckets are present but fail validation (schema change safety)', () => {
    expect(parseAgyUsage({
      status: 'SUCCESS',
      command: { name: 'usage', data: { groups: [{ name: 'Gemini', buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: 'bad' }] }] } }
    })).toBeNull();
    expect(parseAgyUsage({
      status: 'SUCCESS',
      command: { name: 'usage', data: { groups: [{ name: 'Gemini', buckets: [{ id: 'gemini-daily', window: 'daily', remaining_fraction: 0.5 }] }] } }
    })).toBeNull();
  });

  it('normalizes bucket.window casing/whitespace and keeps the first valid bucket per slot on duplicates', () => {
    const body = {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                { id: 'gemini-5h-a', window: ' 5H ', remaining_fraction: 0.3, reset_time: '2026-12-29T01:18:12Z' },
                { id: 'gemini-5h-b', window: '5h', remaining_fraction: 0.9, reset_time: '2026-12-29T02:00:00Z' },
                { id: 'gemini-wk-a', window: ' Weekly ', remaining_fraction: 0.6 },
                { id: 'gemini-wk-b', window: 'weekly', remaining_fraction: 0.1 }
              ]
            },
            {
              name: 'Claude and GPT',
              buckets: [
                { id: '3p-5h-a', window: '5H', remaining_fraction: 0.25 },
                { id: '3p-5h-b', window: '5h', remaining_fraction: 0.75 },
                { id: '3p-wk-a', window: 'WEEKLY', remaining_fraction: 0.5 },
                { id: '3p-wk-b', window: 'weekly', remaining_fraction: 0.9 }
              ]
            }
          ]
        }
      }
    };
    expect(parseAgyUsage(body)).toEqual([
      { kind: 'five_hour', pct: 70, resetsAt: '2026-12-29T01:18:12.000Z' },
      { kind: 'seven_day', pct: 40, resetsAt: null },
      { kind: 'pool', pool: 'third_party_5h', pct: 75, resetsAt: null },
      { kind: 'pool', pool: 'third_party_week', pct: 50, resetsAt: null }
    ]);
  });

  it('clamps out-of-range remaining_fraction, handles 0%/100% and rounding, and nulls bad reset_time', () => {
    const body = {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                { id: 'gemini-5h', window: '5h', remaining_fraction: 0, reset_time: 'not-a-date' },
                { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1.5, reset_time: 12345 }
              ]
            },
            {
              name: 'Other Models',
              buckets: [
                { id: 'other-5h', window: '5h', remaining_fraction: -0.2 },
                { id: 'other-wk', window: 'weekly', remaining_fraction: 0.164, reset_time: '2027-01-04T17:12:22Z' }
              ]
            }
          ]
        }
      }
    };
    expect(parseAgyUsage(body)).toEqual([
      { kind: 'five_hour', pct: 100, resetsAt: null },
      { kind: 'seven_day', pct: 0, resetsAt: null },
      { kind: 'pool', pool: 'third_party_5h', pct: 100, resetsAt: null },
      { kind: 'pool', pool: 'third_party_week', pct: 84, resetsAt: '2027-01-04T17:12:22.000Z' }
    ]);
  });

  it('falls back to group name when bucket id does not have gemini-/3p- prefix', () => {
    const body = {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            { name: 'Gemini Flash/Pro', buckets: [{ id: 'bucket-a', window: '5h', remaining_fraction: 0.5 }] },
            { name: 'Claude and GPT', buckets: [{ id: 'bucket-b', window: '5h', remaining_fraction: 0.2 }] }
          ]
        }
      }
    };
    expect(parseAgyUsage(body)).toEqual([
      { kind: 'five_hour', pct: 50, resetsAt: null },
      { kind: 'pool', pool: 'third_party_5h', pct: 80, resetsAt: null }
    ]);
  });

  it('returns null when malformed or non-SUCCESS status', () => {
    expect(parseAgyUsage(null)).toBeNull();
    expect(parseAgyUsage('hello')).toBeNull();
    expect(parseAgyUsage([])).toBeNull();
    expect(parseAgyUsage({ status: 'ERROR', command: { name: 'usage', data: { groups: [] } } })).toBeNull();
    expect(parseAgyUsage({ status: 'SUCCESS', command: { name: 'models', data: { groups: [] } } })).toBeNull();
    expect(parseAgyUsage({ status: 'SUCCESS', command: { name: 'usage', data: {} } })).toBeNull();
    expect(parseAgyUsage({ status: 'SUCCESS' })).toBeNull();
  });
});

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function fakeAgyDir(scriptBody: string): string {
  const dir = makeTempDir('ledge-fake-agy-');
  const bin = join(dir, 'agy');
  writeFileSync(bin, `#!/bin/sh\n${scriptBody}\n`);
  chmodSync(bin, 0o755);
  return dir;
}

describe('runAgyUsage', () => {
  it('returns missing on ENOENT when agy is not in PATH', async () => {
    const r = await runAgyUsage({ PATH: makeTempDir('ledge-empty-path-') }, 5_000);
    expect(r).toEqual({ kind: 'missing' });
  });

  linuxOnly('shebang')('returns ok with parsed JSON across leading/trailing text, CR spinners, and indented {', async () => {
    const d1 = fakeAgyDir(`echo "Checking credentials..."\ncat <<'EOF'\n${JSON.stringify(REAL_PRO, null, 2)}\nEOF`);
    expect(await runAgyUsage({ PATH: `${d1}:/usr/bin:/bin` }, 5_000)).toEqual({ kind: 'ok', body: REAL_PRO });

    const indented = JSON.stringify(REAL_PRO, null, 2).split('\n').map(l => `  ${l}`).join('\n');
    const d2 = fakeAgyDir(`printf 'Loading...\\rFetching...\\r'\nprintf '%s\\n' '${indented}'\necho "Notice: new CLI version available"`);
    expect(await runAgyUsage({ PATH: `${d2}:/usr/bin:/bin` }, 5_000)).toEqual({ kind: 'ok', body: REAL_PRO });

    const d3 = fakeAgyDir(`printf '\\rSpinner / \\rSpinner - \\r%s\\r\\nDone!\\n' '${JSON.stringify(REAL_PRO)}'`);
    expect(await runAgyUsage({ PATH: `${d3}:/usr/bin:/bin` }, 5_000)).toEqual({ kind: 'ok', body: REAL_PRO });
  });

  linuxOnly('shebang')('detects auth failures from stderr, stdout, or exit-0 non-SUCCESS JSON payload', async () => {
    const d1 = fakeAgyDir(`echo "Error: Not logged in. Please run agy login." >&2\nexit 1`);
    expect(await runAgyUsage({ PATH: `${d1}:/usr/bin:/bin` }, 5_000)).toEqual({ kind: 'auth' });

    const d2 = fakeAgyDir(`echo '{"status":"ERROR","error":"HTTP 401 Unauthenticated"}'\nexit 0`);
    expect(await runAgyUsage({ PATH: `${d2}:/usr/bin:/bin` }, 5_000)).toEqual({ kind: 'auth' });

    const d3 = fakeAgyDir(`echo '{"error":"Authentication required. Please sign in again."}'\nexit 0`);
    expect(await runAgyUsage({ PATH: `${d3}:/usr/bin:/bin` }, 5_000)).toEqual({ kind: 'auth' });

    const d4 = fakeAgyDir(`echo "Expired credentials" >&2\necho '{"status":"ERROR"}'\nexit 0`);
    expect(await runAgyUsage({ PATH: `${d4}:/usr/bin:/bin` }, 5_000)).toEqual({ kind: 'auth' });
  });

  linuxOnly('shebang')('classifies timeout after benign "Checking credentials..." as timeout, never auth', async () => {
    const dSlow = fakeAgyDir(`echo "Checking credentials..." >&2\nsleep 2`);
    expect(await runAgyUsage({ PATH: `${dSlow}:/usr/bin:/bin` }, 100)).toEqual({ kind: 'error', reason: 'timeout' });
  });

  linuxOnly('shebang')('classifies maxBuffer overflow as output too large rather than timeout', async () => {
    const dBig = fakeAgyDir(`dd if=/dev/zero bs=1024 count=1100 2>/dev/null | tr '\\0' 'a'`);
    expect(await runAgyUsage({ PATH: `${dBig}:/usr/bin:/bin` }, 5_000)).toEqual({ kind: 'error', reason: 'output too large' });
  });

  linuxOnly('shebang')('returns safe classified reason on non-zero exit or invalid JSON and never leaks raw stderr', async () => {
    const secret = 'SUPER-SECRET-TOKEN-999';
    const dErr = fakeAgyDir(`echo "fatal: bearer ${secret} request 40123 checking credentials failed" >&2\nexit 1`);
    const rErr = await runAgyUsage({ PATH: `${dErr}:/usr/bin:/bin` }, 5_000);
    expect(rErr).toEqual({ kind: 'error', reason: 'exit 1' });
    if (rErr.kind === 'error') expect(rErr.reason).not.toContain(secret);

    const dBad = fakeAgyDir(`echo "not json at all ${secret}"`);
    const rBad = await runAgyUsage({ PATH: `${dBad}:/usr/bin:/bin` }, 5_000);
    expect(rBad).toEqual({ kind: 'error', reason: 'invalid json' });
    if (rBad.kind === 'error') expect(rBad.reason).not.toContain(secret);
  });
});
