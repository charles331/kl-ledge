import { useEffect, useRef, useState, type CSSProperties, type JSX } from 'react';
import type { IslandPrefs } from '@ledge/protocol';
import { autoScale, UI_SCALES, type UiScale } from '@ledge/ui/scale';
import { registrableKey } from '@ledge/ui/globalShortcuts';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { Kbd } from '@ledge/ui/ui/Kbd';
import { useI18n } from '../i18n/lang';
import { useDnd } from '../notify/prefs';
import { Card, Row, Segmented, SwitchRow } from './controls';
import { screenHere, screenValue, useIslandScreens, type IslandScreen } from './screens';
import { useIslandSave } from './useIslandSave';
import { inactive, takenByLedge, tryShortcut, useShortcutsStatus, type TryOutcome } from './globalShortcuts';
import type { SettingsContext } from './SettingsPage';

type Position = IslandPrefs['position'];
type Shows = IslandPrefs['shows'];
type ScaleChoice = 'auto' | '1' | '1.25' | '1.5' | '2';
const toChoice = (s: UiScale): ScaleChoice => String(s) as ScaleChoice;
const toScale = (c: ScaleChoice): UiScale => (c === 'auto' ? 'auto' : (Number(c) as UiScale));
const POSITIONS: readonly Position[] = ['left', 'center', 'right'];
/** The preview's screens, as wide as the mockup draws them (the primary, the others); they narrow to fit more. */
const glassOf = (s: IslandScreen) => (s.primary ? 236 : 176);
const sizeOf = (s: IslandScreen) => `${s.width} × ${s.height}`;

/** A stored shortcut (`Ctrl Alt Shift Win L`, the names the island reads) as this language shows it (`Ctrl Alt Maj ⊞ L`). */
export const shownKeys = (shortcut: string, names: Record<string, string>): string => shortcut.split(' ').map(k => names[k] ?? k).join(' ');

/** A key press as a stored shortcut: the modifiers in the mockup's order (Ctrl, ⊞, Alt, Shift), then the key, a letter or a digit
 *  by its place on the keyboard (Ctrl Alt E stays E on a layout where it types €). Null for a modifier alone. */
