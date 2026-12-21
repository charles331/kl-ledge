# « What's up ? » — the video that comes with a feature

Ledge Desktop shows a « What's up ? » page the first time it starts after an update that brought something new: one short
video per feature, with a title and two lines of text. Every new user-facing feature ships with its clip, in the same PR.

**Status: proposal.** The layout and manifest below are the contract the « What's up ? » screen is being built against (mockup
first, then the startup page). The owner may amend it; when the screen lands, its code is the reference and this file follows it.

## When a clip is needed

| Change | Clip |
|---|---|
| A new screen, a new action, a new state a user sees, a feature on the phone or the island | Yes |
| A visible change to an existing screen the owner would announce (new layout, new flow) | Yes |
| A purely technical fix, a refactor, a dependency bump, a test, a doc | No |
| A fix whose only effect is that something broken now works | No, unless the owner asks |

When in doubt, ask the owner in the feature's mockup review, not after the PR.

## Layout

One folder per release, named after the version that ships the feature:

```
docs/whats-up/
  README.md                this file
  0.67.0/
    whats-up.json          the manifest
    rig-launch.mp4         one clip per item
    rig-launch-poster.png  its first frame (optional)
    rig-launch.spec.ts     the Playwright story that records it (master copy, see below)
```

The version is the next release's (`packages/ledge/package.json` plus one, as the owner announced it). If the PR is merged into a
later release than planned, the folder is renamed with it.

## Manifest: `whats-up.json`

```json
{
  "version": "0.67.0",
  "items": [
    {
      "id": "rig-launch",
      "title": "Lancer un rig depuis Ledge",
      "text": "Choisis une spec, ajoute un siège, lance : les agents arrivent un par un.",
      "video": "rig-launch.mp4",
      "poster": "rig-launch-poster.png",
      "en": { "title": "Launch a rig from Ledge", "text": "Pick a spec, add a seat, launch: the agents come up one by one." }
    }
  ]
}
```

- `id`: kebab-case, unique in the release, also the file stem of the clip.
- `title`, `text`: French, the typed source, as everywhere in Ledge. Tutoiement, one or two short sentences, no trailing full
  stop on the title. The wording is the approved mockup's when there is one.
- `en`: optional English `title` and `text`.
- `video`: a file in the same folder, `.mp4` (H.264, what the capture pipeline writes) or `.webm`.
- `poster`: optional, a PNG shown before the video plays.
- Items are listed in the order they are shown. A PR adds its item at the end; the owner reorders at release.

## The clip

- 1440×900 viewport (the marketing site's capture size), `deviceScaleFactor: 1`. Something close is fine for the phone or the
  island (the phone pipeline films a phone viewport).
- As short as the story allows, 45 seconds at most, with no minimum: a feature shown in 8 seconds stays 8 seconds long. Never pad a
  clip with waits to reach a length. One feature, one story: start on a screen the user knows, show the new thing being used, end on
  its result.
- Explanatory captions, burned into the frames: one short French sentence per step, in tutoiement, saying what the user is looking at
  or what the step does (« Survole un onglet : sa croix apparaît »). Bottom centre, above the content, white text on a dark
  translucent band, large enough to read on the « What's up ? » page; each caption stays on screen long enough to be read (about
  1.5 s plus 0.5 s per five words) and never covers what it explains. They are part of the page, so every player shows them.
- No sound. The fake pointer (`installCursor`, `Pointer`) shows where the clicks go; move it at a human pace.
- French UI and French fixture texts (`desktop.lang` = `fr`), dark theme unless the feature is about the theme.
- Fake data only: the simulated daemon (`apps/desktop/e2e/daemon.ts`), the shared fixtures (`thread.ts`, `openrig-fixtures.ts`).
  No real project name, path, token, account or machine name in a frame.
- Filmed against the real UI of the branch. While the feature is not built yet, an approved mockup in `docs/mockups/` may be filmed
  instead (`page.goto` on its HTML file); the clip is re-recorded on the real UI before the PR is merged.
