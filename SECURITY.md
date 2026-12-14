# Security policy

Ledge runs coding agents on your machine, holds the keys of an end-to-end encrypted phone link, and updates itself.
If you find a way to break one of those, please tell us privately first.

## Reporting a vulnerability

- Use GitHub's private reporting: the repository's **Security** tab, then **Report a vulnerability**.
- If that button is missing, open an issue that says only that you have a security report and asks for a private
  channel. Put no details, proof of concept or secret in it.
- Say what is affected (the daemon, Desktop, the island, the phone app, the relay), the version (`ledge --version`, or
  Desktop's Settings > About), and how to reproduce it.

Ledge is maintained by one person: you get an answer as soon as they can. Please wait for the fix to be released
before disclosing.

## Supported versions

Only the latest release gets fixes: the daemon on npm (`@paradow/ledge`), Ledge Desktop from the GitHub releases, and
the phone app served at app.kl-ledge.dev. Update before reporting, if you can.

## What is sensitive

These must never appear in code, logs, commits, issues or messages. If one leaks, it is a security report, even if you
leaked it yourself; the value is rotated.

- **The daemon token** (`~/.ledge/token`, mode `0600`). It opens the daemon's API, which drives your agents.
- **The relay's VAPID keys** (`LEDGE_RELAY_VAPID_PRIVATE_KEY`). They sign the phone's push notifications.
- **The relay's OAuth client secret** (`GITHUB_CLIENT_SECRET`), and its dev tokens (`LEDGE_RELAY_DEV_TOKENS`).
- **The minisign key that signs Desktop's updates** (`TAURI_SIGNING_PRIVATE_KEY` and its password). Desktop installs
  only what it signs.
- **The tokens that publish and deploy**: the Railway PAT, and `PRODUCTION_PUSH_TOKEN`, which moves the branch Railway
  deploys.

## Boundaries worth testing

- The daemon listens on loopback only, checks `Host` and `Origin`, and requires its token.
- The relay routes encrypted bodies it cannot read: it never decrypts, stores or logs a body or a token.
- `@ledge/seal` (the phone↔PC crypto) refuses what it cannot verify.
- Desktop checks each update's signature against the public key it ships with.
