// Settings › Raccourcis clavier and Settings › Île, as a design mockup: the real Settings shell, cards, rows, key recorder and
// toast of Ledge Desktop, with the shortcuts made real (global keys versus island keys, the reopen shortcut applied at once,
// conflicts). Nothing here is app code; the bar at the top is a mockup control, outside the window.
import { useEffect, useId, useState, type JSX, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@ledge/ui/ui/Button';
import { Kbd } from '@ledge/ui/ui/Kbd';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import '../../../apps/desktop/src/styles/app.css';
import '../../../apps/desktop/src/styles/atelier-skin.css';
import '../../../apps/desktop/src/styles/atelier-tree.css';
import { applyAccent } from '@ledge/ui/accent';
import { applySkin } from '@ledge/ui/skin';
import { LangProvider, useI18n } from '../../../apps/desktop/src/i18n/lang';
import { loadMessages, type Lang } from '../../../apps/desktop/src/i18n/messages';
import { Card, Row, SwitchRow } from '../../../apps/desktop/src/settings/controls';
import { Toast } from '../../../apps/desktop/src/shell/Toast';
import { SHELL_ICONS } from '../../../apps/desktop/src/shell/icons';
import './shortcuts.css';

/* ── The Settings shell (SettingsPage.tsx): its sections and their icons. ── */

type Section = 'general' | 'workspace' | 'appearance' | 'island' | 'notifications' | 'sounds' | 'machines' | 'mobile' | 'projects' | 'notes' | 'shortcuts' | 'about';
const ORDER: readonly Section[] = ['general', 'workspace', 'appearance', 'island', 'notifications', 'sounds', 'machines', 'mobile', 'projects', 'notes', 'shortcuts', 'about'];
const SECTION_ICONS: Record<Section, readonly string[]> = {
  general: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'],
  workspace: ['M3 4h18v16H3z', 'M12 4v16'],
  appearance: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 3v18'],
  island: ['M3 5h18v14H3z', 'M9 5h6v1.5a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 9 6.5z'],
  notifications: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
  sounds: ['M11 5 6 9H2v6h4l5 4V5Z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M19 5a10 10 0 0 1 0 14'],
  machines: ['M3 4h18v12H3z', 'M12 16v4', 'M8 20h8'],
  mobile: ['M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M11 18h2'],
  projects: ICONS.folder.d,
  notes: ['M6 3h9l3 3v15H6z', 'M9 9h6', 'M9 13h6', 'M9 17h4'],
  shortcuts: ['M2 6h20v12H2z', 'M6 10h.01', 'M10 10h.01', 'M14 10h.01', 'M18 10h.01', 'M7 14h10'],
  about: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 16v-4', 'M12 8h.01']
};

/* ── The new and changed strings (everything else comes from the real catalogue, t.*). ── */

const NEW = {
  fr: {
    globalNote: 'Ledge réserve ces combinaisons dans tout Windows, même quand Ledge Desktop est fermé dans la zone de notification : les autres applications ne les reçoivent plus.',
    theme: 'Thème de l’île, clair ou sombre',
    islandTitle: 'Dans l’île',
    islandNote: (keys: string) => `Quand une carte de l’île est ouverte et a le focus : après ${keys}, ou un clic sur l’île. Les lettres n’agissent jamais pendant la saisie d’une réponse.`,
    islandRows: {
      yn: 'Autoriser / refuser la demande, si les réponses rapides sont activées',
      digits: 'Choisir une réponse proposée',
      open: 'Ouvrir dans Ledge Desktop',
      dnd: 'Activer Ne pas déranger', dndHint: 'L’île se replie. Coupez-le depuis la cloche de la barre de titre ou l’icône de la zone de notification.',
      esc: 'Replier l’île ; la demande reste en attente'
    },
    inactive: 'Inactif', inactiveHint: 'Windows ou une autre application utilise déjà ces touches.',
    navInactive: 'Un raccourci n’est pas actif',
    startupInactive: (keys: string) => `${keys} n’est pas actif : Windows ou une autre application l’utilise déjà. Choisissez-en un autre.`,
    takenByLedge: (keys: string, what: string) => `${keys} sert déjà à « ${what} ». Appuyez sur une autre combinaison.`,
    takenOutside: (keys: string, old: string) => `${keys} est déjà pris par Windows ou une autre application. ${old} reste actif.`
  },
  en: {
    globalNote: 'Ledge reserves these combinations across Windows, even when Ledge Desktop is closed to the notification area: other apps no longer receive them.',
    theme: 'Island theme, light or dark',
    islandTitle: 'In the island',
    islandNote: (keys: string) => `When an island card is open and has the focus: after ${keys}, or a click on the island. Letters never act while you type an answer.`,
    islandRows: {
      yn: 'Allow / deny the request, when quick answers are on',
      digits: 'Pick a suggested answer',
      open: 'Open in Ledge Desktop',
      dnd: 'Turn on Do not disturb', dndHint: 'The island folds. Turn it off from the title bar’s bell or the notification area icon.',
      esc: 'Fold the island; the request keeps waiting'
    },
    inactive: 'Not active', inactiveHint: 'Windows or another app already uses these keys.',
    navInactive: 'A shortcut is not active',
    startupInactive: (keys: string) => `${keys} is not active: Windows or another app already uses it. Choose another one.`,
    takenByLedge: (keys: string, what: string) => `${keys} is already used for “${what}”. Press another combination.`,
    takenOutside: (keys: string, old: string) => `${keys} is already taken by Windows or another app. ${old} stays active.`
  }
};

/* ── Scenarios ── */

type Scenario = 'list' | 'listInactive' | 'island' | 'recording' | 'changed' | 'ledgeConflict' | 'outsideConflict' | 'islandInactive';
const SCENARIOS: readonly { id: Scenario; label: string; section: Section }[] = [
  { id: 'list', label: '1 · Raccourcis', section: 'shortcuts' },
  { id: 'listInactive', label: '2 · Inactifs au démarrage', section: 'shortcuts' },
  { id: 'island', label: '3 · Île', section: 'island' },
  { id: 'recording', label: '4 · Enregistrement', section: 'island' },
  { id: 'changed', label: '5 · Changé', section: 'island' },
  { id: 'ledgeConflict', label: '6 · Pris par Ledge', section: 'island' },
  { id: 'outsideConflict', label: '7 · Pris dans Windows', section: 'island' },
  { id: 'islandInactive', label: '8 · Inactif au démarrage', section: 'island' }
];
const OLD_KEYS = 'Ctrl Alt L';
const NEW_KEYS = 'Ctrl Alt K';

/* ── Settings › Raccourcis clavier ── */

function Shortcuts({ s, lang, go }: { s: Scenario; lang: Lang; go(sc: Scenario): void }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.shortcuts;
  const n = NEW[lang];
  const inactive = s === 'listInactive';
  const rows = [...t.shortcuts.rows.filter(([k]) => k === 'Ctrl ,'), ...t.shortcuts.rows.filter(([k]) => k !== 'Ctrl ,')];
  const keysOf = (k: string, off: boolean) => <span className="set-inline"><Kbd>{k}</Kbd>{off && <span className="set-tag warn">{n.inactive}</span>}</span>;
  const warn = (off: boolean) => (off ? <span className="set-warn">{n.inactiveHint}</span> : undefined);
  return (
    <>
      <Card title={c.global} hint={n.globalNote}>
        <Row label={c.globalRows.island} hint={warn(inactive)}>
          <span className="set-inline"><Kbd>{OLD_KEYS}</Kbd>{inactive && <span className="set-tag warn">{n.inactive}</span>}
            <Button size="sm" variant="ghost" aria-label={c.editLabel} onClick={() => go(inactive ? 'islandInactive' : 'island')}>{c.edit}</Button></span>
        </Row>
        <Row label={c.globalRows.newSession}>{keysOf('Ctrl Alt N', false)}</Row>
        <Row label={n.theme} hint={warn(inactive)}>{keysOf('Ctrl Alt T', inactive)}</Row>
      </Card>
      <Card title={n.islandTitle} hint={n.islandNote(OLD_KEYS)}>
        <Row label={n.islandRows.yn}><Kbd>Y / N</Kbd></Row>
        <Row label={n.islandRows.digits}><Kbd>1…9</Kbd></Row>
        <Row label={n.islandRows.open}><Kbd>O</Kbd></Row>
        <Row label={n.islandRows.dnd} hint={n.islandRows.dndHint}><Kbd>D</Kbd></Row>
        <Row label={n.islandRows.esc}><Kbd>{lang === 'fr' ? 'Échap' : 'Esc'}</Kbd></Row>
      </Card>
      <Card title={c.title}>
        {rows.map(([k, label], i) => <Row key={i} label={label}><Kbd>{k}</Kbd></Row>)}
      </Card>
      <Card title={t.shortcuts.ide.title}>
        {t.shortcuts.ide.rows.map(([k, label], i) => <Row key={i} label={label}><Kbd>{k}</Kbd></Row>)}
      </Card>
      <p className="set-footnote">{c.note}</p>
    </>
  );
}

/* ── Settings › Île: the « Ce que fait l’île » card, where the reopen shortcut is set. ── */

function Island({ s, lang }: { s: Scenario; lang: Lang }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.island;
  const n = NEW[lang];
  const recording = s === 'recording' || s === 'ledgeConflict';
  const keys = s === 'changed' ? NEW_KEYS : OLD_KEYS;
  const error = s === 'ledgeConflict' ? n.takenByLedge('Ctrl Alt N', t.settings.shortcuts.globalRows.newSession)
    : s === 'outsideConflict' ? n.takenOutside(NEW_KEYS, OLD_KEYS) : null;
  const hint: ReactNode = recording ? c.recordingHint
    : s === 'islandInactive' ? <>{c.shortcutHint} <span className="set-warn">{n.startupInactive(OLD_KEYS)}</span></> : c.shortcutHint;
  return (
    <>
      <div className="set-banner" role="note"><Icon d={ICONS.gear.d} size={16} /><div><strong>{c.bannerTitle}</strong><span>{c.bannerBody}</span></div></div>
      <Card title={c.does} hint={c.doesNote}>
        <SwitchRow label={c.quick} hint={c.quickHint} checked onChange={() => {}} />
        <SwitchRow label={c.finished} hint={c.finishedHint} checked onChange={() => {}} />
        <Row label={c.shortcut} hint={hint} error={error}>
          {describedBy => (
            <button type="button" className={recording ? 'key-recorder recording' : 'key-recorder'} aria-label={c.recorder(keys)} aria-describedby={describedBy}>
              {recording ? c.press : <span className="rec-keys"><Kbd>{keys}</Kbd>{s === 'islandInactive' && <b className="set-tag warn">{n.inactive}</b>}</span>}<span>{recording ? c.cancel : c.edit}</span>
            </button>
          )}
        </Row>
      </Card>
    </>
  );
}

/* ── The window (TitleBar.tsx, TopBar.tsx's settings crumbs) and the mockup's controls ── */

function MockBar({ scenario, theme, lang, onScenario, onTheme, onLang }: { scenario: Scenario; theme: 'dark' | 'light'; lang: Lang; onScenario(s: Scenario): void; onTheme(): void; onLang(): void }): JSX.Element {
  return (
    <div className="mock-bar" role="toolbar" aria-label="Contrôles de la maquette">
      <span className="mock-tag">Maquette</span>
      <div className="mock-group" role="radiogroup" aria-label="Scénario">
        {SCENARIOS.map(s => <button key={s.id} type="button" role="radio" aria-checked={scenario === s.id} onClick={() => onScenario(s.id)}>{s.label}</button>)}
      </div>
      <span className="spacer" />
      <button type="button" className="mock-theme" onClick={onLang}>{lang === 'fr' ? 'English' : 'Français'}</button>
      <button type="button" className="mock-theme" onClick={onTheme}>{theme === 'dark' ? 'Thème clair' : 'Thème sombre'}</button>
    </div>
  );
}

function Window({ children, toast }: { children: ReactNode; toast: string | null }): JSX.Element {
  // Only the Settings page is drawn: the IDE's title bar and tabs around it do not change.
  return (
    <div className="mock-window">
      <div className="application"><section className="workspace">{children}</section></div>
      <Toast notice={toast} mark={toast ? 'ok' : null} />
    </div>
  );
}

function App({ lang, onLang }: { lang: Lang; onLang(): void }): JSX.Element {
  const { t } = useI18n();
  const s = t.settings;
  const q = new URLSearchParams(location.search);
  const [theme, setTheme] = useState<'dark' | 'light'>(q.get('theme') === 'light' ? 'light' : 'dark');
  const [scenario, setScenario] = useState<Scenario>(() => (SCENARIOS.find(x => x.id === q.get('s'))?.id ?? 'list'));
  const section = SCENARIOS.find(x => x.id === scenario)!.section;
  const titleId = useId();
  useEffect(() => { const root = document.documentElement; root.dataset.theme = theme; applyAccent(null, theme); applySkin({ theme, accent: null }, root); }, [theme]);
  const inactive = scenario === 'listInactive' || scenario === 'islandInactive';
  const toast = scenario === 'changed' ? s.saved(s.island.shortcutSaved(NEW_KEYS)) : null;
  return <>
    <MockBar scenario={scenario} theme={theme} lang={lang} onScenario={setScenario} onTheme={() => setTheme(th => (th === 'dark' ? 'light' : 'dark'))} onLang={onLang} />
    <Window toast={toast}>
      <div className="settings-page">
        <nav className="settings-nav" aria-label={s.nav}>
          <Button variant="ghost" size="sm" className="settings-back"><Icon d={ICONS.chevronLeft.d} size={14} />{s.back}<Kbd>{t.crumb.escape}</Kbd></Button>
          {ORDER.map(id => (
            <button key={id} type="button" className={id === section ? 'settings-tab active' : 'settings-tab'} aria-current={id === section ? 'page' : undefined}
              onClick={() => { if (id === 'shortcuts') setScenario(inactive ? 'listInactive' : 'list'); if (id === 'island') setScenario(inactive ? 'islandInactive' : 'island'); }}>
              <Icon d={SECTION_ICONS[id]} size={15} /><span>{t.sections[id]}</span>
              {inactive && (id === 'shortcuts' || id === 'island') && <b className="side-alert" role="img" aria-label={NEW[lang].navInactive} />}
            </button>
          ))}
        </nav>
        <div className="settings-scroll">
          <section className="settings-content" key={section} aria-labelledby={titleId}>
            <header className="settings-head" role="none"><h1 id={titleId}>{t.sections[section]}</h1><p>{s.hints[section]}</p></header>
            {section === 'shortcuts' ? <Shortcuts s={scenario} lang={lang} go={setScenario} /> : <Island s={scenario} lang={lang} />}
          </section>
        </div>
      </div>
    </Window>
  </>;
}

function Root(): JSX.Element {
  const [lang, setLang] = useState<Lang>(new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'fr');
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  return <LangProvider lang={lang} key={lang}><App lang={lang} onLang={() => setLang(l => (l === 'fr' ? 'en' : 'fr'))} /></LangProvider>;
}

void Promise.all([loadMessages('fr'), loadMessages('en')]).then(() => {
  createRoot(document.getElementById('root')!).render(<Root />);
});
