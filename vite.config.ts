import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // Local dev has no serverless runtime: proxy /api to the deployed function
      proxy: {
        '/api': {
          target: 'https://papermind-sand.vercel.app',
          changeOrigin: true,
        },
      },
    },
  };
});
