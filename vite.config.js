import { defineConfig } from 'vite';

// BASE_PATH permite desplegar en subruta (GitHub Pages: /jambo-rooms/). Por defecto '/'.
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
  server: {
    port: 5173,
  },
});
