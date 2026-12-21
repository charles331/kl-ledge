# 0003 — The relay and the phone app run on Railway, from the `production` branch

Status: accepted (2026-10-16). Written after the fact on 2026-12-21 from `docs/superpowers/specs/2026-10-16-ledge-relay-design.md`, `apps/relay/README.md` and `.github/workflows/release.yml`.

## Context

The owner wanted to drive their agents from a phone without Tailscale or an open port, and a colleague to be able to use the same server with their own PC, with the server's admin unable to see or do anything on anyone's PC. A first integration over Tailscale was dropped.

## Decision

- **One relay, hosted on Railway**, at `https://app.kl-ledge.dev`: a Docker image (`apps/relay/Dockerfile`, built from the repository root) holding the relay (`@paradow/ledge-relay`) and the built phone PWA (`apps/mobile`). One replica: the routing hub lives in memory. Postgres holds accounts.
- **The daemon opens an outgoing websocket** to the relay; the phone connects to the same relay; the relay routes opaque bodies. It never decrypts, stores or logs a body, nor logs a token.
- **End-to-end encryption phone ↔ PC** (`@ledge/seal`, WebCrypto only). A new device is linked only after the PC confirms a code derived from both devices' keys.
- **GitHub sign-in**, limited to an allow-list the admin keeps.
- **Railway deploys the `production` branch**, with auto-deploy. The release workflow fast-forwards `production` to a final release's tag, after npm and the installer are published, with a fine-grained token (`PRODUCTION_PUSH_TOKEN`).

## Consequences

- The PWA is served by the relay, so a compromised relay could serve modified code. Mitigation, best effort: the service worker pins the installed version and applies a new one only on the user's consent, showing the build's fingerprint.
- `NODE_ENV=production` without `DATABASE_URL` is refused; every missing production variable is reported at once, by name.
- A pre-release never moves `production`.
- Push keys (VAPID) and secrets live in Railway variables only.
