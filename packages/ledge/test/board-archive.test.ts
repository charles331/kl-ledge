import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isWindows } from './platform.js';
import { ARCHIVE_AFTER_MS, DEFAULT_ARCHIVE_AFTER_MS } from '@ledge/protocol';
import { isArchiveAfter, readArchiveAfter, writeArchiveAfter } from '../src/daemon/boardArchive.js';

// The machine's « Livré » delay, kept by the daemon (docs/mockups/ledge-openrig-board-archive.md).
describe('the « Livré » delay on disk', () => {
  const file = () => join(mkdtempSync(join(tmpdir(), 'ledge-archive-')), 'openrig', 'board-archive.json');

  it('the four delays offered, 1 day by default', () => {
    expect(ARCHIVE_AFTER_MS).toEqual([12 * 3_600_000, 24 * 3_600_000, 72 * 3_600_000, 7 * 24 * 3_600_000]);
    expect(DEFAULT_ARCHIVE_AFTER_MS).toBe(24 * 3_600_000);
    for (const ms of ARCHIVE_AFTER_MS) expect(isArchiveAfter(ms)).toBe(true);
    for (const ms of [0, 60_000, 86_400_001, '86400000', null]) expect(isArchiveAfter(ms)).toBe(false);
  });

  it('written then read back; the file is the owner\'s only', async () => {
    const f = file();
    await writeArchiveAfter(f, 604_800_000);
    expect(readArchiveAfter(f)).toBe(604_800_000);
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ archiveAfterMs: 604_800_000 });
    if (!isWindows) expect(statSync(f).mode & 0o777).toBe(0o600);
  });

  it('no file, a file not JSON, or a value not offered: 1 day', async () => {
    const f = file();
    expect(readArchiveAfter(f)).toBe(DEFAULT_ARCHIVE_AFTER_MS);
    await writeArchiveAfter(f, 43_200_000);
    writeFileSync(f, '{not json');
    expect(readArchiveAfter(f)).toBe(DEFAULT_ARCHIVE_AFTER_MS);
    writeFileSync(f, JSON.stringify({ archiveAfterMs: 1234 }));
    expect(readArchiveAfter(f)).toBe(DEFAULT_ARCHIVE_AFTER_MS);
  });
});
