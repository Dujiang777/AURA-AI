// From the repo root after npm.cmd --prefix apps/desktop run build.
// Requires playwright-core, Chrome and the backend test dependencies.
const { chromium } = require('playwright-core');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const desktop = path.join(root, 'apps/desktop'),
  backend = path.join(root, 'backend');
const out = path.join(root, '.selftest');
fs.mkdirSync(out, { recursive: true });
const folder = fs.mkdtempSync(path.join(out, 'tower-ui-'));
const url = 'http://127.0.0.1:15425';
const env = {
  ...process.env,
  AURA_DATA_DIR: folder,
  AURA_AUTH_TOKEN: '',
  AURA_CORS_ORIGINS: JSON.stringify([url]),
  AURA_BACKEND_URL: 'http://127.0.0.1:18769',
};
let api, vite, browser;
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, 'exit');
  if (process.platform === 'win32') {
    execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
  } else child.kill();
  await exit;
}
async function start() {
  api = spawn(
    path.join(backend, '.venv/Scripts/python.exe'),
    [
      '-c',
      'import sys,uvicorn,keyring; sys.path.insert(0,"tests"); from conftest import MemoryKeyring; keyring.set_keyring(MemoryKeyring()); uvicorn.run("app.main:app",host="127.0.0.1",port=18769,log_level="warning")',
    ],
    { cwd: backend, env, windowsHide: true, stdio: 'inherit' },
  );
  for (let n = 0; n < 100; n++) {
    assert.equal(api.exitCode, null);
    assert.equal(vite.exitCode, null);
    const res = await fetch(env.AURA_BACKEND_URL + '/healthz').catch(() => null);
    if (res?.ok && fs.existsSync(path.join(folder, 'runtime', 'auth_token'))) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Isolated sidecar not ready');
}

async function main() {
  assert(fs.existsSync(path.join(desktop, 'dist/index.html')), 'Build the desktop app first.');
  vite = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '15425', '--strictPort'],
    { cwd: desktop, env, windowsHide: true, stdio: 'ignore' },
  );
  await start();
  const info = await (await fetch(url + '/api/v1/system/status')).json();
  assert.equal(path.resolve(info.paths.data_dir), folder);
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
  const errors = [],
    streams = [];
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/v1/tower/stream') streams.push(Number(u.searchParams.get('after')));
  });
  await page.addInitScript(() => localStorage.setItem('aura.wizard.done', '1'));
  await page.goto(url);
  const nav = (name) => page.locator('.side-nav').getByRole('button', { name, exact: true }).click();
  const press = (name) => page.getByRole('button', { name, exact: true }).click();
  const tab = (name) => page.locator('.ct-root nav').getByRole('button', { name, exact: true }).click();
  const live = () => page.getByText('实时连接', { exact: true }).waitFor();
  await nav('AI 控制塔');
  await live();
  assert.equal(await page.locator('.ct-counters button').count(), 8);
  assert.equal(await page.locator('.ct-root nav button').count(), 7);
  for (const title of ['Agent 监控', '模型监控', '任务', '系统健康', '用量与预算']) await tab(title);
  await press('添加预算');
  await page.locator('input[name=tokens]').fill('20000');
  await press('检查并保存');
  await press('确认操作');
  await page.locator('.ct-rule').waitFor();
  await live();
  await tab('实时事件');
  await page.getByText('预算已调整', { exact: true }).first().waitFor();
  const first = (await (await fetch(url + '/api/v1/tower/snapshot')).json()).cursor;
  const count = streams.length;
  await stop(api);
  await page.getByText('重连中', { exact: true }).waitFor();
  await start();
  await live();
  assert(streams.length > count && streams.at(-1) > 0 && streams.at(-1) <= first);
  await page.getByText('本地服务启动', { exact: true }).nth(1).waitFor();
  await tab('用量与预算');
  await press('删除预算');
  await press('确认操作');
  await page.locator('.ct-rule').waitFor({ state: 'detached' });
  await nav('AI 技能中心');
  const skillsLink = page.locator('.side-nav [data-place="skills"]');
  await skillsLink.hover();
  await press('固定AI 技能中心');
  assert.equal(await page.locator('.side-nav .nav-item').first().getAttribute('title'), 'AI 技能中心');
  assert.equal(await skillsLink.count(), 1);
  await nav('最近对话');
  const quickLinks = page.getByRole('navigation', { name: '常用工作区' });
  assert.equal(await quickLinks.getByRole('button').first().getAttribute('aria-label'), '打开AI 技能中心');
  const marks = await page.locator('.side-nav [data-mark]').evaluateAll(nodes => nodes.map(n => n.dataset.mark));
  assert.equal(new Set(marks).size, 17);
  assert.equal(await quickLinks.getByRole('button').first().getAttribute('aria-keyshortcuts'), 'Alt+1');
  await page.locator('.quick-composer textarea').focus();
  await page.keyboard.press('Alt+1');
  assert.equal(await page.locator('.nav-item[aria-current="page"]').getAttribute('aria-label'), '最近对话');
  await press('收起侧栏');
  await skillsLink.locator('.nav-item').hover();
  const hint = page.getByRole('tooltip');
  await hint.waitFor();
  assert.match(await hint.innerText(), /Alt 1/);
  await page.keyboard.press('Escape');
  await hint.waitFor({ state: 'hidden' });
  await skillsLink.locator('.nav-item').focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '最近对话');
  await page.keyboard.press('Alt+1');
  await page.locator('.sk-root').waitFor();
  await press('展开侧栏');
  await nav('最近对话');
  await quickLinks.getByRole('button', { name: '打开AI 技能中心' }).click();
  await skillsLink.hover();
  await press('取消固定AI 技能中心');
  assert.equal(await page.locator('.side-nav .nav-item').first().getAttribute('title'), '最近对话');
  const market = page.locator('.sk-root');
  const deck = market.locator('.sk-deck');
  await deck.locator('[data-format="XLSX"]').click();
  await market.getByRole('button', { name: '试用技能' }).click();
  assert.match(await market.getByLabel('输入测试任务').inputValue(), /10 MB/);
  await market.getByLabel('测试用例').selectOption('1');
  assert.match(await market.getByLabel('输入测试任务').inputValue(), /昵称/);
  await market.getByRole('button', { name: '技能市场', exact: true }).click();
  await market.locator('.sk-featured').click();
  assert.equal(await market.locator('.sk-card').count(), 12);
  await market.getByRole('button', { name: '验收测试用例', exact: true }).click();
  await market.locator('.sk-sheet td').first().waitFor();
  await market.getByRole('button', { name: '返回技能市场' }).click();
  assert.equal(await market.locator('.sk-card').count(), 12);
  const search = page.getByPlaceholder('搜索技能、作者或关键词');
  const categories = page.locator('.sk-categories button');
  await categories.filter({ hasText: '网站开发' }).click();
  assert.equal(await page.locator('.sk-card').count(), 1);
  await page.locator('.sk-card').getByText('网站开发').first().waitFor();
  await categories.filter({ hasText: '全部' }).click();
  assert(await page.locator('.sk-card').count() >= 5);
  await search.fill('Python');
  assert.equal(await page.locator('.sk-card').count(), 1);
  await press('安装');
  await press('批准并安装');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await press('已安装技能');
  await press('配置');
  await page.getByLabel('对话', { exact: true }).check();
  await press('保存配置');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await press('Python 代码审查');
  await press('在创建器中编辑');
  await page.getByLabel('版本号').fill('2.0.0');
  await press('提交安装审核');
  await press('确认更新');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await press('已安装技能');
  await press('测试');
  await page.getByLabel('对比版本').selectOption('1.0.0');
  await press('已安装技能');
  await press('卸载');
  await press('确认卸载');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByText('尚未安装技能', { exact: true }).waitFor();
  console.log('PASS Skill Center review, configuration, version diff and uninstall');
  await nav('模型中心');
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll('img.provider-mark')).filter((im) => im.naturalWidth > 0).length >=
      9,
  );
  assert.deepEqual(errors, []);
  console.log('PASS desktop navigation, budgets, restart, SSE cursor recovery, provider logos');
  await nav('最近对话');
  const firstLink = quickLinks.getByRole('button').first();
  const editor = page.getByRole('dialog', { name: '编辑常用工作区' });
  await press('棱镜封面');
  await page.locator('.launch-art[data-cover=prism] img').evaluate(img => img.decode());
  await press('素色封面');
  assert.equal(await page.locator('.launch-art img').count(), 0);
  await press('编辑入口');
  const iconOffsets = await editor.locator('.shortcut-options button').evaluateAll(options =>
    options.map(option => Math.round(option.querySelector('svg').getBoundingClientRect().left - option.getBoundingClientRect().left))
  );
  assert.equal(new Set(iconOffsets).size, 1, 'Assigned and unassigned destinations must align');
  const pick = name => editor.locator('.shortcut-options').getByRole('button', { name }).click();
  await pick('技能中心');
  assert.match(await editor.locator('.shortcut-slots button').nth(1).innerText(), /模型讨论室/);
  await page.keyboard.press('Escape');
  assert.equal(await firstLink.getAttribute('data-target'), 'debate');
  await press('编辑入口');
  await pick('模型中心');
  await press('保存布局');
  await page.reload();
  await page.locator('.launch-art[data-cover=quiet]').waitFor({ state: 'attached' });
  assert.equal(await firstLink.getAttribute('data-target'), 'models');
  await press('流光封面');
  await page.locator('.launch-art[data-cover=silk] img').evaluate(img => img.decode());
  await press('编辑入口');
  await press('使用默认顺序');
  await press('保存布局');
  assert.equal(await firstLink.getAttribute('data-target'), 'debate');
  assert.deepEqual(errors, []);
  console.log('PASS covers, shortcut swap, Escape, persistence and restore');
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close();
    await stop(api);
    await stop(vite);
  });
