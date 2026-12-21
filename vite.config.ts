import { defineConfig } from 'vitest/config';

const wsPort = process.env.WS_PORT || '8787';

function normalizeBasePath(raw?: string): string {
  const trimmed = (raw ?? '/').trim();
  if (!trimmed || trimmed === '/') return '/';
  const stripped = trimmed.replace(/^\/+|\/+$/g, '');
  return stripped.length > 0 ? `/${stripped}/` : '/';
}

const basePath = normalizeBasePath(process.env.VITE_BASE_PATH);

export default defineConfig({
  base: basePath,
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
  },
});
