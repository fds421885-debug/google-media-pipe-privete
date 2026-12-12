import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }

          // Copy MediaPipe WASM runtimes into dist/ for static hosting (GitHub Pages)
          const visionWasmSrc = path.resolve(__dirname, 'node_modules/@mediapipe/tasks-vision/wasm');
          const visionWasmDest = path.resolve(distDir, 'mediapipe-wasm/vision');
          if (fs.existsSync(distDir) && fs.existsSync(visionWasmSrc)) {
            fs.cpSync(visionWasmSrc, visionWasmDest, {recursive: true, force: true});
          }

          const audioWasmSrc = path.resolve(__dirname, 'node_modules/@mediapipe/tasks-audio/wasm');
          const audioWasmDest = path.resolve(distDir, 'mediapipe-wasm/audio');
          if (fs.existsSync(distDir) && fs.existsSync(audioWasmSrc)) {
            fs.cpSync(audioWasmSrc, audioWasmDest, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    worker: {
      format: 'es' as const,
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
