import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'web',
  plugins: [
    react(),
    {
      // keep the app script render-blocking so page transitions reveal rendered content
      name: 'render-blocking-entry',
      enforce: 'post',
      transformIndexHtml: (html) => html.replace(/<script type="module" crossorigin src=/, '<script type="module" blocking="render" crossorigin src='),
    },
  ],
  build: { outDir: '../dist/web', emptyOutDir: true, target: 'es2022' },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
});
