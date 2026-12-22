#!/usr/bin/env node
/**
 * AURA AI 端到端自检（阶段一 + 阶段二 + 阶段三，真实浏览器 + 真实模型，不 mock）。
 *
 * 流程：隔离数据目录启动真实后端 → 验证离线态与自动恢复 → 最近对话空态 →
 *       模型中心经界面配置 DeepSeek（真实 Key 来自环境变量 DEEPSEEK_API_KEY）并测试连接 →
 *       通过快速提问开始真实流式对话 → 校验 Markdown 代码块与复制 → 多轮 →
 *       重新生成 → 停止生成（部分内容落库）→ 切换模型 → 会话内搜索 → 重命名 →
 *       置顶 / 搜索 / 删除会话 → 主题切换 → 刷新持久化 → 模型服务增删 → 系统设置 →
 *       智能体团队页六席 → 发起真实复杂任务 → 总指挥决策 → 讨论室 2 轮 × 3 席发言 →
 *       结构化方案卡片 → 审批门批准（落库 + 事件流 seq 校验）→ 最近对话任务卡片 →
 *       控制台零报错。
 *
 * 前置：
 *   - Vite 开发服务器运行在 http://127.0.0.1:1420
 *   - 环境变量 DEEPSEEK_API_KEY 可用（沙箱提供；只写入凭据库，不打印、不落盘到脚本产物）
 *
 * 用法：node scripts/selftest.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.selftest');
const DATA_DIR = path.join(OUT, 'data');
const BASE = process.env.AURA_SELFTEST_URL || 'http://127.0.0.1:1420';
const API = 'http://127.0.0.1:8765/api/v1';
const BACKEND_PORT = 8765;
const BACKEND_DIR = path.join(ROOT, 'backend');
const PYTHON = process.platform === 'win32'
  ? path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe')
  : path.join(BACKEND_DIR, '.venv', 'bin', 'python');

const MODEL_KEY = process.env.DEEPSEEK_API_KEY || '';
const MODEL_BASE = process.env.LLM_BASE_URL || 'https://api.deepseek.com/v1';
const MODEL_NAME = process.env.LLM_MODEL || 'deepseek-flash';
const ALT_MODEL = process.env.LLM_ALT_MODEL || 'deepseek-v4-pro';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function defaultDataDir() {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'AURA-AI');
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'AURA-AI');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'aura-ai');
}

function readDevToken() {
  const file = path.join(defaultDataDir(), 'runtime', 'auth_token');
  return readFileSync(file, 'utf8').trim();
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error('未找到本机 Chrome/Edge，可设置 CHROME_PATH 后重试');
}

function portOpen(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port });
    const done = (v) => {
      sock.destroy();
      resolve(v);
    };
    sock.setTimeout(600, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

async function waitPort(port, wantOpen, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await portOpen(port)) === wantOpen) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!MODEL_KEY) throw new Error('缺少环境变量 DEEPSEEK_API_KEY，无法进行真实模型自检');
  if (!existsSync(path.join(OUT))) mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) {
    if (/^\d\d-.*\.png$/.test(f) || f.startsWith('probe-')) rmSync(path.join(OUT, f));
  }
  if (existsSync(DATA_DIR)) rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });

  if (await portOpen(BACKEND_PORT)) {
    throw new Error(`端口 ${BACKEND_PORT} 已被占用：请先停止正在运行的后端，再运行自检`);
  }
  const token = readDevToken();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const api = async (p, init = {}) => {
    const res = await fetch(`${API}${p}`, { ...init, headers: { ...headers, ...(init.headers || {}) } });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data, text };
  };
  const convDetail = async (id) => (await api(`/conversations/${id}`)).data;
  /** 读取任务事件流全部事件（终态任务会回放后自然结束） */
  const taskEvents = async (id) => {
    const res = await fetch(`${API}/tasks/${id}/events?after=0`, { headers: { Authorization: `Bearer ${token}` } });
    const raw = await res.text();
    return raw
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => {
        try {
          return JSON.parse(l.slice(5).trim());
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  };

  const chrome = findChrome();
  const browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    args: ['--force-device-scale-factor=1', '--hide-scrollbars'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  // 自检不走首次启动向导：预置完成标记（向导本身由 .selftest/ui-phase6.cjs 覆盖）
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('aura.wizard.done', '1');
      if (!window.localStorage.getItem('aura.theme')) window.localStorage.setItem('aura.theme', 'dark');
    } catch {
      /* ignore */
    }
  });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  const shot = async (name) => {
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, name) });
  };
  const text = (t) => page.getByText(t, { exact: false }).first();
  const waitReplyDone = async (timeout = 120_000) => {
    // 完成信号：停止按钮卸载、流式气泡消失，最后一条助手消息出现「重新生成」
    await page.getByRole('button', { name: '停止生成' }).waitFor({ state: 'detached', timeout });
    await page.waitForFunction(() => !document.querySelector('.ai-bubble.streaming'), { timeout: 8000 });
    await page.getByRole('button', { name: '重新生成' }).last().waitFor({ timeout: 8000 });
  };

  let backend = null;
  const killBackend = async () => {
    if (!backend) return;
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(backend.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      backend.kill('SIGTERM');
    }
    backend = null;
    await waitPort(BACKEND_PORT, false, 8000);
  };

  let convId = null;

  try {
    // ------------------------------------------------------------------ 1) 离线态
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await text('无法连接本地服务').waitFor({ timeout: 8000 });
    check('离线态显示连接失败横幅', true);
    check('离线态顶栏显示离线', await page.locator('header').getByText('本地服务离线').first().isVisible());
    await shot('01-offline.png');

    // ------------------------------------------------------------------ 2) 启动后端并自动恢复
    // 后端输出写入 .selftest/backend.log，失败时便于定位真实堆栈
    const backendLogFd = openSync(path.join(OUT, 'backend.log'), 'w');
    backend = spawn(
      PYTHON,
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(BACKEND_PORT), '--log-level', 'info'],
      {
        cwd: BACKEND_DIR,
        env: { ...process.env, AURA_DATA_DIR: DATA_DIR, AURA_AUTH_TOKEN: token, AURA_HOST: '127.0.0.1' },
        stdio: ['ignore', backendLogFd, backendLogFd],
        windowsHide: true,
      },
    );
    const up = await waitPort(BACKEND_PORT, true, 20000);
    check('隔离数据目录的后端已启动', up);
    if (!up) throw new Error('后端启动超时');
    const t0 = Date.now();
    await page.locator('header').getByText('本地服务在线').first().waitFor({ timeout: 15000 });
    check('离线 → 在线自动恢复（无需刷新）', true, `${Date.now() - t0} ms`);
    const offlineNoise = consoleErrors.splice(0);
    check(
      '离线阶段控制台报错仅 502 预期噪声',
      offlineNoise.every((t) => /502|Failed to load resource|ERR_CONNECTION_REFUSED/.test(t)),
      offlineNoise.join(' | ') || '（无）',
    );

    // ------------------------------------------------------------------ 3) 空态启动台
    await page.getByRole('heading', { name: '今天想完成什么？' }).waitFor({ timeout: 8000 });
    check('启动台主标题与任务入口渲染', (await page.getByRole('button', { name: '任务 · 多智能体' }).isVisible()) && (await page.locator('main h1').isVisible()));
    const navCount = await page.locator('aside nav button').count();
    check('左侧导航 12 个模块入口（v0.4.0 新增模型讨论室）', navCount === 12, `nav buttons = ${navCount}`);
    check('新建对话按钮可用', await page.locator('aside').getByRole('button', { name: '新建对话' }).isEnabled());
    await page.locator('.launch-info summary').click();
    const chips = await page.locator('.launch-info .chip').allInnerTexts();
    check(
      '本机运行信息含在线 / 端口 / 表数 / 模型服务数 / 延迟',
      chips.some((c) => c.includes('在线')) &&
        chips.some((c) => c.includes(':8765')) &&
        chips.some((c) => /SQLite · \d+ 张表/.test(c)) &&
        chips.some((c) => c.includes('模型服务 · 0 个启用')) &&
        chips.some((c) => /\d+ ms/.test(c)),
      chips.join(' | ').replace(/\s+/g, ' '),
    );
    check('未配置模型时显示前往模型中心引导', await page.locator('.model-quick').getByText('配置模型').isVisible());
    check('阶段进度显示 8 / 8 已完成（六阶段 + 升级 U1 + 阶段七全部交付）', await text('8 / 8 已完成').isVisible());
    const roadmapText = await page.locator('main').innerText();
    check('路线图把阶段二与阶段三标为已完成', roadmapText.includes('阶段二 · 基础 AI 能力') && roadmapText.includes('阶段三 · 多智能体') && roadmapText.includes('已完成'));
    check('本机运行信息展示凭据库后端', roadmapText.includes('凭据库') && roadmapText.includes('WinVaultKeyring'));
    await page.locator('.launch-info summary').click();
    await shot('02-recent-empty.png');

    // ------------------------------------------------------------------ 4) 模型中心：配置 DeepSeek
    await page.locator('.model-quick').click();
    await page.getByRole('heading', { name: '模型中心' }).waitFor({ timeout: 8000 });
    await page.getByRole('button', { name: /DeepSeek/ }).first().waitFor({ timeout: 6000 });
    check('模型中心空态与快速模板', (await text('还没有配置任何模型服务').isVisible()) && (await page.getByRole('button', { name: /DeepSeek/ }).first().isVisible()));
    await shot('03-models-empty.png');

    await page.getByRole('button', { name: /DeepSeek/ }).first().click();
    const dialog = page.getByRole('dialog', { name: '新增模型服务' });
    await dialog.waitFor({ timeout: 4000 });
    const nameInput = dialog.locator('input').first();
    check('DeepSeek 模板预填名称', (await nameInput.inputValue()) === 'DeepSeek');
    const baseInput = dialog.locator('label', { hasText: 'Base URL' }).locator('input');
    const modelInput = dialog.locator('label', { hasText: '默认模型' }).locator('input');
    if ((await baseInput.inputValue()) !== MODEL_BASE) {
      await baseInput.fill(MODEL_BASE);
      await modelInput.fill(MODEL_NAME);
    }
    await dialog.locator('input[type="password"]').fill(MODEL_KEY);
    await dialog.getByRole('button', { name: '测试连接' }).click();
    await dialog.getByText('连接成功').waitFor({ timeout: 45000 });
    const formTestText = await dialog.innerText();
    check('未保存配置可测试连接（真实模型）', /连接成功 · \d+ ms/.test(formTestText), (formTestText.match(/连接成功[^\n]*/) || [''])[0].slice(0, 80));
    await shot('04-model-form-tested.png');
    await dialog.getByRole('button', { name: '保存并启用' }).click();
    await dialog.waitFor({ state: 'detached', timeout: 8000 });
    await text('API Key 已存凭据库').waitFor({ timeout: 6000 });

    const providers = (await api('/providers')).data.providers;
    check('供应商已创建并设为默认', providers.length === 1 && providers[0].is_default === true && providers[0].name === 'DeepSeek');
    const p = providers[0];
    check('数据库只存凭据引用名，接口只返回掩码', p.api_key_ref === `provider:${p.id}` && p.has_key === true && /^sk-…\w{4}$/.test(p.key_hint), `${p.api_key_ref} / ${p.key_hint}`);
    const pageHtml = await page.content();
    check('页面与接口响应不包含明文 API Key', !pageHtml.includes(MODEL_KEY) && !JSON.stringify(providers).includes(MODEL_KEY));
    // 数据库文件（含 WAL）不含明文 Key
    const dbFiles = readdirSync(DATA_DIR).filter((f) => f.startsWith('aura.db'));
    const dbLeak = dbFiles.some((f) => readFileSync(path.join(DATA_DIR, f)).includes(Buffer.from(MODEL_KEY)));
    check('SQLite 文件（含 WAL）中无明文 Key', !dbLeak, dbFiles.join(', '));

    // 测试已保存的连接（真实 DeepSeek；等待「连接成功」或「测试失败」任一结果）
    const card = page.locator('article', { hasText: 'DeepSeek' }).first();
    await card.getByRole('button', { name: '测试连接' }).click();
    const cardSettled = await card
      .getByText(/连接成功|测试失败/)
      .first()
      .waitFor({ timeout: 45000 })
      .then(() => true)
      .catch(() => false);
    const cardText = await card.innerText();
    const cardResult = (cardText.match(/(连接成功|测试失败)[^\n]*/) || ['无测试结果'])[0].slice(0, 120);
    check('已保存服务测试连接成功', cardSettled && cardText.includes('连接成功'), cardResult);
    if (!cardSettled || !cardText.includes('连接成功')) {
      await page.screenshot({ path: path.join(OUT, 'probe-card-failed.png') });
      throw new Error(`已保存服务测试连接失败：${cardResult}（后端日志见 .selftest/backend.log）`);
    }
    await shot('05-models-configured.png');

    // ------------------------------------------------------------------ 5) 快速提问 → 真实流式对话
    await page.locator('aside nav button', { hasText: '最近对话' }).click();
    await page.getByLabel('输入你的问题或任务目标').waitFor({ timeout: 5000 });
    const prompt1 = '请用两三句话介绍你自己，并给出一个 Python 的 hello world 代码块（用 ```python 包裹）。';
    await page.getByLabel('输入你的问题或任务目标').fill(prompt1);
    await page.getByRole('button', { name: '开始对话' }).click();
    await page.locator('.user-bubble').first().waitFor({ timeout: 10000 });
    check('快速提问创建会话并进入对话视图', (await page.locator('.user-bubble').first().innerText()) === prompt1);

    // 流式过程中应出现「停止生成」按钮
    await page.getByRole('button', { name: '停止生成' }).waitFor({ timeout: 20000 });
    check('流式生成中显示「停止生成」按钮', true);
    await waitReplyDone();
    check('真实模型流式回复完成', true);
    const bubble = page.locator('.ai-bubble').last();
    const replyText = await bubble.innerText();
    check('助手回复非空且含代码块', replyText.length > 20 && (await bubble.locator('.md-codeblock').count()) >= 1);
    check('代码块带语言标签与复制按钮', (await bubble.locator('.md-codeblock-head .mono').first().innerText()).toLowerCase().includes('python'));
    await bubble.getByRole('button', { name: '复制代码' }).click();
    await bubble.locator('.md-copy', { hasText: '已复制' }).waitFor({ timeout: 3000 });
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    check('复制代码写入剪贴板', clip.includes('Hello, World!'), clip.slice(0, 60).replace(/\n/g, ' '));
    const footerText = await page.locator('.ai-bubble').last().locator('xpath=..').innerText();
    check('助手消息显示 Token 用量与操作', /↑\d+ ↓\d+ tokens/.test(footerText) && footerText.includes('重新生成'));
    await shot('06-chat-stream-done.png');

    convId = (await api('/conversations')).data.conversations[0].id;
    let detail = await convDetail(convId);
    check('首轮问答落库（user + assistant）', detail.messages.length === 2 && detail.messages[0].role === 'user' && detail.messages[1].role === 'assistant' && detail.messages[1].token_out > 0, `token ↑${detail.messages[1].token_in} ↓${detail.messages[1].token_out}`);
    check('会话标题自动取自首条提问', detail.conversation.title.startsWith('请用两三句话介绍你自己'), detail.conversation.title);
    check('对话头部元数据完整（无 undefined）', !(await page.locator('main').innerText()).includes('undefined'));

    // ------------------------------------------------------------------ 6) 多轮对话
    await page.getByLabel('输入消息').fill('只回复四个字：多轮正常');
    await page.getByLabel('输入消息').press('Enter');
    await page.getByRole('button', { name: '停止生成' }).waitFor({ timeout: 15000 });
    await waitReplyDone();
    detail = await convDetail(convId);
    check('多轮对话落库 4 条消息', detail.messages.length === 4 && (await page.locator('.user-bubble').count()) === 2);
    check('第二轮回复内容正确', detail.messages[3].content.includes('多轮正常'), detail.messages[3].content.slice(0, 30));
    await shot('07-chat-multi-turn.png');

    // ------------------------------------------------------------------ 7) 重新生成（在短回复上验证：长文生成耗时波动大，不适合做重生成断言）
    const oldAssistantId = detail.messages[3].id;
    await page.getByRole('button', { name: '重新生成' }).last().click();
    await page.getByRole('button', { name: '停止生成' }).waitFor({ timeout: 15000 });
    await waitReplyDone(120_000);
    const afterRegen = await convDetail(convId);
    const newLast = afterRegen.messages[afterRegen.messages.length - 1];
    check(
      '重新生成替换旧回复并落库',
      afterRegen.messages.length === 4 && newLast.role === 'assistant' && newLast.id !== oldAssistantId && newLast.content.includes('多轮正常'),
      `旧 ${oldAssistantId.slice(0, 6)} → 新 ${newLast.id.slice(0, 6)} · ${newLast.content.slice(0, 20)}`,
    );
    check('重新生成请求只带历史消息不重复旧回复', afterRegen.messages.filter((m) => m.role === 'assistant').length === 2);

    // ------------------------------------------------------------------ 8) 停止生成 → 部分内容保存
    const beforeMsgs = afterRegen.messages.length;
    await page.getByLabel('输入消息').fill('请写一篇大约 800 字的文章，主题是「本地优先软件的优势」，要求分点论述，每点不少于 100 字。');
    await page.getByLabel('输入消息').press('Enter');
    await page.getByRole('button', { name: '停止生成' }).waitFor({ timeout: 20000 });
    // 等到流式文本出现且超过 30 字再点停止（首个 token 可能因上游排队慢一些；若流提前结束则直接报错）
    const firstTokens = await page
      .waitForFunction(
        () => {
          const el = document.querySelector('.ai-bubble.streaming .md');
          if (el && (el.textContent || '').length > 30) return 'ready';
          if (!document.querySelector('.stop-btn')) return 'ended';
          return false;
        },
        { timeout: 60000 },
      )
      .then((h) => h.jsonValue())
      .catch(() => 'timeout');
    if (firstTokens !== 'ready') {
      const tail = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(-240);
      throw new Error(`停止生成测试未等到流式文本（${firstTokens}）：${tail}`);
    }
    await page.getByRole('button', { name: '停止生成' }).click();
    await page.getByRole('button', { name: '停止生成' }).waitFor({ state: 'detached', timeout: 8000 });
    check('点击停止后生成中止', true);
    let partial = null;
    for (let i = 0; i < 15; i += 1) {
      await sleep(300);
      const d = await convDetail(convId);
      if (d.messages.length === beforeMsgs + 2) {
        partial = d.messages[d.messages.length - 1];
        break;
      }
    }
    check('停止后已生成的部分回复被保存', Boolean(partial) && partial.role === 'assistant' && partial.content.trim().length > 20 && partial.content.length < 900, partial ? `${partial.content.length} 字` : '未落库');
    await page.waitForTimeout(700);
    check('界面同步展示已保存的部分回复', (await page.locator('.user-bubble').count()) === 3 && (await page.getByRole('button', { name: '停止生成' }).count()) === 0);
    await shot('08-chat-stopped.png');

    // ------------------------------------------------------------------ 9) 切换模型
    await page.getByRole('button', { name: '切换模型' }).click();
    await page.locator('.dropdown-panel').waitFor({ timeout: 3000 });
    await page.locator('.dropdown-item', { hasText: ALT_MODEL }).click();
    await page.waitForTimeout(500);
    let conv = (await convDetail(convId)).conversation;
    check('会话内切换模型生效并持久化', conv.model_name === ALT_MODEL, conv.model_name);
    await page.getByRole('button', { name: '切换模型' }).click();
    await page.locator('.dropdown-item', { hasText: MODEL_NAME }).first().click();
    await page.waitForTimeout(500);
    conv = (await convDetail(convId)).conversation;
    check('可切回默认模型', conv.model_name === MODEL_NAME);

    // ------------------------------------------------------------------ 10) 会话内搜索
    await page.getByRole('button', { name: '在对话中搜索' }).click();
    await page.getByLabel('搜索关键词').fill('Hello');
    await page.getByText(/条匹配/).waitFor({ timeout: 3000 });
    const matchText = await page.locator('main').innerText();
    const matchCount = Number((matchText.match(/(\d+) 条匹配/) || [])[1] || '0');
    // 搜索同时过滤用户消息与助手消息：「Hello」同时命中首条提问（hello world）与助手回复（Hello, World!）
    const shownUser = await page.locator('.user-bubble').count();
    const shownAi = await page.locator('.ai-bubble').count();
    check(
      '会话内搜索过滤消息并显示匹配数',
      matchCount >= 1 && shownUser + shownAi === matchCount && shownAi >= 1,
      `匹配 ${matchCount} 条，显示 ${shownUser + shownAi} 条（用户 ${shownUser} + 助手 ${shownAi}）`,
    );
    await shot('09-chat-search.png');
    await page.getByRole('button', { name: '清除' }).click();
    await page.getByRole('button', { name: '在对话中搜索' }).click();

    // ------------------------------------------------------------------ 11) 重命名
    await page.locator('button[title="点击重命名"]').click();
    await page.getByLabel('对话标题').fill('阶段二联调对话');
    await page.getByLabel('对话标题').press('Enter');
    await page.waitForTimeout(500);
    check('对话重命名生效', (await convDetail(convId)).conversation.title === '阶段二联调对话');

    // ------------------------------------------------------------------ 12) 返回列表：置顶 / 搜索 / 删除
    await page.getByRole('button', { name: '返回最近对话' }).click();
    await page.locator('.conv-card').first().waitFor({ timeout: 5000 });
    check('返回最近对话列表并显示标题与消息数', (await page.locator('.conv-card').first().innerText()).includes('阶段二联调对话'));
    await page.getByRole('button', { name: '置顶对话' }).first().click();
    await page.waitForTimeout(600);
    check('置顶操作生效', (await api(`/conversations/${convId}`)).data.conversation.pinned === true);
    await shot('10-recent-list.png');

    // 再建一个会话用于删除测试（通过快速提问）
    await page.getByLabel('输入你的问题或任务目标').fill('只回复两个字：收到');
    await page.getByRole('button', { name: '开始对话' }).click();
    await page.getByRole('button', { name: '停止生成' }).waitFor({ timeout: 20000 });
    await waitReplyDone();
    await page.getByRole('button', { name: '返回最近对话' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.conv-card').length === 2, { timeout: 8000 });
    check('快速提问可创建第二个会话', (await page.locator('.conv-card').count()) === 2);

    await page.getByLabel('搜索对话').fill('阶段二联调');
    await page.waitForTimeout(400);
    check('列表搜索按标题过滤', (await page.locator('.conv-card').count()) === 1);
    await page.getByLabel('搜索对话').fill('');
    await page.waitForTimeout(300);

    const secondCard = page.locator('.conv-card', { hasText: '收到' }).first();
    await secondCard.getByRole('button', { name: '删除对话' }).click();
    await secondCard.getByRole('button', { name: '确认删除' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.conv-card').length === 1, { timeout: 8000 });
    const remain = (await api('/conversations')).data;
    check('删除会话并级联清理（API 仅剩 1 个会话）', remain.total === 1 && remain.conversations[0].id === convId);

    // ------------------------------------------------------------------ 13) 主题切换
    const bgDark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.getByRole('button', { name: '切换主题' }).click();
    await page.waitForTimeout(600);
    const bgLight = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check('切换浅色主题生效', bgLight !== bgDark && (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light', `${bgDark} → ${bgLight}`);
    await shot('11-recent-light.png');

    // 浅色主题下打开会话截图
    await page.locator('.conv-card button').first().click();
    await page.locator('.ai-bubble').first().waitFor({ timeout: 6000 });
    await shot('12-chat-light.png');
    check('浅色主题下历史消息完整回放', (await page.locator('.user-bubble').count()) === 3);

    // 刷新持久化（深色 + 历史仍在）
    await page.getByRole('button', { name: '切换主题' }).click();
    await page.waitForTimeout(300);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('header').getByText('本地服务在线').first().waitFor({ timeout: 10000 });
    await page.locator('.conv-card').first().waitFor({ timeout: 8000 });
    check('刷新后主题保持深色且会话保留', (await page.evaluate(() => localStorage.getItem('aura.theme'))) === 'dark' && (await page.locator('.conv-card').count()) === 1);
    await page.locator('.conv-card button').first().click();
    await page.locator('.ai-bubble').first().waitFor({ timeout: 6000 });
    check('刷新后对话历史完整回放', (await page.locator('.user-bubble').count()) === 3 && (await page.locator('.ai-bubble').count()) === 3);

    // ------------------------------------------------------------------ 14) 模型中心：新增无 Key 的 Ollama 并删除
    await page.locator('aside nav button', { hasText: '模型中心' }).click();
    await page.getByRole('heading', { name: '模型中心' }).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: '新增模型服务' }).click();
    const dialog2 = page.getByRole('dialog', { name: '新增模型服务' });
    await dialog2.getByRole('button', { name: /Ollama/ }).first().click();
    await dialog2.getByPlaceholder('例如 qwen3.8').fill('qwen3.8');
    await dialog2.getByRole('button', { name: '保存并启用' }).click();
    await dialog2.waitFor({ state: 'detached', timeout: 8000 });
    await page.locator('article', { hasText: 'Ollama' }).first().waitFor({ timeout: 5000 });
    check('可新增无需 API Key 的本地 Ollama 服务', (await page.locator('article', { hasText: 'Ollama' }).first().innerText()).includes('本地服务，无需 API Key'));
    await shot('13-models-two-providers.png');

    const ollamaCard = page.locator('article', { hasText: 'Ollama' }).first();
    await ollamaCard.getByRole('button', { name: '删除' }).click();
    await ollamaCard.getByRole('button', { name: '确认删除' }).click();
    await page.waitForFunction(() => document.querySelectorAll('article').length === 1, { timeout: 6000 });
    check('删除模型服务成功', (await api('/providers')).data.providers.length === 1);

    // 停用 / 启用默认服务
    const dsCard = page.locator('article', { hasText: 'DeepSeek' }).first();
    await dsCard.getByRole('button', { name: '停用' }).click();
    await page.waitForTimeout(600);
    check('停用默认服务自动取消默认标记', (await api('/providers')).data.providers[0].enabled === false && (await api('/providers')).data.providers[0].is_default === false);
    await dsCard.getByRole('button', { name: '启用' }).click();
    await page.waitForTimeout(600);
    const p2 = (await api('/providers')).data.providers[0];
    check('重新启用后需要重新设为默认', p2.enabled === true && p2.is_default === false);
    await dsCard.getByRole('button', { name: '设为默认' }).click();
    await page.waitForTimeout(600);
    check('设为默认成功', (await api('/providers')).data.providers[0].is_default === true);
    await shot('14-models-final.png');

    // 系统设置页
    await page.locator('aside nav button', { hasText: '系统设置' }).click();
    await page.getByRole('heading', { name: '系统设置' }).waitFor({ timeout: 4000 });
    const settingsText = await page.locator('main').innerText();
    check('系统设置展示凭据库后端与 CORS 白名单', settingsText.includes('WinVaultKeyring') && settingsText.includes('tauri://localhost'));
    await page.getByRole('button', { name: '讨论限制', exact: true }).click();
    const limitsText = await page.locator('main').innerText();
    check(
      '系统设置展示讨论室护栏（轮数 / 席位 / 预算 / 超时 / 审批门 / 注入防护）',
      limitsText.includes('智能体讨论限制') &&
        limitsText.includes('默认 2 轮 · 硬上限 3 轮') &&
        limitsText.includes('最多 3 席') &&
        limitsText.includes('默认 24000 tokens') &&
        limitsText.includes('默认 240 秒') &&
        limitsText.includes('注入防护'),
    );
    await shot('15-settings.png');

    // ------------------------------------------------------------------ 15) 阶段三：智能体团队页
    await page.locator('aside nav button', { hasText: '智能体团队' }).click();
    await page.getByRole('heading', { name: '智能体团队' }).waitFor({ timeout: 6000 });
    await page.locator('article').first().waitFor({ timeout: 6000 });
    const agentCards = await page.locator('article').count();
    const agentsApi = (await api('/agents')).data.agents;
    check(
      '智能体团队页与接口展示六席预置智能体',
      agentCards === 6 &&
        agentsApi.length === 6 &&
        agentsApi.map((a) => a.key).join(',') === 'supervisor,researcher,planner,analyst,executor,reviewer',
      agentsApi.map((a) => a.key).join(', '),
    );
    const profiles = [];
    for (const agent of agentsApi) {
      await page.locator('#member-' + agent.key).click();
      profiles.push(await page.locator('.agent-profile:visible').innerText());
    }
    await page.locator('#member-supervisor').click();
    const agentsText = profiles.join('\n') + (await page.locator('main').innerText());
    const seatBadges = profiles.filter((t) => t.includes('讨论室候选席位')).length;
    check(
      '四个讨论室候选席位与总指挥角色徽标正确',
      seatBadges === 4 && agentsText.includes('总指挥 · 不参与讨论') && agentsText.includes('6 席已启用'),
      `候选席位徽标 ${seatBadges}`,
    );
    check(
      '智能体卡片展示工具白名单与系统提示词折叠',
      agentsText.includes('read_files') && agentsText.includes('系统提示词') && agentsText.includes('模型绑定'),
    );
    await shot('16-agents.png');

    // ------------------------------------------------------------------ 16) 发起真实多智能体任务（复杂目标 → 总指挥 → 讨论室 → 方案 → 审批门）
    await page.locator('aside nav button', { hasText: '最近对话' }).click();
    await page.getByLabel('输入你的问题或任务目标').waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: '任务 · 多智能体' }).click();
    const taskGoal = '为一个本地优先的团队知识库桌面应用做完整落地方案：覆盖技术选型、数据迁移、权限与安全、成本估算与验收标准';
    await page.getByLabel('输入你的问题或任务目标').fill(taskGoal);
    await page.getByRole('button', { name: '发起任务' }).click();
    await page.locator('[data-testid="task-strip"]').waitFor({ timeout: 15000 });
    check('启动台「任务」模式发起多智能体任务并进入讨论室视图', (await page.locator('aside').last().innerText()).includes('讨论室'));

    let task = null;
    let discussingShot = false;
    let discussingBubbles = 0;
    const tTask = Date.now();
    for (;;) {
      if (Date.now() - tTask > 240000) throw new Error('等待讨论室方案超时（240s）');
      const tasks = (await api('/tasks?limit=5')).data.tasks;
      task = tasks.find((t) => t.goal === taskGoal) ?? tasks[0];
      if (task) {
        const bubbles = await page.locator('.ai-bubble').count();
        if (!discussingShot && task.status === 'discussing' && bubbles >= 2) {
          discussingShot = true;
          discussingBubbles = bubbles;
          await shot('17-task-discussing.png', 300);
        }
        if (task.status === 'awaiting_approval' || task.status === 'failed' || task.status === 'cancelled') break;
      }
      await sleep(700);
    }
    check('讨论进行中实时呈现席位发言气泡与思考态', discussingShot, discussingShot ? `讨论中已渲染 ${discussingBubbles} 个气泡` : '未捕获讨论中画面');
    if (task.status !== 'awaiting_approval') throw new Error(`任务未进入待审批：${task.status} ${task.error || ''}`);

    await page.waitForTimeout(1500);
    const panelTop = await page.locator('aside').last().innerText();
    check(
      '总指挥判定复杂任务并组建 3 席 × 2 轮讨论室',
      task.complexity === 'complex' &&
        panelTop.includes('复杂任务 · 组队讨论') &&
        panelTop.includes('Researcher · 研究员') &&
        panelTop.includes('Planner · 策划师') &&
        panelTop.includes('Analyst · 分析师') &&
        panelTop.includes('3 席 · 2 轮'),
      `${task.complexity} · cost ${JSON.stringify(task.cost)}`,
    );
    const taskConv = await convDetail(task.conversation_id);
    const agentMsgs = taskConv.messages.filter((m) => m.role === 'agent');
    check(
      '讨论室完成 2 轮 × 3 席共 6 条发言并落库（独立分析 / 交叉质询）',
      agentMsgs.length === 6 &&
        agentMsgs.filter((m) => m.content_type === 'agent.r0').length === 3 &&
        agentMsgs.filter((m) => m.content_type === 'agent.r1').length === 3 &&
        agentMsgs.every((m) => m.agent_id && m.content.length > 40),
      `${agentMsgs.length} 条 · ↓ ${agentMsgs.reduce((s, m) => s + m.token_out, 0)} tokens · ${taskConv.conversation.mode}`,
    );
    const mainText = await page.locator('main').innerText();
    check(
      '界面以席位气泡渲染发言（席位名 + 轮次标签 + 任务模式）',
      (await page.locator('.ai-bubble').count()) >= 6 &&
        mainText.includes('独立分析') &&
        mainText.includes('交叉质询') &&
        mainText.includes('任务模式') &&
        mainText.includes('任务会话由总指挥与讨论室驱动'),
      `气泡 ${await page.locator('.ai-bubble').count()} 个`,
    );
    check(
      '方案卡片包含步骤 / 风险 / 未决分歧 / 所需权限 / 事件日志',
      Boolean(task.plan) &&
        task.plan.steps.length >= 3 &&
        panelTop.includes(`方案 · ${task.plan.steps.length} 步`) &&
        panelTop.includes('所需权限') &&
        panelTop.includes('事件日志') &&
        panelTop.includes('批准方案'),
      `${task.plan.steps.length} 步 · 交付物 ${task.plan.deliverables.length} · 风险 ${task.plan.risks.length} · 分歧 ${task.plan.open_disagreements.length}`,
    );
    check(
      '方案未降级且用量在护栏内（预算 / 调用次数）',
      task.plan.degraded === false &&
        task.cost.tokens_used > 0 &&
        task.cost.tokens_used <= task.cost.budget &&
        task.cost.model_calls >= 4,
      `degraded=${task.plan.degraded} · ${task.cost.tokens_used}/${task.cost.budget} tokens · 调用 ${task.cost.model_calls} 次`,
    );
    const pending = (await api(`/tasks/${task.id}`)).data;
    check(
      '生成 pending 审批单，任务停在等待审批且尚未自我批准',
      pending.task.status === 'awaiting_approval' &&
        pending.approval?.status === 'pending' &&
        pending.approval?.action === 'plan.approve' &&
        pending.approval?.decided_by === '' &&
        pending.task.result?.approved_at === undefined,
      `${pending.approval?.id?.slice(0, 8)} · risk=${pending.approval?.risk_level} · by=${pending.approval?.requested_by}`,
    );
    check(
      '审批前「重新讨论」按钮在未填写修改意见时禁用',
      await page.getByRole('button', { name: '重新讨论' }).isDisabled(),
    );
    // 把讨论室面板滚到方案区再截图
    await page.evaluate(() => {
      const sc = document.querySelectorAll('aside')[1]?.querySelector('.overflow-y-auto');
      if (sc) sc.scrollTop = sc.scrollHeight * 0.45;
    });
    await shot('18-task-plan.png');

    // 审批门：批准
    await page.getByRole('button', { name: '批准方案' }).click();
    await page.getByText('已批准 · 进入工具执行').waitFor({ timeout: 15000 });
    const afterApprove = (await api(`/tasks/${task.id}`)).data;
    const statusOk = ['approved', 'executing', 'awaiting_tool_approval', 'completed', 'failed'].includes(afterApprove.task.status);
    check(
      '审批门批准 → 审批单 approved（decided_by = user），任务进入执行生命周期',
      statusOk &&
        afterApprove.approval.status === 'approved' &&
        afterApprove.approval.decided_by === 'user' &&
        typeof afterApprove.approval.decided_at === 'number',
      `${afterApprove.task.status} / ${afterApprove.approval.status} · 决定时间 ${afterApprove.approval.decided_at}`,
    );
    const evs = await taskEvents(task.id);
    const evTypes = evs.map((e) => e.type);
    const needTypes = ['task.created', 'analysis.started', 'supervisor.decision', 'round.started', 'agent.thinking', 'agent.spoke', 'round.completed', 'usage.updated', 'verdict.started', 'plan.ready', 'task.approved'];
    check(
      '事件流覆盖分析 → 讨论 → 裁决 → 审批全链路且 seq 严格递增',
      needTypes.every((t) => evTypes.includes(t)) && evs.every((e, i) => i === 0 || e.seq > evs[i - 1].seq) && evs[0].seq === 1,
      `${evs.length} 条事件 · seq 1..${evs[evs.length - 1]?.seq} · 缺失 ${needTypes.filter((t) => !evTypes.includes(t)).join(',') || '无'}`,
    );
    check(
      '审批后界面同步为已批准并展示审批意见区',
      (await page.locator('aside').last().innerText()).includes('已批准') && evTypes.includes('task.approved'),
    );
    await page.evaluate(() => {
      const sc = document.querySelectorAll('aside')[1]?.querySelector('.overflow-y-auto');
      if (sc) sc.scrollTop = sc.scrollHeight;
    });
    await shot('19-task-approved.png');

    // 返回启动台：任务会话以「多智能体任务」卡片展示（置顶的阶段二对话可能排在前面，按徽标定位）
    await page.locator('[data-testid="task-strip"]').getByRole('button', { name: '返回启动台' }).click();
    await page.locator('.conv-card').first().waitFor({ timeout: 8000 });
    const taskCard = page.locator('.conv-card', { hasText: '多智能体任务' }).first();
    await taskCard.waitFor({ timeout: 6000 });
    const firstCard = (await taskCard.innerText()).replace(/\s+/g, ' ');
    check(
      '最近对话列表展示多智能体任务卡片与任务模式',
      firstCard.includes('多智能体任务') && firstCard.includes('为一个本地优先的团队知识库桌面应用'),
      firstCard.slice(0, 90),
    );
    const convsNow = (await api('/conversations?limit=100')).data;
    check(
      '任务会话触发对话列表与标题自动生成',
      convsNow.conversations.some((c) => c.id === task.conversation_id && c.mode === 'task' && c.title.startsWith('为一个本地优先的团队知识库桌面应用')),
      convsNow.conversations.find((c) => c.id === task.conversation_id)?.title,
    );

    // ------------------------------------------------------------------ 17) 控制台零报错
    check('无 pageerror', pageErrors.length === 0, pageErrors.join(' | '));
    check('在线阶段无 console error', consoleErrors.length === 0, consoleErrors.join(' | '));
  } finally {
    await Promise.race([browser.close(), sleep(8000)]);
    await killBackend();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n==== 自检结果：${results.length - failed.length} / ${results.length} 通过 ====`);
  if (failed.length) {
    for (const f of failed) console.error(`FAILED: ${f.name} ${f.detail}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('SELFTEST ABORTED:', err?.message || err);
  process.exitCode = 1;
});