export function comboOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): string | null {
  if (['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'OS'].includes(e.key)) return null;
  const key = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.code === 'Space' || e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [e.ctrlKey && 'Ctrl', e.metaKey && 'Win', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join(' ');
}

/** Settings › Island (settings.tsx, `island`): what was the island's own settings, now the local daemon's (`island` / `island.set`),
 *  shared with the island that applies them. Hidden, every other control is disabled. « Setting saved » once the daemon's broadcast
 *  holds the change (useIslandSave). */
export function Island({ ctx, tryKeys = tryShortcut }: { ctx: SettingsContext; /** Asks the island to try keys with Windows (tests swap it). */ tryKeys?: (keys: string) => Promise<TryOutcome> }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.island;
  const a = t.settings.appearance;
  const { island, machines, fleet, saved, notify } = ctx;
  // A new reopen shortcut is « Setting saved » only once the daemon holds it and the island has it registered with Windows.
  const shortcutSave = useRef<{ keys: string; what: string; held: boolean } | null>(null);
  const status = useShortcutsStatus();
  const sayShortcut = () => {
    const w = shortcutSave.current;
    if (!w?.held || status?.reopen.keys !== w.keys || !status.reopen.active) return;
    shortcutSave.current = null;
    saved(w.what);
  };
  const { shown: p, refused, send } = useIslandSave(fleet, island, what => {
    const w = shortcutSave.current;
    if (w && w.what === what) { w.held = true; sayShortcut(); } else saved(what);
  });
  useEffect(sayShortcut, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The recorder's own refusal, under its row: a combination Ledge uses, or one Windows or the island did not take. */
  const [recError, setRecError] = useState<string | null>(null);
  const screens = useIslandScreens();
  const [recording, setRecording] = useState(false);
  const localUp = machines.find(m => m.id === 'local')?.ready === true;
  const off = !p.visible;
  const errorOf = (key: string) => (refused?.key === key ? c.refused[refused.reason] : null);
  const set = (key: string, patch: Partial<IslandPrefs>, what: string) => send(key, { ...p, ...patch }, what);
  const show = (key: keyof Shows, on: boolean, what: string) => set(key, { shows: { ...p.shows, [key]: on } }, what);

  // The screen the island sits on gives Auto its size (as the island reads it: the handle from 1080 px, its windows from 2160).
  const screenAt = screenValue(p.screen, screens);
  const here = screenHere(screenAt, screens);
  const screenName = (s: IslandScreen) => (s.primary ? c.screens.primary : c.screens.nth(s.n));
  // Every screen plugged in; a chosen one that is not stays an option, checked, so the choice remains visible.
  const screenOptions = [
    ...screens.map(s => ({ value: s.id, label: screenName(s) })),
    ...(screens.some(s => s.id === screenAt) ? [] : [{ value: screenAt, label: c.screens.missing }])
  ];
  const scaleOptions = (auto: number) => UI_SCALES.map(s => ({ value: toChoice(s), label: s === 'auto' ? a.autoAt(a.percent(auto)) : a.percent(s), wide: s === 'auto' }));
  const scaleLabel = (s: UiScale) => (s === 'auto' ? a.auto : a.percent(s));

  // Recording: the next combination with Ctrl, Alt or ⊞ becomes the shortcut; Escape cancels; a key without them, or one no global
  // shortcut can take, says why in a toast and the recorder keeps listening. A combination Ledge already uses is refused on the row
  // (state 6). Any other is tried by the island with Windows first: only a combination Windows gives is saved (state 5); one it
  // refuses, or a silent island, leaves the old one active (state 7). The keys are taken before the app's own (Escape would leave
  // Settings, Ctrl K open the search).
  const latest = { p, set, notify, c, t, tryKeys };
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopImmediatePropagation();
      const { p, c, t } = latest;
      if (e.key === 'Escape') { setRecording(false); setRecError(null); return; }
      const combo = comboOf(e);
      if (combo === null) return;
      if (!e.ctrlKey && !e.altKey && !e.metaKey) { latest.notify(c.needsModifier); return; }
      if (!registrableKey(combo.split(' ').at(-1)!)) { latest.notify(c.keyNotGlobal); return; }
      const shown = shownKeys(combo, c.keyNames);
      if (combo === p.shortcut) { setRecording(false); setRecError(null); return; }
      const what = takenByLedge(combo, t);
      if (what !== null) { setRecError(c.takenByLedge(shown, what)); return; }
      setRecording(false); setRecError(null);
      const old = shownKeys(p.shortcut, c.keyNames);
      void latest.tryKeys(combo).then(outcome => {
        if (outcome === 'taken') { setRecError(c.takenOutside(shown, old)); return; }
        if (outcome === 'silent') { setRecError(c.islandSilent(old)); return; }
        const saidWhen = c.shortcutSaved(shown);
        shortcutSave.current = { keys: combo, what: saidWhen, held: false };
        latest.set('shortcut', { shortcut: combo }, saidWhen);
      });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  useEffect(() => { if (off) setRecording(false); }, [off]);
  const keys = shownKeys(p.shortcut, c.keyNames);
  /** The reopen shortcut Windows did not give the island at startup (state 8). */
  const reopenOff = inactive(status, 'reopen', p.shortcut);
  const shortcutHint = recording ? c.recordingHint : reopenOff ? <>{c.shortcutHint} <span className="set-warn">{c.startupInactive(keys)}</span></> : c.shortcutHint;

  return (
    <>
      <div className="set-banner" role="note"><Icon d={ICONS.gear.d} size={16} /><div><strong>{c.bannerTitle}</strong><span>{c.bannerBody}</span></div></div>
      <Card>
        {!localUp ? <div role="status" className="set-well"><span>{t.offline}</span></div>
          : island === undefined && <div role="status" className="set-well"><span>{c.outdated}</span></div>}
        <SwitchRow label={c.show} hint={c.showHint} error={errorOf('visible')} checked={p.visible} onChange={on => set('visible', { visible: on }, on ? c.shown : c.hidden)} />
        <div className="set-row stack"><IslandPreview prefs={p} screens={screens} at={here.id} name={screenName} /></div>
        <Row label={c.screen} hint={c.screenHint(sizeOf(here))} error={errorOf('screen')}>
          {describedBy => <Segmented label={c.screen} value={screenAt} disabled={off} describedBy={describedBy} options={screenOptions}
            onChange={v => { const s = screens.find(x => x.id === v); if (s) set('screen', { screen: v }, s.primary ? c.screenSaved.primary : c.screenSaved.nth(s.n)); }} />}
        </Row>
        <Row label={c.position} hint={c.positionHint} error={errorOf('position')}>
          {describedBy => <Segmented label={c.position} value={p.position} disabled={off} describedBy={describedBy} onChange={v => set('position', { position: v }, c.positionSaved(c.positions[v]))}
            options={POSITIONS.map(v => ({ value: v, label: c.positions[v] }))} />}
        </Row>
        <Row label={c.islandScale} hint={c.islandScaleHint} error={errorOf('islandScale')} stack>
          {describedBy => <Segmented label={c.islandScale} value={toChoice(p.islandScale)} disabled={off} describedBy={describedBy} options={scaleOptions(autoScale(here.logicalHeight, 'handle'))}
            onChange={v => { const s = toScale(v); set('islandScale', { islandScale: s }, c.islandScaleSaved(scaleLabel(s))); }} />}
        </Row>
      </Card>
      <Card title={c.does} hint={c.doesNote}>
        <SwitchRow label={c.quick} hint={c.quickHint} error={errorOf('quick')} checked={p.shows.quick} disabled={off} onChange={on => show('quick', on, on ? c.quickOn : c.quickOff)} />
        <SwitchRow label={c.finished} hint={c.finishedHint} error={errorOf('finished')} checked={p.shows.finished} disabled={off} onChange={on => show('finished', on, on ? c.finishedOn : c.finishedOff)} />
        <Row label={c.shortcut} hint={shortcutHint} error={recError ?? errorOf('shortcut')}>
          {describedBy => (
            <button type="button" className={recording ? 'key-recorder recording' : 'key-recorder'} disabled={off} aria-label={c.recorder(keys)} aria-describedby={describedBy}
              onClick={() => { setRecError(null); setRecording(r => !r); }}>
              {recording ? c.press : <span className="rec-keys"><Kbd>{keys}</Kbd>{reopenOff && <b className="set-tag warn">{t.settings.shortcuts.inactive}</b>}</span>}<span>{recording ? c.cancel : c.edit}</span>
            </button>
          )}
        </Row>
      </Card>
    </>
  );
}

/** The preview (dynamic island mockup, settings R1): every screen, and on the one the island sits on (`at`) the island open on a
 *  request, where it is set and at its size. At rest nothing is on screen, so a request is what there is to show; under Do not
 *  disturb nothing opens, and the island is not drawn. */
function IslandPreview({ prefs, screens, at, name }: { prefs: IslandPrefs; screens: readonly IslandScreen[]; at: string; name(s: IslandScreen): string }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.island;
  const [dnd] = useDnd();
  const k = prefs.islandScale === 'auto' ? 1 : prefs.islandScale;
  const caption = !prefs.visible ? c.caption.hidden : dnd ? c.caption.dnd : c.caption.rest;
  return (
    <figure className="island-preview" aria-label={c.preview}>
      <div className="preview-desk">
        {screens.map(s => {
          const here = prefs.visible && s.id === at;
          return (
            <div key={s.id} className={here ? 'preview-screen here' : 'preview-screen'} style={{ width: glassOf(s) }}>
              <div className="preview-glass">
                {here && !dnd && (
                  <div className={`preview-island pos-${prefs.position}`} style={{ '--k': k } as CSSProperties} aria-hidden="true">
                    <i className="preview-logo" /><span className="preview-lines"><i /><i /><i className="preview-command" /></span>
                    <span className="preview-actions"><i /><i className="preview-allow" /></span>
                  </div>
                )}
              </div>
              <span className="preview-caption"><strong>{name(s)}</strong> {sizeOf(s)}</span>
            </div>
          );
        })}
      </div>
      <figcaption>
        <span>{caption}</span>
      </figcaption>
    </figure>
  );
}
