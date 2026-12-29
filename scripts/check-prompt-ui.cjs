// Called only by test-accounts.cjs with its isolated SQLite, keyring and Vite proxy.
const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async function testPrompts(page) {
  const url = new URL(page.url()).origin;
  assert.equal(url, 'http://localhost:15421');
  const api = url + '/api/v1/providers';
  assert.equal((await (await page.request.get(api)).json()).providers.length, 0);
  const calls = [];
  const loopback = http.createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    if (!data) return res.end('{}');
    calls.push(JSON.parse(data));
    const prompt = calls.at(-1).messages.at(-1).content;
    const answer = !prompt.includes('面板同步回归') ? '本地回归成功' :
      JSON.stringify(prompt.includes('轻量方案（1–3') ? {
        summary:'确认同步后整理结果',steps:[{id:'s1',title:'整理反馈',owner:'planner',risk:'low',tools:[],detail:'汇总测试记录'}],
        deliverables:[],risks:[],required_permissions:[],open_disagreements:[],
      } : {complexity:'simple',reason:'只需整理记录',seats:[]});
    res.writeHead(200, {'Content-Type': 'application/x-ndjson'});
    res.write(JSON.stringify({message:{role:'assistant', content:answer}, done:false}) + '\n');
    res.end(JSON.stringify({message:{role:'assistant',content:''},done:true,prompt_eval_count:7,eval_count:4}) + '\n');
  });
  await new Promise(resolve => loopback.listen(0,'127.0.0.1', resolve));
  const button = name => page.getByRole('button', {name, exact:true}).first();
  const click = name => button(name).click();
  const modal = page.getByRole('dialog', {name:'提示词库'});
  const fields = modal.locator('.pl-inputs textarea');
  const home = page.locator('.quick-input');
  const nav = name => page.locator('.side-nav').getByRole('button', {name, exact:true}).click();
  const escape = () => page.keyboard.press('Escape');
  try {
    const created = await page.request.post(api, {data:{
      kind:'ollama', name:'本地测试', base_url:'http://127.0.0.1:' + loopback.address().port,
      default_model:'local-primary',fallback_models:['local-alternate'],is_default:true,
    }});
    assert(created.ok());
    await page.reload();
    await button('选择对话模型').waitFor();
    await home.fill('现有内容');
    await page.keyboard.press('Control+/');
    await modal.getByText('本机共享', {exact:true}).waitFor();
    await click('将当前输入存为模板');
    const editor = modal.locator('.pl-editor');
    assert.equal(await editor.inputValue(),'现有内容');
    await modal.getByLabel('名称',{exact:true}).fill('开发周报');
    await editor.fill('请总结 {{项目}}，给 {{项目}} 定义下个里程碑。');
    await click('保存模板');
    await modal.getByRole('heading',{name:'开发周报'}).waitFor();
    assert.equal(await fields.count(),1);
    assert(await button('插入对话').isDisabled());
    await click('收藏模板');
    await modal.locator('.pl-actions button[aria-pressed=true]').waitFor();
    await fields.fill('AURA');
    await click('插入对话');
    const combined = '现有内容\n\n请总结 AURA，给 AURA 定义下个里程碑。';
    assert.equal(await home.inputValue(),combined);
    assert.equal(calls.length,0);
    await click('选择对话模型');
    const models = page.getByRole('combobox',{name:'搜索对话模型'});
    await models.fill('alternate');
    await models.press('Enter');
    await button('选择对话模型').getByText('local-alternate').waitFor();
    await click('开始对话');
    await page.getByText('本地回归成功',{exact:true}).first().waitFor({timeout:10000});
    assert.equal(calls.length,1);
    assert.equal(calls[0].model,'local-alternate');
    assert.equal(calls[0].messages.at(-1).content,combined);
    await click('复用这条提问');
    const textarea = page.getByLabel('输入消息',{exact:true});
    assert.equal(await textarea.inputValue(),combined);
    await click('提示词库');
    await click('收藏');
    await click('替换原文');
    await fields.fill('新项目');
    await page.keyboard.press('Control+Enter');
    assert.equal(await textarea.inputValue(),'请总结 新项目，给 新项目 定义下个里程碑。');
    await click('存入摘录库');
    await button('已存入摘录库').waitFor();
    await nav('摘录库');
    await click('添加备注');
    await page.getByLabel('摘录备注').fill('本周会议');
    await click('保存备注');
    await button('本周会议').waitFor();
    await page.getByLabel('搜索摘录').fill('会议');
    const download = page.waitForEvent('download');
    await click('导出摘录');
    const file = await download;
    const md = require('node:fs').readFileSync(await file.path(),'utf8');
    assert(md.includes('本周会议') && md.includes('本地回归成功'));
    await click('回到原文');
    await click('引用回复');
    assert.match(await textarea.inputValue(),/> 本地回归成功/);
    assert(await textarea.evaluate(el=>document.activeElement===el));
    await page.keyboard.press('Control+f');
    await page.locator('.index-head input:focus').fill('回归');
    await page.getByText('1 / 1',{exact:true}).first().waitFor();
    assert.equal(await page.locator('[data-message]').count(),2);
    await escape();
    await click('对话目录');
    await page.locator('.index-rows button').first().click();
    await click('从这里分支');
    await page.getByLabel('新对话标题').fill('另一种思路');
    await click('创建并打开');
    await button('回到原对话').waitFor();
    assert.equal(await page.locator('[data-message]').count(),2);
    assert.equal(await textarea.inputValue(),'');
    await click('回到原对话');
    await button('已存入摘录库').waitFor();
    assert.match(await textarea.inputValue(),/> 本地回归成功/);
    await nav('摘录库');
    await click('移除摘录');
    await click('确认移除');
    await click('查看最近对话');
    await require('./check-workbench.cjs')(page);
    assert.equal(calls.length,1);
    console.log('PASS save, note, Markdown download, return to source, quote, search, outline, branch and original draft');
    await click('任务 · 多智能体');
    await click('提示词库');
    await modal.getByLabel('搜索模板').fill('拆解执行计划');
    await fields.first().fill('下月');
    await fields.last().fill('迭代');
    await click('插入任务');
    assert.match(await home.inputValue(),/下月.*迭代/);
    await nav('模型讨论室');
    await page.setViewportSize({width:1024,height:680});
    await click('切换主题');
    await click('提示词库');
    await click('收藏');
    await fields.fill('长'.repeat(2100));
    assert(await button('插入讨论议题').isDisabled());
    await fields.fill('AURA');
    assert(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
    await click('插入讨论议题');
    assert.match(await page.locator('#debate-topic').inputValue(),/总结 AURA/);
    await click('提示词库');
    await click('自建');
    await click('编辑模板');
    await editor.fill('修订版本');
    await escape();
    await click('放弃更改');
    await click('删除模板');
    await click('确认删除');
    await modal.getByText('还没有自建模板').waitFor();
    await escape();
    await nav('AI 控制塔');
    await page.locator('.workspace-access').getByRole('button',{name:'登录账号'}).click();
    await page.getByText('欢迎回来').waitFor();
    await escape();
    await nav('AI 技能中心');
    await page.locator('.workspace-access').getByRole('button',{name:'登录账号'}).click();
    await page.getByText('欢迎回来').waitFor();
    await escape();
    assert.equal(calls.length,1);
    console.log('PASS prompt save, favorite, placeholders, insert, replace, chat model, reuse, task, discussion limits, login shortcuts');
    await require('./check-panel-ui.cjs')(page);
    assert.equal(calls.length,5); // one chat and two local analyze / plan pairs
    await require('./check-studio.cjs')(page, loopback.address().port);
    assert.equal(calls.length,11); // two questions x two models, one assignment and one relay
  } finally {
    loopback.close();
  }
};
