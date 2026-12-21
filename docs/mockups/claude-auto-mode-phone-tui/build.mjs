// Standalone mockup: « Autoriser et passer en mode auto » on the phone and in `ledge tui` (docs/mockups/ledge-claude-auto-mode.md).
// The phone is drawn with the mobile app's real components and stylesheet (Tailwind v4, tokens, Geist); DecisionFooter gets
// this folder's button and line (./PhoneAuto.tsx), swapped in below. The TUI is a rendering of its lines in its own palette.
// `node docs/mockups/claude-auto-mode-phone-tui/build.mjs` writes docs/mockups/ledge-claude-auto-mode-phone-tui.html. Needs this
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


// The one change to the phone the mockup proposes: DecisionFooter's auto-mode button after « Toujours… » (phone and wide row),
// and its line after what « Toujours » grants, where the dialog offers the row.
const footer = resolve(root, 'apps/mobile/src/screens/DecisionFooter.tsx');
const auto = {
  name: 'auto-mode', setup(b) {
    b.onLoad({ filter: /DecisionFooter\.tsx$/ }, async args => {
      if (args.path !== footer) return null;
      let code = await readFile(args.path, 'utf8');
      const swap = (was, now) => { if (!code.includes(was)) throw new Error(`DecisionFooter.tsx no longer reads as the mockup expects: ${was.slice(0, 70)}`); code = code.replace(was, now); };
      const ok = '{plain && __offersAuto(item) && ';
      swap("className={buttonClass({ variant: 'ghost' })}>{alwaysLabel(scope)}</button>}", "className={buttonClass({ variant: 'ghost' })}>{alwaysLabel(scope)}</button>}" + ok + '<__AutoButton enabled={enabled} wide />}');
      swap("{grants && <div className=\"basis-full\">{grants}</div>}", "{grants && <div className=\"basis-full\">{grants}</div>}" + ok + '<div className="basis-full"><__AutoLine item={item} /></div>}');
      swap("className={buttonClass({ variant: 'ghost', block: true, className: 'phone-side:w-auto phone-side:flex-1' })}>{alwaysLabel(scope)}</button>}", "className={buttonClass({ variant: 'ghost', block: true, className: 'phone-side:w-auto phone-side:flex-1' })}>{alwaysLabel(scope)}</button>}" + ok + '<__AutoButton enabled={enabled} />}');
      swap('      {grants}\n    </div>\n  );', '      {grants}\n      ' + ok + '<__AutoLine item={item} />}\n    </div>\n  );');
      code = `import { AutoButton as __AutoButton, AutoLine as __AutoLine, offersAuto as __offersAuto } from ${JSON.stringify(resolve(here, 'PhoneAuto.tsx'))};\n` + code;
      return { contents: code, loader: 'tsx', resolveDir: dirname(args.path) };
    });
  }
};

const js = await esbuild({ plugins: [auto],
  entryPoints: [resolve(here, 'mockup.tsx')], bundle: true, write: false, format: 'esm', platform: 'browser', jsx: 'automatic', target: 'es2022',
  nodePaths: [resolve(root, 'apps/mobile/node_modules'), resolve(root, 'node_modules')],
  define: { 'import.meta.env': '{"DEV":false,"PROD":true,"MODE":"production"}', 'process.env.NODE_ENV': '"production"' }, minify: true, loader: { '.css': 'empty' }
});

const out = await mkdtemp(join(tmpdir(), 'ledge-auto-mode-phone-'));
await writeFile(join(here, 'index.html'), '<!doctype html><html><head></head><body><script type="module" src="./css-entry.ts"></script></body></html>');
await vite({
  configFile: false, root: here, base: './', logLevel: 'warn', plugins: [tailwind()],
  build: { outDir: out, emptyOutDir: true, assetsInlineLimit: 100_000_000, cssCodeSplit: false, minify: true }
});
const css = (await Promise.all((await readdir(join(out, 'assets'))).filter(a => a.endsWith('.css')).map(a => readFile(join(out, 'assets', a), 'utf8')))).join('\n');

// The phone's copy reads its language from `mobile.lang` when its module loads: set before the bundle runs.
const pre = "try{var q=new URLSearchParams(location.search);localStorage.setItem('mobile.lang',q.get('lang')==='en'?'en':'fr');document.documentElement.dataset.theme=q.get('theme')==='light'?'light':'dark'}catch(e){}";
const html = `<!doctype html><html lang="fr" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ledge · mode auto de Claude · téléphone et TUI</title><script>${pre}</script><style>${css}</style></head><body><div id="root"></div><script type="module">${js.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script></body></html>`;
const output = resolve(root, 'docs/mockups/ledge-claude-auto-mode-phone-tui.html');
await writeFile(output, html);
console.log(JSON.stringify({ output, bytes: Buffer.byteLength(html) }));
