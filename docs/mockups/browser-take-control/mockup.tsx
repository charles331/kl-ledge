// Mockup: taking the hand in the agent's own browser, from the « Navigateur » tab of Desktop, to sign in for it. The page,
// its heading and the pane use the app's real classes; the thread is drawn. In the app the page is a filmed image and what
// one does on it goes to the agent's Chrome; here it is a small fake page one can really click and type in.
import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '../../../packages/ui/src/ui/Button';
import { Icon, ICONS } from '../../../packages/ui/src/ui/icons';
import { SHELL_ICONS } from '../../../apps/desktop/src/shell/icons';

type Step = 'asks' | 'hand' | 'tell' | 'after';
type View = 'flow' | 'states' | 'texts';
type PageKind = 'login' | 'in' | 'code';
const HAND = ['M8 13V5.5a1.5 1.5 0 0 1 3 0V12', 'M11 11.5V4a1.5 1.5 0 0 1 3 0v8', 'M14 12V5.5a1.5 1.5 0 0 1 3 0V14', 'M17 9.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-2a7 7 0 0 1-5-2.1L3.7 15.6a1.6 1.6 0 0 1 2.3-2.2L8 15'];
const DONE = 'C’est fait, je suis connecté.';

const page = (kind: PageKind) => `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;height:100vh;font:20px/1.45 system-ui,sans-serif;background:#eef1f6;color:#1b2230;display:grid;place-items:center}
form,.in{width:520px;background:#fff;border:1px solid #d9dfea;border-radius:16px;padding:36px 40px;display:flex;flex-direction:column;gap:14px}
h1{margin:0 0 6px;font-size:28px}label{font-size:17px;color:#58627a}input{width:100%;height:52px;margin-top:6px;padding:0 14px;font:inherit;border:1px solid #c3cbdb;border-radius:9px}
input:focus{outline:3px solid #9db8ff;border-color:#4169e1}button{height:54px;margin-top:8px;border:0;border-radius:9px;background:#3459c9;color:#fff;font:600 20px system-ui;cursor:pointer}
.in{width:900px}.row{display:flex;justify-content:space-between;padding:12px 0;border-top:1px solid #e3e8f1}.row span{color:#58627a}</style></head><body>
<form id="f" ${kind === 'login' ? '' : 'hidden style="display:none"'}><h1>Intranet · Connexion</h1><label>Adresse e-mail<input id="u" autocomplete="off"></label><label>Mot de passe<input type="password" autocomplete="off"></label><button>Se connecter</button></form>
<form ${kind === 'code' ? '' : 'hidden style="display:none"'}><h1>Vérification</h1><label>Code reçu sur votre téléphone<input inputmode="numeric" value="418"></label><button type="button">Valider</button></form>
<div class="in" id="i" ${kind === 'in' ? '' : 'style="display:none"'}><h1>Tableau de bord</h1><div class="row">Rapport de novembre<span>prêt</span></div><div class="row">Rapport de décembre<span>en préparation</span></div><div class="row">Exports<span>12</span></div></div>
<script>f.onsubmit=e=>{e.preventDefault();f.style.display='none';i.style.display='flex';parent.postMessage('signed-in','*')}<\/script></body></html>`;

/** The agent's tab, 1280×800, scaled to fit like the filmed image; `hand`: one can act in it. */
function Frame({ kind, hand = false }: { kind: PageKind; hand?: boolean }): JSX.Element {
  const box = useRef<HTMLSpanElement>(null);
  const [k, setK] = useState(0.4);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const fit = () => setK(Math.min(el.clientWidth / 1280, el.clientHeight / 800));
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, []);
  return <span ref={box} className="mk-fit"><iframe title="Page de l’agent" srcDoc={page(kind)} sandbox="allow-scripts allow-forms" tabIndex={hand ? 0 : -1} scrolling="no" style={{ transform: `translate(-50%, -50%) scale(${k})` }} /></span>;
}

function SideHead({ wide = false, live = true }: { wide?: boolean; live?: boolean }): JSX.Element {
  return (
    <div className="side-head">
      <span className="side-title"><strong>Navigateur</strong></span>
      <div className="browser-switch" role="tablist" aria-label="Contenu du navigateur">
        <button type="button" role="tab" aria-selected="true">{live ? <i className="live-dot" aria-hidden="true" /> : <span className="off-dot" aria-hidden="true" />}{live ? 'Direct' : 'Fermé'}</button>
        <button type="button" role="tab" aria-selected="false">Captures<span className="tab-count mono">2</span></button>
      </div>
      <Button variant="ghost" size="sm" className="side-grow"><Icon d={SHELL_ICONS.split} size={13} />{wide ? 'Réduire' : 'Agrandir'}</Button>
      <Button variant="ghost" size="sm" className="side-close" aria-label="Fermer le volet (Échap)"><Icon d={ICONS.close.d} size={14} /><span>Fermer</span></Button>
    </div>
  );
}

