# apps/site — `@ledge/site`

The marketing site: one static Astro page, English at `/` and French at `/fr/`. No daemon, no React at runtime. Four
small scripts in `src/scripts/` move the page; it must still read with JavaScript off. Hosted on AWS Amplify
(`amplify.yml` at the repo root, `AMPLIFY_MONOREPO_APP_ROOT=apps/site`). Public origin `https://kl-ledge.dev`
(`src/config.ts`; override with `SITE_URL` only for a preview host).

## Commands

Node 24 and pnpm, from the repo root. There is no `test` script: `pnpm --filter @ledge/site test` exits 0 and prints
nothing, and `pnpm test` skips this package.

- `pnpm --filter @ledge/site dev` — `astro dev`, port 4321. Set `ASTRO_TELEMETRY_DISABLED=1` to skip Astro's anonymous ping.
- `pnpm --filter @ledge/site build` — writes `apps/site/dist/`
- `pnpm --filter @ledge/site preview` — serves that build
- `pnpm --filter @ledge/site typecheck` — `astro check`

## Layout

- `src/config.ts`: public URL and the download, GitHub, guide and release-notes links. The footer version is read at
  build time from `packages/ledge/package.json` (`pnpm version:set` stamps this package too).
- `src/i18n/fr.ts` is the typed catalogue (`Catalogue`) and the approved mockup's French, word for word
  (`mockup/Main.dc.html`). `en.ts` is typed against it. `rich()` fills `{name}` holes; a hole with no markup fails the build.
- `src/components/` is one component per section. `src/styles/tokens.css` then `site.css`. Do not invent a section the
  mockup does not have.
- `public/media/` is real captures. `capture/` records them into `$SITE_CAPTURE_OUT` (default `/tmp/ledge-site-capture`)
  by copying temporary specs into the apps' `e2e/` folders and deleting them afterwards. Do not commit those `zz-*` specs.
  `ffmpeg` is expected at `/usr/bin/ffmpeg`.

## Rules

- English is the default locale (`/`). French is `/fr/`. Both catalogues stay key-identical.
- The page does not import the daemon, `@ledge/protocol` or the apps. Links and the version are the only coupling.
- `mockup/` is the reference. The site does not load it.
