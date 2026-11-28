// Config for the eval scripts (vite-node). Same stubs as tests/retrieval.test.ts.
import path from 'path';
import { defineConfig } from 'vite';

const stub = path.resolve(__dirname, 'stub.ts');

export default defineConfig({
  resolve: {
    alias: [
      { find: /^pdfjs-dist.*$/, replacement: stub },
      { find: /^mammoth$/, replacement: stub },
    ],
  },
});
