import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  // Inline the golden workbook so the exporter works from file://, preview and offline dev servers alike.
  assetsInclude: ['**/*.xlsx'],
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 4096,
    sourcemap: false,
    rollupOptions: {
      output: {
        // Keep three.js in its own long-lived chunk so app-only rebuilds stay small.
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Workbook builds parse OOXML with jsdom; give them room on slow laptops.
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
