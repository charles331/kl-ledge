// The shell mode (« ! ») of Claude Code and Codex in Ledge Desktop: the real Desktop of design/shell-mode on a daemon simulated
// in the page (./daemon.ts). Type « !… » in the field to see its mode, and send it to see its row come into the thread.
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
const tab = q.get('s') === 'echo' ? 'echo' : 'rex';
const lang = q.get('lang') === 'en' ? 'en' : 'fr';
const root = document.documentElement;
put('desktop.lang', lang);
put('ledge.ide.layout', JSON.stringify({ sideOpen: true, sideWidth: 248, sideView: 'projects', bottom: false, bottomHeight: 200, right: false }));
// The store keeps the workspace as a JSON string inside its JSON value, hence the two encodings.
const session = (id: string) => ({ kind: 'session', ref: `local:${id}` });
put('ledge.ide.workspace', JSON.stringify(JSON.stringify({ version: 1, windows: ['main'], groups: [{ id: 'g1', window: 'main', tabs: [session('rex'), session('echo')], active: tab === 'rex' ? 0 : 1, link: 'violet' }], focus: 'g1', next: 2 })));
setTheme(q.get('theme') === 'light' ? 'light' : 'dark');

const themeNow = (): 'dark' | 'light' => (root.dataset.theme === 'light' ? 'light' : 'dark');
const bar = document.getElementById('mk-bar')!;
const go = (p: Record<string, string>) => { location.search = new URLSearchParams({ s: tab, theme: themeNow(), lang, ...(q.get('echo') ? { echo: q.get('echo')! } : {}), ...p }).toString(); };
function draw() {
  const dark = themeNow() === 'dark';
  bar.innerHTML = `<b>Ledge · mode shell « ! »</b>
    <span class="mk-seg"><button data-s="rex" class="${tab === 'rex' ? 'on' : ''}">Rex · Claude Code</button><button data-s="echo" class="${tab === 'echo' ? 'on' : ''}">Echo · Codex</button></span>
    <span class="mk-seg"><button data-theme-set="dark" class="${dark ? 'on' : ''}">Sombre</button><button data-theme-set="light" class="${dark ? '' : 'on'}">Clair</button></span>
    <span class="mk-seg"><button data-lang="fr" class="${lang === 'fr' ? 'on' : ''}">FR</button><button data-lang="en" class="${lang === 'en' ? 'on' : ''}">EN</button></span>
    <span class="mk-sp"></span><small>Tape « ! » puis une commande dans le champ ; Entrée l'envoie (exécution simulée)</small>`;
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
