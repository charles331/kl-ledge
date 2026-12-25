import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PACK_IMAGE_MAX } from '@ledge/protocol';
import { listPacks, packImage } from '../src/daemon/packs.js';
import { connect } from '../src/client.js';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import type { Tmux } from '../src/tmux.js';

const u32 = (n: number) => Buffer.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
const png = (w = 10, h = 10, pad = 0) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), u32(13), Buffer.from('IHDR'), u32(w), u32(h), Buffer.from([8, 6, 0, 0, 0]), Buffer.alloc(pad, 7)]);
let home: string; let dir: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'ledge-packs-')); dir = join(home, 'packs'); });

const MANIFEST = { ledgePack: 1, name: 'Port', mascots: { claude: { rest: 'boat.png' } } };
/** A pack's folder: its manifest (as is when a string) and its files. */
function pack(id: string, manifest: unknown = MANIFEST, files: Record<string, Buffer> = { 'boat.png': png() }): string {
  const folder = join(dir, id);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'pack.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  for (const [name, data] of Object.entries(files)) writeFileSync(join(folder, name), data);
  return folder;
}
const only = async () => { const packs = await listPacks(dir); expect(packs).toHaveLength(1); return packs[0]!; };

describe('listPacks', () => {
  it('answers nothing without the folder, and skips loose files and hidden folders', async () => {
    expect(await listPacks(dir)).toEqual([]);
    pack('port'); pack('.git'); writeFileSync(join(dir, 'notes.txt'), 'x');
    expect(await only()).toEqual({ ok: true, id: 'port', manifest: MANIFEST });
  });
  it('a pack that cannot be worn says why and does not hide the others', async () => {
    pack('a-good'); pack('Bad Name'); mkdirSync(join(dir, 'c-empty'));
    pack('d-json', '{'); pack('e-field', { ...MANIFEST, palette: { dark: { base: 'red', coral: '#e3ab45' } } }); pack('f-newer', { ledgePack: 2 }); pack('l-pale', { ...MANIFEST, palette: { dark: { base: '#e8e8e8', coral: '#e3ab45' } } });
    pack('g-missing', MANIFEST, {}); pack('h-text', MANIFEST, { 'boat.png': Buffer.from('<svg onload="x"/>') });
    pack('i-gif', MANIFEST, { 'boat.png': Buffer.from('GIF89a\x0a\x00\x0a\x00', 'latin1') });
    pack('j-wide', MANIFEST, { 'boat.png': png(5000, 10) }); pack('k-large', MANIFEST, { 'boat.png': png(10, 10, PACK_IMAGE_MAX) });
    const got = Object.fromEntries((await listPacks(dir)).map(p => [p.id, p.ok ? 'ok' : [p.reason, p.where]]));
    expect(got).toEqual({
      'a-good': 'ok', 'Bad Name': ['bad_folder', undefined], 'c-empty': ['no_manifest', 'pack.json'],
      'd-json': ['bad_manifest', undefined], 'e-field': ['bad_manifest', 'palette.dark.base'], 'f-newer': ['newer', undefined],
      'g-missing': ['missing_image', 'boat.png'], 'h-text': ['not_image', 'boat.png'], 'i-gif': ['not_image', 'boat.png'],
      'j-wide': ['image_too_wide', 'boat.png'], 'k-large': ['image_too_large', 'boat.png'],
      'l-pale': ['hard_to_read', 'palette.dark.base']
    });
  });
  it('tells the fields it does not know, and still wears the pack', async () => {
    pack('port', { ...MANIFEST, mascotes: {}, atelier: { flor: 'boat.png', walls: false }, mascots: { claude: [{ rest: 'boat.png', wroking: 'boat.png' }] } });
    const got = await only();
    expect(got.ok && got.ignored?.sort()).toEqual(['atelier.flor', 'mascotes', 'mascots.claude.0.wroking']);
  });
  it('refuses a pack whose images weigh too much together', async () => {
    const heavy = png(10, 10, PACK_IMAGE_MAX - 100);
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(n => `${n}.png`);
    pack('heavy', { ...MANIFEST, mascots: { claude: { rest: names[0], working: names[1] }, codex: { rest: names[2], working: names[3] }, agy: { rest: names[4], working: names[5] }, omp: { rest: names[6] } } }, Object.fromEntries(names.map(n => [n, heavy])));
    expect(await only()).toMatchObject({ ok: false, reason: 'pack_too_large' });
  });
  it('reads a manifest saved by Windows Notepad (byte order mark)', async () => {
    pack('port', `\uFEFF${JSON.stringify(MANIFEST)}`);
    expect((await only()).ok).toBe(true);
  });
  it.skipIf(process.platform === 'win32')('follows a linked pack, but not an image linked out of it nor a named pipe', async () => {
    const elsewhere = join(home, 'elsewhere'); mkdirSync(elsewhere); mkdirSync(dir);
    writeFileSync(join(elsewhere, 'pack.json'), JSON.stringify(MANIFEST)); writeFileSync(join(elsewhere, 'boat.png'), png());
    symlinkSync(elsewhere, join(dir, 'linked'));
    symlinkSync(join(elsewhere, 'boat.png'), join(pack('out', MANIFEST, {}), 'boat.png'));
    execFileSync('mkfifo', [join(pack('pipe', MANIFEST, {}), 'boat.png')]);
    expect((await listPacks(dir)).map(p => [p.id, p.ok ? 'ok' : p.reason])).toEqual([['linked', 'ok'], ['out', 'missing_image'], ['pipe', 'missing_image']]);
  });
});

