import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? './' : '/',
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
}));
