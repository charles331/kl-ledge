// « Diviser en bas » in Ledge Desktop: the real Desktop of this checkout on a daemon simulated in the page (./daemon.ts), with the
// changes build.mjs swaps in. docs/mockups/ledge-split-down.md.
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
const fr = lang === 'fr';
const scene = q.get('scene') ?? 'strip';
const root = document.documentElement;

/** The scenes: where to choose « en bas », and what it gives. `layout` places the groups (proposal.tsx). */
const SCENES: { id: string; fr: string; en: string; p: Record<string, string> }[] = [
  { id: 'strip', fr: '1 · Les boutons', en: '1 · The buttons', p: {} },
  { id: 'menu', fr: '2 · Menu de l’onglet', en: '2 · Tab menu', p: {} },
  { id: 'palette', fr: '3 · Palette', en: '3 · Palette', p: {} },
  { id: 'down', fr: '4 · Résultat', en: '4 · Result', p: { layout: 'down' } },
  { id: 'cols', fr: '5 · Colonnes', en: '5 · Columns', p: { layout: 'cols' } },
  { id: 'drag', fr: '6 · Glisser en bas', en: '6 · Drag down', p: {} },
  { id: 'drag2', fr: '7 · Glisser sous un groupe du bas', en: '7 · Drag under a lower group', p: { layout: 'down' } }
];

const tab = (ref: string) => ({ kind: 'session', ref: `local:${ref}` });
const group = (id: string, ref: string) => ({ id, window: 'main', tabs: [tab(ref)], active: 0, link: null });
const two = (id: string, a: string, b: string) => ({ ...group(id, a), tabs: [tab(a), tab(b)], active: 1 });
const groups = scene === 'down' ? [group('g1', 'rex'), group('g2', 'ivo')]
  : scene === 'drag' ? [two('g1', 'rex', 'mila')]
  : scene === 'dropped' ? [group('g1', 'rex'), group('g2', 'mila')]
  : scene === 'drag2' ? [two('g1', 'rex', 'mila'), group('g2', 'ivo')]
  : scene === 'dropped2' ? [group('g1', 'rex'), group('g2', 'ivo'), group('g3', 'mila')]
  : scene === 'cols' ? [group('g1', 'rex'), group('g2', 'mila'), group('g3', 'ivo')]
  : [group('g1', 'rex')];
put('desktop.lang', lang);
put('ledge.ide.layout', JSON.stringify({ sideOpen: true, sideWidth: 248, sideView: 'projects', bottom: false, bottomHeight: 200, right: false }));
// The store keeps the workspace as a JSON string inside its JSON value, hence the two encodings.
put('ledge.ide.workspace', JSON.stringify(JSON.stringify({ version: 1, windows: ['main'], groups, focus: groups[groups.length - 1]!.id, next: groups.length + 1 })));
setTheme(q.get('theme') === 'light' ? 'light' : 'dark');

const themeNow = (): 'dark' | 'light' => (root.dataset.theme === 'light' ? 'light' : 'dark');
const bar = document.getElementById('mk-bar')!;
function draw() {
  const dark = themeNow() === 'dark';
  bar.innerHTML = `<b>${fr ? 'Ledge · Diviser en bas' : 'Ledge · Split down'}</b>
    <span class="mk-seg">${SCENES.map(s => `<button data-scene="${s.id}" class="${s.id === scene || (scene.startsWith('dropped') && s.id === scene.replace('dropped', 'drag').replace(/^drag$/, 'drag')) ? 'on' : ''}">${fr ? s.fr : s.en}</button>`).join('')}</span>
    <span class="mk-seg"><button data-theme-set="dark" class="${dark ? 'on' : ''}">${fr ? 'Sombre' : 'Dark'}</button><button data-theme-set="light" class="${dark ? '' : 'on'}">${fr ? 'Clair' : 'Light'}</button></span>
    <span class="mk-seg"><button data-lang="fr" class="${fr ? 'on' : ''}">FR</button><button data-lang="en" class="${fr ? '' : 'on'}">EN</button></span>
    <span class="mk-sp"></span><small>${fr ? 'Validée par Guillaume le 2026-12-23 · fiche ledge-split-down.md' : 'Approved by Guillaume on 2026-12-23 · sheet ledge-split-down.md'}</small>`;
}
bar.addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest('button'); if (!b) return;
  if (b.dataset.themeSet) setTheme(b.dataset.themeSet as 'dark' | 'light');
  if (b.dataset.lang && b.dataset.lang !== lang) { const p = new URLSearchParams(location.search); p.set('lang', b.dataset.lang); p.set('theme', themeNow()); location.search = p.toString(); }
  const s = SCENES.find(x => x.id === b.dataset.scene);
  if (s) location.search = new URLSearchParams({ theme: themeNow(), lang, scene: s.id, ...s.p }).toString();
});
new MutationObserver(draw).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
draw();

/** Runs `act` on the first element `find` returns, once it is drawn. */
const when = (find: () => HTMLElement | null | undefined, act: (el: HTMLElement) => void) => {
  const id = setInterval(() => { const el = find(); if (el) { clearInterval(id); setTimeout(() => act(el), 400); } }, 100);
};
if (scene === 'menu') when(() => document.querySelector<HTMLElement>('.ide-tab'), el => {
  const r = el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.bottom - 4, button: 2 }));
});
if (scene === 'palette') when(() => document.querySelector<HTMLElement>('.ide-tab'), () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }));
  when(() => document.querySelector<HTMLInputElement>('.ide-pal input, [role="combobox"]'), el => {
    const input = el as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, fr ? '>divis' : '>split'); input.dispatchEvent(new Event('input', { bubbles: true }));
  });
});

void bootLanguages(loadMessages, lang).then(boot => { if (boot.ok) createRoot(document.getElementById('root')!).render(<App lang={boot.lang} />); });
