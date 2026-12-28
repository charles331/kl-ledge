// The Missions board's complement of 28 Dec in Ledge Desktop: the real Desktop of this checkout on a daemon simulated in the page
// (./daemon.ts), with the changes build.mjs swaps in. docs/mockups/ledge-openrig-board-asks.md.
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
const read = q.get('read') === 'partial' ? 'partial' : 'full';
const go = (p: Record<string, string>) => { location.search = new URLSearchParams({ theme: themeNow(), lang, read, ...p }).toString(); };
function draw() {
  const dark = themeNow() === 'dark';
  bar.innerHTML = `<b>${lang === 'fr' ? 'Ledge · Missions : plusieurs demandes sur une mission, autorisations écrites à la main' : 'Ledge · Missions: several requests on one mission, permissions written by hand'}</b>
    <span class="mk-seg"><button data-theme-set="dark" class="${dark ? 'on' : ''}">${lang === 'fr' ? 'Sombre' : 'Dark'}</button><button data-theme-set="light" class="${dark ? '' : 'on'}">${lang === 'fr' ? 'Clair' : 'Light'}</button></span>
    <span class="mk-seg"><button data-lang="fr" class="${lang === 'fr' ? 'on' : ''}">FR</button><button data-lang="en" class="${lang === 'en' ? 'on' : ''}">EN</button></span>
    <span class="mk-seg"><button data-read="full" class="${read === 'full' ? 'on' : ''}">${lang === 'fr' ? 'OpenRig répond' : 'OpenRig answers'}</button><button data-read="partial" class="${read === 'partial' ? 'on' : ''}">${lang === 'fr' ? 'OpenRig rame' : 'OpenRig is slow'}</button></span>
    <span class="mk-sp"></span><small>${lang === 'fr' ? 'À valider · fiche ledge-openrig-board-asks.md' : 'To approve · sheet ledge-openrig-board-asks.md'}</small>`;
}
bar.addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest('button'); if (!b) return;
  if (b.dataset.themeSet) setTheme(b.dataset.themeSet as 'dark' | 'light');
  if (b.dataset.lang && b.dataset.lang !== lang) go({ lang: b.dataset.lang });
  if (b.dataset.read && b.dataset.read !== read) go({ read: b.dataset.read });
});
new MutationObserver(draw).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
draw();

// The OpenRig page opens on its overview: go to Missions once its navigation is drawn, then open the card `open=` names.
const toMissions = setInterval(() => {
  const nav = [...document.querySelectorAll<HTMLButtonElement>('.ide-orp nav button')].find(b => /^Missions/.test(b.textContent ?? ''));
  if (nav) { nav.click(); clearInterval(toMissions); }
}, 100);
const open = q.get('open');
if (open) {
  const toCard = setInterval(() => {
    const c = document.querySelector<HTMLButtonElement>(`.orb [data-card="${CSS.escape(open)}"]`);
    if (c) { c.click(); clearInterval(toCard); }
  }, 100);
}

void bootLanguages(loadMessages, lang).then(boot => { if (boot.ok) createRoot(document.getElementById('root')!).render(<App lang={boot.lang} />); });
