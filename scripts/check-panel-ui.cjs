// Two independent windows on the same private SQLite and local model adapter.
const assert = require('node:assert/strict');

module.exports = async function checkPanel(page) {
  const origin = new URL(page.url()).origin;
  assert.equal(origin,'http://localhost:15421');
  const observer = await page.context().browser().newPage({viewport:{width:1440,height:916}});
  const button = (p,name) => p.getByRole('button',{name,exact:true}).first();
  const rail = p => p.locator('.task-rail');
  const nav = (p,name) => p.locator('.side-nav').getByRole('button',{name,exact:true}).click();
  const errors = [];
  observer.on('pageerror',err=>errors.push(err.message));
  observer.setDefaultTimeout(9000);
  const add = async title => {
    const res = await page.request.post(origin+'/api/v1/tasks',{data:{goal:title}});
    assert.equal(res.status(),201);
    return (await res.json()).task.id;
  };
  try {
    await observer.addInitScript(()=>localStorage.setItem('aura.wizard.done','1'));
    await observer.goto(origin);
    await nav(observer,'任务历史');
    await button(observer,'任务面板').click();
    await rail(observer).getByText('实时同步').waitFor();
    const one = await add('面板同步回归 · 整理产品反馈');
    const two = await add('面板同步回归 · 复核交付计划');
    const job = (p,id) => rail(p).locator('.tq-job[data-id="'+id+'"]');
    await job(observer,one).getByText('等待审批').waitFor();
    await job(observer,two).getByText('等待审批').waitFor();
    await observer.locator('.record-link').filter({hasText:'整理产品反馈'}).getByText('等待审批').waitFor();
    assert.equal(await observer.locator('.tq-badge').textContent(),'2');
    await nav(page, '最近对话');
    const queue = page.locator('.workspace-brief[data-priority=true] .brief-jobs');
    await queue.locator('[data-bucket=waiting]').filter({hasText:'2'}).waitFor();
    await queue.locator('[data-bucket=paused]').click();
    await queue.getByText('该状态下暂无任务').waitFor();
    await queue.locator('[data-bucket=waiting]').click();
    await queue.locator('.brief-items button').filter({hasText:'整理产品反馈'}).click();
    await button(page, '批准方案').waitFor();
    await button(page, '收起任务面板').click();
    assert.equal(await observer.locator('.tq-badge').textContent(), '2');
    console.log('PASS live dashboard, approval priority, filters and jump without implicit approval');
    await observer.screenshot({path:'.selftest/task-panel084.png'});
    await job(observer,one).click();
    await button(observer,'批准方案').waitFor();
    await observer.context().setOffline(true);
    await button(observer,'重新同步任务').click();
    await rail(observer).getByText(/重连中/).waitFor();
    assert(await button(observer,'批准方案').isDisabled());
    await nav(page,'模型讨论室');
    await button(page,'任务面板').click();
    await job(page,one).click();
    await button(page,'批准方案').click();
    await rail(page).locator('.rail-heading').getByText('已完成').waitFor({timeout:10000});
    await observer.context().setOffline(false);
    await rail(observer).locator('.rail-heading').getByText('已完成').waitFor({timeout:15000});
    await rail(observer).getByText('任务执行完成',{exact:true}).waitFor();
    assert.equal(await rail(observer).getByText('任务执行完成',{exact:true}).count(),1);
    await observer.reload();
    await button(observer,'任务面板').click();
    await job(observer,two).getByText('等待审批').waitFor();
    await observer.locator('.tq-tabs button').filter({hasText:'最近'}).click();
    await job(observer,one).getByText('已完成').waitFor();
    await observer.locator('.tq-tabs button').filter({hasText:'待审批'}).click();
    await job(observer,two).click();
    await button(observer,'拒绝方案').click();
    await rail(observer).locator('.rail-heading').getByText('已拒绝').waitFor();
    await page.locator('.tq-badge').waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
    console.log('PASS task panel across windows, history, debate drawer, approvals, offline recovery, cursor replay and reload');
  } catch (error) {
    await observer.screenshot({path:'.selftest/panel-fail084.png'}).catch(()=>{});
    await page.screenshot({path:'.selftest/panel-page084.png'}).catch(()=>{});
    throw error;
  } finally {
    await observer.close();
  }
};
