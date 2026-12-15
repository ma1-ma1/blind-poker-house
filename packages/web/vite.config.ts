import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const page = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      // Two pages: the table and the verification page, which the server serves at /verify.
      input: {
        main: page('./index.html'),
        verify: page('./verify/index.html'),
      },
    },
  },
  server: {
    proxy: {
      '/health': 'http://localhost:3000',
      '/api': { target: 'http://localhost:3000', ws: true },
    },
  },
});
