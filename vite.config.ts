import { defineConfig } from 'vitest/config';

const wsPort = process.env.WS_PORT || '8787';

function normalizeBasePath(raw?: string): string {
  const trimmed = (raw ?? '/').trim();
  if (!trimmed || trimmed === '/') return '/';
  const stripped = trimmed.replace(/^\/+|\/+$/g, '');
  return stripped.length > 0 ? `/${stripped}/` : '/';
}

const basePath = normalizeBasePath(process.env.VITE_BASE_PATH);
const buildId = Date.now().toString(36);

export default defineConfig(({ command }) => ({
  base: basePath,
  define: { __BUILD_ID__: JSON.stringify(command === 'build' ? buildId : 'dev') },
  plugins: [
    {
      // The server reads this file to refuse clients from another build.
      name: 'build-id',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'build-id.txt', source: buildId });
      },
    },
  ],
  server: {
    port: 5173,
    open: false,
    proxy: {
      '/api': { target: `http://127.0.0.1:${wsPort}`, changeOrigin: true },
      '/ws': {
        target: `http://127.0.0.1:${wsPort}`,
        ws: true,
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Simulation tests take seconds each and several times longer on a busy machine or CI runner.
    testTimeout: 180_000,
    hookTimeout: 180_000,
    setupFiles: ['tests/setup.ts'],
  },
}));
