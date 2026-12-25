import { useEffect, useState, useSyncExternalStore } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { packFiles, type PackEntry, type PackManifest, type ServerMessage } from '@ledge/protocol';
import { setPack, wornPack, type Pack } from '@ledge/ui/pack';

/** The packs of the local daemon's `~/.ledge/packs` (Settings › Appearance), and the one Ledge wears. The choice is this window's
 *  (`desktop.pack`): it is worn again at each start, once the daemon has given the pack's images. */

const KEY = 'desktop.pack';
/** An answer that has not come by then will not. */
export const PACKS_TIMEOUT_MS = 10_000;
/** Images asked for at once: each is a frame of up to 2.7 MB on the socket the rest of Ledge uses. */
const AT_ONCE = 4;

type Listed = Extract<ServerMessage, { type: 'packs.listed' }>;
type Answer = Listed | Extract<ServerMessage, { type: 'packs.image.result' }>;
export type WearableEntry = Extract<PackEntry, { ok: true }>;
export interface PacksState {
  /** The local daemon answers for packs. */ offered: boolean;
  /** The list has come. */ read: boolean;
  /** Where a pack is put. */ dir: string;
  entries: readonly PackEntry[];
  /** The pack chosen, by its folder's name; null for Ledge's own look. */ chosen: string | null;
  /** Goes up when the folders are read again on request: their images may have changed under the same names. */ round: number;
}

const loadChoice = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };
const keepChoice = (id: string | null): void => { try { if (id === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, id); } catch { /* storage unavailable: the choice lasts as long as the window */ } };

const nothing = (): PacksState => ({ offered: false, read: false, dir: '', entries: [], chosen: loadChoice(), round: 0 });
let state = nothing();
const listeners = new Set<() => void>();
const set = (next: Partial<PacksState>): void => { state = { ...state, ...next }; listeners.forEach(l => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const usePacks = (): PacksState => useSyncExternalStore(subscribe, () => state, () => state);

let link: DaemonClient | null = null;
let sequence = 0;
const waiting = new Map<string, (m: Answer | null) => void>();
/** Asks the local daemon; null when it is away or does not answer. */
function ask(message: { type: 'packs.list' } | { type: 'packs.image'; pack: string; file: string }): Promise<Answer | null> {
  const client = link;
  if (!client || client.status() !== 'open') return Promise.resolve(null);
  const rid = `packs-${Date.now()}-${++sequence}`;
  return new Promise(done => {
    const timer = setTimeout(() => { waiting.delete(rid); done(null); }, PACKS_TIMEOUT_MS);
    waiting.set(rid, m => { clearTimeout(timer); waiting.delete(rid); done(m); });
    client.send({ ...message, rid });
  });
}

/** An image's URL, `null` when the pack cannot give it, `undefined` when the daemon did not answer. */
type Image = string | null | undefined;
/** The images of this round, each asked for once; `made`, the URLs to give back when it ends. */
let images = new Map<string, Promise<Image>>(), made: string[] = [];
function imageOf(pack: string, file: string): Promise<Image> {
  const key = `${pack}/${file}`, cache = images, urls = made;
  let got = cache.get(key);
  if (!got) {
    got = ask({ type: 'packs.image', pack, file }).then(m => {
      if (m?.type !== 'packs.image.result') { cache.delete(key); return undefined; }
      if (!m.data || !m.mime) return null;
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(m.data), c => c.charCodeAt(0))], { type: m.mime }));
      urls.push(url);
      return url;
    });
    cache.set(key, got);
  }
  return got;
}

/** The manifest with its images' names replaced by their URLs; a name without one stays, and draws nothing. */
function dressed(id: string, manifest: PackManifest, urls: ReadonlyMap<string, string>): Pack {
  const walk = <T,>(v: T): T => (typeof v === 'string' ? (urls.get(v) ?? v) as T
    : Array.isArray(v) ? v.map(walk) as T
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) as T : v);
  const { ledgePack: _format, name, palette, ...pictures } = manifest;
  return { id, name, palette, ...walk(pictures) };
}

