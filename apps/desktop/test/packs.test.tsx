import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { DaemonInfo, PackEntry } from '@ledge/protocol';
import { wornPack } from '@ledge/ui/pack';
import { resetPacksForTests } from '../src/packs/store';
import { boot, closeDaemons, TWO_PROJECTS, type MockDaemon } from './helpers';

const DAEMON = { version: '0.89.0', install: 'npm', systemd: true, packs: true } as DaemonInfo;
const OCEAN: PackEntry = { ok: true, id: 'ocean', manifest: { ledgePack: 1, name: 'Ocean', palette: { dark: { base: '#14222e', coral: '#4fc3d9' }, light: { base: '#eef6f9', coral: '#0f7f97' } }, mascots: { claude: { rest: 'fish.png' } }, atelier: { floor: 'sea.png' } } };
const SAND: PackEntry = { ok: true, id: 'sand', manifest: { ledgePack: 1, name: 'Sand', palette: { dark: { base: '#201a10', coral: '#e0b050' } } }, ignored: ['atelier.flor'] };
const root = document.documentElement;
let made: string[], revoked: string[];

beforeEach(() => {
  localStorage.clear(); resetPacksForTests(); made = []; revoked = [];
  URL.createObjectURL = vi.fn(() => { const u = `blob:http://localhost/${made.length}`; made.push(u); return u; });
  URL.revokeObjectURL = vi.fn(u => { revoked.push(u); });
});
afterEach(async () => { cleanup(); await closeDaemons(); resetPacksForTests(); vi.useRealTimers(); });

/** The app on a daemon with these packs, whose list a test may change; opened on Settings › Appearance unless told not to. */
async function withPacks(list: PackEntry[], { daemon = DAEMON, settings = true } = {}) {
  const env = await boot({ projects: TWO_PROJECTS });
  const packs = { list };
  answer(env.d, packs);
  env.d.extras.daemon = daemon;
  await env.d.dropClients();   // the client reconnects to a snapshot that offers packs
  if (settings) {
    await env.user.keyboard('{Control>},{/Control}');
    await env.user.click(within(await screen.findByRole('navigation', { name: 'Settings sections' })).getByRole('button', { name: /^Appearance/ }));
  }
  return { ...env, packs };
}
function answer(d: MockDaemon, packs: { list: PackEntry[] }): void {
  d.onMessage(m => {
    if (m.type === 'packs.list') d.reply({ type: 'packs.listed', rid: m.rid, dir: '/home/me/.ledge/packs', packs: packs.list });
    if (m.type === 'packs.image') d.reply({ type: 'packs.image.result', rid: m.rid, ...(m.file === 'gone.png' ? { reason: 'missing_image' as const } : { mime: 'image/png' as const, data: 'AAAA' }) });
  });
}
const group = () => screen.findByRole('radiogroup', { name: 'Pack' }, { timeout: 10_000 });

it('a daemon that does not know packs shows no pack to choose, and is not asked', async () => {
  const { d } = await withPacks([OCEAN], { daemon: { ...DAEMON, packs: undefined } });
  await screen.findByRole('radiogroup', { name: 'Theme' });
  expect(screen.queryByRole('radiogroup', { name: 'Pack' })).toBeNull();
  expect(d.received.some(m => m.type.startsWith('packs.'))).toBe(false);
}, 20_000);

it('a pack chosen dresses Ledge at once and is kept; Ledge’s own look comes back', async () => {
  const { user } = await withPacks([OCEAN, SAND]);
  const ocean = await within(await group()).findByRole('radio', { name: /^Ocean/ });
  await user.click(ocean);
  await waitFor(() => expect(root).toHaveAttribute('data-pack-floor'));
  expect(ocean).toBeChecked();
  expect(wornPack()).toMatchObject({ id: 'ocean', name: 'Ocean' });
  expect(wornPack()!.atelier!.floor).toMatch(/^blob:/);
  expect(localStorage.getItem('desktop.pack')).toBe('ocean');
  await user.click(within(await group()).getByRole('radio', { name: /^Ledge/ }));
  expect(root).not.toHaveAttribute('data-pack');
  expect(localStorage.getItem('desktop.pack')).toBeNull();
}, 20_000);

it('the pack kept is worn at the start, without opening Settings', async () => {
  localStorage.setItem('desktop.pack', 'ocean'); resetPacksForTests();
  await withPacks([OCEAN], { settings: false });
  await waitFor(() => expect(wornPack()?.id).toBe('ocean'), { timeout: 10_000 });
}, 20_000);

it('an image that does not come is left out, the rest of the pack is worn', async () => {
  const { user } = await withPacks([{ ...OCEAN, manifest: { ...OCEAN.manifest, atelier: { floor: 'gone.png' } } } as PackEntry]);
  await user.click(await within(await group()).findByRole('radio', { name: /^Ocean/ }));
  await waitFor(() => expect(root).toHaveAttribute('data-pack'));
  expect(root).not.toHaveAttribute('data-pack-floor');
  expect(root).toHaveAttribute('data-pack-mascots');
}, 20_000);

it('says why a folder cannot be worn, which fields it ignores, and that there is none', async () => {
  const { user, packs } = await withPacks([SAND, { ok: false, id: 'tiger', reason: 'image_too_large', where: 'tiger.png' }]);
  await group();
  expect(await screen.findByText('tiger')).toBeVisible();
  expect(screen.getByText('tiger').closest('p')).toHaveTextContent('the image tiger.png is too large: 2 MB at most.');
  expect(screen.getByText(/atelier\.flor/)).toBeVisible();
  packs.list = [];
  await user.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(screen.queryByText('tiger')).toBeNull());
  expect(within(await group()).getAllByRole('radio')).toHaveLength(1);
}, 20_000);

it('refreshed: new images are read, a pack broken since keeps the look on screen, one that is gone gives Ledge’s back', async () => {
  const { user, packs } = await withPacks([OCEAN]);
  await user.click(await within(await group()).findByRole('radio', { name: /^Ocean/ }));
  await waitFor(() => expect(wornPack()?.id).toBe('ocean'));
  const before = wornPack()!.atelier!.floor!;
  const refresh = screen.getByRole('button', { name: 'Refresh' });
  await user.click(refresh);
  await waitFor(() => expect(wornPack()!.atelier!.floor).not.toBe(before));
  const now = wornPack();
  packs.list = [{ ok: false, id: 'ocean', reason: 'bad_manifest', where: 'pack.json' }];
  await user.click(refresh);
  expect(await screen.findByText('ocean')).toBeVisible();
  expect(wornPack()).toBe(now);
  packs.list = [];
  await user.click(refresh);
  await waitFor(() => expect(wornPack()).toBeNull());
  expect(localStorage.getItem('desktop.pack')).toBe('ocean');
}, 20_000);

it('opens the packs’ folder, and says so when Windows does not answer', async () => {
  const opened: string[] = [];
  const w = window as unknown as { __ledgeOpenFolder?: (p: string) => string | null };
  w.__ledgeOpenFolder = p => { opened.push(p); return opened.length > 1 ? 'spawn' : null; };
  const { user } = await withPacks([OCEAN]);
  await within(await group()).findByRole('radio', { name: /^Ocean/ });
  const button = screen.getByRole('button', { name: /folder/i });
  await user.click(button);
  expect(opened).toEqual(['/home/me/.ledge/packs']);
  await user.click(button);
  expect(await screen.findByText(/The folder couldn’t open/)).toBeVisible();
  delete w.__ledgeOpenFolder;
}, 20_000);
