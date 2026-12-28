// Runs after the local chat and branch fixtures, against the isolated backend.
const assert = require('node:assert/strict');
const fs = require('node:fs');

module.exports = async function checkWorkbench(page) {
  assert.equal(new URL(page.url()).origin, 'http://localhost:15421');
  const chart = page.locator('.activity-stats');
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const bars = chart.locator('.activity-bars button');
  await bars.last().waitFor();
  assert.equal(await bars.count(), 7);
  await button(chart, '30 天').click();
  assert.equal(await bars.count(), 30);
  const result = await page.request.get('http://localhost:15421/api/v1/task-panel/activity?period=30');
  const { days } = await result.json();
  assert(days.at(-1).messages >= 2);
  const file = page.waitForEvent('download');
  await button(chart, '导出活动统计').click();
  const csv = fs.readFileSync(await (await file).path(), 'utf8').trim().split('\r\n');
  assert.deepEqual(csv.slice(1), days.map(row => [row.day,row.messages,row.created].join(',')));
  await bars.last().click();
  await page.locator('.day-filter').getByText(/条/).waitFor();
  await page.locator('.conv-meta').getByText(/当天/).first().waitFor();
  await chart.locator('.activity-totals button').last().click();
  await page.locator('.day-filter').filter({ hasText: '新建对话' }).waitFor();
  await button(page, '清除日期筛选').click();
  await button(chart, '7 天').click();
  const search = page.locator('dialog.finder');
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Alt+ArrowRight');
  await search.locator('[aria-pressed=true]').filter({hasText:'对话'}).waitFor();
  await search.locator('[role=option]').first().waitFor();
  await button(search,'功能与操作').click();
  await search.getByRole('combobox').fill('模型中心');
  await search.getByRole('option').filter({ hasText: '模型中心' }).waitFor();
  await page.keyboard.press('Escape');
  const failure = route => route.fulfill({ status:503, body:'Unavailable' });
  const url = '**/api/v1/task-panel/activity*';
  await page.route(url, failure);
  await button(page,'刷新对话列表').click();
  await button(chart,'重试').waitFor();
  await page.unroute(url, failure);
  await button(chart,'重试').click();
  await bars.last().waitFor();
  assert.equal(await bars.count(), 7);
  console.log('PASS chart periods, CSV parity, date filters, scoped finder and service recovery');
}
