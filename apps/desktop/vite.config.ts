import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 开发代理：从后端数据目录读取令牌并在代理层注入 Authorization 头，
 * 浏览器（页面 JS）永远拿不到令牌，与 Tauri 生产环境的约束一致。
 */
function readDevToken(): string {
  const dataDir =
    process.env.AURA_DATA_DIR ||
    (process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'AURA-AI')
      : process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support', 'AURA-AI')
        : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'aura-ai'));
  try {
    return fs.readFileSync(path.join(dataDir, 'runtime', 'auth_token'), 'utf8').trim();
  } catch {
    return '';
  }
}

const BACKEND = process.env.AURA_BACKEND_URL || 'http://127.0.0.1:8765';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    proxy: {
      '/api': {
        target: BACKEND,
        changeOrigin: false,
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq) => {
            const token = readDevToken();
            if (token) {
              proxyReq.setHeader('Authorization', `Bearer ${token}`);
            }
            proxyReq.setHeader('X-AURA-Client', 'vite-dev-proxy');
          });
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    sourcemap: false,
  },
});
