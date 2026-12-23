// Builds docs/mockups/ledge-split-down.html: « Diviser en bas » next to « Diviser à droite » in Ledge Desktop. It builds the REAL
// Desktop of this checkout on a daemon simulated in the page (./daemon.ts); what the proposal changes is swapped in below
// (./proposal.tsx).
// node docs/mockups/split-down/build.mjs   (OUT=<path> to write elsewhere)
import { createRequire } from 'node:module';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(root, '../../../apps/desktop');
const require = createRequire(path.join(desktop, 'package.json'));
const { build } = await import(require.resolve('vite'));
const { default: react } = await import(require.resolve('@vitejs/plugin-react'));
const { default: tailwind } = await import(require.resolve('@tailwindcss/vite'));

const entry = path.join(desktop, 'src/main.tsx');
// What the proposal changes, as exact swaps in Desktop's files ([was, now]); a swap that no longer matches stops the build.
const SWAPS = {
  // The tab strip: « Diviser en bas » after today's split button.
  'ide/DockHost.tsx': [
    ['<Icon d={SHELL_ICONS.split} size={14} />\n        </button>\n      )}',
      '<Icon d={SHELL_ICONS.split} size={14} />\n        </button>\n      )}\n      {g?.window === MAIN && (\n        <button type="button" title={__P.W.downTip} aria-label={__P.W.down} onClick={__P.splitDown}>\n          <__P.DownIcon />\n        </button>\n      )}'],
    // The groups' places: below, or in a column, as the address says (the model keeps one level, dev-front's (b)).
    ["dg = left ? api.addGroup({ referenceGroup: left, direction: 'right' })", 'dg = left ? __P.place(api, left, gi, undefined)'],
    // A tab dropped on a group's bottom part: a new group below it (same rules as the right edge).
    ["if (e.position === 'right') return popout || (own && g.tabs.length === 1) ? null : { key, to: { rightOf: g.id } };",
      "if (e.position === 'right') return popout || (own && g.tabs.length === 1) ? null : { key, to: { rightOf: g.id } };\n      if (e.position === 'bottom') return popout || (own && g.tabs.length === 1) ? null : ({ key, to: { rightOf: g.id }, down: true } as Arrival);"],
    ['if (hit) latest.current.update(w => moveTo(w, hit.key, hit.to));', 'if (hit && (hit as { down?: boolean }).down) { __P.dropDown(); return; }\n        if (hit) latest.current.update(w => moveTo(w, hit.key, hit.to));']
  ],
  'ide/TabMenu.tsx': [['<small aria-hidden="true"><Kbd>{t.ide.splitKey}</Kbd></small>\n        </MenuItem>\n      )}',
    '<small aria-hidden="true"><Kbd>{t.ide.splitKey}</Kbd></small>\n        </MenuItem>\n      )}\n      {p.onSplit && (\n        <MenuItem onSelect={__P.splitDown}>\n          <span><__P.DownIcon />{__P.W.down}</span>\n        </MenuItem>\n      )}']],
  'App.tsx': [["cmd('split', p.split, () => wsStore.update(w => splitGroup(w, w.focus))),",
    "cmd('split', p.split, () => wsStore.update(w => splitGroup(w, w.focus))),\n          cmd('split-down', __P.W.palette, __P.splitDown),"]],
  'i18n/fr.ts': [["['Ctrl Alt ← / →','Déplacer l’onglet vers le groupe de gauche / de droite']",
    "['Ctrl Alt ← / →','Déplacer l’onglet vers le groupe de gauche / de droite'],['Ctrl Alt ↑ / ↓','Déplacer l’onglet vers le groupe du haut / du bas']"]],
  'i18n/en.ts': [["['Ctrl Alt ← / →','Move the tab to the group on the left / right']",
    "['Ctrl Alt ← / →','Move the tab to the group on the left / right'],['Ctrl Alt ↑ / ↓','Move the tab to the group above / below']"]]
};
// A bare import from this folder resolves as Desktop's own do.
const mockup = {
  name: 'ledge-mockup', enforce: 'pre',
  // No « What's up ? » clip in the mockup: the page never shows.
  load(id) { return id === '\0virtual:whats-up' ? 'export default [];' : null; },
  async resolveId(source, importer) {
    if (source === 'virtual:whats-up') return '\0virtual:whats-up';
    if (!importer) return null;
    const bare = !source.startsWith('.') && !source.startsWith('/') && !source.startsWith('\0');
    if (bare && importer.split('?')[0].startsWith(root + path.sep)) return this.resolve(source, entry, { skipSelf: true });
    return null;
  },
  transform(code, id) {
    const file = id.split('?')[0].replaceAll(path.sep, '/');
    const m = file.match(/apps\/desktop\/src\/(.+)$/);
    const swaps = m && SWAPS[m[1]];
    if (!swaps) return null;
    for (const [was, now] of swaps) {
      if (!code.includes(was)) throw new Error(`${m[1]} no longer reads as the mockup expects: ${was.slice(0, 70)}`);
      code = code.replace(was, now);
    }
    return m[1].startsWith('i18n/') ? code : `import * as __P from ${JSON.stringify(path.join(root, 'proposal.tsx'))};\n` + code;
  }
};
const out = await mkdtemp(path.join(tmpdir(), 'ledge-split-down-'));
await build({
  configFile: false, root, base: './', logLevel: 'warn',
  // The e2e build's stand-ins (the short reconnect backoff): nothing here reaches a real machine.
  define: { 'import.meta.env.VITE_LEDGE_E2E': '"1"' },
  resolve: { alias: { react: path.dirname(require.resolve('react/package.json')), 'react-dom': path.dirname(require.resolve('react-dom/package.json')) } },
  plugins: [mockup, react(), tailwind()],
  build: { outDir: out, emptyOutDir: true, target: 'es2022', minify: !process.env.MOCKUP_DEBUG, assetsInlineLimit: 1_000_000, rollupOptions: { output: { inlineDynamicImports: true } } }
});
let html = await readFile(path.join(out, 'index.html'), 'utf8');
for (const asset of await readdir(path.join(out, 'assets'))) {
  const content = await readFile(path.join(out, 'assets', asset), 'utf8');
  if (asset.endsWith('.js')) html = html.replace(/<script type="module"[^>]*src="[^"]+"[^>]*><\/script>/, () => '<script type="module">' + content.replaceAll('</script', '<\\/script') + '</script>');
  if (asset.endsWith('.css')) html = html.replace(/<link rel="stylesheet"[^>]*href="\.\/assets\/[^"]+"[^>]*>/, () => '<style>' + content + '</style>');
}
const target = process.env.OUT ?? path.resolve(root, '../ledge-split-down.html');
await writeFile(target, html);
console.log(target);
