// Run from the repository root with playwright-core and Chrome installed.
// A private backend and an in-memory keyring keep test users out of the real workspace.
const { chromium } = require('playwright-core');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const out = path.resolve('.selftest');
execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', '../../.selftest/acct-build'], {
  cwd: 'apps/desktop', windowsHide: true, stdio: 'inherit',
});
fs.mkdirSync(out, { recursive: true });
const folder = fs.mkdtempSync(path.join(out, 'account-'));
const py = path.resolve('backend/.venv/Scripts/python.exe');
const env = {
  ...process.env,
  AURA_DATA_DIR: folder,
  AURA_CORS_ORIGINS: '["http://localhost:15421"]',
  AURA_BACKEND_URL: 'http://127.0.0.1:18765',
  AURA_AUTH_TOKEN: '',
};
const backend = spawn(
  py,
  [
    '-c',
    `import sys,uvicorn,keyring
sys.path.insert(0,"tests")
from conftest import MemoryKeyring
keyring.set_keyring(MemoryKeyring())
from app.api.routes import accounts
# Test-only mail adapter. No SMTP connection or real mailbox.
accounts.smtp = lambda *args: None
accounts.send_mail = lambda a,s,body: print("TEST_OTP=" + body.split()[1][:6], flush=True)
uvicorn.run("app.main:app",host="127.0.0.1",port=18765,log_level="warning")`,
  ],
  { cwd: 'backend', env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true },
);
const vite = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'preview',
    '--bypass-lock', // Separate build, data directory and strict port for this test.
    '--outDir',
    '../../.selftest/acct-build',
    '--port',
    '15421',
    '--strictPort',
  ],
  { cwd: 'apps/desktop', env, stdio: 'inherit', windowsHide: true },
);
let browser, page, mailCode;
backend.stdout.on('data', chunk => {
  const match = /TEST_OTP=(\d{6})/.exec(chunk.toString());
  if (match) mailCode = match[1];
});
async function receive() {
  for (let i = 0; i < 60 && !mailCode; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert(mailCode);
  const result = mailCode;
  mailCode = undefined;
  return result;
}
async function test() {
  for (let n = 0; n < 80 && !fs.existsSync(path.join(folder, 'runtime', 'auth_token')); n++)
    await new Promise((r) => setTimeout(r, 250));
  assert.equal(backend.exitCode, null);
  assert.equal(vite.exitCode, null);
  assert(fs.existsSync(path.join(folder, 'runtime', 'auth_token')));
  browser = await chromium.launch({
    executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (res) => {
    if (res.status() >= 400) console.log(res.status(), res.url());
  });
  page.setDefaultTimeout(5500);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.addInitScript(() => localStorage.setItem('aura.wizard.done', '1'));
  await page.goto('http://localhost:15421/');
  const find = (s) => page.getByText(s, { exact: true }).first();
  const click = (s) => find(s).click(),
    fill = (n, s) =>
      page
        .locator('dialog input[name="' + n + '"]:visible')
        .first()
        .fill(s);
  const shot = async (name) => {
    await page.waitForTimeout(220);
    await page.screenshot({ path: path.join(out, 'account-' + name + '.png') });
  };
  const entry = page.locator('.acct-trigger');
  const close = () => page.keyboard.press('Escape');
  await find('本地服务在线').waitFor();
  await find('未登录用户').waitFor();
  // Verify the host workspace and account entry survive narrow and wide layouts.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const draft = page.getByLabel('输入你的问题或任务目标');
  await draft.fill('我的草稿');
  const themeButton = page.getByRole('button', { name: '工作台主题', exact: true });
  const art = page.locator('main canvas[data-surface=hero]');
  const checkFrames = async canvas => {
    await canvas.waitFor();
    const previous = await canvas.evaluate(el => el.toDataURL());
    await page.waitForFunction(({ selector, previous }) => {
      const el = document.querySelector(selector);
      return el && el.width > 0 && el.toDataURL() !== previous;
    }, { selector: 'main canvas[data-surface=hero]', previous }, { polling: 120 });
  };
  const choose = async (scene, scheme) => {
    await themeButton.click();
    await page.locator('.theme-dialog [data-preview=' + scene + ']').click();
    await page.locator('.theme-dialog').waitFor({ state: 'detached' });
    await page.locator('html[data-theme=' + scheme + '][data-scene=' + scene + ']').waitFor();
    assert.equal(await draft.inputValue(), '我的草稿');
    await checkFrames(art);
  };
  await page.locator('html[data-theme=light] .aura-shell[data-scene=classic] .launch-art').waitFor({ state: 'attached' });
  await choose('range', 'light');
  await page.locator('.launch .horizon').waitFor();
  await choose('plain', 'light');
  assert.equal(await page.locator('.launch .launch-art, .launch .horizon').count(), 0);
  await choose('ink', 'light');
  await choose('aurora', 'dark');
  await choose('space', 'dark');
  await page.locator('html[data-theme=dark] canvas[data-art=space]').waitFor();
  const toggle = page.getByRole('button', { name: '切换主题', exact: true });
  await toggle.click();
  await page.locator('html[data-theme=light]').waitFor();
  await choose('classic', 'light');
  await choose('space', 'light');
  await toggle.click();
  await page.locator('html[data-theme=dark] canvas[data-art=space]').waitFor();
  await choose('classic', 'light');
  await themeButton.click();
  const motion = page.getByRole('group', { name: '主题动效', exact: true });
  assert.equal(await page.locator('.theme-dialog canvas.scene-canvas').count(), 6);
  await motion.getByRole('button', { name: '静止' }).click();
  await page.locator('html[data-motion=still]').waitFor();
  assert.equal(await page.locator('.scene-canvas').count(), 0);
  await motion.getByRole('button', { name: '轻柔' }).click();
  await close();
  await page.locator('.theme-dialog').waitFor({ state: 'detached' });
  await checkFrames(art);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('html[data-motion=still]').waitFor();
  assert.equal(await page.locator('.scene-canvas').count(), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('html[data-motion=gentle]').waitFor();
  await checkFrames(art);
  console.log('PASS animated themes, live previews, still mode, OS motion preference and resume');
  await click('数据分析');
  assert.match(await draft.inputValue(), /分析下面的数据[^]*\n我的草稿$/);
  console.log('PASS six themes, theme toggle, data analysis starter and draft retention');
  await click('任务规划');
  assert.match(await draft.inputValue(), /里程碑.*我的草稿/);
  assert(await page.getByRole('button', { name: '发起任务' }).isVisible());
  await click('代码助手');
  assert.match(await draft.inputValue(), /分析这段代码[^]*\n我的草稿$/);
  assert(!(await draft.inputValue()).includes('里程碑'));
  const search = page.getByRole('dialog', { name: '快速查找' });
  await page.keyboard.press('Control+k');
  await search.waitFor();
  await search.getByRole('combobox').fill('找不到的模块');
  await search.getByRole('status').waitFor();
  await close();
  await search.waitFor({ state: 'hidden' });
  assert((await draft.inputValue()).endsWith('我的草稿'));
  await draft.fill('');
  await page.getByRole('button', { name: '快速查找' }).click();
  await search.getByRole('combobox').fill('模型');
  const hits = await search.getByRole('option').allTextContents();
  assert(hits.some(text => text.includes('AI 模型竞技场')));
  const modelsIndex = hits.findIndex(text => text.includes('模型中心'));
  assert(modelsIndex > 0);
  for (let i=0; i<modelsIndex; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: '模型中心' }).waitFor();
  const panelButton = page.getByRole('button', { name: '任务面板', exact: true });
  await panelButton.click();
  await page.getByRole('button', { name: '查看研究员配置' }).click();
  await page.locator('#member-researcher:focus').waitFor();
  await page.getByRole('navigation', { name: '工作台导航' }).getByText('最近对话').click();
  await draft.waitFor();
  await page.locator('.task-rail').waitFor({ state: 'hidden' });
  await panelButton.click();
  const drawer = page.getByRole('dialog', { name: '任务面板' });
  await page.locator('.task-rail').waitFor();
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.locator('.task-rail').waitFor({ state: 'hidden' });
  await panelButton.click();
  await drawer.waitFor();
  await close();
  await drawer.waitFor({ state: 'hidden' });
  await panelButton.click();
  await drawer.waitFor();
  await page.mouse.click(350, 120);
  await drawer.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.locator('.task-rail').waitFor();
  await panelButton.click();
  await entry.click();
  await shot('menu');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), '创建账号');
  await close();
  await entry.click();
  await page.mouse.click(500, 33);
  assert.equal(await page.locator('.acct-menu').count(), 0);
  await entry.click();
  await click('登录账号');
  await shot('login');
  const beforeShortcut = await page.locator('.side-nav [aria-current="page"]').getAttribute('aria-label');
  await page.keyboard.press('Alt+4');
  assert.equal(await page.locator('.side-nav [aria-current="page"]').getAttribute('aria-label'), beforeShortcut);
  await page.keyboard.press('Control+k');
  assert.equal(await search.count(), 0);
  await click('立即注册');
  await page.setViewportSize({ width: 1024, height: 680 });
  await shot('register');
  await page.setViewportSize({ width: 1360, height: 860 });
  await click('返回登录');
  await fill('username', 'missing');
  await fill('password', 'incorrect');
  await click('登录');
  await page.locator('dialog [role=alert]').waitFor();
  await click('忘记密码？');
  await find('忘记密码').waitFor();
  await close();
  await entry.click();
  await click('创建账号');
  const pw = 'Test-42!';
  const fresh = page.locator('dialog input[name=password]');
  assert.equal(await fresh.getAttribute('minlength'), '8');
  assert.equal(await fresh.getAttribute('placeholder'), '至少 8 个字符');
  await fresh.pressSequentially(pw.slice(1));
  assert(await fresh.evaluate((input) => input.validity.tooShort));
  await find('长度不足').waitFor();
  const register = async (name) => {
    await fill('username', name);
    await fill('password', pw);
    await fill('confirm', pw);
    await page.locator('[name=agree]').check();
    await click('创建账户');
    await find('已安全保存').click();
    await find(name).waitFor();
  };
  await register('Aster');
  const post = async (action, data) => {
    const r = await page.request.post('http://localhost:15421/api/v1/account/' + action, { data });
    assert.equal(r.status(), 200);
    return r.json();
  };
  const create = username => post('register', { username, password: pw, agree: true });
  const member = await create('Luna');
  await create('Taylor');
  await entry.click();
  await click('用户状态管理');
  await click('注册与邮件');
  await click('审核后登录');
  await fill('current', pw);
  await click('保存注册方式');
  await find('已更新').waitFor();
  assert.equal((await create('Evan')).next, 'pending');
  await click('用户状态');
  await page.getByRole('button', { name: '刷新账户状态' }).click();
  const row = name => page.locator('.id-row').filter({ hasText: name });
  await row('Evan').waitFor();
  await shot('admin');
  await row('Evan').click();
  const confirmAction = async name => {
    await page.getByRole('button', { name, exact: true }).click();
    await fill('current', pw);
    await click('确认' + name);
    await page.locator('.id-confirm').waitFor({state:'hidden'});
  };
  await confirmAction('批准注册');
  await post('login', { username: 'Evan', password: pw });
  await page.getByLabel('搜索用户').fill('Luna');
  await row('Luna').click();
  await confirmAction('强制下线');
  const me = await page.request.get('http://localhost:15421/api/v1/account', {
    headers: { 'X-Aura-Session': member.token },
  });
  assert.equal((await me.json()).user, null);
  await confirmAction('限时停用');
  await find('恢复使用').waitFor();
  await confirmAction('恢复使用');
  await click('操作记录');
  await find('限时停用 24 小时').waitFor();
  await click('注册与邮件');
  await click('开放注册');
  await fill('current', pw);
  await click('保存注册方式');
  await find('保存注册方式').waitFor({state:'hidden'});
  await click('配置发件邮箱');
  await page.locator('[name=authorization]').waitFor();
  await shot('mail');
  await fill('email', 'sender@example.org');
  await fill('authorization', 'fixture-only');
  await fill('current', pw);
  await click('验证连接并保存');
  await find('更换发件邮箱').waitFor();
  await close();
  console.log('PASS administrator review, suspension, revocation, logs and mail panel');
  await entry.click();
  await find('用户与权限管理').waitFor();
  await click('设置');
  await find('保存更改').waitFor();
  await shot('settings');
  await fill('nickname', 'Aster Chen');
  await click('保存更改');
  await find('已更新').waitFor();
  await close();
  await find('Aster Chen').waitFor();
  await entry.click();
  await click('设置');
  await fill('nickname', 'Aster');
  await click('保存更改');
  await find('已更新').waitFor();
  await click('角色与权限');
  await fill('name', 'Ops');
  await page.locator('input[name=teams]').check();
  await click('创建角色');
  await find('Ops · 自定义').waitFor();
  await click('组织与团队');
  await fill('name', 'Studio');
  await click('创建');
  await find('成员管理').waitFor();
  await click('通知设置');
  await page.getByRole('switch', { name: '任务通知' }).click();
  await find('已更新').waitFor();
  await click('设备与会话');
  await find('当前设备').waitFor();
  await click('外观与偏好');
  // Test the same installed display preferences in a second workspace window.
  const mirror = await context.newPage();
  try {
    await mirror.goto(page.url());
    await mirror.locator('.local-state').waitFor();
    await mirror.locator('html[data-motion=gentle]').waitFor();
    await page.locator('.acct-dialog .motion-controls').getByText('生动').click();
    await mirror.locator('html[data-motion=vivid]').waitFor();
    await page.locator('.acct-dialog [data-preview=space]').click();
    await mirror.locator('html[data-scene=space][data-theme=dark]').waitFor();
    await mirror.reload();
    await mirror.locator('html[data-scene=space][data-theme=dark]').waitFor();
    await page.locator('.acct-dialog [data-preview=classic]').click();
    await mirror.locator('html[data-scene=classic][data-theme=light]').waitFor();
    const palette = new Set();
    for (const [label, id] of [['海洋蓝', 'ocean'], ['石墨灰', 'graphite'], ['鸢尾紫', 'iris'], ['松石绿', 'jade']]) {
      await click(label);
      await mirror.locator('html[data-accent="' + id + '"]').waitFor({ state: 'attached', timeout: 4500 });
      palette.add(await page.locator('html').evaluate((el) => getComputedStyle(el).getPropertyValue('--accent')));
    }
    assert.equal(palette.size, 4);
    await click('紧凑');
    await mirror.locator('html[data-density="compact"]').waitFor({ state: 'attached', timeout: 4500 });
    await mirror.reload();
    await mirror.locator('html[data-density="compact"][data-accent="jade"]').waitFor({ state: 'attached', timeout: 4500 });
  } finally {
    await mirror.close();
  }
  await click('深色');
  await page.setViewportSize({ width: 1024, height: 680 });
  const zoom = page.getByLabel('界面缩放');
  await zoom.selectOption('1.1');
  const dialogBox = await page.locator('.acct-dialog').boundingBox();
  assert(dialogBox.x >= 0 && dialogBox.y >= 0);
  assert(dialogBox.x + dialogBox.width <= 1024 && dialogBox.y + dialogBox.height <= 680);
  await zoom.selectOption('1');
  await page.setViewportSize({ width: 1360, height: 860 });
  await click('鸢尾紫');
  await click('舒适');
  await click('浅色');
  console.log('PASS display preferences, second window, reload, 110% zoom in a small window');
  const language = page.getByLabel(/Language/);
  await language.selectOption('en-US');
  await find('Security & privacy').waitFor();
  await language.selectOption('zh-CN');
  await click('安全与隐私');
  const card = (s) =>
    page
      .locator('.acct-card')
      .filter({ has: page.getByRole('heading', { name: s }) })
      .first();
  await card('Passkey').locator('input').fill(pw);
  await click('添加 Passkey');
  await find('移除密钥').waitFor();
  await close();
  await entry.click();
  await click('退出登录');
  await find('未登录用户').waitFor();
  await entry.click();
  await click('登录账号');
  await click('Passkey 登录');
  await find('Aster').waitFor();
  await entry.click();
  await click('安全与隐私');
  await card('MFA 双重验证').locator('input').fill(pw);
  await click('绑定验证器');
  const seed = await page.locator('dialog code').innerText();
  const code = () =>
    execFileSync(py, ['-c', 'import pyotp,sys;print(pyotp.TOTP(sys.stdin.read()).now())'], { input: seed })
      .toString()
      .trim();
  await fill('code', code());
  await click('确认绑定');
  await find('关闭 MFA').waitFor();
  await close();
  await entry.click();
  await click('退出登录');
  await find('未登录用户').waitFor();
  await entry.click();
  await click('登录账号');
  await fill('username', 'Aster');
  await fill('password', pw);
  await page.locator('dialog [type=checkbox]').check();
  await click('登录');
  await find('双重验证').waitFor();
  await page.waitForTimeout(31000 - (Date.now() % 30000));
  await fill('code', code());
  await click('确认验证');
  await find('Aster').waitFor();
  await page.reload();
  await find('Aster').waitFor();
  await entry.click();
  await click('退出登录');
  await find('未登录用户').waitFor();
  await entry.click();
  await click('创建账号');
  await fill('email', 'viewer@example.org');
  await register('MemberUser');
  await click('发送验证码');
  await fill('code', await receive());
  await click('确认验证');
  await page.locator('dialog.acct-dialog').waitFor({state:'hidden'});
  await entry.click();
  assert.equal(await find('用户与权限管理').count(), 0);
  assert.equal(await find('用户状态管理').count(), 0);
  await click('设置');
  assert.equal(await find('角色与权限').count(), 0);
  await close();
  await entry.click();
  await click('退出登录');
  await find('未登录用户').waitFor();
  await entry.click();
  await click('登录账号');
  await click('忘记密码？');
  await click('邮箱验证码');
  await fill('email', 'viewer@example.org');
  await click('发送验证码');
  await fill('code', await receive());
  await fill('password', 'Updated-22!');
  await fill('confirm', 'Updated-22!');
  await click('重置密码');
  await find('欢迎回来').waitFor();
  await fill('password', 'Updated-22!');
  await click('登录');
  await find('MemberUser').waitFor();
  await entry.click();
  await click('退出登录');
  await find('未登录用户').waitFor();
  console.log('PASS signup verification and password reset using isolated mail adapter');
  assert.equal(page.url(), 'http://localhost:15421/');
  await require('./check-prompt-ui.cjs')(page);
  assert.deepEqual(errors, []);
  console.log('PASS account UI, roles, MFA, virtual passkey, device persistence, logout');
}
test()
  .catch(async (e) => {
    console.error(e);
    console.log(await page?.locator('dialog [role=alert]').allTextContents());
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close();
    vite.kill();
    backend.kill();
  });
