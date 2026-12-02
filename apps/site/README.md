# @ledge/site

The marketing site of Ledge: one static page, in English at `/` and in French at `/fr/`, built with Astro. It has no
framework at run time: the page is plain HTML and CSS, and four small TypeScript scripts set it in motion.

## Run and build

Node 24 and pnpm, from the repository root:

```sh
pnpm install
pnpm --filter @ledge/site dev        # http://localhost:4321/ and /fr/
pnpm --filter @ledge/site build      # writes apps/site/dist/
pnpm --filter @ledge/site preview    # serves the build
pnpm --filter @ledge/site typecheck  # astro check
```

Astro sends anonymous usage data unless `ASTRO_TELEMETRY_DISABLED=1` is set.

## Deploy

The site is hosted on AWS Amplify Hosting, built from `amplify.yml` at the repository root. The Amplify app is a
monorepo app whose root is `apps/site` (`AMPLIFY_MONOREPO_APP_ROOT=apps/site`). The public origin is
`https://kl-ledge.dev`, the default of `site.url` in `src/config.ts`; set `SITE_URL` only to build for another host (a
preview at `https://<branch>.<app-id>.amplifyapp.com`), so its canonical, Open Graph and sitemap URLs point at itself.

Search engines read `/robots.txt` and `/sitemap.xml` (`src/pages/robots.txt.ts`, `src/pages/sitemap.xml.ts`), and each
page carries a `SoftwareApplication` JSON-LD block (`src/layouts/Base.astro`).

## Where things live

- `src/config.ts`: what the owner fills in by hand, in one place: the site's public URL and the download, GitHub, guide
  and release-notes links (each `null` until known). The version the footer shows is not filled in: it is read at build
  time from `packages/ledge/package.json`, which `pnpm version:set` stamps on every release.
- `src/i18n/fr.ts` and `src/i18n/en.ts`: every visible string, `alt` and `aria-label`. The French is the mockup's text,
  word for word; `en.ts` is typed against it, so a missing or extra key fails `typecheck`. `src/i18n/index.ts` lists the
  languages and holds `rich()`, which fills the `{name}` holes of a string with markup.
- `src/data/media.ts`: the one place that resolves a media file. For a language other than French it serves
  `public/media/<language>/<file>` when that file exists at build time, and `public/media/<file>` otherwise.
- `src/data/tui.ts` and `src/data/scene.ts`: the timing of the `ledge tui` player and of the two-terminal scene.
- `src/components/`: one component per section of the page, `HomePage.astro` puts them in order; `src/layouts/Base.astro`
  is the document (head, fonts, language alternates, Open Graph).
- `src/styles/tokens.css` (palette, type, radii, spacing) and `src/styles/site.css` (the page, section by section, then
  the breakpoints).
- `src/scripts/`: the showcase tabs, the TUI player, the scene and the videos (played only while on screen, never with
  reduced motion). The page reads whole without JavaScript.
- `mockup/`: the mockup the owner approved (`Main.dc.html`, with `assets.json` mapping its `/_blob/<id>` to the files
  of `public/media/`). It is the reference for the design and the French copy; the site does not load it.

## The media

Everything in `public/media/` is a real capture of the application, recorded in French against the fake daemons of the
test suites; `public/media/en/` holds the English capture of each, under the same file name and pixel size, and the
English page serves it. The capture scripts take `ZZ_LANG=en` for English (French otherwise). Some files are no longer
shown by the site (`chat.mp4`, `desktop-chat.png`, `desktop-for-you.png`, `notch60-*.png`, `phone-a-toi.png`): they stay because
`mockup/assets.json` maps the approved mockup to them.

`capture/` holds what recorded them. The specs are temporary guests of the applications' own test folders: a script
copies them in, runs them and removes them. Recordings land in `$SITE_CAPTURE_OUT` (default `/tmp/ledge-site-capture`),
never in the repository; copy the ones you keep into `public/media/`. `ffmpeg` must be at `/usr/bin/ffmpeg`.

| Media | How |
|---|---|
| `atelier.mp4`, `session.mp4` | `capture/run-desktop.sh`: copies `zz-rec.ts` and `zz-video.spec.ts` into `apps/desktop/e2e` and runs Playwright there |
| `rig.mp4` | `capture/run-rig.sh`: the same with `zz-rig-video.spec.ts`, the fake daemon answering the OpenRig messages |
| `notch.mp4`, `notch-poster.png`, `island-*.png` | `capture/run-overlay.sh`: copies `zz-rec.ts` and `zz-notch-video.spec.ts` into `apps/overlay/e2e`: the dynamic island's story (a permission allowed, a finished turn, a rig's question answered on the island) and its stills on a transparent background (`island-seed`, `-permission`, `-finished`, `-rig`); the top bar shows the first three |
| `phone.mp4`, `phone-*.png` | `capture/run-phone.sh` (`ONLY=stills` or `ONLY=video`): builds the PWA the e2e harness serves, copies `zz-rec.ts` and `zz-phone-video.spec.ts` into `apps/mobile/e2e`, runs them, removes them, and assembles `phone.mp4` from the recorded frames with ffmpeg; `phone-poster.png` (the video's poster) is Luna's open thread; `phone-a-toi.png`, the Sessions home, is no longer shown but stays for `mockup/assets.json` |
| `desktop-*.png` | `capture/run-stills.sh`: copies `zz-rec.ts` and `zz-stills.spec.ts` into `apps/desktop/e2e` and takes 2880×1800 Playwright screenshots (1440×900 at a device scale factor of 2); they are the showcase images and the posters of `atelier.mp4` and `rig.mp4` |
| `mascot-*.png` | `bots2.mjs <out> <playwright-core path>`: screenshots of the mascots of `packages/ui/mascots-logos.html`, served on `http://127.0.0.1:5891`, on a transparent background |
| `tui-tui-sprite.png` | `site-tui-video.test.tsx.txt`, copied to `packages/ledge/test/site-tui-video.test.tsx` and run with vitest (`SHOT_DIR=<out> COLORTERM=truecolor FORCE_COLOR=3`, `ZZ_LANG=en` for English): it plays the story in the real TUI through ink-testing-library and dumps one ANSI frame per step; `FIX=1 LH=1.180952 ansi2png.mjs <out> <playwright-core path> f01 … f11` turns each into a 1750×1056 PNG and `sprite.mjs <out> <playwright-core path>` stacks them into the sprite (rename `tui-sprite.png` to `tui-tui-sprite.png`) |

`zz-rec.ts` is shared by the desktop, rig and island specs: a fake pointer, smooth mouse moves, a recording made of a CDP
screencast whose frames ffmpeg assembles into an H.264 file at 30 frames per second, and `LEDGE_VERSION`, the release
the fake daemons announce (read from `packages/ledge/package.json`). On a machine where headless Chromium hangs on
screenshots, run the scripts with `ZZ_GPU_OFF=1`.