/** Only the last call dresses Ledge: another pack may be chosen while this one's images come. */
let turn = 0;
/** What the pack on screen was made from, to leave it alone when the daemon comes back with the same. */
let wornFrom = '';
async function wear(entry: WearableEntry): Promise<void> {
  const mine = ++turn, files = packFiles(entry.manifest), urls = new Map<string, string>();
  let next = 0, silent = false;
  const worker = async () => {
    while (next < files.length && !silent && mine === turn) {
      const file = files[next++]!, url = await imageOf(entry.id, file);
      if (url === undefined) silent = true; else if (url) urls.set(file, url);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  // The daemon left meanwhile: Ledge keeps its look, and reads the packs again when it comes back.
  if (silent || mine !== turn) return;
  wornFrom = JSON.stringify(entry);
  setPack(dressed(entry.id, entry.manifest, urls));
}
function undress(): void { turn++; wornFrom = ''; setPack(null); }

/** Dresses Ledge as chosen. A pack broken since keeps the look on screen, and the list says what is wrong; one that is gone gives
 *  Ledge's own back, its choice kept in case the folder returns. */
async function follow(): Promise<void> {
  const entry = state.entries.find(e => e.id === state.chosen);
  if (!entry) { if (wornPack()) undress(); return; }
  if (!entry.ok) { if (wornPack() && wornPack()!.id !== entry.id) undress(); return; }
  if (wornPack()?.id !== entry.id || wornFrom !== JSON.stringify(entry)) await wear(entry);
}

let reading = 0;
async function read(): Promise<boolean> {
  const mine = ++reading, m = await ask({ type: 'packs.list' });
  if (m?.type !== 'packs.listed' || mine !== reading) return false;
  set({ read: true, dir: m.dir, entries: m.packs });
  return true;
}

/** « Actualiser »: the folders again, and their images, whose content may have changed under the same names. */
export async function refreshPacks(): Promise<void> {
  if (!await read()) return;
  const old = made;
  images = new Map(); made = []; wornFrom = '';
  set({ round: state.round + 1 });
  await follow();
  // The former URLs once nothing on screen names them any more; a broken pack keeps its own.
  const kept = JSON.stringify(wornPack() ?? {});
  setTimeout(() => { for (const url of old) if (!kept.includes(url)) URL.revokeObjectURL(url); }, PACKS_TIMEOUT_MS);
}

export function choosePack(id: string | null): void {
  keepChoice(id);
  set({ chosen: id });
  if (id === null) undress(); else void follow();
}

/** Mounted once by the Shell: reads the packs when the local daemon offers them, and again each time it comes back. */
export function usePacksLink(client: DaemonClient, offered: boolean): void {
  useEffect(() => {
    if (!offered) return;
    link = client;
    set({ offered: true });
    const start = () => { void read().then(ok => { if (ok) void follow(); }); };
    const offMessage = client.onMessage(m => { if (m.type === 'packs.listed' || m.type === 'packs.image.result') waiting.get(m.rid)?.(m); });
    const offStatus = client.onStatus(s => { if (s === 'open') start(); });
    start();
    return () => {
      offMessage(); offStatus();
      for (const done of [...waiting.values()]) done(null);
      link = null;
      set({ offered: false });
    };
  }, [client, offered]);
}

/** The URLs of a few of a pack's images (its card's preview), by name, as they come. */
export function usePackImages(pack: string, files: readonly string[]): ReadonlyMap<string, string> {
  const { round, offered } = usePacks();
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map());
  const names = files.join('\n');
  useEffect(() => {
    let on = true;
    if (names && offered) void Promise.all(names.split('\n').map(async f => [f, await imageOf(pack, f)] as const))
      .then(all => { if (on) setUrls(new Map(all.flatMap(([f, url]) => (url ? [[f, url] as const] : [])))); });
    return () => { on = false; };
  }, [pack, names, round, offered]);
  return urls;
}

/** Test hook: as a window just opened. */
export function resetPacksForTests(): void { turn++; reading++; images = new Map(); made = []; wornFrom = ''; setPack(null); state = nothing(); listeners.forEach(l => l()); }
