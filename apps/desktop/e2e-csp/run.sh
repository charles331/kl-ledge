#!/usr/bin/env bash
# Ouvrir les maquettes: the preview under the production CSP. From apps/desktop: `bash e2e-csp/run.sh [out-dir]` builds the production
# bundle, then runs e2e-csp/*.spec.ts in Chromium. A heavy run (a build): one at a time. Captures go to <out-dir>/shots.
set -euo pipefail
OUT=${1:-/tmp/ledge-csp}
DIST=$OUT/dist
mkdir -p "$OUT/shots"
VITE_LEDGE_E2E=1 pnpm exec vite build --outDir "$DIST" --emptyOutDir > "$OUT/build.log" 2>&1
CSP_DIST="$DIST" CSP_SHOTS="$OUT/shots" npx playwright test --config e2e-csp/playwright.csp.config.ts