- Keep a clip under about 3 MB (`crf` 20 to 24 if needed): it is committed to git like `apps/site/public/media/`.

## Recording

The marketing site's capture pipeline is reused as is: `apps/site/capture/zz-rec.ts` provides `installCursor`, `Pointer` and
`record(page, name)`, a CDP screencast that ffmpeg turns into `<name>.mp4` (H.264, 30 fps, no audio) and `<name>-poster.png`, written
into `ZZ_OUT` (default `$SITE_CAPTURE_OUT/video/`). `apps/site/capture/run-rig.sh` and `zz-rig-video.spec.ts` are the closest
example of a Desktop story; `run-phone.sh` and `zz-phone-video.spec.ts` for the phone.

The story is a temporary Playwright spec. Its master copy is committed in the release folder (`docs/whats-up/<version>/<id>.spec.ts`,
outside every app so no test run picks it up; `docs/` is outside Biome too). It imports `./fixtures`, `./daemon`, `./zz-rec`, as the
site's `zz-*` specs do, because it runs from `apps/desktop/e2e/`:

```ts
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, twoProjects } from './daemon';
import { installCursor, Pointer, record } from './zz-rec';

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.setTimeout(120_000);

test('what\'s up: rig-launch', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); });
  await installCursor(page, { x: 720, y: 450 });
  await fakeDaemon(page, /* sessions */ [], { projects: twoProjects });
  // … reach the starting screen, then:
  const pointer = new Pointer(page, 720, 450);
  await pointer.park();
  const stop = await record(page, 'rig-launch');   // the item's id
  // … the story, with pointer.click(locator), short waits and a caption per step:
  await caption(page, 'Lance une équipe depuis le projet');
  await stop();
});

/** The step's caption, burned into the frames: a band at the bottom centre of the page, replaced by the next one, cleared by ''. */
async function caption(page: Page, text: string): Promise<void> {
  await page.evaluate(t => {
    let el = document.getElementById('zz-caption');
    if (!el) {
      el = Object.assign(document.createElement('div'), { id: 'zz-caption' });
      el.style.cssText = 'position:fixed;left:50%;bottom:48px;transform:translateX(-50%);z-index:2147483646;max-width:70%;' +
        'padding:10px 18px;border-radius:10px;background:rgba(20,18,16,.82);color:#fff;font:500 22px/1.35 system-ui,sans-serif;' +
        'text-align:center;pointer-events:none;transition:opacity .2s';
      document.body.append(el);
    }
    el.textContent = t; el.style.opacity = t ? '1' : '0';
  }, text);
}
```

Import `Page` from `@playwright/test` for it. Put the caption on screen before the step it explains, and give it its reading time
before the pointer moves on.

Record it from the worktree root (Node 24, `pnpm install` done). Copy, run, remove, as the `run-*.sh` scripts do; `ZZ_OUT` is
absolute and ends with `/`:

```sh
V=0.67.0 ID=rig-launch E2E=apps/desktop/e2e
cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts
cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
rm -f $E2E/zz-rec.ts $E2E/zz-whats-up-$ID.spec.ts
```

Never commit the `zz-*` copies in `apps/*/e2e/`. `record` needs an ffmpeg with libx264 at `/usr/bin/ffmpeg`, or `ZZ_FFMPEG`
pointing at one. For the phone, build the PWA and run `@ledge/mobile`'s Playwright with `--project=chromium`, as `run-phone.sh` does.

Watch the clip before committing it: no flicker, no frozen stretch (the run prints frames per 2 s), no frame showing a test
artefact, the pointer never jumping, every caption readable and in front of nothing it explains.

## Review

The clip is part of the feature. The owner approves it with the feature: the mockup review fixes the story (what the clip shows),
the PR carries the recorded clip and its manifest item, and the PR description links the file. Another agent's approval does not count.
