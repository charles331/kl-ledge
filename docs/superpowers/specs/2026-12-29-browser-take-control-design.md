# Taking the hand in the agent's browser

Status: approach approved by the owner on 2026-12-29 ("oui"), then the mockup the same day ("ok pour la maquette c'est gooh"), asked
together with the new wording of « Activer le direct… » below.
Mockup: `docs/mockups/ledge-browser-take-control.html` (sources in `docs/mockups/browser-take-control/`).

## Why

An agent asked the owner to sign in to a site. The live view (`docs/mockups/ledge-browser-live.html`) is read only, so the
agent had to open a real browser window. The owner should be able to do it in Ledge Desktop's « Navigateur » tab.

## Approaches

1. **« Prendre la main » / « Rendre la main » (picked).** Read only until asked. One more click, no accident.
2. Always interactive. Simpler, but a stray click while watching disturbs the agent.
3. Bring the agent's Chrome out as a real window. This is the detour the owner had to take.

## Scope

In: Ledge Desktop, sessions of this machine whose browser is `live`. Out: the phone, the relay, other machines, choosing a
file, HTTP Basic prompts, blocking the agent, back / forward / address editing.

## Behaviour

The mockup is the reference for screens and texts. The rules that do not show in it:

- One front has the hand per session; taking it elsewhere takes it from the first. The daemon decides, and refuses input from
  a front that does not have it.
- The hand ends with the button, Shift+Escape, the pane closing, « Captures », another session, the front disconnecting, or
  the browser closing. Only the button and Shift+Escape offer the message to the agent.
- The message is an ordinary message to the session, by the path the reply field uses.
- While the image has the focus every key goes to the page, Escape included. Paste inserts the clipboard's text.
- Taking the hand enlarges the pane; giving it back restores the size.
- The agent's own browser actions, already read from its hooks, show in the orange band while the user has the hand.
- **Agents are told.** The text a session gets at its start says that, for a sign-in, it can leave the page open and ask the
  user to take the hand in the « Navigateur » tab. Without it agents will keep opening a separate window. Said only where the
  live view can work.

## Security

- `CDP_ALLOWED` stays closed. Input commands are a second list, usable only for the front that has the hand:
  `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, `Input.insertText`, `Page.enable`, `Page.disable`,
  `Page.handleJavaScriptDialog`, and a read of the viewport's size if frames need it. No script, no navigation.
- What the user types is never logged, stored, put in the thread or in an error, including a CDP error or a zod refusal.
- New messages are `browser.*`, so `isBrowserMessage` keeps them off bridges and SSH links; the phone never receives them.
  A test covers both.
- The text of « Activer le direct… » says Ledge watches « sans jamais cliquer ni taper ». It is no longer true and must be
  reworded, in the words put to the owner with the mockup: « sans cliquer ni taper, sauf quand vous prenez la main ».
- The live view keeps the last image in memory. It can show an address typed in a form; a password field shows dots.

## What was tried (2026-12-29)

Throwaway browsers and a local fake page, input sent on a second CDP connection beside the agent's: headless shell 1260,
Chrome `--headless=new`, Chrome with a window under Xvfb. Same results in all three.

| Tried | Result |
|---|---|
| Click, keys (`é`, `@`), `insertText` (`€`), Tab, Backspace, wheel | Work; key and input events are trusted |
| Drop-down list, date picker | Work; both are drawn in `captureScreenshot`. With the list open the screencast sent **no** frame: stills are needed |
| `window.open` popup | A new page target; typing in it works |
| `alert` / `confirm` | Not in the image. Blocks the click's reply and `captureScreenshot`. With `Page.enable`, Ledge is told and can answer |
| Beside the real Playwright MCP (headless) | Typing and `confirm` work and the agent sees both; a file input's click leaves the agent in its file-chooser modal state |
| HTTP Basic | Playwright's navigation fails before any page |

Not tried: passkeys, Windows Hello, client certificates, an OMP seat's browser, sites that refuse an automated browser.

## For the builders

- Stills have no `width` / `height`; frames do. Clicks need the page's CSS size whichever image is shown.
- A click that opens a dialog does not get its CDP reply until the dialog is answered: do not queue later input behind it, and
  expect the 10 s call timeout.
- After an input, take a still soon: the film can stay silent.
- Protocol first: optional fields and a daemon capability, so an older daemon shows no button.
