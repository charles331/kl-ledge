import { defineConfig, devices } from '@playwright/test';
import { e2ePort } from '../../../scripts/e2e-port';

// Ouvrir les maquettes: the preview under Desktop's PRODUCTION CSP. The production bundle (built beforehand into CSP_DIST, see run.sh) is
// served by `vite preview`; the spec gives each document the CSP of src-tauri/tauri.conf.json, the same string, as a header. The
// mockups come from the daemon's real route, run alone on its own port (e2e-csp/mockups-server.ts), behind the address 127.0.0.1:47831.
const PORT = e2ePort(5800);
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  outputDir: './.results',
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${PORT}`, ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
  webServer: { command: `pnpm exec vite preview --outDir ${process.env.CSP_DIST} --port ${PORT} --strictPort --host 127.0.0.1`, cwd: '..', url: `http://127.0.0.1:${PORT}`, reuseExistingServer: false, timeout: 60_000 }
});
