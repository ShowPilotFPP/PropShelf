import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: 'web',
  plugins: [react(), tailwindcss()],
  // Keep fonts and images as files: the server's Content-Security-Policy doesn't allow data: fonts.
  build: { outDir: '../dist/web', emptyOutDir: true, assetsInlineLimit: 0 },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        // Tell the API which address the browser used, so its same-site write check passes.
        configure: (proxy: any) => proxy.on('proxyReq', (p: any, req: any) => { if (req.headers.host) p.setHeader('x-forwarded-host', req.headers.host); }),
      },
    },
  },
  test: { root: '.', include: ['test/**/*.test.ts'] },
} as any);
