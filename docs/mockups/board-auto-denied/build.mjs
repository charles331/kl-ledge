// Builds docs/mockups/ledge-openrig-auto-denied.html: the Missions board's « Autorisation » raised by an auto-mode refusal (#196, part 2).
// It builds the REAL Desktop of this checkout on a daemon simulated in the page (./daemon.ts); only the card, its drawer and the reply
// field's first mode change, by the swaps below (./denied.tsx, ./denied.css).
// node docs/mockups/board-auto-denied/build.mjs   (OUT=<path> to write elsewhere)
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
const missions = path.join('apps', 'desktop', 'src', 'ide', 'openrig', 'missions');
const at = name => JSON.stringify(path.join(root, name));
/** The swaps, by file of the Missions board: each `was` must still read as written, or the build stops. */
const SWAPS = {
  'Card.tsx': {
    head: `import { deniedOnCard as __deniedOnCard, DeniedMark as __DeniedMark, DeniedWaits as __DeniedWaits } from ${at('denied.tsx')};\nimport ${at('denied.css')};\n`,
    swaps: [
      // The card raised by a refusal: its mark beside « Autorisation », its action and reason in place of the waits line.
      ['className={`kc ${card.kind} col-${card.column}', 'className={`kc ${card.kind}${__deniedOnCard(card.id) ? \' dn\' : \'\'} col-${card.column}'],
      ['        {label(card)}\n', '        {label(card)}\n        {__deniedOnCard(card.id) && <__DeniedMark />}\n'],
      ['{!ended && waits && <span className="kc-w">{waits}</span>}', '{!ended && (__deniedOnCard(card.id) ? <__DeniedWaits d={__deniedOnCard(card.id)!} /> : waits && <span className="kc-w">{waits}</span>)}']
    ]
  },
  'Drawer.tsx': {
    head: `import { DeniedBlock as __DeniedBlock } from ${at('denied.tsx')};\n`,
    // The refusal closes the thread, above the seat's own ask when it asked one too.
    swaps: [['        {mine.map(a => {', '        <__DeniedBlock card={card} />\n        {mine.map(a => {']]
  },
  'ReplyField.tsx': {
    head: `import { deniedOf as __deniedOf } from ${at('denied.tsx')};\n`,
    // A refused seat asked nothing: the field starts on « Dire maintenant », which types into its terminal.
    swaps: [["useState<ReplyMode>(() => (ask && !settled ? 'answer' : others[0]!))", "useState<ReplyMode>(() => (ask && !settled ? 'answer' : __deniedOf(card.id) && others.includes('say_now') ? 'say_now' : others[0]!))"]]
  }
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
    const file = id.split('?')[0];
    const name = Object.keys(SWAPS).find(n => file.endsWith(path.join(missions, n)));
    if (!name) return null;
    for (const [was, now] of SWAPS[name].swaps) {
      if (!code.includes(was)) throw new Error(`${name} no longer reads as the mockup expects: ${was.slice(0, 60)}`);
      code = code.replace(was, now);
    }
    return SWAPS[name].head + code;
  }
};
const out = await mkdtemp(path.join(tmpdir(), 'ledge-auto-denied-'));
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
const target = process.env.OUT ?? path.resolve(root, '../ledge-openrig-auto-denied.html');
await writeFile(target, html);
console.log(target);
