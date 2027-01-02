import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@floorplan-core': path.resolve(__dirname, 'skills/ha-3d-floorplan/core')
    }
  },
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    minify: 'esbuild',
    lib: {
      entry: path.resolve(__dirname, 'src/card/index.js'),
      name: 'Ha3dHomeCard',
      formats: ['es'],
      fileName: () => 'ha-3d-home-card.js'
    },
    rollupOptions: {
      // Bundle Three.js and all internal modules into a single zero-external-import ESM file
      external: [],
      output: {
        inlineDynamicImports: true
      }
    }
  }
});
