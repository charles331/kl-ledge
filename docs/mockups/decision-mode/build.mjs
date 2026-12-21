// Builds docs/mockups/ledge-decision-mode.html (issue #64): the decision card in the thread and the agent's mode in the reply
// field's footer. It builds the REAL Desktop of this checkout on a daemon simulated in the page, with three swaps: Thread.tsx
// draws ./Decision.tsx's card and mode line, exchanges.ts keeps the mode line, SessionBar.tsx shows ./ModeChip.tsx.
// node docs/mockups/decision-mode/build.mjs   (OUT=<path> to write elsewhere)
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
  async resolveId(source, importer) {
    if (!importer) return null;
    const bare = !source.startsWith('.') && !source.startsWith('/') && !source.startsWith('\0');
    if (bare && importer.split('?')[0].startsWith(root + path.sep)) return this.resolve(source, entry, { skipSelf: true });
    return null;
  },
  // The changes to Desktop the mockup proposes (issue #64).
  transform(code, id) {
    const file = id.split('?')[0];
    const swap = (was, now) => { if (!code.includes(was)) throw new Error(`${path.basename(file)} no longer reads as the mockup expects: ${was.slice(0, 60)}`); code = code.replace(was, now); };
    const at = name => JSON.stringify(path.join(root, name));
    const is = rel => file.endsWith(path.join('apps', 'desktop', 'src', 'session', rel));
    if (is('Thread.tsx')) {
      swap("} else if (s.kind === 'decision') node = decision(s.item);", "} else if (s.kind === 'decision') node = s.item.auto ? decision(s.item) : <__DecisionCard item={s.item} who={name} at={clock(item.at)} harness={session.tool} />;");
      swap("else if (s.kind === 'rigOut' || s.kind === 'mark') node = notice(s.item);", "else if (s.kind === 'rigOut' || s.kind === 'mark') node = __isModeLine(s.item) ? <__ModeLine item={s.item} at={clock(item.at)} /> : notice(s.item);");
      return `import { DecisionCard as __DecisionCard, ModeLine as __ModeLine, isModeLine as __isModeLine } from ${at('Decision.tsx')};\n` + code;
    }
    if (is('exchanges.ts')) {
      swap("    else if (it.kind === 'notice' && it.adopted) out.push({ kind: 'mark', item: it });", "    else if (it.kind === 'notice' && it.text.startsWith('__mode:')) out.push({ kind: 'mark', item: it });\n    else if (it.kind === 'notice' && it.adopted) out.push({ kind: 'mark', item: it });");
      // The mode line is a mark across the thread, never a notice that opens an exchange.
      code = code.replaceAll("&& !(i.rig && i.outgoing) && !i.adopted", "&& !(i.rig && i.outgoing) && !i.adopted && !i.text.startsWith('__mode:')");
      return code;
    }
    if (is('SessionBar.tsx')) {
      swap('      {/* A separator only between two things:', '      <__ModeChip session={session} />\n      {/* A separator only between two things:');
      return `import { ModeChip as __ModeChip } from ${at('ModeChip.tsx')};\n` + code;
    }
    return null;
  }
};
const out = await mkdtemp(path.join(tmpdir(), 'ledge-decision-mode-'));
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
const target = process.env.OUT ?? path.resolve(root, '../ledge-decision-mode.html');
await writeFile(target, html);
console.log(target);
