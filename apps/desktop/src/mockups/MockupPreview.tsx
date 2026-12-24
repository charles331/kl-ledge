import { useCallback, useContext, useEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { useCardDetail } from '@ledge/fleet/openrigBoard';
import type { Mockup, MockupFile } from '@ledge/protocol';
import { useI18n } from '../i18n/lang';
import type { Tab } from '../workspace/model';
import { MockupsContext, useMockupActions } from './actions';
import { metaParts, parseMockupRef, remoteOrigin, showable, stepIn, type MockupOrigin } from './model';
import { keepList, knownList, moveMockup } from './open';
import { useSessionMockups } from './useMockups';

/** The page a mockup's URL gives: 'ok', 'gone' (404: its key lost after a daemon restart, or the file deleted), or 'unknown' (no
 *  answer readable: an older daemon without CORS, the network). Only a 404 says gone; anything else lets the page try. */
export async function probe(url: string): Promise<'ok' | 'gone' | 'unknown'> {
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return r.status === 404 ? 'gone' : 'ok';
  } catch { return 'unknown'; }
}

/** The list of the tab's origin: a session's (`mockups.list`), or a mission card's detail. The list the tab was opened with shows
 *  meanwhile. `again()` reads it once more and resolves with it (the preview's 404). */
function useOriginList(client: DaemonClient, origin: MockupOrigin): { list: readonly Mockup[]; ready: boolean; again(): Promise<readonly Mockup[] | null> } {
  // All of the project's mockups (`all`): the tab may show one opened from « Voir toutes », or restored after a restart (review-qa 1).
  const session = useSessionMockups(client, origin.kind === 'session' ? origin.id : '', origin.kind === 'session', 0, true);
  const reload = session.reload;
  const againSession = useCallback(() => reload(), [reload]);
  const known = knownList(origin);
  // A card's detail is asked only when the tab has no list (after a restart) or asks again (a 404): opening a card counts its news seen.
  const [cardRev, setCardRev] = useState(known ? 0 : 1);
  const card = useCardDetail(client, origin.kind === 'card' ? origin.machine : 'local', origin.kind === 'card' && cardRev > 0 ? origin.card : null, cardRev);
  const cardList = card.detail ? card.detail.mockups ?? [] : undefined;
  const waitCard = useRef<((l: readonly Mockup[] | null) => void) | null>(null);
  // Stable, as the session's: the preview's probe must not start over on each render (review-qa 2).
  const againCard = useCallback(() => new Promise<readonly Mockup[] | null>(done => {
    waitCard.current = done; setCardRev(r => r + 1);
    setTimeout(() => { if (waitCard.current === done) { waitCard.current = null; done(null); } }, 10_000);
  }), []);
  useEffect(() => {
    if (cardList === undefined) return;
    keepList(origin, cardList);
    waitCard.current?.(cardList);
    waitCard.current = null;
  }, [cardList, origin]);
  if (origin.kind === 'session') {
    if (session.ready) keepList(origin, session.items);
    return { list: session.ready ? session.items : known ?? [], ready: session.ready, again: againSession };
  }
  return { list: cardList ?? known ?? [], ready: cardList !== undefined || !!known, again: againCard };
}

/** A page an agent wrote runs its scripts, opens its links and keeps its own origin (127.0.0.1:47831, another origin than Desktop's),
 *  but cannot navigate Ledge's window (review-qa 7): no `allow-top-navigation`. */
export const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals';

type View = { kind: 'page' } | { kind: 'export' } | { kind: 'grid' } | { kind: 'shot'; i: number };

export interface MockupPreviewProps { tab: Tab; client: DaemonClient }

/** The preview tab (card 4, A; card 5 for a canvas; design-ux's answers for « Page | Captures » and « Introuvable »): the bar (‹ › through
 *  the origin's list, the name and its line, « Page | Captures · n », « Copier le chemin », « Ouvrir dans le navigateur ») over the live
 *  page, the screenshots, a canvas's state or « Introuvable ». A 404 reads the list once more, silently, then says « Introuvable ». */
