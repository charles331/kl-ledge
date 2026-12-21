#!/usr/bin/env bash
# Issue #126 measuring runs. From apps/desktop: `bash e2e-perf/run.sh [out-dir]`. Builds the production bundle, then runs the
# scenes in Chromium, one pass per configuration; each scene writes <out>/<scene>.<tag>.json. Check `uptime` first: the
# timings mean little on a loaded machine (the load is written next to each pass).
set -euo pipefail
OUT=${1:-/tmp/ledge-perf}
DIST=${PERF_DIST:-$OUT/dist}
mkdir -p "$OUT"
VITE_LEDGE_E2E=1 pnpm exec vite build --outDir "$DIST" --emptyOutDir > "$OUT/build.log" 2>&1
pass() { # name, env... (PERF_GREP picks scenes)
  local name=$1; shift
  echo "$name $(uptime)" >> "$OUT/load.txt"
  env PERF_DIST="$DIST" PERF_OUT="$OUT" "$@" bash -c 'npx playwright test --config e2e-perf/playwright.perf.config.ts -g "${PERF_GREP:-.}"' > "$OUT/$name.log" 2>&1 || echo "$name: failures, see $name.log" >> "$OUT/load.txt"
}
pass time
pass still PERF_REDUCED=1
pass thread400 PERF_THREAD=400 PERF_GREP=thread
pass grow PERF_THREAD=400 PERF_GROW=1600 PERF_GREP=thread
pass count PERF_COUNT=1
pass cpu4 PERF_CPU=4
echo "done $(uptime)" >> "$OUT/load.txt"
