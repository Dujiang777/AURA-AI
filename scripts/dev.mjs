#!/usr/bin/env node
/**
 * 开发期一键启动：后端（uvicorn :8765）+ 桌面端前端（Vite :1420）。
 * 不依赖 PowerShell，Windows / macOS / Linux 均可用；Ctrl+C 同时结束两个子进程。
 *
 *   node scripts/dev.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND_DIR = path.join(ROOT, 'backend');
const DESKTOP_DIR = path.join(ROOT, 'apps', 'desktop');
const PYTHON = process.platform === 'win32'
  ? path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe')
  : path.join(BACKEND_DIR, '.venv', 'bin', 'python');

if (!existsSync(PYTHON)) {
  console.error(`未找到后端虚拟环境：${PYTHON}\n请先执行：cd backend && python -m venv .venv && .venv/Scripts/pip install -e ".[dev]"`);
  process.exit(1);
}
if (!existsSync(path.join(DESKTOP_DIR, 'node_modules'))) {
  console.error('未找到前端依赖，请先执行：cd apps/desktop && npm install');
  process.exit(1);
}

const children = [];
function run(name, color, cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const prefix = `\x1b[${color}m[${name}]\x1b[0m `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (chunk) => {
      buf += chunk.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) out.write(prefix + line + '\n');
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => {
    console.log(prefix + `exited with code ${code}`);
    shutdown(code ?? 0);
  });
  children.push(child);
  return child;
}

let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) {
    if (!c.killed) {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        c.kill('SIGTERM');
      }
    }
  }
  setTimeout(() => process.exit(code), 400);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log('AURA AI 开发模式：后端 http://127.0.0.1:8765 · 前端 http://127.0.0.1:1420');
run('backend', '36', PYTHON, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8765'], BACKEND_DIR);
run('desktop', '35', process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dev'], DESKTOP_DIR);
