import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const buildTimestamp = process.env.BUILD_TIMESTAMP || String(Date.now());
const appVersion = `v.1.0.${buildTimestamp}`;

function emitVersionManifestPlugin() {
  let outDir = 'dist';
  return {
    name: 'lyubo-emit-version-manifest',
    configResolved(resolved) {
      outDir = resolved.build.outDir;
    },
    writeBundle() {
      const targetDir = path.resolve(process.cwd(), outDir);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(
        path.join(targetDir, 'version.json'),
        JSON.stringify({ version: appVersion, buildTimestamp }, null, 2),
        'utf8',
      );
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __BUILD_TIMESTAMP__: JSON.stringify(buildTimestamp),
  },
  plugins: [react(), tailwindcss(), emitVersionManifestPlugin()],
  build: {
    emptyOutDir: true,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name].[hash].js',
        chunkFileNames: 'assets/[name].[hash].js',
        assetFileNames: 'assets/[name].[hash][extname]',
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
    allowedHosts: ['.trycloudflare.com', '.loca.lt', 'localhost', '127.0.0.1'],
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:3001',
        ws: true,
      },
    },
  },
});
