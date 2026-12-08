// Demo-only Vitest config: same jsdom setup as vitest.config.ts, but with the
// fixture API aliased in. Run with: npx vitest run --config vitest.demo.config.ts
import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)).replace(/\\/g, '/');

// Alias every `.../services/api` import (any relative depth) to the fixture API.
const mockApiPlugin = {
  name: 'demo-mock-api',
  enforce: 'pre' as const,
  resolveId(id: string) {
    if (/(^|\/)services\/api$/.test(id)) return `${here}/src/demo/mockApi.ts`;
    return null;
  },
};

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  plugins: [mockApiPlugin],
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./src/test/setup.ts'],
    include: ['demo/**/*.test.tsx'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
