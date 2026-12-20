import { defineConfig } from 'vitest/config';

const wsPort = process.env.WS_PORT || '8787';

export default defineConfig({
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
