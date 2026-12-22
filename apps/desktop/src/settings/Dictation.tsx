import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { Button } from '@ledge/ui/ui/Button';
import { Kbd } from '@ledge/ui/ui/Kbd';
import { Icon } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { onVoice, openMicPrivacy, voiceDeleteModel, voiceDevices, voiceDownload, voiceMeter, voiceProbe, voiceUnload } from '../tauri/bridge';
import { dictationNames } from '../voice/VoiceSync';
import { MIC } from '../voice/MicButton';
import { useDictationPrefs, type DictationPrefs } from '../voice/prefs';
import { cancelVoiceDownload, useVoice } from '../voice/store';
import type { DeviceInfo, ModelId, VoiceDownload, VoiceLang, VoiceProbe } from '../voice/types';
import { Card, Row, Segmented, SwitchRow } from './controls';
import { DictationConfirm, DOWNLOAD_ICON } from './DictationConfirm';
import { cpuFallback, driveOf, refusalText, formatSize, freeAfter, percentOf, progressLine, shortGpu } from './dictationFormat';
import { takenByLedge } from './globalShortcuts';
import { comboOf, shownKeys } from './Island';
import type { SettingsContext } from './SettingsPage';

const other = (m: ModelId): ModelId => (m === 'turbo' ? 'small' : 'turbo');
const PAUSE = ['M9 5v14', 'M15 5v14'];
const CHECK = ['M5 12l5 5 9-10'];
const CLOSE = ['M6 6l12 12', 'M18 6L6 18'];
const FACT_ICONS = {
  download: DOWNLOAD_ICON,
  space: ['M3 6h18v12H3z', 'M7 14h.01', 'M11 14h6'],
  chip: ['M6 6h12v12H6z', 'M9 2v4', 'M15 2v4', 'M9 18v4', 'M15 18v4', 'M2 9h4', 'M2 15h4', 'M18 9h4', 'M18 15h4'],
  mic: MIC,
  lock: ['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4'],
};
/** The level meter's bars as board 4 draws them (px); the ones past the level are low and grey. */
const BARS = [5, 9, 14, 11, 7, 12, 16, 8, 13, 10, 15, 6];
const LANGS: readonly VoiceLang[] = ['auto', 'fr', 'en'];
/** Keys the reply and launch fields already use with Ctrl (with or without Shift): sending now, clipboard, undo, select all,
 *  word deletion and word or line moves. A hold key on one of them would take it from the field. */
