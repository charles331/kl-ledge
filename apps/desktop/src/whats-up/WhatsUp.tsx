import { useEffect, useId, useMemo, useReducer, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import { useI18n } from '../i18n/lang';
import { openWhatsNew } from '../update/whatsNewView';
import { clipsOf, clock, footerOf, itemText, startPlayer, stepPlayer, type Clip } from './player';
import { markWhatsUpSeen } from './seen';
import { closeWhatsUp, useWhatsUp, type WhatsUpView } from './whatsUpView';
import '../styles/whats-up.css';

/** The mockup's line icons (docs/mockups/ledge-whats-up.html, `I`). */
const svg = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const SPARK = <svg viewBox="0 0 24 24" strokeWidth={2} {...svg}><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg>;
const PLAY = <svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l12.5-7.5z" /></svg>;
const PAUSE = <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4" height="15" rx="1" /><rect x="14" y="4.5" width="4" height="15" rx="1" /></svg>;
const REPLAY = <svg viewBox="0 0 24 24" strokeWidth={2.2} {...svg}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>;
const PREV = <svg viewBox="0 0 24 24" strokeWidth={2.2} {...svg}><path d="m15 18-6-6 6-6" /></svg>;
const NEXT = <svg viewBox="0 0 24 24" strokeWidth={2.2} {...svg}><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
const CHECK = <svg viewBox="0 0 24 24" width="12" height="12" strokeWidth={3} {...svg}><path d="m5 12 5 5 9-10" /></svg>;
const CLOSE = <svg viewBox="0 0 24 24" strokeWidth={2} {...svg}><path d="M6 6l12 12M18 6 6 18" /></svg>;
const NOTES = <svg viewBox="0 0 24 24" strokeWidth={2} {...svg}><path d="M5 3h10l4 4v14H5z" /><path d="M9 12h6M9 16h6" /></svg>;
const FILM = <svg viewBox="0 0 24 24" strokeWidth={1.8} {...svg}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18M3 15h18M8 5v4M16 5v4M8 15v4M16 15v4" /><path d="m4 4 16 16" /></svg>;
/** The play icon of « Revoir What's up ? » (mockup state 7). */
export const WHATS_UP_PLAY = <svg viewBox="0 0 24 24" width="14" height="14" strokeWidth={2} {...svg}><polygon points="6 4 20 12 6 20 6 4" /></svg>;

/** Each clip's length from its metadata (the manifest carries none): null until known, and for a clip that does not load. */
function useDurations(clips: readonly Clip[]): ReadonlyArray<number | null | undefined> {
  const [d, setD] = useState<Array<number | null | undefined>>(() => clips.map(() => undefined));
  useEffect(() => {
    const vids = clips.map((c, i) => {
      const v = document.createElement('video');
      v.preload = 'metadata'; v.muted = true;
      const put = (x: number | null) => setD(p => { const n = [...p]; n[i] = x; return n; });
      v.onloadedmetadata = () => put(Number.isFinite(v.duration) ? v.duration : null);
      v.onerror = () => put(null);
      v.src = c.item.video;
      return v;
    });
    return () => { for (const v of vids) { v.onloadedmetadata = null; v.onerror = null; v.removeAttribute('src'); v.load(); } };
  }, [clips]);
  return d;
}

/** The page on screen, if any. */
export function WhatsUp(): JSX.Element | null {
  const v = useWhatsUp();
  return v ? <WhatsUpPage key={`${v.show.app}:${v.startup}`} view={v} /> : null;
}

/** « What's up ? » (docs/mockups/ledge-whats-up.html, states 1 to 6): a sheet over the IDE, the clip in front with its controls and
 *  text, the release's list beside it (more than one clip), the box « Ne plus afficher pour cette version » (checked, D2), the
 *  release notes, and Précédente / Passer / Suivant / Terminer. ← → move, Space plays or pauses, Escape closes. */
function WhatsUpPage({ view }: { view: WhatsUpView }): JSX.Element {
  const { t, lang } = useI18n();
  const c = t.whatsUp;
  const { show } = view;
  const clips = useMemo(() => clipsOf(show.releases), [show.releases]);
  const [s, send] = useReducer(stepPlayer, clips.length, startPlayer);
  const [keep, setKeep] = useState(true);
  const [time, setTime] = useState({ at: 0, of: 0 });
  const durations = useDurations(clips);
  const video = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLElement>(null);
  const titleId = useId();
  const clip = clips[s.index]!;
  const broken = s.broken.includes(s.index);
  const foot = footerOf(s);
  const grouped = show.releases.length > 1;
  const text = itemText(clip.item, lang);
  const file = clip.item.video.split('/').pop() ?? clip.item.video;

  const known = durations.every(d => d !== undefined);
  const total = durations.reduce<number>((a, d) => a + (d ?? 0), 0);
  const lead = grouped ? c.skipped(show.from ?? '', show.app, clips.length) : show.from ? c.since(clips.length, show.from) : c.count(clips.length);
  const sub = known && total > 0 ? `${lead} · ${clock(total)}` : lead;

  const close = () => {
    if (view.startup && keep) markWhatsUpSeen(show.app);
    closeWhatsUp();
  };
  const notes = () => { close(); openWhatsNew(view.notes); };

  // Focus comes into the sheet, and goes back where it was on close (as the Modal does).
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => { box.current?.focus(); return () => { if (before?.isConnected) before.focus(); }; }, [before]);

  // The video plays when the state says so; a refused play() (a codec WebView2 lacks) shows as state 5 through its error event.
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (s.playing) { if (el.ended) el.currentTime = 0; void el.play().catch(() => {}); } else el.pause();
  }, [s.playing, s.index]);

  // The track and the time follow the video at the display's pace while it plays.
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let raf = 0;
    const read = () => setTime({ at: el.currentTime, of: Number.isFinite(el.duration) ? el.duration : 0 });
    const loop = () => { read(); raf = requestAnimationFrame(loop); };
    read();
    if (s.playing) raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [s.playing, s.index]);

  const of = time.of || durations[s.index] || 0;
  const pct = s.ended ? 1 : of > 0 ? Math.min(1, time.at / of) : 0;

  const onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowRight' && !foot.single) { e.preventDefault(); send({ type: 'next' }); }
    else if (e.key === 'ArrowLeft' && !foot.single) { e.preventDefault(); send({ type: 'prev' }); }
    else if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'INPUT') { e.preventDefault(); send({ type: 'toggle' }); }
  };
  const seek = (x: number, el: HTMLElement) => {
    const v = video.current;
    if (!v || broken || !of) return;
    const r = el.getBoundingClientRect();
    v.currentTime = Math.max(0, Math.min(1, (x - r.left) / r.width)) * of;
    setTime({ at: v.currentTime, of });
    if (s.ended) send({ type: 'toggle' });
  };
  const stage = broken ? 'broken' : s.playing ? 'playing' : s.ended ? 'paused ended' : 'paused';

  return (
    <div className="wu-scrim">
      <section ref={box} className={`wu${foot.single ? ' one' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKey}>
        <header className="wu-h">
          <div className="wu-spark" aria-hidden="true">{SPARK}</div>
          <div>
            <h2 id={titleId}>{c.title}<span className="wu-vpill">{show.releases[0]?.version ?? show.app}</span></h2>
            <div className="wu-sub">{sub}</div>
          </div>
          <span className="wu-fill" />
          <button type="button" className="wu-x" title={c.close} aria-label={c.close} onClick={close}>{CLOSE}</button>
        </header>
        <div className="wu-b">
          <div className="wu-main">
            <div className={`wu-stage ${stage}`}>
              {!broken && (
                <video key={s.index} ref={video} src={clip.item.video} poster={clip.item.poster} muted playsInline preload="auto" autoPlay={s.playing}
                  onEnded={() => send({ type: 'ended' })} onError={() => send({ type: 'error' })} />
              )}
              {broken && clip.item.poster && <img className="wu-poster" src={clip.item.poster} alt="" />}
              {!broken && !s.playing && (
                <button type="button" className="wu-bigplay" title={c.playBig} aria-label={c.playBig} onClick={() => send({ type: 'toggle' })}>
                  <span>{s.ended ? REPLAY : PLAY}</span>
                </button>
              )}
              {broken && !clip.item.poster && (
                <div className="wu-err" role="status"><div>{FILM}<b>{c.unreadable}</b>{c.unreadableBody(file)}</div></div>
              )}
            </div>
            <div className="wu-ctrl">
              <button type="button" className="wu-ib" title={s.playing ? c.pause : c.play} aria-label={s.playing ? c.pause : c.play} disabled={broken} onClick={() => send({ type: 'toggle' })}>
                {s.playing ? PAUSE : s.ended ? REPLAY : PLAY}
              </button>
              <div className="wu-track" role="slider" aria-label={c.seek} aria-valuemin={0} aria-valuemax={Math.round(of)} aria-valuenow={Math.round(pct * of)}
                onClick={e => seek(e.clientX, e.currentTarget)}>
                <i style={{ width: `${pct * 100}%` }} /><b style={{ left: `${pct * 100}%` }} />
              </div>
              <span className="wu-time">{clock(pct * of)} / {clock(of)}</span>
            </div>
            <div className="wu-cur" aria-live="polite">
              {!foot.single && <div className="wu-k">{grouped ? `${clip.version} · ` : ''}{c.position(s.index + 1, clips.length)}</div>}
              <h3>{text.title}</h3>
              <p>{text.text}</p>
            </div>
          </div>
          {!foot.single && (
            <div className="wu-list">
              <div className="wu-lh"><b>{c.inRelease}</b><span className="wu-fill" /><span className="wu-mono">{s.index + 1} / {clips.length}</span></div>
              {clips.map((x, k) => {
                const on = k === s.index;
                const seen = !on && s.seen.includes(k);
                const d = durations[k];
                return (
                  <div key={`${x.version}:${x.item.id}`} className="wu-row">
                    {grouped && (k === 0 || clips[k - 1]!.version !== x.version) && <div className="wu-grp">{x.version}</div>}
                    <button type="button" className={`wu-it${on ? ' on' : ''}${seen ? ' seen' : ''}`} aria-current={on ? 'true' : undefined} onClick={() => send({ type: 'go', index: k })}>
                      <span className="wu-n">{seen ? CHECK : k + 1}</span>
                      <span className="wu-tt">{itemText(x.item, lang).title}</span>
                      <span className="wu-d">{typeof d === 'number' ? clock(d) : ''}</span>
                      {on && <span className="wu-mp"><i style={{ width: `${pct * 100}%` }} /></span>}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <footer className="wu-f">
          <label className="wu-chk"><input type="checkbox" checked={keep} onChange={e => setKeep(e.target.checked)} />{c.keep}</label>
          <span className="wu-sep" />
          <button type="button" className="wu-lnk" onClick={notes}>{NOTES}{c.notes}</button>
          <span className="wu-fill" />
          {foot.single ? <button type="button" className="wu-btn pri" onClick={close}>{c.closeOne}</button> : <>
            {foot.prev && <button type="button" className="wu-btn ghost" title={c.prevTitle} onClick={() => send({ type: 'prev' })}>{PREV}{c.prev}</button>}
            {foot.skip && <button type="button" className="wu-btn ghost" onClick={close}>{c.skip}</button>}
            {foot.primary === 'finish'
              ? <button type="button" className="wu-btn pri" title={c.finishTitle} onClick={close}>{c.finish}</button>
              : <button type="button" className="wu-btn pri" title={c.nextTitle} onClick={() => send({ type: 'next' })}>{c.next}<span className="wu-st">{s.index + 2}/{clips.length}</span>{NEXT}</button>}
          </>}
        </footer>
      </section>
    </div>
  );
}
