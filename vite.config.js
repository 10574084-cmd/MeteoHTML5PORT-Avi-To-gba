import { defineConfig } from 'vite';

export default defineConfig({
  base: '/MeteoHTML5PORT-Avi-To-gba/',
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
  },
  worker: {
    format: 'es',
  },
});
