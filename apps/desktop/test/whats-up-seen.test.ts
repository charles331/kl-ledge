import { beforeEach, describe, expect, it } from 'vitest';
import type { WhatsUpRelease } from '../src/whats-up/manifest';
import { installedWhatsUp, markWhatsUpSeen, takeWhatsUp } from '../src/whats-up/seen';
import { takeWhatsNew } from '../src/update/notes';

const rel = (version: string, ...ids: string[]): WhatsUpRelease => ({ version, items: ids.map(id => ({ id, title: id, text: id, video: `/whats-up/${version}/${id}.mp4` })) });
const EMBEDDED = [rel('0.80.0', 'rig-launch', 'openrig-gate'), rel('0.79.0', 'thread-cowork'), rel('0.78.0', 'old')];
const versions = (s: ReturnType<typeof takeWhatsUp>) => s?.releases.map(r => r.version);

beforeEach(() => localStorage.clear());

describe('when « What’s up ? » shows at start-up', () => {
  it('a first install shows nothing and notes the version as seen', () => {
    expect(takeWhatsUp('0.80.0', EMBEDDED)).toBeNull();
    expect(localStorage.getItem('desktop.whatsup.seen')).toBe('0.80.0');
  });

  it('an update shows the installed release, and keeps showing it until closed with the box checked (D2)', () => {
    localStorage.setItem('desktop.update.seen', '0.79.0');
    const first = takeWhatsUp('0.80.0', EMBEDDED);
    expect(first).toMatchObject({ app: '0.80.0', from: '0.79.0' });
    expect(versions(first)).toEqual(['0.80.0']);
    // The notes panel's take runs after and notes 0.80.0 as seen: the page still knows where the update came from.
    takeWhatsNew('0.80.0');
    expect(takeWhatsUp('0.80.0', EMBEDDED)).toMatchObject({ from: '0.79.0' });
    markWhatsUpSeen('0.80.0');
    expect(takeWhatsUp('0.80.0', EMBEDDED)).toBeNull();
  });

  it('after skipped versions, every embedded release since, newest first (D4)', () => {
    localStorage.setItem('desktop.update.seen', '0.77.2');
    expect(versions(takeWhatsUp('0.80.0', EMBEDDED))).toEqual(['0.80.0', '0.79.0', '0.78.0']);
    localStorage.clear();
    localStorage.setItem('desktop.update.from', '0.78.2');
    expect(versions(takeWhatsUp('0.80.0', EMBEDDED))).toEqual(['0.80.0', '0.79.0']);
  });

  it('a version without a folder (a fix) shows nothing, and is seen', () => {
    localStorage.setItem('desktop.update.seen', '0.80.0');
    expect(takeWhatsUp('0.80.1', EMBEDDED)).toBeNull();
    expect(localStorage.getItem('desktop.whatsup.seen')).toBe('0.80.1');
  });

  it('nothing embedded, or no version known, shows nothing', () => {
    localStorage.setItem('desktop.update.seen', '0.79.0');
    expect(takeWhatsUp('0.80.0', [])).toBeNull();
    expect(takeWhatsUp(null, EMBEDDED)).toBeNull();
  });
});

describe('« Revoir What’s up ? »', () => {
  it('is the installed version’s release, with where the update came from', () => {
    localStorage.setItem('desktop.update.seen', '0.78.0');
    takeWhatsUp('0.80.0', EMBEDDED);
    expect(installedWhatsUp('0.80.0', EMBEDDED)).toMatchObject({ app: '0.80.0', from: '0.78.0' });
    expect(versions(installedWhatsUp('0.80.0', EMBEDDED))).toEqual(['0.80.0']);
  });

  it('is unavailable when the installed version has no clip', () => {
    expect(installedWhatsUp('0.80.1', EMBEDDED)).toBeNull();
    expect(installedWhatsUp(null, EMBEDDED)).toBeNull();
    expect(installedWhatsUp('0.80.0', EMBEDDED)).toMatchObject({ from: null });
  });
});
