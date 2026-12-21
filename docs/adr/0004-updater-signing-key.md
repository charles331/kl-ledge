# 0004 — Desktop's updates are signed with a key held only in the repository's secrets

Status: accepted (2026-10-12; key replaced 2026-11-17). Written after the fact on 2026-12-21.

## Context

Ledge Desktop updates itself with `tauri-plugin-updater`, which refuses an update that is not signed with the minisign key whose public half is built into the app (`plugins.updater.pubkey` in `tauri.conf.json`). This is not Windows code signing: SmartScreen still warns at the first manual install.

In November 2026 the repository moved from `Lyssaen/ledge` to `kl-ledge/ledge`. GitHub secrets cannot be read back, and the private key had not been kept elsewhere: it was lost.

## Decision

- **The release workflow alone signs**, with the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets of `kl-ledge/ledge`. Nothing else holds the private key in clear; the owner keeps an encrypted copy out of the repository.
- **A new pair replaced the lost one on 2026-11-17** (public key ID `6982B7E556B60844`). `test/tauri-config.test.ts` pins that ID.
- The feed is the repository's own releases: `releases/latest/download/latest-desktop.json`, readable without a token since the repository is public.

## Consequences

- Versions up to v0.60.0 carry the old public key: they cannot update to a release signed with the new one, and need one manual install.
- Losing the key again would strand every installed Desktop the same way. Keep the owner's copy current whenever the key changes.
- A local `tauri build` must turn `createUpdaterArtifacts` off, or have the key.
