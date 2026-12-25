import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PACK_REASONS, PACK_SLOTS, packFiles, PackEntrySchema, PackManifestSchema, unreadableColour, parseClientMessage, parseServerMessage } from '../src/index.js';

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
  it('checks the image of every place, so that none can be left unread', () => {
    for (const [group, slots] of Object.entries(PACK_SLOTS)) for (const slot of Object.keys(slots))
      expect(packFiles(PackManifestSchema.parse({ ledgePack: 1, name: 'x', [group]: { [slot]: 'a.png' } })), `${group}.${slot}`).toEqual(['a.png']);
  });
  it('has a guide that names every place and every refusal, and a model to copy that is readable', () => {
    const guide = readFileSync(new URL('../../../docs/guides/packs.md', import.meta.url), 'utf8');
    for (const [group, slots] of Object.entries(PACK_SLOTS)) for (const slot of Object.keys(slots)) expect(guide, `${group}.${slot}`).toMatch(new RegExp(`\\| .*\`(${group})?\\.${slot}\``));
    for (const reason of PACK_REASONS) expect(guide).toContain(`\`${reason}\``);
    const model = PackManifestSchema.parse(JSON.parse(readFileSync(new URL('../../../docs/guides/pack-modele/pack.json', import.meta.url), 'utf8')));
    expect(unreadableColour(model)).toBeUndefined();
  });
  it('finds a background the text could not be read on, in each theme', () => {
    const palette = (dark: string, light: string) => ({ palette: { dark: { base: dark, coral: '#e3ab45' }, light: { base: light, coral: '#e3ab45' } } });
    // Ledge's own backgrounds (skin.ts, PALETTES), then the palest of a dark pack.
    for (const [dark, light] of [['#221f1b', '#fbf7f1'], ['#262119', '#f7f0e1'], ['#1b211e', '#f1f5f0'], ['#161a26', '#eef1f9'], ['#2a2c20', '#f6f6f5']] as const) expect(unreadableColour(palette(dark, light)), `${dark} ${light}`).toBeUndefined();
    expect(unreadableColour(palette('#e8e8e8', '#ffffff'))).toBe('palette.dark.base');
    expect(unreadableColour(palette('#101010', '#808080'))).toBe('palette.light.base');
    expect(unreadableColour({})).toBeUndefined();
  });
  it('shows a pack from a newer daemon as newer, and keeps the others', () => {
    const packs = [{ ok: true, id: 'port', manifest }, { ok: true, id: 'later', manifest: { ...manifest, ledgePack: 2 } }, { ok: true, id: 'big', manifest: { ...manifest, mascots: { claude: Array(9).fill({ rest: 'a.png' }) } } }, null];
    expect(parseServerMessage({ type: 'packs.listed', rid: 'r', dir: '/d', packs })).toMatchObject({ packs: [packs[0], { ok: false, id: 'later', reason: 'newer' }, { ok: false, id: 'big', reason: 'newer' }, { ok: false, id: '', reason: 'newer' }] });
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
