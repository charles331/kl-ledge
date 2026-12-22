// The Missions board's archive in Ledge Desktop: the real Desktop of this checkout on a daemon simulated in the page (./daemon.ts),
// with the board changes build.mjs swaps in. docs/mockups/ledge-openrig-board-archive.md.
import './daemon';
import '../../../apps/desktop/src/styles/app.css';
import '../../../apps/desktop/src/styles/atelier-skin.css';
import '../../../apps/desktop/src/styles/atelier-tree.css';
import '../thread-cowork/bar.css';
import { createRoot } from 'react-dom/client';
import { App } from '../../../apps/desktop/src/App';
import { loadMessages } from '../../../apps/desktop/src/i18n/messages';
import { bootLanguages } from '../../../apps/desktop/src/i18n/boot';
import { setTheme } from '../../../apps/desktop/src/shell/theme';

const q = new URLSearchParams(location.search);
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const lang = q.get('lang') === 'en' ? 'en' : 'fr';
const root = document.documentElement;
put('desktop.lang', lang);
put('ledge.ide.layout', JSON.stringify({ sideOpen: false, sideWidth: 248, sideView: 'projects', bottom: false, bottomHeight: 200, right: false }));
// The store keeps the workspace as a JSON string inside its JSON value, hence the two encodings.
put('ledge.ide.workspace', JSON.stringify(JSON.stringify({ version: 1, windows: ['main'], groups: [{ id: 'g1', window: 'main', tabs: [{ kind: 'openrig', ref: 'local' }], active: 0, link: null }], focus: 'g1', next: 2 })));
setTheme(q.get('theme') === 'light' ? 'light' : 'dark');

const themeNow = (): 'dark' | 'light' => (root.dataset.theme === 'light' ? 'light' : 'dark');
const bar = document.getElementById('mk-bar')!;
const go = (p: Record<string, string>) => { location.search = new URLSearchParams({ theme: themeNow(), lang, ...p }).toString(); };
function draw() {
  const dark = themeNow() === 'dark';
  bar.innerHTML = `<b>${lang === 'fr' ? 'Ledge · Missions : masquer et archiver les livrées' : 'Ledge · Missions: hide and archive delivered tasks'}</b>
    <span class="mk-seg"><button data-theme-set="dark" class="${dark ? 'on' : ''}">${lang === 'fr' ? 'Sombre' : 'Dark'}</button><button data-theme-set="light" class="${dark ? '' : 'on'}">${lang === 'fr' ? 'Clair' : 'Light'}</button></span>
    <span class="mk-seg"><button data-lang="fr" class="${lang === 'fr' ? 'on' : ''}">FR</button><button data-lang="en" class="${lang === 'en' ? 'on' : ''}">EN</button></span>
    <span class="mk-sp"></span><small>${lang === 'fr' ? 'Validée par Guillaume le 2026-12-22 · fiche ledge-openrig-board-archive.md' : 'Approved by Guillaume on 2026-12-22 · sheet ledge-openrig-board-archive.md'}</small>`;
}
bar.addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest('button'); if (!b) return;
  if (b.dataset.themeSet) setTheme(b.dataset.themeSet as 'dark' | 'light');
  if (b.dataset.lang && b.dataset.lang !== lang) go({ lang: b.dataset.lang });
});
new MutationObserver(draw).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
draw();

// The OpenRig page opens on its overview: go to Missions once its navigation is drawn.
const toMissions = setInterval(() => {
  const nav = [...document.querySelectorAll<HTMLButtonElement>('.ide-orp nav button')].find(b => /^Missions/.test(b.textContent ?? ''));
  if (nav) { nav.click(); clearInterval(toMissions); }
}, 100);

void bootLanguages(loadMessages, lang).then(boot => { if (boot.ok) createRoot(document.getElementById('root')!).render(<App lang={boot.lang} />); });
