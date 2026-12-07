import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const API = process.env.AIR_MAPS_API ?? 'http://localhost:8787';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': API,
      '/live': { target: API.replace(/^http/, 'ws'), ws: true },
    },
  },
});
