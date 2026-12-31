import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  worker: {
    format: 'es',
  },
  assetsInclude: ['**/*.wasm', '**/*.onnx'],
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@huggingface/transformers') || id.includes('onnxruntime-web')) {
            return 'vendor-transformers';
          }
          if (id.includes('pdfjs-dist')) return 'vendor-pdfjs';
          if (id.includes('pdf-lib')) return 'vendor-pdf-lib';
          if (id.includes('tesseract.js')) return 'vendor-tesseract';
          if (id.includes('/xlsx/') || id.includes('\\xlsx\\')) return 'vendor-xlsx';
          if (id.includes('jszip') || id.includes('jsqr')) return 'vendor-media';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('\\react\\')) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
});