const Address = ({ path = 'connexion', title = 'Connexion' }: { path?: string; title?: string }) => <div className="browser-address"><Icon d={SHELL_ICONS.browser} size={12} /><code>intranet.exemple.be/{path}</code><span className="muted">· {title}</span></div>;

/** Watching, as today, with one more button. */
function Watching({ kind, onTake, last }: { kind: PageKind; onTake?(): void; last: ReactNode }): JSX.Element {
  return (
    <>
      <div className="browser-live-head">
        <span className="browser-live-badge"><i className="live-dot" aria-hidden="true" />Direct</span>
        <span className="browser-driver"><span className="mk-bot" />Otto conduit · lecture seule</span>
        <span className="spacer" />
        <Button variant="outline" size="sm" onClick={onTake} title="Cliquer et taper vous-même dans cette page, par exemple pour vous connecter"><Icon d={HAND} size={13} />Prendre la main</Button>
      </div>
      <Address path={kind === 'in' ? 'rapports' : 'connexion'} title={kind === 'in' ? 'Tableau de bord' : 'Connexion'} />
      <div className="browser-screen live tc-screen"><Frame kind={kind} /></div>
      {last}
    </>
  );
}

/** The user has the hand: blue instead of red, what they do goes to the page. */
function Hand({ kind, signedIn, onBack, warn, dialog, children }: { kind: PageKind; signedIn?: boolean; onBack?(): void; warn?: ReactNode; dialog?: ReactNode; children?: ReactNode }): JSX.Element {
  return (
    <>
      <div className="browser-live-head">
        <span className="tc-badge"><Icon d={HAND} size={12} />Vous avez la main</span>
        <span className="spacer" />
        <Button variant="primary" size="sm" onClick={onBack}>Rendre la main</Button>
      </div>
      <Address path={signedIn ? 'rapports' : 'connexion'} title={signedIn ? 'Tableau de bord' : kind === 'code' ? 'Vérification' : 'Connexion'} />
      {warn ?? <div className="tc-band"><span>Vos clics et votre frappe vont à la page d’Otto. Ledge ne garde pas ce que vous tapez. <kbd>Maj Échap</kbd> rend la main.</span></div>}
      <div className="browser-screen hand tc-screen"><Frame kind={kind} hand />{dialog && <><span className="tc-dim" />{dialog}</>}</div>
      {children}
    </>
  );
}

/** The hand given back: the message that lets the agent go on. */
function Tell({ onSend, onSkip }: { onSend?(text: string): void; onSkip?(): void }): JSX.Element {
  const [text, setText] = useState(DONE);
  return (
    <form className="tc-tell" onSubmit={e => { e.preventDefault(); onSend?.(text); }}>
      <strong>Main rendue. Prévenir Otto ?</strong>
      <div className="tc-tell-row">
        <input value={text} onChange={e => setText(e.target.value)} aria-label="Message pour Otto" />
        <Button variant="ghost" size="sm" onClick={onSkip}>Sans message</Button>
        <Button variant="primary" size="sm" type="submit" disabled={!text.trim()}><Icon d={ICONS.send.d} size={13} />Envoyer</Button>
      </div>
    </form>
  );
}

const Act = ({ text, run = false }: { text: string; run?: boolean }) => <div className={`mk-act${run ? ' mk-hit' : ''}`}><span className={`mk-pip${run ? ' run' : ''}`} /><span className="mk-verb">Navigateur</span><code>{text}</code></div>;
const Last = ({ verb, object, ago }: { verb: string; object?: string; ago: string }) => <div className="browser-last"><span className="browser-verb">{verb}</span>{object && <code>« {object} »</code>}<span className="muted">· {ago}</span><span className="spacer" /><Button variant="ghost" size="sm"><Icon d={SHELL_ICONS.thread} size={13} />dans le fil</Button></div>;

function Thread({ sent }: { sent: string | null }): JSX.Element {
  return (
    <div className="messages mk-thread">
      <div className="mk-you"><small className="muted">Vous</small><div>Récupère le rapport de novembre sur l’intranet.</div></div>
      <Act text="ouvre intranet.exemple.be/rapports" /><Act text="capture" />
      <div className="mk-say"><div className="mk-say-who"><span className="mk-bot" />Otto</div><p>L’intranet demande une connexion. La page est ouverte : prenez la main dans l’onglet Navigateur, connectez-vous, puis dites-moi quand c’est fait.</p></div>
      {sent !== null && <><div className="mk-you"><small className="muted">Vous</small><div>{sent}</div></div><Act text="lit la page" /><Act text="clique « Rapport de novembre »" run /></>}
    </div>
  );
}

