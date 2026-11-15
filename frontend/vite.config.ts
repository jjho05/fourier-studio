import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  plugins: [
    react(),
    viteSingleFile({
      removeViteModuleLoader: true,
      outputFileName: 'index.html',
    }),
  ],
  base: './',
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:4190',
    },
  },
  build: {
    outDir: '..',
    emptyOutDir: false,
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 10000,
    rollupOptions: {
      input: 'app.html',
    },
  },
});
