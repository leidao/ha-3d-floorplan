import { defineConfig } from 'vite';
import { transform as esbuildTransform } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Vite 7 library mode (`formats: ['es']`) disables whitespace & comment minification by default.
 * Run an explicit esbuild ESM minification pass on the generated single-file card bundle to strip
 * JSDoc comments and whitespace (~77 KB gzip savings) while keeping valid ESM output & zero new deps.
 */
function fullEsmMinifyPlugin() {
  return {
    name: 'ha3d-full-esm-minify',
    enforce: 'post',
    async generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk' && typeof chunk.code === 'string') {
          const res = await esbuildTransform(chunk.code, {
            minify: true,
            minifyWhitespace: true,
            minifyIdentifiers: true,
            minifySyntax: true,
            target: 'es2022',
            format: 'esm',
            legalComments: 'none'
          });
          chunk.code = res.code;
        }
      }
    }
  };
}

export default defineConfig({
  resolve: {
    alias: {
      '@floorplan-core': path.resolve(__dirname, 'skills/ha-3d-floorplan/core')
    }
  },
  plugins: [fullEsmMinifyPlugin()],
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    minify: false,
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
