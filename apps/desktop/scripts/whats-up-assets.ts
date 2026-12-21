import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { embeddedVersions, manifestProblems, VERSION, type WhatsUpManifest, type WhatsUpRelease } from '../src/whats-up/manifest.js';

/**
 * The « What's up ? » clips (mockup docs/mockups/ledge-whats-up.html, decision D5): the release folders of `docs/whats-up/` are
 * read at build time, the 3 most recent at or below the app's version are validated and embedded under `whats-up/<version>/`, and
 * `virtual:whats-up` hands the app their manifests with the files' URLs. Served by the app itself: the CSP's `default-src 'self'`
 * covers the media. An invalid folder fails the build; no folder at all is fine (the page never shows).
 */

export const VIRTUAL_ID = 'virtual:whats-up';
const RESOLVED_ID = `\0${VIRTUAL_ID}`;
/** Where the clips are served from, in dev and in the build. */
export const URL_BASE = '/whats-up';

export interface LoadedRelease { version: string; dir: string; manifest: WhatsUpManifest; files: string[] }

/** Every release folder of `dir` (a `x.y.z` folder; anything else, README.md included, is not one), validated. Throws on the first
 *  invalid folder with every problem it has: an unreadable manifest, a schema error, a version unlike the folder's, a missing file. */
export function readReleases(dir: string, versions?: readonly string[]): LoadedRelease[] {
  if (!existsSync(dir)) return [];
  const all = readdirSync(dir).filter(name => VERSION.test(name) && statSync(join(dir, name)).isDirectory());
  return (versions ?? all).filter(v => all.includes(v)).map(version => readRelease(join(dir, version), version));
}

function readRelease(dir: string, version: string): LoadedRelease {
  const at = `docs/whats-up/${version}/whats-up.json`;
  const path = join(dir, 'whats-up.json');
  if (!existsSync(path)) throw new Error(`${at}: missing`);
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { throw new Error(`${at}: not JSON (${(e as Error).message})`); }
  const problems = manifestProblems(raw);
  if (problems.length) throw new Error(`${at} is invalid:\n  ${problems.join('\n  ')}`);
  const manifest = raw as WhatsUpManifest;
  if (manifest.version !== version) problems.push(`version: ${manifest.version}, but the folder is ${version}`);
  const files: string[] = [];
  for (const it of manifest.items) {
    for (const f of [it.video, ...(it.poster ? [it.poster] : [])]) {
      if (existsSync(join(dir, f)) && statSync(join(dir, f)).isFile()) files.push(f);
      else problems.push(`items.${it.id}: ${f} is not in the folder`);
    }
  }
  if (problems.length) throw new Error(`${at} is invalid:\n  ${problems.join('\n  ')}`);
  return { version, dir, manifest, files };
}

/** The releases the build embeds (D5): the `keep` most recent folders at or below `app`, newest first, each one validated. */
export function selectReleases(dir: string, app: string, keep = 3): LoadedRelease[] {
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).filter(name => VERSION.test(name) && statSync(join(dir, name)).isDirectory());
  return readReleases(dir, embeddedVersions(names, app, keep));
}

/** What `virtual:whats-up` exports: each manifest with its video and poster as URLs. */
export function toAppReleases(loaded: readonly LoadedRelease[]): WhatsUpRelease[] {
  return loaded.map(r => ({
    version: r.version,
    items: r.manifest.items.map(it => ({
      ...it,
      video: `${URL_BASE}/${r.version}/${it.video}`,
      ...(it.poster ? { poster: `${URL_BASE}/${r.version}/${it.poster}` } : {})
    }))
  }));
}

const TYPES: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm', png: 'image/png' };

export interface WhatsUpOptions { /** The folder of release folders (`docs/whats-up`). */ dir: string; /** The app's version. */ app: string; keep?: number }

/** The Vite plugin: `virtual:whats-up` in dev and build, the files served in dev (with ranges, for seeking) and emitted at build. */
export function whatsUpAssets(opts: WhatsUpOptions): Plugin {
  let loaded: LoadedRelease[] | null = null;
  const load = () => (loaded ??= selectReleases(opts.dir, opts.app, opts.keep));
  return {
    name: 'ledge-whats-up',
    buildStart() { loaded = null; load(); },
    resolveId(id) { return id === VIRTUAL_ID ? RESOLVED_ID : null; },
    load(id) { return id === RESOLVED_ID ? `export default ${JSON.stringify(toAppReleases(load()))};` : null; },
    generateBundle() {
      for (const r of load()) {
        for (const f of r.files) this.emitFile({ type: 'asset', fileName: `${URL_BASE.slice(1)}/${r.version}/${f}`, source: readFileSync(join(r.dir, f)) });
      }
    },
    configureServer(server) {
      server.middlewares.use(URL_BASE, (req, res, next) => {
        const [version, file, ...rest] = decodeURIComponent((req.url ?? '').split('?')[0] ?? '').replace(/^\//, '').split('/');
        const r = load().find(x => x.version === version);
        if (!r || !file || rest.length || !r.files.includes(file)) { next(); return; }
        const path = join(r.dir, file);
        const size = statSync(path).size;
        res.setHeader('Content-Type', TYPES[file.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream');
        res.setHeader('Accept-Ranges', 'bytes');
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
        if (range && (range[1] || range[2])) {
          const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
          const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
          if (start > end || start >= size) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${size}`); res.end(); return; }
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
          res.setHeader('Content-Length', String(end - start + 1));
          createReadStream(path, { start, end }).pipe(res);
          return;
        }
        res.setHeader('Content-Length', String(size));
        createReadStream(path).pipe(res);
      });
    }
  };
}
