// Builds docs/mockups/ledge-openrig-board-archive.html: the Missions board's « Masquer les livrées » that also hides the column, and
// the archive of delivered cards. It builds the REAL Desktop of this checkout on a daemon simulated in the page (./daemon.ts); only
// Board.tsx changes, by the swaps below (./proposal.tsx, ./Archive.tsx, ./archive.css).
// node docs/mockups/board-archive/build.mjs   (OUT=<path> to write elsewhere)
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
  // The changes to the Missions board the mockup proposes (Guillaume's request, 2026-12-22).
  transform(code, id) {
    const file = id.split('?')[0];
    if (!file.endsWith(path.join('apps', 'desktop', 'src', 'ide', 'openrig', 'missions', 'Board.tsx'))) return null;
    const swap = (was, now, all = false) => { if (!code.includes(was)) throw new Error(`Board.tsx no longer reads as the mockup expects: ${was.slice(0, 60)}`); code = all ? code.replaceAll(was, now) : code.replace(was, now); };
    const at = name => JSON.stringify(path.join(root, name));
    swap("  const [hide, setHide] = useState(false);\n", '');
    swap("  const [query, setQuery] = useState('');", "  const [query, setQuery] = useState('');\n  const __p = __useProposal(query);\n  const { hide, setHide } = __p;");
    swap('read?.cards ?? []', '__p.board(read?.cards ?? [])', true);
    swap('}, [read, query]);', '}, [read, query, __p.delay]);');
    swap('const shown = open ? all.find(c => c.id === open) : undefined;', 'const shown = open ? [...all, ...__p.archived].find(c => c.id === open) : undefined;');
    swap('COLUMNS.map(', "(hide ? COLUMNS.filter(x => x !== 'delivered') : COLUMNS).map(", true);
    swap('<button type="button" className="orb-btn p" onClick={() => setAsking(true)}>',
      '<button type="button" className={`orb-chip${__p.archive ? \' on\' : \'\'}`} aria-pressed={__p.archive} onClick={() => { __p.setArchive(a => !a); setOpen(null); }}>{__p.w.archive}</button>\n        <button type="button" className="orb-btn p" onClick={() => setAsking(true)}>');
    swap('<div className="orb-grid" role="grid"',
      '{__p.archive && <__Archive cards={__p.archived} total={__p.total} query={query} titleOf={titleOf} open={open} onOpen={setOpen} delay={__p.delay} onDelay={__p.setDelay} onBack={() => { __p.setArchive(false); setOpen(null); }} />}\n        <div className={`orb-grid${hide ? \' no-delivered\' : \'\'}`} hidden={__p.archive} role="grid"');
    // A mission with no card left to show (all delivered while they are hidden, or archived) loses its band; the coordinator's stays.
    swap('{lanes.map(l => {', "{lanes.filter(l => l.id === null || l.cards.some(c => !(hide && c.column === 'delivered'))).map(l => {");
    return `import { useProposal as __useProposal } from ${at('proposal.tsx')};\nimport { Archive as __Archive } from ${at('Archive.tsx')};\nimport ${at('archive.css')};\n` + code;
  }
};
const out = await mkdtemp(path.join(tmpdir(), 'ledge-board-archive-'));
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
const target = process.env.OUT ?? path.resolve(root, '../ledge-openrig-board-archive.html');
await writeFile(target, html);
console.log(target);
