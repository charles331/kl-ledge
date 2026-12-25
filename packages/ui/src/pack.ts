/**
 * The pack Ledge wears (docs/guides/packs.md): images and colours, never code. Desktop reads the folder through the daemon and puts
 * each image in as a `blob:` URL of its own (Desktop's src/packs/store.ts); everything here only draws what it is given.
 */
import { useSyncExternalStore } from 'react';
import { PACK_SLOTS, type PackManifest } from '@ledge/protocol';
import { parseAccent } from './accent';
import { seedHash } from './bots/poseFor';
import type { Palette } from './skin';

export type PackTool = keyof typeof PACK_SLOTS.icons;
export interface PackMascot { rest: string; working?: string; backdrop?: string }
/** `pack.json` as the daemon checked it, each image's name replaced by its `blob:` URL. */
export type Pack = Omit<PackManifest, 'ledgePack'> & { id: string };

/** Only a URL this app made: a name left as it stands in `pack.json` (its image did not come) draws nothing, and nothing else reaches the CSS. */
const image = (v: unknown): string | null => (typeof v === 'string' && /^blob:[^\s"'()\\]+$/.test(v) ? v : null);

let pack: Pack | null = null;
const listeners = new Set<() => void>();
export function setPack(next: Pack | null): void { pack = next; listeners.forEach(l => l()); }
/** The pack worn now: what an answer that comes late must compare with. */
export const wornPack = (): Pack | null => pack;
export function usePack(): Pack | null {
  return useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => pack, () => pack);
}

/** The palette to give `applySkin`; a missing or invalid colour keeps the shipped one. */
export function packPalette(p: Pack | null, fallback: Palette): Palette {
  const side = (t: 'dark' | 'light') => ({ base: parseAccent(p?.palette?.[t]?.base) ?? fallback[t].base, coral: parseAccent(p?.palette?.[t]?.coral) ?? fallback[t].coral });
  return p ? { id: p.id, dark: side('dark'), light: side('light') } : fallback;
}
/** A tool's mascots, one or a family. */
export const familyOf = (p: Pick<Pack, 'mascots'> | null, tool: PackTool): PackMascot[] => [p?.mascots?.[tool] ?? []].flat();
/** The member an agent keeps, from its id: the same one in every window and after a restart. */
const memberOf = (p: Pack | null, tool: PackTool, seed: string): PackMascot | undefined => { const f = familyOf(p, tool); return f[seedHash(seed) % f.length]; };
export function mascotOf(p: Pack | null, tool: PackTool, seed: string, working: boolean): string | null {
  const m = memberOf(p, tool, seed);
  return m ? image(working ? (m.working ?? m.rest) : m.rest) : null;
}
/** The image in place of a tool's logo, in both themes. */
export const iconOf = (p: Pack | null, tool: PackTool): string | null => image(p?.icons?.[tool]);
/** The scenery behind an agent's session, over the surfaces' own: the image its mascot gives, for its thread and its terminal. */
export function backdropOf(p: Pack | null, tool: PackTool, seed: string): Record<string, string> | undefined {
  const url = image(memberOf(p, tool, seed)?.backdrop);
  return url ? { '--pack-thread': `url("${url}")`, '--pack-terminal': `url("${url}")` } : undefined;
}
/** One `data-pack-<place>` and one `--pack-<place>` on the root per image given: what pack.css hangs on. */
function paint(el: HTMLElement, group: 'surfaces' | 'atelier', p: Pack | null): void {
  for (const place of Object.keys(PACK_SLOTS[group])) {
    const url = image((p?.[group] as Record<string, unknown> | undefined)?.[place]);
    el.toggleAttribute(`data-pack-${place}`, !!url);
    if (url) el.style.setProperty(`--pack-${place}`, `url("${url}")`); else el.style.removeProperty(`--pack-${place}`);
  }
}
/** The images standing in the plants' place, when the theme on screen wears the pack. */
export const packProps = (p: Pack | null): string[] => (p?.atelier?.props ?? []).flatMap(u => image(u) ?? []);
/** What flies with a message in the envelope's place, when the theme on screen wears the pack. */
export const packMessage = (p: Pack | null): string | null => image(p?.atelier?.message);
/** The themes a pack has colours for: elsewhere only its mascots are worn, its dark scenery would hide a light theme's text. */
export const packWears = (p: Pack | null, theme: 'dark' | 'light'): boolean => !!p?.palette?.[theme];
/** Paints the pack on the root for the theme on screen: its surfaces and the Atelier's scenery where it has colours for that theme, its
 *  mascots in both. `null` takes everything off. */
export function applyPack(p: Pack | null, theme: 'dark' | 'light', el: HTMLElement = document.documentElement): void {
  const worn = packWears(p, theme) ? p : null;
  el.toggleAttribute('data-pack', !!worn);
  el.toggleAttribute('data-pack-mascots', !!p?.mascots);
  el.toggleAttribute('data-pack-backdrops', !!worn && Object.values(worn.mascots ?? {}).flat().some(m => m?.backdrop));
  paint(el, 'surfaces', worn);
  paint(el, 'atelier', worn);
  const ink = parseAccent(worn?.atelier?.ink);
  if (ink) el.style.setProperty('--pack-ink', ink); else el.style.removeProperty('--pack-ink');
  el.toggleAttribute('data-pack-no-walls', worn?.atelier?.walls === false);
  el.toggleAttribute('data-pack-no-chairs', worn?.atelier?.chairs === false);
}