const FIELD_KEYS = new Set(['Enter', 'A', 'C', 'V', 'X', 'Y', 'Z', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

/** Whether a recorded combination (`Ctrl Shift V`, the island's form) is one the text fields use: Ctrl or ⌘ with one of
 *  FIELD_KEYS, Shift allowed, nothing else. */
export function usedByField(combo: string): boolean {
  const parts = combo.split(' ').filter(p => p !== 'Shift');
  return parts.length === 2 && (parts[0] === 'Ctrl' || parts[0] === 'Win') && FIELD_KEYS.has(parts[1]!);
}

/** A stored hold key (`Ctrl+Space`, the form useDictation's parser reads) from a recorded press (`Ctrl Space`, the island's form). */
export const holdKeyOf = (combo: string): string => combo.split(' ').join('+');

/**
 * Settings › Dictation (docs/mockups/voice-dictation, boards 1 to 4b). Off: the switch and what turning it on does (board 1).
 * On without the model: its download (board 3). On with it: the options (board 4), and a switch to the other model shown under
 * the Model row while it downloads (board 4b). Download state and model presence are the shell's (useVoice); the prefs are the page's.
 */
export function Dictation({ ctx }: { ctx: SettingsContext }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.dictation;
  const { prefs, setPrefs } = useDictationPrefs();
  const { status, download, refresh } = useVoice();
  const { saved } = ctx;
  const [probe, setProbe] = useState<VoiceProbe | null | undefined>(undefined);
  /** The confirm dialog: to turn dictation on, or to switch to the other model. */
  const [confirm, setConfirm] = useState<{ model: ModelId; switching: boolean } | null>(null);
  /** Why the shell refused a download start (of `model`) or a delete, shown until the next try. */
  const [refusal, setRefusal] = useState<{ text: string; model: ModelId } | null>(null);
  useEffect(() => {
    let live = true;
    void voiceProbe(prefs.model).then(p => { if (live) setProbe(p); });
    return () => { live = false; };
  }, [prefs.model]);

  const unavailable = status?.available === false || probe === null;
  const has = status?.models[prefs.model] === true;
  const phase: 'off' | 'unknown' | 'downloading' | 'ready' = !prefs.enabled ? 'off' : status === null ? 'unknown' : has ? 'ready' : 'downloading';
  const mine = download && download.model === prefs.model ? download : null;
  const switching = phase === 'ready' && download && download.model !== prefs.model && download.state !== 'done' ? download : null;

  const turnOn = () => {
    setRefusal(null);
    if (has) { setPrefs({ enabled: true }); saved(c.enabledSaved(true)); return; }
    setConfirm({ model: prefs.model, switching: false });
  };
  const turnOff = async () => {
    setRefusal(null);
    setPrefs({ enabled: false });
    saved(c.enabledSaved(false));
    // Turned off while its first model downloads, or while the other model downloads for a switch: the download goes with it,
    // so no unused model is left on disk.
    if ((phase === 'downloading' && mine && mine.state !== 'done') || switching) await cancelVoiceDownload();
  };
  const start = async (model: ModelId) => {
    setRefusal(null);
    const text = await voiceDownload('start', model);
    if (text !== null) setRefusal({ text: refusalText(text, 'download', t), model });
  };
  const confirmed = (model: ModelId) => {
    const was = confirm;
    setConfirm(null);
    if (!was) return;
    if (was.switching) {
      // The shell loads the new model when its download is done and deletes the old one; VoiceSync then adopts it into the prefs.
      if (model !== prefs.model && status?.models[model] !== true) void start(model);
      return;
    }
    setPrefs({ enabled: true, model });
    saved(c.enabledSaved(true));
    if (status?.models[model] !== true) void start(model);
  };
  const cancelFirst = async () => { setRefusal(null); await cancelVoiceDownload(); setPrefs({ enabled: false }); saved(c.enabledSaved(false)); };
  const cancelSwitch = async () => { setRefusal(null); await cancelVoiceDownload(); };
  const deleteModel = async () => {
    setPrefs({ enabled: false });
    saved(c.enabledSaved(false));
    // The model must be out of memory before its file goes.
    await voiceUnload();
    const text = await voiceDeleteModel(prefs.model);
    if (text !== null) setRefusal({ text: refusalText(text, 'delete', t), model: prefs.model });
    refresh();
  };

  const keys = holdKeys(prefs.holdKey, t);
  const hint: ReactNode = phase === 'off' || phase === 'unknown' ? (unavailable && !prefs.enabled ? c.unavailable : c.offHint)
    : phase === 'downloading' ? c.downloadingHint
    : <>{c.readyHint.before} {keys.map((k, i) => <span key={i}>{i > 0 && ' '}<Kbd>{k}</Kbd></span>)} {c.readyHint.after}</>;
  const switchError = phase === 'off' ? refusal?.text ?? null : null;

  return (
    <>
      <Card>
        <SwitchRow label={c.enabled} hint={hint} error={switchError} checked={prefs.enabled} disabled={!prefs.enabled && (unavailable || probe === undefined && status === null)}
          onChange={on => { if (on) turnOn(); else void turnOff(); }} />
        {phase === 'downloading' && (
          <Progress download={mine} model={prefs.model} refusal={refusal?.model === prefs.model ? refusal.text : null} note={c.downloadNote}
            title={{ running: c.downloadTitle, paused: c.downloadPaused }} onResume={() => void start(prefs.model)} onCancel={() => void cancelFirst()} />
        )}
        {phase === 'ready' && (
          <ModelRows prefs={prefs} probe={probe} switching={switching} refusal={refusal && refusal.model !== prefs.model ? refusal : null} ctx={ctx}
            onChange={() => setConfirm({ model: other(prefs.model), switching: true })} onDelete={() => void deleteModel()}
            onResume={m => void start(m)} onCancel={() => void cancelSwitch()} />
        )}
      </Card>
      {phase === 'off' && <Facts probe={probe} model={prefs.model} present={has} />}
      {phase === 'off' && <p className="set-footnote">{c.offNote}</p>}
      {phase === 'downloading' && <UsageLater keys={keys} lang={prefs.lang} />}
      {phase === 'ready' && <Usage ctx={ctx} keys={keys} />}
      {phase === 'ready' && <p className="set-footnote">{c.readyNote.before} {c.sizes[prefs.model]} {c.readyNote.in} <code>{c.folder}</code>{c.readyNote.end}</p>}
      {confirm && <DictationConfirm initial={confirm.model} onCancel={() => setConfirm(null)} onConfirm={confirmed} />}
    </>
  );
}

/** The hold key's keys as this language names them (`Ctrl`, `Espace`). */
function holdKeys(holdKey: string, t: ReturnType<typeof useI18n>['t']): string[] {
  return holdKey.split('+').map(k => k.trim()).filter(Boolean).map(k => t.settings.island.keyNames[k] ?? t.session.reply.dictateKeys[k] ?? k);
}

/**
 * A model download (board 3 as a row of the card, board 4b as a block under the Model row): percent, MB, speed and time left
 * with Pause and Annuler; paused, Reprendre; verifying, no button and a full bar; failed (the shell's error, or its refusal to
 * start), the reason in danger ink with Réessayer and Annuler, and no bar.
 */
function Progress({ download: d, model, refusal, note, title, block = false, onResume, onCancel }: {
  download: VoiceDownload | null; model: ModelId; refusal: string | null; note: string; block?: boolean;
  title: { running(pct: number): string; paused(pct: number): string }; onResume(): void; onCancel(): void;
}): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.dictation;
  const failed = refusal !== null || d?.state === 'error';
  const verifying = !failed && (d?.state === 'verifying' || d?.state === 'done');
  // No download known to the shell while its model is missing (an app restart): it waits, as a paused one, for Reprendre.
  const paused = !failed && !verifying && (d === null || d.state === 'paused');
  const pct = verifying ? 100 : percentOf(d);
  const head = failed ? c.downloadFailed : verifying ? c.verifying : paused ? title.paused(pct) : title.running(pct);
  const sub = failed ? refusal ?? c.errors[d?.error ?? 'network'] : progressLine(d, c.sizes[model], t, !paused && !verifying);
  return (
    <div className={block ? 'dict-progress block' : 'dict-progress'}>
      <div className="dict-progress-top">
        <span className="dict-progress-copy">
          <span className="dict-progress-title">{head}</span>
          <span className={failed ? 'dict-progress-sub bad' : 'dict-progress-sub'} role={failed ? 'alert' : undefined}>{sub}</span>
        </span>
        {failed ? <>
          <Button size="sm" variant="outline" onClick={onResume}>{c.retry}</Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>{c.cancel}</Button>
        </> : paused ? <>
          <Button size="sm" variant="outline" onClick={onResume}>{c.resume}</Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>{c.cancel}</Button>
        </> : !verifying && <>
          <Button size="sm" variant="outline" onClick={() => void voiceDownload('pause')}><Icon d={PAUSE} size={13} />{c.pause}</Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>{c.cancel}</Button>
        </>}
      </div>
      {!failed && <div className="dict-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={c.progressLabel}><i style={{ width: `${pct}%` }} /></div>}
      {!failed && <span className="dict-progress-note">{note}</span>}
    </div>
  );
}

/** Board 4's Model and Acceleration rows; during a switch to the other model (board 4b) the Model row says the current one is
 *  still used, its buttons are disabled, and the download shows under it. */
function ModelRows({ prefs, probe, switching, refusal, ctx, onChange, onDelete, onResume, onCancel }: {
  prefs: DictationPrefs; probe: VoiceProbe | null | undefined; switching: VoiceDownload | null; refusal: { text: string; model: ModelId } | null; ctx: SettingsContext;
  onChange(): void; onDelete(): void; onResume(model: ModelId): void; onCancel(): void;
}): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.dictation;
  const { setPrefs } = useDictationPrefs();
  const { status, phase, error } = useVoice();
  // The model failed to load (or to transcribe): said on its row, with what to do (spec §5.4: never silent).
  const engineError = phase === 'error' && error === 'engine' ? c.engineFailed : null;
  const m = prefs.model;
  const target = switching?.model ?? refusal?.model ?? null;
  const buttons = (busy: boolean) => <>
    <Button size="sm" variant="outline" disabled={busy} onClick={onChange}>{c.change}</Button>
    <Button size="sm" variant="outline" className="dict-danger" disabled={busy} onClick={onDelete}>{c.delete}</Button>
  </>;
  const gpu = probe?.gpu ?? null;
  // A fallback to the CPU shows as Processeur chosen (spec §5.4): the page never claims a GPU the engine does not use.
  const accel = !gpu || cpuFallback(status, prefs.accel) ? 'cpu' : prefs.accel;
  const accelLabel = (a: 'gpu' | 'cpu') => (a === 'gpu' && gpu ? c.accelGpu(shortGpu(gpu)) : c.accelCpu);
  return (
    <>
      {target === null ? (
        <Row label={c.model} error={engineError} hint={<span className="dict-ok"><Icon d={CHECK} size={12} /> {c.modelReady(c.models[m], c.files[m], c.sizes[m])}</span>}>
          <span className="set-inline">{buttons(false)}</span>
        </Row>
      ) : (
        <div className="set-row stack dict-switch">
          <div className="dict-switch-top">
            <div className="set-copy"><span className="set-label">{c.model}</span><span className="set-hint">{c.modelStillUsed(c.models[m], c.files[m])}</span></div>
            <div className="set-inline">{buttons(true)}</div>
          </div>
          <Progress block download={switching} model={target} refusal={refusal?.text ?? null}
            note={c.switchNote(c.models[target], c.models[m], c.sizes[m])}
            title={{ running: pct => c.switchTitle(c.models[target], pct), paused: pct => c.switchPaused(c.models[target], pct) }}
            onResume={() => onResume(target)} onCancel={onCancel} />
        </div>
      )}
      <Row label={c.accel} hint={c.accelHint}>
        {describedBy => <Segmented label={c.accel} describedBy={describedBy} value={accel}
          options={(gpu ? (['gpu', 'cpu'] as const) : (['cpu'] as const)).map(a => ({ value: a, label: accelLabel(a) }))}
          onChange={a => { if (a === prefs.accel) return; setPrefs({ accel: a }); ctx.saved(c.accelSaved(accelLabel(a))); }} />}
      </Row>
    </>
  );
}

/** Board 1's « Avant d'activer »: what turning it on does on this PC, with the probe's values; what the probe could not say is left out. */
function Facts({ probe, model, present }: { probe: VoiceProbe | null | undefined; model: ModelId; present: boolean }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.dictation;
  const fact = (icon: readonly string[], strong: ReactNode, rest: ReactNode) => (
    <li><span className="dict-fact-icon"><Icon d={icon} size={15} /></span><span className="dict-fact-text">{strong !== null && <strong>{strong}</strong>}{rest}</span></li>
  );
  const free = probe ? formatSize(present ? probe.freeBytes : freeAfter(probe), t) : null;
  return (
    <Card title={c.before} hint={c.beforeNote}>
      <ul className="dict-facts">
        {!present && fact(FACT_ICONS.download, c.factDownload.strong(c.sizes[model]), c.factDownload.rest(c.files[model]))}
        {fact(FACT_ICONS.space, probe && free ? c.factSpace.strong(free, driveOf(probe)) : null, <>{probe ? ' ' : ''}{c.factSpace.before} <code>{c.folder}</code> {c.factSpace.after}</>)}
        {probe && (probe.gpu ? fact(FACT_ICONS.chip, c.factGpu.strong, c.factGpu.rest(probe.gpu)) : fact(FACT_ICONS.chip, c.factCpu.strong, c.factCpu.rest))}
        {fact(FACT_ICONS.mic, c.factMic.strong, c.factMic.rest)}
        {fact(FACT_ICONS.lock, c.factPrivate.strong, c.factPrivate.rest)}
      </ul>
    </Card>
  );
}

/** The device list, « Micro par défaut de Windows » first. */
function MicSelect({ value, disabled, onChange }: { value: string | null; disabled?: boolean; onChange?(id: string | null, name: string): void }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.dictation;
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  useEffect(() => { let live = true; void voiceDevices().then(d => { if (live) setDevices(d); }); return () => { live = false; }; }, []);
  return (
    <select className="set-input dict-select" aria-label={c.mic} disabled={disabled} value={value ?? ''}
      onChange={e => { const id = e.target.value || null; onChange?.(id, devices.find(d => d.id === id)?.name ?? c.micDefault); }}>
      <option value="">{c.micDefault}</option>
      {devices.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select>
  );
}

const keysOf = (keys: readonly string[]) => <span className="dict-keys">{keys.map((k, i) => <Kbd key={i}>{k}</Kbd>)}</span>;

/** Board 3's « Utilisation », dimmed until the model is ready. */
function UsageLater({ keys, lang }: { keys: readonly string[]; lang: VoiceLang }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.dictation;
  return (
    <Card title={c.usage} hint={c.usageLater}>
      <fieldset className="set-fieldset dict-later" disabled>
        <legend className="visually-hidden">{c.usage}</legend>
        <Row label={c.hold} hint={c.holdHintLater}>{keysOf(keys)}</Row>
        <Row label={c.lang}>
          <Segmented label={c.lang} value={lang} disabled options={LANGS.map(l => ({ value: l, label: c.langs[l], lang: l === 'en' ? 'en' : undefined }))} onChange={() => {}} />
        </Row>
        <Row label={c.mic}><MicSelect value={null} disabled /></Row>
      </fieldset>
    </Card>
  );
}

/** Board 4's « Utilisation »: every option, each change said by the app's notice. */
function Usage({ ctx, keys }: { ctx: SettingsContext; keys: readonly string[] }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.dictation;
  const isl = t.settings.island;
  const tr = t.session.reply;
  const { prefs, setPrefs } = useDictationPrefs();
  const { level, status } = useVoice();
  const { saved } = ctx;
  const [recording, setRecording] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);
  const [word, setWord] = useState('');
  const [meter, setMeter] = useState<string | null>(null);
  const names = dictationNames(ctx.sessions, ctx.projects).length;

  // The meter runs only while these options are on screen, so only while dictation is on. It is asked again once the model is
  // loaded: the shell refuses it (« dictation is off ») until it has taken the page's turning on into account.
  const loaded = status?.loaded ?? null;
  useEffect(() => {
    let live = true;
    void voiceMeter(true).then(r => { if (live) setMeter(r === 'dictation is off' ? null : r); });
    return () => { live = false; void voiceMeter(false); };
  }, [loaded]);
  // A change of microphone reopens the meter in the shell once the new config is in (asking from here could reach the shell
  // before that config does and open the old one): what it says replaces the row's last answer, a « no microphone » included.
  useEffect(() => onVoice('meter', e => setMeter(e.refusal === 'dictation is off' ? null : e.refusal)), []);

  // Recording, as Settings › Island's: the next combination with Ctrl, Alt or ⊞ becomes the hold key; Escape cancels; one Ledge
  // already uses is refused on the row. The keys are taken before the app's own (Escape would leave Settings).
  const latest = { prefs, setPrefs, saved, t };
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.key === 'Escape') { setRecording(false); setRecError(null); return; }
      const combo = comboOf(e);
      if (combo === null || (!e.ctrlKey && !e.altKey && !e.metaKey)) return;
      const { prefs, setPrefs, saved, t } = latest;
      const hold = holdKeyOf(combo);
      const shown = holdKeys(hold, t).join(' ');
      if (usedByField(combo)) { setRecError(t.settings.dictation.takenByField(shownKeys(combo, t.settings.island.keyNames))); return; }
      const what = takenByLedge(combo, t);
      if (what !== null) { setRecError(t.settings.island.takenByLedge(shownKeys(combo, t.settings.island.keyNames), what)); return; }
      setRecording(false); setRecError(null);
      if (hold === prefs.holdKey) return;
      setPrefs({ holdKey: hold });
      saved(t.settings.dictation.holdSaved(shown));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const addWord = () => {
    const w = word.trim();
    setWord('');
    if (!w || prefs.vocabulary.includes(w)) return;
    setPrefs({ vocabulary: [...prefs.vocabulary, w] });
    saved(c.wordAdded(w));
  };
  const nd = tr.dictateNoDevice;
  const micHint: ReactNode = meter === 'mic-blocked' ? <>{tr.dictateBlocked} <button type="button" className="dict-link" onClick={openMicPrivacy}>{tr.dictateOpenWindows}</button></>
    : meter === 'no-device' ? `${nd.text}${nd.where}${nd.end}`
    : c.micHint;
  const meterError = meter !== null && meter !== 'mic-blocked' && meter !== 'no-device' ? refusalText(meter, 'meter', t) : null;
  const lit = meter === null ? Math.round(Math.min(1, Math.sqrt(Math.max(0, level)) * 2.4) * BARS.length) : 0;

  return (
    <Card title={c.usage}>
      <Row label={c.hold} hint={recording ? isl.recordingHint : c.holdHint} error={recError}>
        <span className="set-inline">
          {recording ? <span className="dict-recording">{isl.press}</span> : keysOf(keys)}
          <Button size="sm" variant="ghost" onClick={() => { setRecError(null); setRecording(r => !r); }}>{recording ? isl.cancel : isl.edit}</Button>
        </span>
      </Row>
      <Row label={c.click} hint={c.clickHint[prefs.clickMode]}>
        {describedBy => <Segmented label={c.click} describedBy={describedBy} value={prefs.clickMode} options={(['toggle', 'hold'] as const).map(v => ({ value: v, label: c.clickModes[v] }))}
          onChange={v => { if (v === prefs.clickMode) return; setPrefs({ clickMode: v }); saved(c.clickSaved(c.clickModes[v])); }} />}
      </Row>
      <Row label={c.lang} hint={c.langHint}>
        {describedBy => <Segmented label={c.lang} describedBy={describedBy} value={prefs.lang} options={LANGS.map(l => ({ value: l, label: c.langs[l], lang: l === 'en' ? 'en' : undefined }))}
          onChange={v => { if (v === prefs.lang) return; setPrefs({ lang: v }); saved(c.langSaved(c.langs[v])); }} />}
      </Row>
      <Row label={c.mic} hint={micHint} error={meterError}>
        <span className="set-inline">
          <span className={meter === null ? 'dict-meter' : 'dict-meter off'} aria-hidden="true">
            {BARS.map((h, i) => <i key={i} className={i < lit ? 'on' : undefined} style={{ height: i < lit ? h : i === lit ? 4 : 3 }} />)}
          </span>
          <MicSelect value={prefs.deviceId} onChange={(id, name) => { setPrefs({ deviceId: id }); saved(c.micSaved(name)); }} />
        </span>
      </Row>
      <SwitchRow label={c.send} hint={c.sendHint} checked={prefs.sendOnRelease} onChange={on => { setPrefs({ sendOnRelease: on }); saved(c.sendSaved(on)); }} />
      <Row label={c.vocabulary} hint={c.vocabularyHint} stack>
        <div className="dict-chips">
          {prefs.vocabulary.map(w => (
            <span key={w} className="dict-chip">{w}
              <button type="button" aria-label={c.removeWord(w)} onClick={() => { setPrefs({ vocabulary: prefs.vocabulary.filter(x => x !== w) }); saved(c.wordRemoved(w)); }}><Icon d={CLOSE} size={12} /></button>
            </span>
          ))}
          {names > 0 && <span className="dict-chip names">{c.names(names)}</span>}
          <input className="dict-add" aria-label={c.addWord} placeholder={c.addWordPlaceholder} value={word} onChange={e => setWord(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addWord(); } }} />
        </div>
      </Row>
    </Card>
  );
}
