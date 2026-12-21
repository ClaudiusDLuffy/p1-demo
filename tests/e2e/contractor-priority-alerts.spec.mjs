import {accounts,expect,login,test} from './fixtures.mjs';
import {priorityAlertBrowserFixture,applySyntheticPriorityEmail,syntheticPrioritySnapshot,changeSyntheticPriorityParent} from '../../scripts/e2e/priority-alerts-test-support.mjs';

const panel=page=>page.getByRole('region',{name:'P1 priority updates',exact:true});
const open=(page,f)=>page.getByRole('button',{name:`Open priority update for ${f.work}`,exact:true});
test.beforeEach(async({context})=>{
  await context.route('**/*',route=>['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
});

for(const width of [1440,320])test(`P3 email upgrade persists across reload and opens the assigned work order at ${width}px`,async({page},info)=>{
  const f=priorityAlertBrowserFixture();const before=syntheticPrioritySnapshot(f);
  const applied=applySyntheticPriorityEmail(f);expect(applied.result.outcome).toBe('escalated');
  const replay=applySyntheticPriorityEmail(f,applied);expect(replay.result.replayed).toBe(true);
  const after=syntheticPrioritySnapshot(f);expect(after.priority).toBe('p1');expect(after.slaStart).toBe(before.slaStart);
  expect(after.events).toBe(1);expect(after.receipts).toBe(1);expect(after.sent).toBe(0);
  expect(applySyntheticPriorityEmail(f,{receivedAt:'2001-01-01T00:00:00Z'}).result.outcome).toBe('stale');
  expect(syntheticPrioritySnapshot(f).events).toBe(1);
  await page.setViewportSize({width,height:900});await login(page,accounts.reportTech);
  await expect(open(page,f)).toBeVisible();
  await expect(panel(page)).toContainText('P3 → P1');await expect(panel(page)).toContainText('SLA clock has not restarted');
  const fit=await panel(page).evaluate(el=>({width:el.clientWidth,content:el.scrollWidth,right:el.getBoundingClientRect().right}));
  expect(fit.content).toBeLessThanOrEqual(fit.width+1);expect(fit.right).toBeLessThanOrEqual(width+1);
  await panel(page).screenshot({path:info.outputPath('priority-upgrade.png')});
  await page.reload();await expect(open(page,f)).toBeVisible();await expect(open(page,f)).toHaveCount(1);
  await open(page,f).click();await expect(page.locator('.work-order-page-title').filter({hasText:f.work}).filter({visible:true})).toBeVisible();
  changeSyntheticPriorityParent(f,'complete');
  await page.getByRole('button',{name:'Refresh portal',exact:true}).filter({visible:true}).click();
  await expect(open(page,f)).toHaveCount(0);expect(syntheticPrioritySnapshot(f).sent).toBe(0);
});

test('automatic foreground check shows a new escalation without reload; stale assignment and workflow notices disappear',async({page})=>{
  test.setTimeout(90000);
  const f=priorityAlertBrowserFixture();let live=false;
  page.on('websocket',socket=>socket.on('framereceived',({payload})=>{
    const value=String(payload);if(value.includes('portal-changes')&&value.includes('postgres_changes')&&value.includes('ok'))live=true;
  }));
  await login(page,accounts.reportTech);
  await expect.poll(()=>live,{timeout:15000}).toBe(true);
  await expect(open(page,f)).toHaveCount(0);applySyntheticPriorityEmail(f);
  // The disposable baseline deliberately has no work_orders publication. This
  // proves the bounded foreground fallback, not simulated WebSocket delivery.
  await expect(open(page,f)).toBeVisible({timeout:40000});
  changeSyntheticPriorityParent(f,'reassign');
  await page.getByRole('button',{name:'Refresh portal',exact:true}).filter({visible:true}).click();
  await expect(open(page,f)).toHaveCount(0,{timeout:10000});
  const reopened=priorityAlertBrowserFixture();applySyntheticPriorityEmail(reopened);
  await page.getByRole('button',{name:'Refresh portal',exact:true}).filter({visible:true}).click();
  await expect(open(page,reopened)).toBeVisible({timeout:10000});
  changeSyntheticPriorityParent(reopened,'reopen');
  await page.getByRole('button',{name:'Refresh portal',exact:true}).filter({visible:true}).click();
  await expect(open(page,reopened)).toHaveCount(0,{timeout:10000});
});

test('company admins can see their company notice; a different assigned technician and another company cannot',async({page})=>{
  const visible=priorityAlertBrowserFixture();applySyntheticPriorityEmail(visible);
  const other=priorityAlertBrowserFixture(accounts.direct.email);applySyntheticPriorityEmail(other);
  await login(page,accounts.companyAdmin);await expect(open(page,visible)).toBeVisible();await expect(open(page,other)).toHaveCount(0);
});

test('report-only member cannot see another technician or company priority notices',async({page})=>{
  const own=priorityAlertBrowserFixture();applySyntheticPriorityEmail(own);
  const colleague=priorityAlertBrowserFixture(accounts.invoiceTech.email);applySyntheticPriorityEmail(colleague);
  const other=priorityAlertBrowserFixture(accounts.direct.email);applySyntheticPriorityEmail(other);
  await login(page,accounts.reportTech);await expect(open(page,own)).toBeVisible();
  await expect(open(page,colleague)).toHaveCount(0);await expect(open(page,other)).toHaveCount(0);
});

test('P3-to-P2, unchanged P1 and completed-work emails do not create a P1 upgrade notice',async({page})=>{
  const nonP1=priorityAlertBrowserFixture();expect(applySyntheticPriorityEmail(nonP1,{priority:'p2'}).result.outcome).toBe('escalated');
  const already=priorityAlertBrowserFixture(accounts.reportTech.email,{priority:'p1'});expect(applySyntheticPriorityEmail(already).result.outcome).toBe('unchanged');
  const completed=priorityAlertBrowserFixture(accounts.reportTech.email,{status:'pending_invoice',functionalStatus:'Completed'});
  expect(applySyntheticPriorityEmail(completed).result.outcome).toBe('non_operational');
  const own=priorityAlertBrowserFixture();applySyntheticPriorityEmail(own);
  await login(page,accounts.reportTech);await expect(open(page,own)).toBeVisible();
  for(const f of [nonP1,already,completed])await expect(open(page,f)).toHaveCount(0);
});

test('read API requires authentication, rejects write methods and caller-selected company filters',async({page})=>{
  const unauthorized=await page.request.get('/api/contractor-priority-alerts');expect(unauthorized.status()).toBe(401);
  const write=await page.request.post('/api/contractor-priority-alerts',{data:{contractorId:'synthetic-other'}});expect(write.status()).toBe(405);
  const override=await page.request.get('/api/contractor-priority-alerts?contractorId=synthetic-other');expect(override.status()).toBe(400);
  expect(unauthorized.headers()['cache-control']).toContain('no-store');
});

test('malformed alert response shows a retry without blocking work; retry recovers the saved notice',async({page})=>{
  const f=priorityAlertBrowserFixture();applySyntheticPriorityEmail(f);let broken=true;
  await page.route('**/api/contractor-priority-alerts',route=>broken
    ?route.fulfill({status:200,contentType:'application/json',body:'{"syntheticMalformedResult":true}'})
    :route.fallback());
  await login(page,accounts.reportTech);
  await expect(page.getByRole('alert').filter({hasText:'Priority alerts could not be checked'})).toBeVisible();
  await expect(page.getByRole('searchbox',{name:'Search my jobs'})).toBeVisible();
  await expect(open(page,f)).toHaveCount(0);broken=false;
  await page.getByRole('button',{name:'Retry priority alerts',exact:true}).click();
  await expect(open(page,f)).toBeVisible();
});

test('more than twenty saved alerts page forward and back without dropping microsecond-positioned rows',async({page})=>{
  test.setTimeout(90000);const fixtures=[];
  for(let i=0;i<24;i++){const f=priorityAlertBrowserFixture();applySyntheticPriorityEmail(f);fixtures.push(f);}
  await login(page,accounts.reportTech);await expect(open(page,fixtures[23])).toBeVisible();
  await expect(open(page,fixtures[0])).toHaveCount(0);
  await panel(page).getByRole('button',{name:'Older priority alerts',exact:true}).click();
  await expect(open(page,fixtures[0])).toBeVisible();
  await panel(page).getByRole('button',{name:'Newer priority alerts',exact:true}).click();
  await expect(open(page,fixtures[23])).toBeVisible();
  await expect(open(page,fixtures[0])).toHaveCount(0);
});
