// Builds docs/mockups/ledge-agy-waiting.html: « agy t'attend, réponds dans le terminal » on every surface. Three bundles made of
// this checkout's REAL sources (Desktop, the island, the phone's parts), each in its own frame of one standalone page. Nothing
// of the apps is modified on disk: the swaps below are the changes the mockup proposes. node docs/mockups/agy-waiting/build.mjs
import { createRequire } from 'node:module';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
const swaps = {
  // The proposed field: why only the terminal can answer (`unread`: a dialog Ledge could not read; `cut`: a command agy shortens, by `hidden` lines).
  'packages/protocol/src/session.ts': [['  mcp: McpAskSchema.optional(),', "  mcp: McpAskSchema.optional(),\n  terminal: z.object({ why: z.enum(['unread', 'cut']), hidden: z.number().int().positive().optional() }).optional(),"]],
  'apps/desktop/src/session/PendingCard.tsx': [['  const sort = sortOf(pending);\n', "  const sort = sortOf(pending);\n  if ((pending as any).terminal) return <__TerminalCard pending={pending as any} asker={asker} since={since} onTerminal={onTerminal} onDeny={() => actions?.decide('deny')} />;\n"]],
  'apps/desktop/src/session/Reply.tsx': [['const shut = noteless', 'const __term = !!(pending as any)?.terminal;\n  const shut = __term || noteless'], [': askCard ? tr.askCard', ': __term ? __words[(document.documentElement.lang === "en" ? "en" : "fr")].desktop.reply : askCard ? tr.askCard']],
  // « … pour une commande » would be a guess on a request Ledge could not read: the thread's waiting line leaves it out.
  'apps/desktop/src/session/Thread.tsx': [['{th.waits[waiting.kind](waiting.asker)}', "{(waiting as any).unread ? __words[(document.documentElement.lang === 'en' ? 'en' : 'fr')].desktop.waits(waiting.asker) : th.waits[waiting.kind](waiting.asker)}"]],
  'apps/desktop/src/session/SessionPage.tsx': [['(waitKind ? { kind: waitKind, asker } : null), [waitKind, asker]', "(waitKind ? { kind: waitKind, asker, unread: waitKind === 'permission' && (session.pending as any)?.terminal?.why === 'unread' } : null), [waitKind, asker, session.pending]"]],
  'apps/overlay/src/surface/Island.tsx': [['{c.say[card.kind as AgentKind]}', '{(card as any).say ?? c.say[card.kind as AgentKind]}'], ['        {!notice && <>\n', '        {(card as any).note && <p className="di-tnote">{(card as any).note}</p>}\n        {!notice && <>\n']]
};
const words = `import { W as __words } from ${JSON.stringify(path.join(here, 'words.ts'))};\n`;
const heads = { 'Thread.tsx': words, 'PendingCard.tsx': `import { TerminalCard as __TerminalCard } from ${JSON.stringify(path.join(here, 'TerminalCard.tsx'))};\n`, 'Reply.tsx': words };
async function bundle(app, entry, css = '') {
  const req = createRequire(path.join(root, 'apps', app, 'package.json'));
  const { build } = await import(req.resolve('vite')), { default: tailwind } = await import(req.resolve('@tailwindcss/vite')), { default: react } = await import(req.resolve('@vitejs/plugin-react'));
  const anchor = path.join(root, 'apps', app, 'src/main.tsx'), out = await mkdtemp(path.join(tmpdir(), 'ledge-agy-'));
  const used = new Set();
  const plugin = { name: 'mockup', enforce: 'pre',
    async resolveId(source, importer) { if (source === 'virtual:whats-up') return '\0whats-up'; return importer?.split('?')[0].startsWith(here + path.sep) && !/^[./\0]/.test(source) ? this.resolve(source, anchor, { skipSelf: true }) : null; },
    load(id) { return id === '\0whats-up' ? 'export default []; export const releases = [];' : null; },
    transform(code, id) {
      const rel = path.relative(root, id.split('?')[0]), list = swaps[rel]; if (!list) return null;
      for (const [was, now] of list) { if (!code.includes(was)) throw new Error(`${rel} no longer reads as expected: ${was.slice(0, 60)}`); code = code.replace(was, () => now); }
      used.add(rel); return (heads[path.basename(rel)] ?? '') + code;
    } };
  await build({ configFile: false, root: here, base: './', logLevel: 'warn', plugins: [plugin, react(), tailwind()],
    define: { 'import.meta.env.VITE_LEDGE_E2E': '"1"' }, resolve: { alias: { react: path.dirname(req.resolve('react/package.json')), 'react-dom': path.dirname(req.resolve('react-dom/package.json')) } },
    build: { outDir: out, emptyOutDir: true, target: 'es2022', assetsInlineLimit: 100_000_000, cssCodeSplit: false, rollupOptions: { input: path.join(here, entry), output: { inlineDynamicImports: true, entryFileNames: 'x.js' } } } });
  const files = await readdir(out, { recursive: true }); let js = '', style = css;
  for (const f of files) { if (f.endsWith('.js')) js += await readFile(path.join(out, f), 'utf8'); if (f.endsWith('.css')) style += await readFile(path.join(out, f), 'utf8'); }
  console.log(app, js.length, style.length, [...used].join(' '));
  return { js: js.replaceAll('</script', '<\\/script'), css: style.replaceAll('</style', '') };
}
const bundles = {
  desktop: await bundle('desktop', 'desktop.tsx'),
  island: await bundle('overlay', 'island.tsx', await readFile(path.join(here, 'island-extra.css'), 'utf8')),
  phone: await bundle('mobile', 'phone.tsx')
};
const page = await readFile(path.join(here, 'page.html'), 'utf8');
const html = page.replace('__BUNDLES__', () => JSON.stringify(bundles).replaceAll('<', '\\u003c'));
await writeFile(path.join(root, 'docs/mockups/ledge-agy-waiting.html'), html);
console.log('ledge-agy-waiting.html', Buffer.byteLength(html));
