import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

export default defineConfig({
  plugins: [
    react(),
    nodePolyfills({
      include: ['buffer', 'crypto', 'stream', 'util', 'events', 'path', 'os', 'process'],
      globals: { Buffer: true, process: true, global: true },
    }),
  ],
  resolve: {
    alias: {
      '@gramdrive/core': new URL('../../packages/core/src/index.ts', import.meta.url).pathname,
      'vite-plugin-node-polyfills/shims/buffer': new URL(
        './node_modules/vite-plugin-node-polyfills/shims/buffer/dist/index.js',
        import.meta.url,
      ).pathname,
      'vite-plugin-node-polyfills/shims/global': new URL(
        './node_modules/vite-plugin-node-polyfills/shims/global/dist/index.js',
        import.meta.url,
      ).pathname,
      'vite-plugin-node-polyfills/shims/process': new URL(
        './node_modules/vite-plugin-node-polyfills/shims/process/dist/index.js',
        import.meta.url,
      ).pathname,
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          telegram: ['telegram'],
          icons: ['lucide-react'],
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