const INTRO: Record<Step, ReactNode> = {
  asks: <>Otto est bloqué sur une connexion et le dit dans le fil. L’onglet <b>Navigateur</b> montre sa page, en lecture seule comme aujourd’hui, avec un bouton en plus : <b>Prendre la main</b>. <b>Cliquez dessus.</b></>,
  hand: <>Le volet s’agrandit pour que la page soit lisible, le cadre passe du rouge au bleu. <b>Essayez : cliquez dans les champs, tapez, puis « Se connecter »</b>. Ensuite, <b>Rendre la main</b>.</>,
  tell: <>La page repasse en lecture seule et le volet reprend sa taille. Ledge propose un message tout prêt, modifiable. <b>Envoyer</b> l’écrit dans le fil, comme si vous l’aviez tapé.</>,
  after: <>Otto reprend dans la même page, déjà connecté.</>
};

function Flow({ step, setStep }: { step: Step; setStep(s: Step): void }): JSX.Element {
  const [signed, setSigned] = useState(false);
  const [sent, setSent] = useState<string | null>(DONE);
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.data === 'signed-in') setSigned(true); };
    addEventListener('message', on); return () => removeEventListener('message', on);
  }, []);
  useEffect(() => { if (step === 'asks') setSigned(false); if (step !== 'tell') setQuiet(false); }, [step]);
  const hand = step === 'hand';
  return (
    <>
      <p className="mk-intro">{INTRO[step]}</p>
      <div className="mk-app wide">
        <section className="conversation session-page">
          <div className="pane-heading">
            <div className="view-switch" role="tablist"><button type="button" role="tab" aria-selected="true"><Icon d={SHELL_ICONS.thread} size={13} />Fil</button><button type="button" role="tab" aria-selected="false"><Icon d={SHELL_ICONS.terminal} size={13} />Terminal</button></div>
            <span className="pane-meta mono">Local · intranet</span><span className="spacer" />
            <button type="button" className="kids-pill browser-pill browser-pill-live"><i className="live-dot" aria-hidden="true" />Navigateur<span className="browser-pill-state">· direct</span></button>
          </div>
          <div className="session-split has-pane" style={{ '--split': hand ? '74%' : '50%' } as React.CSSProperties}>
            <div className="session-main"><Thread sent={step === 'after' ? sent : null} /></div>
            <div className="split-handle" role="separator" />
            <aside className="side-pane"><SideHead wide={hand} /><div className="side-body browser-live">
              {hand ? <Hand kind="login" signedIn={signed} onBack={() => setStep('tell')} />
                : <Watching kind={step === 'asks' ? 'login' : 'in'} onTake={() => setStep('hand')}
                  last={step === 'tell' && !quiet ? <Tell onSend={t => { setSent(t); setStep('after'); }} onSkip={() => setQuiet(true)} />
                    : step === 'after' ? <Last verb="Clique" object="Rapport de novembre" ago="il y a 1 s" /> : <Last verb="Capture" ago="il y a 40 s" />} />}
            </div></aside>
          </div>
        </section>
      </div>
    </>
  );
}

const Mini = ({ title, text, live, children }: { title: string; text: ReactNode; live?: boolean; children: ReactNode }) => (
  <figure className="mk-mini"><figcaption><strong>{title}</strong><span>{text}</span></figcaption><aside className="side-pane mk-mini-pane"><SideHead live={live} /><div className="side-body browser-live">{children}</div></aside></figure>
);

function States(): JSX.Element {
  return (
    <div className="tc-grid">
      <Mini title="Otto agit pendant que vous avez la main" text="Ledge ne bloque pas l’agent. Le bandeau passe en orange et dit ce qu’il a fait ; vous gardez la main.">
        <Hand kind="login" warn={<div className="tc-band warn" role="status"><Icon d={ICONS.warning.d} size={14} /><span>Otto agit aussi sur cette page : clique « Se connecter ». Vos actions peuvent se mélanger.</span></div>} />
      </Mini>
      <Mini title="La connexion ouvre une autre fenêtre" text="Fenêtre SSO ou code de vérification : l’image suit la nouvelle fenêtre, et vous gardez la main. Elle revient à la page d’avant quand la fenêtre se ferme.">
        <Hand kind="code" />
      </Mini>
      <Mini title="La page pose une question" text="Une boîte « OK / Annuler » n’est pas dans l’image et fige la page. Ledge la montre lui-même, seulement pendant que vous avez la main.">
        <Hand kind="login" dialog={<div className="tc-dialog" role="alertdialog" aria-label="Message de la page"><strong>intranet.exemple.be demande</strong><p>Une session est déjà ouverte ailleurs. La fermer et continuer ici ?</p><div className="tc-dialog-btns"><Button variant="outline" size="sm">Annuler</Button><Button variant="primary" size="sm">OK</Button></div></div>} />
      </Mini>
      <Mini title="Le navigateur se ferme" text="Otto l’a fermé, ou sa session s’est arrêtée : vous n’avez plus la main, l’onglet passe sur « Fermé » comme aujourd’hui, et un avis le dit." live={false}>
        <div className="browser-live-head"><span className="browser-closed-badge"><span className="off-dot" aria-hidden="true" />Navigateur fermé à 14:58</span><span className="spacer" /><Button variant="outline" size="sm"><Icon d={ICONS.external.d} size={13} />Ouvrir dans mon navigateur</Button></div>
        <Address />
        <div className="tc-band warn" role="status"><Icon d={ICONS.warning.d} size={14} /><span>Le navigateur d’Otto s’est fermé : vous n’avez plus la main.</span></div>
        <div className="browser-screen closed tc-screen"><Frame kind="login" /><span className="browser-stamp">Dernière image · vue à 14:58</span></div>
      </Mini>
    </div>
  );
}

