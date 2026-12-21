// Issue #64 in Ledge Desktop: the real Desktop of origin/main on a daemon simulated in the page (./daemon.ts), with the
// decision card, the mode line and the mode chip the build swaps in. docs/mockups/ledge-decision-mode.md.
import './daemon';
import '../../../apps/desktop/src/styles/app.css';
import '../../../apps/desktop/src/styles/atelier-skin.css';
import '../../../apps/desktop/src/styles/atelier-tree.css';
import '../thread-cowork/bar.css';
import './decision.css';
import { createRoot } from 'react-dom/client';
import { App } from '../../../apps/desktop/src/App';
import { loadMessages } from '../../../apps/desktop/src/i18n/messages';
import { bootLanguages } from '../../../apps/desktop/src/i18n/boot';
import { setTheme } from '../../../apps/desktop/src/shell/theme';

const q = new URLSearchParams(location.search);
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const TABS = ['rex', 'mila', 'ivo', 'nova'] as const;
const tab = (TABS as readonly string[]).includes(q.get('s') ?? '') ? q.get('s')! : 'rex';
const lang = q.get('lang') === 'en' ? 'en' : 'fr';
const root = document.documentElement;
put('desktop.lang', lang);
put('ledge.ide.layout', JSON.stringify({ sideOpen: true, sideWidth: 248, sideView: 'projects', bottom: false, bottomHeight: 200, right: false }));
// The store keeps the workspace as a JSON string inside its JSON value, hence the two encodings.
const session = (id: string) => ({ kind: 'session', ref: `local:${id}` });
put('ledge.ide.workspace', JSON.stringify(JSON.stringify({ version: 1, windows: ['main'], groups: [{ id: 'g1', window: 'main', tabs: TABS.map(session), active: TABS.indexOf(tab as typeof TABS[number]), link: 'violet' }], focus: 'g1', next: 2 })));
setTheme(q.get('theme') === 'light' ? 'light' : 'dark');

const themeNow = (): 'dark' | 'light' => (root.dataset.theme === 'light' ? 'light' : 'dark');
const bar = document.getElementById('mk-bar')!;
const go = (p: Record<string, string>) => { location.search = new URLSearchParams({ s: tab, theme: themeNow(), lang, ...p }).toString(); };
// `ui=menu` opens the mode list, `ui=confirm` the confirmation before auto mode (ModeChip.tsx).
function draw() {
  const dark = themeNow() === 'dark';
  bar.innerHTML = `<b>${lang === 'fr' ? 'Ledge · décisions et mode de l’agent' : 'Ledge · decisions and agent mode'}</b>
    <span class="mk-seg">${TABS.map(s => `<button data-s="${s}" class="${tab === s ? 'on' : ''}">${s[0]!.toUpperCase() + s.slice(1)}</button>`).join('')}</span>
    <span class="mk-seg"><button data-theme-set="dark" class="${dark ? 'on' : ''}">${lang === 'fr' ? 'Sombre' : 'Dark'}</button><button data-theme-set="light" class="${dark ? '' : 'on'}">${lang === 'fr' ? 'Clair' : 'Light'}</button></span>
    <span class="mk-seg"><button data-lang="fr" class="${lang === 'fr' ? 'on' : ''}">FR</button><button data-lang="en" class="${lang === 'en' ? 'on' : ''}">EN</button></span>
    <span class="mk-sp"></span><small>${lang === 'fr' ? 'À valider par Guillaume · fiche ledge-decision-mode.md' : 'For Guillaume’s approval · sheet ledge-decision-mode.md'}</small>`;
}
bar.addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest('button'); if (!b) return;
  if (b.dataset.themeSet) setTheme(b.dataset.themeSet as 'dark' | 'light');
  if (b.dataset.s && b.dataset.s !== tab) go({ s: b.dataset.s });
  if (b.dataset.lang && b.dataset.lang !== lang) go({ lang: b.dataset.lang });
});
new MutationObserver(draw).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
draw();

void bootLanguages(loadMessages, lang).then(boot => { if (boot.ok) createRoot(document.getElementById('root')!).render(<App lang={boot.lang} />); });
