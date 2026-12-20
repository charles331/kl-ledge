import { defineConfig } from 'vitest/config';
import base from './vite.config';

// The performance bench of issue #126, kept out of the suite: `pnpm -C apps/desktop exec vitest run --config vitest.bench.config.ts`.
export default defineConfig({ ...base, test: { ...base.test, include: ['test/bench/**/*.bench.tsx'], testTimeout: 180_000 } });