describe('packImage', () => {
  it('gives an image the manifest names, typed by its bytes, and no other', async () => {
    pack('port', MANIFEST, { 'boat.png': png(), 'secret.png': png() });
    expect(await packImage(dir, 'port', 'boat.png')).toEqual({ mime: 'image/png', data: png().toString('base64') });
    expect(await packImage(dir, 'port', 'secret.png')).toEqual({ reason: 'missing_image' });
    expect(await packImage(dir, 'none', 'boat.png')).toEqual({ reason: 'no_manifest' });
    expect(await packImage(dir, '..', 'boat.png')).toEqual({ reason: 'bad_folder' });
  });
});

describe('through the daemon', () => {
  const tmux = { async hasSession() { return false; }, async listSessions() { return []; }, async capture() { return ''; }, async setOption() {}, attachArgs: (n: string) => ['attach', n] } as unknown as Tmux;
  let srv: Awaited<ReturnType<typeof startServer>>;
  beforeEach(async () => { process.env.LEDGE_HOME = home; srv = await startServer({ store: new Store(), tmux, port: 0, agentEnv: async () => ({ ...process.env }) }); });
  afterEach(async () => { await srv.close(); });
  it('lists the packs of ~/.ledge/packs, sees a new one when asked again, and gives the largest image in one message', async () => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'packs.list', rid: 'a' });
    expect(await c.next('packs.listed')).toEqual({ type: 'packs.listed', rid: 'a', dir, packs: [] });
    // Made on the first ask: « Open the packs folder » has somewhere to lead.
    expect(existsSync(dir)).toBe(true);
    const largest = png(10, 10, PACK_IMAGE_MAX - png().length);
    pack('port', MANIFEST, { 'boat.png': largest });
    c.send({ type: 'packs.list', rid: 'b' });
    expect((await c.next('packs.listed')).packs).toEqual([{ ok: true, id: 'port', manifest: MANIFEST }]);
    c.send({ type: 'packs.image', rid: 'c', pack: 'port', file: 'boat.png' });
    expect(await c.next('packs.image.result')).toEqual({ type: 'packs.image.result', rid: 'c', mime: 'image/png', data: largest.toString('base64') });
    c.send({ type: 'packs.image', rid: 'd', pack: 'port', file: 'none.png' });
    expect(await c.next('packs.image.result')).toEqual({ type: 'packs.image.result', rid: 'd', reason: 'missing_image' });
    await c.close();
  });
});
