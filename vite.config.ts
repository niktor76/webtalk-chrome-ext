import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import { resolve } from 'path';
import manifest from './manifest.json';

export default defineConfig({
  plugins: [
    crx({ manifest }),
  ],
  build: {
    outDir: 'dist',
    emptyDirFirst: true,
    sourcemap: process.env.NODE_ENV === 'development',
    rollupOptions: {
      input: {
        offscreen: resolve(__dirname, 'src/offscreen/offscreen.html'),
        'request-permissions': resolve(__dirname, 'src/permissions/request-permissions.html'),
      },
    },
  },
});
