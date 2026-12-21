// Builds docs/mockups/ledge-claude-auto-mode.html: « Autoriser et passer en mode auto » on Claude's permission requests. It
// builds the REAL Desktop of this checkout on a daemon simulated in the page, with two swaps: the request card gets the
// button of ./AutoButton.tsx where the dialog offers the row, and the thread names that decision « Autorisé · mode auto ».
// node docs/mockups/claude-auto-mode/build.mjs   (OUT=<path> to write elsewhere)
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
  // The changes to Desktop the mockup proposes: the card's button where the dialog offers auto mode, and its decision's words.
  transform(code, id) {
    const file = id.split('?')[0];
    const swap = (was, now) => { if (!code.includes(was)) throw new Error(`${path.basename(file)} no longer reads as the mockup expects: ${was.slice(0, 60)}`); code = code.replace(was, now); };
    const from = JSON.stringify(path.join(root, 'AutoButton.tsx'));
    if (file.endsWith(path.join('apps', 'desktop', 'src', 'session', 'PendingCard.tsx'))) {
      const always = "{actions.always && <Button variant=\"ghost\" size=\"sm\" disabled={busy} title={tp.alwaysScope[actions.alwaysScope]} onClick={() => actions.decide('always')}>{actions.alwaysScope === 'project' ? tp.alwaysProject : tp.always}</Button>}";
      swap(always, always + '{__offersAuto(pending) && <__AutoButton asker={asker} busy={busy} />}');
      return `import { AutoButton as __AutoButton, offersAuto as __offersAuto } from ${from};\n` + code;
    }
    if (file.endsWith(path.join('apps', 'desktop', 'src', 'session', 'Thread.tsx'))) {
      swap('<b>{item.byClose ? th.decided.denyByClose : th.decided[d]}</b>', '<b>{item.reason === "__to_auto_mode" ? __autoDecided() : item.byClose ? th.decided.denyByClose : th.decided[d]}</b>');
      return `import { autoDecided as __autoDecided } from ${from};\n` + code;
    }
    return null;
  }
};
const out = await mkdtemp(path.join(tmpdir(), 'ledge-claude-auto-mode-'));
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
const target = process.env.OUT ?? path.resolve(root, '../ledge-claude-auto-mode.html');
await writeFile(target, html);
console.log(target);
