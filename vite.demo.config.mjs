import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.resolve(__dirname, 'demo'),
  base: './',
  publicDir: path.resolve(__dirname, 'demo/public'),
  resolve: {
    alias: {
      '@floorplan-core': path.resolve(__dirname, 'skills/ha-3d-floorplan/core')
    }
  },
  build: {
    outDir: path.resolve(__dirname, 'demo-dist'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    minify: 'esbuild'
  }
});
