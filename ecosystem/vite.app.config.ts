import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Aplicația participantului (APK prin Capacitor; în browser pentru test pe portul 4100).
export default defineConfig({
  cacheDir: 'node_modules/.vite-app',
  optimizeDeps: { include: ['three'] },
  root: 'app',
  envDir: '..',
  base: './',
  plugins: [react()],
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  server: { host: '0.0.0.0', port: 4100, strictPort: true },
  build: { outDir: '../dist-app', emptyOutDir: true },
});
