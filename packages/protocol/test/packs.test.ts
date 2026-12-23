import { describe, expect, it } from 'vitest';
import { packFiles, PackEntrySchema, PackManifestSchema, parseClientMessage, parseServerMessage } from '../src/index.js';

const manifest = { ledgePack: 1, name: 'Port', palette: { dark: { base: '#2a2c20', coral: '#e3ab45' } }, mascots: { claude: { rest: 'boat.png', working: 'sail.png', backdrop: 'sea.jpg' }, codex: { rest: 'boat.png' } }, icons: { codex: 'anchor.png' }, surfaces: { frame: 'wood.jpg' }, atelier: { floor: 'harbour.jpg', clouds: 'mist.webp', plaque: 'sign.png', note: 'paper.webp', ink: '#2b2416', message: 'gull.png', props: ['crate.png', 'boat.png'], walls: false } };

describe('packs', () => {
  it('reads a manifest where only the name is required, and drops keys it does not know', () => {
    expect(PackManifestSchema.parse(manifest)).toEqual(manifest);
    expect(PackManifestSchema.parse({ ledgePack: 1, name: ' Port ', script: 'x.js', mascots: { later: { rest: 'a.png' } } })).toEqual({ ledgePack: 1, name: 'Port', mascots: {} });
  });
  it('refuses an image outside the folder, on the web, or of a type that can carry code', () => {
    for (const rest of ['../a.png', 'a/b.png', 'a\\b.png', '/etc/a.png', 'https://x.test/a.png', 'a.svg', 'a.gif', '.png', 'a.png\n'])
      expect(PackManifestSchema.safeParse({ ...manifest, mascots: { claude: { rest } } }).success, rest).toBe(false);
  });
  it('refuses an icon that is not a plain image', () => {
    for (const claude of ['a.svg', '../a.png', '']) expect(PackManifestSchema.safeParse({ ...manifest, icons: { claude } }).success, claude).toBe(false);
  });
  it('refuses a colour that is not #rrggbb and a name with control characters', () => {
    expect(PackManifestSchema.safeParse({ ...manifest, palette: { dark: { base: 'red;}', coral: '#e3ab45' } } }).success).toBe(false);
    for (const name of ['', 'a\u0007b', 'a\u202eb', 'x'.repeat(41)]) expect(PackManifestSchema.safeParse({ ...manifest, name }).success).toBe(false);
  });
  it('refuses scenery outside the folder and too many props', () => {
    for (const atelier of [{ floor: '../map.jpg' }, { props: ['a.svg'] }, { props: Array(9).fill('a.png') }, { walls: 'no' }, { ink: 'red;}' }, { message: 'a.gif' }])
      expect(PackManifestSchema.safeParse({ ...manifest, atelier }).success, JSON.stringify(atelier)).toBe(false);
  });
  it('takes a family of mascots, and names all of its images', () => {
    const family = { ...manifest, icons: undefined, surfaces: undefined, atelier: undefined, mascots: { codex: [{ rest: 'a.png' }, { rest: 'b.png', working: 'c.png', backdrop: 'a.png' }] } };
    expect(packFiles(PackManifestSchema.parse(family))).toEqual(['a.png', 'b.png', 'c.png']);
    for (const codex of [[], Array(9).fill({ rest: 'a.png' }), [{ working: 'a.png' }], [{ rest: '../a.png' }]])
      expect(PackManifestSchema.safeParse({ ...manifest, mascots: { codex } }).success, JSON.stringify(codex)).toBe(false);
  });
  it('names each image once', () => {
    expect(packFiles(PackManifestSchema.parse(manifest))).toEqual(['boat.png', 'sail.png', 'sea.jpg', 'anchor.png', 'wood.jpg', 'harbour.jpg', 'mist.webp', 'sign.png', 'paper.webp', 'gull.png', 'crate.png']);
    expect(packFiles({ ledgePack: 1, name: 'x' })).toEqual([]);
  });
  it('carries the messages, and a reason from a later version reads as unreadable', () => {
    const ask = { type: 'packs.image', rid: 'r', pack: 'port', file: 'boat.png' };
    expect(parseClientMessage(ask)).toEqual(ask);
    expect(() => parseClientMessage({ ...ask, pack: '..' })).toThrow();
    const listed = { type: 'packs.listed', rid: 'r', dir: '/h/.ledge/packs', packs: [{ ok: true, id: 'port', manifest }, { ok: false, id: 'Bad', reason: 'bad_folder' }] };
    expect(parseServerMessage(listed)).toEqual(listed);
    expect(PackEntrySchema.parse({ ok: false, id: 'x', reason: 'from_the_future' })).toMatchObject({ reason: 'unreadable' });
  });
});
