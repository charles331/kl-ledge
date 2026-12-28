// Builds docs/mockups/ledge-openrig-board-asks.html: the Missions board's complement of 28 Dec (asks a lead wrote itself, several asks on one
// mission, the ask's number, when the board was read, asks that may be settled). It builds the REAL Desktop of this checkout on a daemon
// simulated in the page (./daemon.ts); only Card, Need and Board change, by the swaps below (./asks.tsx, ./asks.css).
// node docs/mockups/board-asks/build.mjs   (OUT=<path> to write elsewhere)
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
const A = at('asks.tsx');
const SWAPS = {
  'Card.tsx': {
    head: `import { Count as __Count, cardText as __cardText, useNav as __useNav } from ${A};\nimport ${at('asks.css')};\n`,
    swaps: [
      // The card follows the ask its panel shows.
      ['const age = useAge(), label = useKindLabel(), factOf = useFact();', 'const age = useAge(), label = useKindLabel(), factOf = useFact();\n  __useNav();'],
      // 2. « 1 sur 7 » (and 6. « peut-être réglée ») beside « Autorisation ».
      ['          <span>{label(card)}</span>\n', '          <span>{label(card)}</span>\n          <__Count card={card} />\n'],
      // 3. Its words are those of that ask.
      ["fact && <span className={`kc-w${news ? ' news' : ''}`}>{fact}</span>}", "(__cardText(card) ?? fact) && <span className={`kc-w${news ? ' news' : ''}`}>{__cardText(card) ?? fact}</span>}"]
    ]
  },
  'Need.tsx': {
    head: `import { isWritten as __isWritten, Maybe as __Maybe, Nav as __Nav, pick as __pick, Refs as __Refs, useNav as __useNav, Written as __Written } from ${A};\n`,
    swaps: [
      ['  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());', '  __useNav();\n  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());'],
      // 3. The panel shows the ask the person went to, else the one it showed, else the oldest; after an answer, the oldest left.
      ['  const first = held ?? open[0];', '  const first = (flying ? held : undefined) ?? __pick(card.id, open, held);'],
      // 2. « Demande 2 sur 7 » and its ‹ ›, above the ask.
      ['      {[...gone, ...(now ? [now] : [])].map(a => (', "      {card.column === 'mine' && <__Nav card={card} open={open} now={now} />}\n      {[...gone, ...(now ? [now] : [])].map(a => ("],
      // 1. A permission its agent wrote with choices of its own: those choices, as the phone shows them.
      ['  const unread = permission && runner === null && !whole;', '  const written = __isWritten(ask, permission, runner, whole);\n  const unread = permission && runner === null && !whole && !written;'],
      ['  const [details, setDetails] = useState(unread);', '  const [details, setDetails] = useState(unread || written);'],
      [': permission ? permissionOptions(q.options)', ': permission && !written ? permissionOptions(q.options)'],
      ['      {unread && !gone && <span className="orb-note">{m.unknownCommand}</span>}', '      {unread && !gone && <span className="orb-note">{m.unknownCommand}</span>}\n      {written && !gone && <__Written ask={ask} />}'],
      // 6. An ask that may already be settled says so under its question.
      ['      <div className="orb-q">{text}</div>\n      {action', '      <div className="orb-q">{text}</div>\n      {!gone && <__Maybe ask={ask} />}\n      {action'],
      // 4. The details always have the ask's number; what it cites keeps its own name.
      ['      {(about || body || ask.detail || ask.evidenceRef) && (', '      {true && ('],
      ['              {ask.evidenceRef && <span className="ask-src" title={ask.evidenceRef}>{ask.evidenceRef}</span>}', '              <__Refs ask={ask} />']
    ]
  },
  'Board.tsx': {
    head: `import { liveText as __liveText, liveTitle as __liveTitle } from ${A};\n`,
    swaps: [
      // 5. When the board was last read, in place of the gateway's last event.
      ["  const liveText = board.stale ? m.offline : secs === null ? m.liveNow : m.live(secs < 60 ? `${secs} s` : age(gate.lastEventAt));", '  const liveText = __liveText(board.stale);'],
      ["<span className={`orb-spill${board.stale ? ' off' : ''}`}>{liveText}{read.partial && ` · ${m.partial}`}</span>", "<span className={`orb-spill${board.stale || read.partial ? ' off' : ''}`} title={__liveTitle()}>{liveText}</span>"]
    ]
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
const out = await mkdtemp(path.join(tmpdir(), 'ledge-board-asks-'));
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
const target = process.env.OUT ?? path.resolve(root, '../ledge-openrig-board-asks.html');
await writeFile(target, html);
console.log(target);
