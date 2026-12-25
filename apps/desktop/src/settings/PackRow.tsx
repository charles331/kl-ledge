import type { JSX } from 'react';
import type { PackManifest, PackReason } from '@ledge/protocol';
import { familyOf, usePack } from '@ledge/ui/pack';
import { ResidentMascot } from '@ledge/ui/bots/ResidentMascot';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../i18n/lang';
import { choosePack, refreshPacks, usePackImages, usePacks, type WearableEntry } from '../packs/store';
import { openFolder } from '../tauri/bridge';
import { Row } from './controls';
import type { SettingsContext } from './SettingsPage';

/** The pack Ledge wears (docs/guides/packs.md): its own look, or a folder of `~/.ledge/packs`. A folder that cannot be worn says why
 *  under the cards. Nothing with a daemon that does not know packs. */
export function PackRow({ ctx }: { ctx: SettingsContext }): JSX.Element | null {
  const { t } = useI18n();
  const a = t.settings.appearance;
  const { offered, read, dir, entries, chosen } = usePacks();
  const worn = usePack();
  if (!offered) return null;
  const packs = entries.filter((e): e is WearableEntry => e.ok);
  // Chosen, but broken or gone: what is on screen is what is checked.
  const current = packs.some(p => p.id === chosen) ? chosen : worn?.id ?? null;
  const choose = (p: WearableEntry | null) => { choosePack(p?.id ?? null); ctx.saved(a.packSaved(p?.manifest.name ?? a.packNone)); };
  const folder = async () => { if (await openFolder(dir)) ctx.notify(t.mockups.folderFailed(t.mockups.windowsSilent)); };
  const why = (reason: PackReason, where?: string) => a.packReasons[reason](where ?? 'pack.json');
  return (
    <Row label={a.pack} hint={a.packHint} stack>
      <div className="pack-picks" role="radiogroup" aria-label={a.pack}>
        <label className={current === null ? 'pack-pick on' : 'pack-pick'}>
          <input type="radio" name="pack" checked={current === null} onChange={() => choose(null)} />
          <span className="pack-shot" aria-hidden="true"><ResidentMascot size={56} theme="dark" paused /></span>
          <span className="pack-name"><strong>{a.packNone}</strong><small>{a.packNoneNote}</small></span>
        </label>
        {packs.map(p => (
          <label key={p.id} className={current === p.id ? 'pack-pick on' : 'pack-pick'}>
            <input type="radio" name="pack" checked={current === p.id} onChange={() => choose(p)} />
            <PackShot id={p.id} manifest={p.manifest} />
            <span className="pack-name"><strong>{p.manifest.name}</strong><small>{note(p.manifest)}</small></span>
          </label>
        ))}
      </div>
      {read && entries.length === 0 && <p className="set-hint">{a.packEmpty}</p>}
      {entries.map(e => !e.ok && <p key={e.id} className="pack-refused"><strong>{e.id}</strong> {a.packRefused} {why(e.reason, e.where)}{worn?.id === e.id && ` ${a.packKept}`}</p>)}
      {packs.map(p => !!p.ignored?.length && <p key={p.id} className="pack-refused pack-ignored"><strong>{p.manifest.name}</strong> {a.packIgnored(p.ignored.join(', '))}</p>)}
      <div className="pack-tools"><Button size="sm" onClick={() => void folder()}>{a.packFolder}</Button><Button size="sm" variant="ghost" onClick={() => void refreshPacks()}>{a.packRefresh}</Button></div>
    </Row>
  );

  /** What the pack changes in each theme; nothing to say of one that brings no colours at all. */
  function note({ palette }: PackManifest): string {
    return palette?.dark && palette.light ? a.packBoth : palette?.light ? a.packLightOnly : palette?.dark ? a.packDarkOnly : '';
  }
}

/** A pack's card: two of its mascots on its ground, or its colour alone. */
function PackShot({ id, manifest }: { id: string; manifest: PackManifest }): JSX.Element {
  const scene = manifest.atelier?.floor ?? manifest.surfaces?.frame;
  const bots = (['claude', 'codex'] as const).flatMap(tool => { const m = familyOf(manifest, tool)[0]; return m ? [m.working ?? m.rest] : []; });
  const urls = usePackImages(id, [...(scene ? [scene] : []), ...bots]);
  const colors = manifest.palette?.dark ?? manifest.palette?.light;
  const ground = scene && urls.get(scene);
  return (
    <span className="pack-shot" aria-hidden="true" style={{ backgroundColor: colors?.base, backgroundImage: ground ? `url("${ground}")` : undefined }}>
      {bots.map((f, i) => { const src = urls.get(f); return src && <img key={i} src={src} alt="" />; })}
      {bots.length === 0 && <i style={{ background: colors?.coral }} />}
    </span>
  );
}
