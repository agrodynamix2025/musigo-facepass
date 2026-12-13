import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Site-ul (personal festival: poartă, chioșc, bar, oameni, hartă) — servit de pe placă în Wi-Fi.
export default defineConfig({
  cacheDir: 'node_modules/.vite-site',
  root: 'site',
  envDir: '..',
  plugins: [react()],
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  server: { host: '0.0.0.0', port: 4000, strictPort: true },
  preview: { host: '0.0.0.0', port: 4000, strictPort: true },
  build: { outDir: '../dist-site', emptyOutDir: true },
});