export function MockupPreview({ tab, client }: MockupPreviewProps): JSX.Element {
  const { t, lang } = useI18n();
  const c = t.mockups;
  // Kept while the tab's ref is the same (review-qa 5): the card's list is waited for by this origin.
  const parsed = useMemo(() => parseMockupRef(tab.ref), [tab.ref]);
  const origin = useMemo<MockupOrigin>(() => parsed?.origin ?? { kind: 'session', id: '' }, [parsed]);
  const path = parsed?.path ?? '';
  const { list, ready, again } = useOriginList(client, origin);
  const { store } = useContext(MockupsContext);
  const act = useMockupActions(remoteOrigin(origin));
  const listed = list.find(m => m.path === path);
  const [gone, setGone] = useState(false);
  const [view, setView] = useState<View>({ kind: 'page' });
  useEffect(() => { setGone(false); setView({ kind: 'page' }); }, [path]);

  // A 404 (a lost key, a file deleted meanwhile): the list once more, then « Introuvable » if the page is still not there.
  const url = listed && showable(listed) ? listed.url! : null;
  const retried = useRef<string | null>(null);
  const againRef = useRef(again);
  againRef.current = again;
  useEffect(() => {
    // A new URL (the list read again after a 404) is tried afresh.
    setGone(false);
    if (!url) return;
    let off = false;
    void probe(url).then(async p => {
      if (off || p !== 'gone') return;
      if (retried.current === path) { setGone(true); return; }
      retried.current = path;
      const fresh = await againRef.current();
      const m = fresh?.find(x => x.path === path);
      if (off) return;
      if (!m || !showable(m)) { setGone(true); return; }
      // The same URL again (the file deleted, its key still alive): one more look decides. A new URL reruns this effect.
      if (m.url === url && (await probe(url)) === 'gone' && !off) setGone(true);
    });
    return () => { off = true; };
  }, [url, path]);

  const m: Mockup = listed ?? { path, name: path.slice(path.lastIndexOf('/') + 1), kind: 'html', source: origin.kind === 'card' ? 'evidence' : 'project', missing: true };
  const lost = gone || !!m.missing || (ready && !listed);
  const shots = lost ? [] : m.shots ?? [];
  const step = (by: 1 | -1) => { const to = stepIn(list, path, by); if (to && store) moveMockup(store, tab, origin, to); };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && view.kind === 'shot') { e.preventDefault(); setView({ kind: 'grid' }); }
    else if (view.kind === 'shot' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); setView({ kind: 'shot', i: (view.i + (e.key === 'ArrowLeft' ? -1 : 1) + shots.length) % shots.length }); }
  };
  const onShots = view.kind === 'grid' || view.kind === 'shot';
  const canvas = m.kind === 'canvas' && !lost;
  const parts = lost ? [] : metaParts(m, c, lang);

  const body = (): JSX.Element => {
    if (lost) return (
      <div className="mk-pv-center"><div className="mk-empty" role="status">
        <h4>{c.goneTitle}</h4><p>{c.goneBody}</p>
        <div className="mk-row-btns"><button type="button" onClick={() => act.copy(m)}>{c.copy}</button></div>
      </div></div>
    );
    if (view.kind === 'grid') return (
      <div className="mk-grid" role="list">{shots.map((s, i) => (
        <button key={s.path} type="button" role="listitem" onClick={() => setView({ kind: 'shot', i })} title={s.path}>
          {s.url ? <img src={s.url} alt="" loading="lazy" /> : null}<span>{s.name}</span>
        </button>
      ))}</div>
    );
    if (view.kind === 'shot') {
      const s = shots[view.i] as MockupFile | undefined;
      const go = (d: number) => setView({ kind: 'shot', i: (view.i + d + shots.length) % shots.length });
      return (
        <div className="mk-shot">
          <button type="button" aria-label={c.prevShot} onClick={() => go(-1)} disabled={shots.length < 2}>‹</button>
          {s?.url ? <img src={s.url} alt={s.name} /> : <span>{s?.name}</span>}
          <button type="button" aria-label={c.nextShot} onClick={() => go(1)} disabled={shots.length < 2}>›</button>
          <span className="mk-shot-n">{c.shotOf(view.i + 1, shots.length)}</span>
        </div>
      );
    }
    if (canvas && view.kind === 'export' && m.export?.url) return <div className="mk-pv-view"><iframe title={m.export.name} src={m.export.url} sandbox={SANDBOX} /></div>;
    if (canvas) return (
      <div className="mk-pv-center"><div className="mk-empty" role="status">
        <h4>{c.canvasTitle}</h4><p>{c.canvasBody}</p>
        {m.export && <p>{c.exportNext}</p>}
        {shots.length > 0 && <><p style={{ margin: '0 0 4px' }}>{c.canvasShots(shots.length)}</p>
          <div className="mk-thumbs">{shots.slice(0, 3).map(s => (s.url ? <img key={s.path} src={s.url} alt="" /> : null))}</div></>}
        <div className="mk-row-btns">
          {m.export?.url && <button type="button" className="p" onClick={() => setView({ kind: 'export' })}>{c.openExport}</button>}
          {shots.length > 0 && <button type="button" className={m.export?.url ? undefined : 'p'} onClick={() => setView({ kind: 'grid' })}>{c.seeShots}</button>}
          <button type="button" onClick={() => void act.folder(m)}>{c.openFolder}</button>
          <button type="button" onClick={() => act.copy(m)}>{c.copy}</button>
        </div>
      </div></div>
    );
    if (!url) return <div className="mk-pv-center" />;
    return m.kind === 'png'
      ? <div className="mk-pv-img"><img src={url} alt={m.name} /></div>
      : <div className="mk-pv-view"><iframe title={m.name} src={url} sandbox={SANDBOX} /></div>;
  };

  return (
    <section className="mk-pv" aria-label={m.name} onKeyDown={keys}>
      <div className="mk-pv-bar">
        <span className="mk-nav">
          <button type="button" aria-label={c.prevMockup} title={c.prevMockup} disabled={list.length < 2} onClick={() => step(-1)}>‹</button>
          <button type="button" aria-label={c.nextMockup} title={c.nextMockup} disabled={list.length < 2} onClick={() => step(1)}>›</button>
        </span>
        <span className="mk-nm" title={m.path}>{m.name}</span>
        {parts.length > 0 && <span className="mk-mt">{parts.map(p => (p.dim ? `${p.text} ${p.dim}` : p.text)).join(' · ')}</span>}
        <span className="mk-fill" />
        {shots.length > 0 && !canvas && (
          <span className="mk-seg" role="group">
            <button type="button" aria-pressed={!onShots} onClick={() => setView({ kind: 'page' })}>{c.page}</button>
            <button type="button" aria-pressed={onShots} onClick={() => setView({ kind: 'grid' })}>{c.shotsTab(shots.length)}</button>
          </span>
        )}
        <button type="button" onClick={() => act.copy(view.kind === 'export' && m.export ? m.export : m)}>{c.copy}</button>
        {!lost && !canvas && url && <button type="button" className="p" onClick={() => void act.browser(m)}>{c.openBrowser}</button>}
        {canvas && view.kind === 'export' && m.export?.url && <button type="button" className="p" onClick={() => void act.browser(m.export!)}>{c.openBrowser}</button>}
      </div>
      {body()}
    </section>
  );
}
