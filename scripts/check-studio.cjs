// Use only the temporary loopback model created by check-prompt-ui.
const assert = require('node:assert/strict');
module.exports = async function studio(page, port) {
  const origin = new URL(page.url()).origin;
  assert.equal(origin, 'http://localhost:15421');
  const { providers } = await (await page.request.get(origin + '/api/v1/providers')).json();
  assert.equal(providers.length, 1);
  assert.equal(providers[0].base_url, 'http://127.0.0.1:' + port);
  const nav = (name) => page.locator('.side-nav').getByRole('button', { name, exact: true }).click();
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const view = page.locator('.st-main');
  const drawer = page.getByRole('dialog',{name:'任务面板'});
  if(await drawer.isVisible()) {
    await page.keyboard.press('Escape');
    await drawer.waitFor({state:'hidden'});
  }
  await nav('AI 模型竞技场');
  await view.locator('.st-picks button').nth(0).click();
  await view.locator('.st-picks button').nth(1).click();
  await click('批量测试');
  await page.getByLabel('测试题目', { exact: true }).fill('测试一\n---\n测试二');
  await click('开始对比');
  await click('回答 A 3 星');
  await click('回答 B 5 星');
  assert.equal(await view.locator('.st-metrics').count(), 0);
  await click('评分并揭晓');
  await view.locator('.st-metrics').nth(1).waitFor();
  await view.locator('.st-log .st-line').nth(1).waitFor();
  assert(await view.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await nav('AI 数字员工');
  await click('新建员工');
  await page.getByLabel('员工姓名').fill('测试员工');
  await click('测试工程师');
  await click('创建员工');
  await page.getByLabel('工作要求', { exact: true }).fill('请提供一份清单');
  await click('派发任务');
  await view.locator('.st-answer').getByText('本地回归成功').waitFor();
  await nav('最近对话');
  await page.locator('.quick-controls .segmented-item').first().click();
  await page.locator('.quick-input').fill('请用 Python 实现排序');
  await click('智能路由');
  await click('仅限本机');
  await page.locator('dialog[open] .st-candidate').nth(1).waitFor();
  await page.keyboard.press('Escape');
  await nav('模型讨论室');
  await page.locator('.db-heading button').click();
  assert.equal(await page.locator('.db-kind [data-kind]').count(), 11);
  console.log(
    'PASS batch arena, blind scores, staff, private routing preview and eleven discussion formats',
  );
};
