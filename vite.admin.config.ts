// The web part of KVPhoto Admin, built on its own into dist-admin (see scripts/apkAdmin.mjs).
// In `npm run dev` the same page is at /admin.html.
import { mergeConfig } from 'vite';
import base from './vite.config';

export default mergeConfig(base, {
  // public/ holds the photo engine's MediaPipe files, which this app never uses.
  publicDir: false,
  build: { outDir: 'dist-admin', emptyOutDir: true, rollupOptions: { input: 'admin.html' } },
});
