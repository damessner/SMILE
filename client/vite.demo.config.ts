// Demo-only Vite config. Run with:  npx vite --config vite.demo.config.ts
// Serves the real redesigned UI against a fixture API (src/demo/mockApi.ts).
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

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
  root: here,
  plugins: [mockApiPlugin, react(), tailwindcss()],
  server: {
    port: 5199,
    proxy: {
      // Dedicated demo stub port (client/src/demo/ws-stub.mjs) — never the real
      // server's 3000, so demo frames cannot reach a running dev server.
      '/ws': { target: 'ws://127.0.0.1:3100', ws: true },
    },
  },
  build: {
    outDir: 'dist-demo',
    emptyOutDir: true,
  },
});
