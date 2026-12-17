// Standalone mockup: the harness's shell mode (« ! ») on the phone and in `ledge tui` (docs/mockups/ledge-shell-mode-phone-tui.md).
// The phone is drawn with the mobile app's real components and stylesheet (Tailwind v4, tokens, Geist); the shell card and
// the field's shell mode are this folder's, to be built. The TUI is a rendering of its lines in the TUI's own palette.
// `node docs/mockups/shell-mode-phone-tui/build.mjs` writes docs/mockups/ledge-shell-mode-phone-tui.html. Needs this
// worktree's node_modules (pnpm install). esbuild bundles the script; Vite only compiles the stylesheet.
import { createRequire } from 'node:module';
import { readFile, readdir, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const mobile = createRequire(resolve(root, 'apps/mobile/package.json'));
const { build: vite } = await import(mobile.resolve('vite'));
const { default: tailwind } = await import(mobile.resolve('@tailwindcss/vite'));
const { build: esbuild } = createRequire(mobile.resolve('vite'))('esbuild');

const js = await esbuild({
  entryPoints: [resolve(here, 'mockup.tsx')], bundle: true, write: false, format: 'esm', platform: 'browser', jsx: 'automatic', target: 'es2022',
  nodePaths: [resolve(root, 'apps/mobile/node_modules'), resolve(root, 'node_modules')],
  define: { 'import.meta.env': '{"DEV":false,"PROD":true,"MODE":"production"}', 'process.env.NODE_ENV': '"production"' }, minify: true, loader: { '.css': 'empty' }
});

const out = await mkdtemp(join(tmpdir(), 'ledge-shell-phone-'));
await writeFile(join(here, 'index.html'), '<!doctype html><html><head></head><body><script type="module" src="./css-entry.ts"></script></body></html>');
await vite({
  configFile: false, root: here, base: './', logLevel: 'warn', plugins: [tailwind()],
  build: { outDir: out, emptyOutDir: true, assetsInlineLimit: 100_000_000, cssCodeSplit: false, minify: true }
});
const css = (await Promise.all((await readdir(join(out, 'assets'))).filter(a => a.endsWith('.css')).map(a => readFile(join(out, 'assets', a), 'utf8')))).join('\n');

// The phone's copy reads its language from `mobile.lang` when its module loads: set before the bundle runs.
const pre = "try{var q=new URLSearchParams(location.search);localStorage.setItem('mobile.lang',q.get('lang')==='en'?'en':'fr');document.documentElement.dataset.theme=q.get('theme')==='light'?'light':'dark'}catch(e){}";
const html = `<!doctype html><html lang="fr" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ledge · mode shell « ! » · téléphone et TUI</title><script>${pre}</script><style>${css}</style></head><body><div id="root"></div><script type="module">${js.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script></body></html>`;
const output = resolve(root, 'docs/mockups/ledge-shell-mode-phone-tui.html');
await writeFile(output, html);
console.log(JSON.stringify({ output, bytes: Buffer.byteLength(html) }));
