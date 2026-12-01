import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// `npm run dev` proxies the API to the FastAPI backend (uv run allgcl serve --port 8000).
// `npm run build` -> dist/ (served by the backend); `npm run build:static` -> dist-static/ (GitHub Pages:
// relative paths, no backend; data files are added under dist-static/data by the deploy workflow).
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === 'static' ? './' : '/',
  // the static edition replaces API calls by the browser implementation in src/static
  define: mode === 'static' ? { 'import.meta.env.VITE_STATIC': JSON.stringify('1') } : {},
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8000' } },
  build: { outDir: mode === 'static' ? 'dist-static' : 'dist', chunkSizeWarningLimit: 6000 },
}))
