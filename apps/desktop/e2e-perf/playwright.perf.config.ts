import { defineConfig, devices } from '@playwright/test';

// Issue #126 measuring runs: the production build (built beforehand into PERF_DIST by run.sh), served by `vite preview`, in
// Chromium, one test at a time so nothing else competes for the CPU. The daemon is the e2e fake (routeWebSocket).
const PORT = Number(process.env.PERF_PORT ?? 5899);
export default defineConfig({
  testDir: '.',
  testMatch: /perf\.spec\.ts$/,
  outputDir: process.env.PERF_RESULTS ?? '/tmp/ledge-perf-results',
  workers: 1,
  fullyParallel: false,
  timeout: 240_000,
  reporter: [['line']],
  use: { baseURL: `http://127.0.0.1:${PORT}`, ...devices['Desktop Chrome'], viewport: { width: 1600, height: 1000 } },
  webServer: { command: `pnpm exec vite preview --outDir ${process.env.PERF_DIST} --port ${PORT} --strictPort --host 127.0.0.1`, cwd: '..', url: `http://127.0.0.1:${PORT}`, reuseExistingServer: false, timeout: 60_000 }
});