const Row = ({ a, b }: { a: ReactNode; b: ReactNode }) => <tr><td>{a}</td><td>{b}</td></tr>;
function Texts(): JSX.Element {
  return (
    <div className="tc-cols">
      <section className="mk-card"><h3 className="mk-kicker">Comment ça se comporte</h3><table className="mk-can tc-table"><tbody>
        <Row a="Rendre la main" b="Le bouton, Maj Échap, fermer le volet, passer sur « Captures » ou changer de session. Le message n’est proposé qu’avec le bouton ou Maj Échap." />
        <Row a="Clavier" b="Tant que l’image a le focus, toutes les touches vont à la page, Échap compris. Ctrl V y colle votre presse-papiers." />
        <Row a="Deux fenêtres Ledge" b="Une seule a la main. La reprendre dans l’autre la retire à la première." />
        <Row a="Ce que vous tapez" b="Va du poste au navigateur de l’agent par la liaison locale de Ledge. Ni journal, ni fil. L’image suit la page : un mot de passe y reste en points." />
        <Row a="Ce que sait l’agent" b="Ledge lui dit, au début de sa session, qu’il peut laisser la page ouverte et vous demander de prendre la main, au lieu d’ouvrir une autre fenêtre." />
        <Row a="Une fois connecté" b="L’agent agit avec votre compte sur ce site, tant que la connexion dure dans son navigateur." />
      </tbody></table></section>
      <section className="mk-card"><h3 className="mk-kicker">Essayé sur un navigateur jetable</h3><table className="mk-can tc-table"><tbody>
        <Row a={<span className="ok">Marche</span>} b="Clic, frappe (é, @, €), mot de passe, Tab, molette, liste déroulante, calendrier, fenêtre SSO, boîte OK / Annuler. La saisie et la boîte ont aussi été essayées à côté du vrai Playwright MCP, qui voit le résultat." />
        <Row a={<span className="no">Pas dans ce lot</span>} b="Choisir un fichier : la demande va à l’agent, qui peut la traiter. Fenêtre mot de passe du navigateur (« Basic ») : la page échoue avant de s’afficher." />
        <Row a={<span className="ask">Pas essayé</span>} b="Passkey et Windows Hello, certificat client, navigateur d’un siège OMP, téléphone, autre machine. Un site peut aussi refuser un navigateur piloté." />
      </tbody></table></section>
    </div>
  );
}

function App(): JSX.Element {
  // Captures drive the mockup from the URL: ?view=flow&step=hand&theme=light
  const q = new URLSearchParams(location.search);
  const [theme, setTheme] = useState(q.get('theme') ?? 'dark');
  const [view, setView] = useState<View>((q.get('view') as View) ?? 'flow');
  const [step, setStep] = useState<Step>((q.get('step') as Step) ?? 'asks');
  document.documentElement.dataset.theme = theme;
  const seg = <T extends string>(all: [T, string][], on: T, set: (v: T) => void) => <div className="mk-seg" role="radiogroup">{all.map(([v, l]) => <button key={v} role="radio" aria-checked={on === v} onClick={() => set(v)}>{l}</button>)}</div>;
  return (
    <>
      <div className="mk-bar"><strong>Maquette · Prendre la main dans le navigateur de l’agent</strong>{seg<View>([['flow', '1 · Parcours'], ['states', '2 · Cas particuliers'], ['texts', '3 · Règles et limites']], view, setView)}<span className="mk-fill" />{seg([['dark', 'Sombre'], ['light', 'Clair']], theme, setTheme)}</div>
      {view === 'flow' && <div className="mk-bar mk-bar2">{seg<Step>([['asks', 'a · Otto demande'], ['hand', 'b · Vous avez la main'], ['tell', 'c · Main rendue'], ['after', 'd · Otto reprend']], step, setStep)}</div>}
      <main className="mk-main">{view === 'flow' ? <Flow step={step} setStep={setStep} /> : view === 'states' ? <States /> : <Texts />}</main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
