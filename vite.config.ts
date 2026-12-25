import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Variables que inyecta la CLI de Tauri (https://v2.tauri.app/reference/environment-variables/)
const host = process.env.TAURI_DEV_HOST;
const debug = Boolean(process.env.TAURI_ENV_DEBUG);

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Tauri controla la terminal: no dejar que Vite la limpie.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: {
      // El backend Rust lo vigila la CLI de Tauri, no Vite.
      ignored: ['**/src-tauri/**'],
    },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    // WebView2 (Windows) es Chromium moderno; WebKit en macOS/Linux es más conservador.
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari15',
    minify: !debug,
    sourcemap: debug,
  },
});
