import {accounts,expect,login,openSidebarPage,test,waitForApplicationRequestsToSettle} from './fixtures.mjs';
import {linkedBillingSql as sql} from '../../scripts/e2e/linked-billing-test-support.mjs';
import {quote,capitalContext} from '../../scripts/e2e/capital-review-fixtures.mjs';
import {existingCapitalFixture,existingCapitalSnapshot as snapshot} from '../../scripts/e2e/existing-capital-review-fixtures.mjs';
const panel=p=>p.getByRole('region',{name:'Capital review',exact:true});
const inbox=p=>p.getByRole('region',{name:'Capital review inbox',exact:true});
const dialog=p=>p.getByRole('dialog',{name:'Record capital request approval',exact:true});
const rpc='**/rest/v1/rpc/approve_existing_capital_request_v1';
async function localContext(browser,width=1440,height=900){
 const c=await browser.newContext({viewport:{width,height},hasTouch:width<=1024,bypassCSP:true,
 ...(browser.browserType().name()==='firefox'?{}:{isMobile:width<=390})});
 const errors=[];c.on('page',p=>{p.on('pageerror',e=>errors.push(e.message));p.on('response',r=>{if(r.status()>=500)errors.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`);});});
 await c.route('**/*',route=>['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
 return {c,errors};
}
async function openJob(p,id){
 // Tablet cards can expose the reference as a text node rather than an exact
 // standalone element. Use the actual visible user-facing row, never a force click.
 await p.locator('input[placeholder^="Search WO#"], input[aria-label="Search my jobs"]').first().fill(id);
 const row=p.locator('tr:visible, .card-hover:visible, .mobile-card:visible').filter({hasText:id}).first();
 await expect(row).toBeVisible();await row.click();await expect(p.locator('.work-order-reference').filter({hasText:id}).first()).toBeVisible();
}
async function view(p,f,account=accounts.manager){await login(p,account);await openSidebarPage(p,account===accounts.direct?'My jobs':'Work orders');await openJob(p,f.work);await expect(panel(p)).toBeVisible();}
async function shot(locator,info,name){await locator.evaluate(e=>e.scrollIntoView({block:'center'}));await locator.screenshot({path:info.outputPath(name+'.png'),animations:'disabled'});}
const stages=['capital','pending_capital_completion','authorized','active_visit','capital','authorized'];
for(const [index,width] of [1440,1280,1024,768,390,320].entries())test(`existing capital > explicit approval > unchanged workflow > reload (${width}px)`,async({browser},info)=>{
 const {c,errors}=await localContext(browser,width,width<=390?740:900),p=await c.newPage();
 const f=existingCapitalFixture({stage:stages[index],source:index%2?'manual':'email_intake'});
 try{
  await view(p,f,[accounts.manager,accounts.dispatcher,accounts.backoffice][index%3]);
  if(index===1||index===3){await p.getByRole('button',{name:/Show (full|simplified) details/,exact:true}).click();await expect(panel(p).getByRole('button',{name:'Record request approval',exact:true})).toBeVisible();}
  await shot(panel(p),info,'existing-capital-entry');
  if(index===0){
   await p.getByRole('button',{name:'Review capital requests',exact:true}).click();
   await inbox(p).locator('article').filter({hasText:f.work}).getByRole('button',{name:'Record request approval',exact:true}).click();
  }else await panel(p).getByRole('button',{name:'Record request approval',exact:true}).click();
  const d=dialog(p);await expect(d).toContainText('without re-flagging');await shot(d,info,'preserve-workflow-explanation');
  await d.getByRole('button',{name:'Cancel',exact:true}).click();await expect(d).toBeHidden();
  const entry=index===0?inbox(p).locator('article').filter({hasText:f.work}):panel(p);
  await entry.getByRole('button',{name:'Record request approval',exact:true}).click();await p.keyboard.press('Escape');await expect(d).toBeHidden();
  await entry.getByRole('button',{name:'Record request approval',exact:true}).click();
  await d.getByRole('button',{name:'Record approval only',exact:true}).click();await expect(d.getByRole('alert')).toContainText('Confirm');await shot(d,info,'confirmation-required');
  const note=d.getByLabel('Review note (optional)',{exact:true});await note.fill('x'.repeat(1001));await d.getByRole('checkbox').check();
  await d.getByRole('button',{name:'Record approval only',exact:true}).click();await expect(d.getByRole('alert')).toContainText('1,000');await shot(d,info,'note-validation');
  await note.fill('Synthetic verified request. Retain quote and authorized work.');await p.keyboard.press('Escape');
  const unsaved=p.getByRole('dialog',{name:'Unsaved changes',exact:true});await expect(unsaved).toBeVisible();await shot(unsaved,info,'unsaved-decision');
  await unsaved.getByRole('button',{name:'Keep editing',exact:true}).click();await expect(note).toHaveValue('Synthetic verified request. Retain quote and authorized work.');
  const before=snapshot(f);await shot(d,info,'confirmed-decision');await d.getByRole('button',{name:'Record approval only',exact:true}).click();
  await expect(d.getByRole('status')).toContainText('Request approval recorded');await shot(d,info,'recorded-decision');
  expect(snapshot(f)).toEqual(before);expect(capitalContext(f).requests[0].state).toBe('approved');
  await d.getByRole('button',{name:'Done',exact:true}).click();
  if(index===0){await expect(entry).toHaveCount(0);await openSidebarPage(p,'Work orders');await openJob(p,f.work);}
  await expect(panel(p)).toContainText('Capital request approved');await expect(panel(p).getByRole('button',{name:'Record request approval',exact:true})).toHaveCount(0);
  await p.reload();await openSidebarPage(p,'Work orders');await openJob(p,f.work);await expect(panel(p)).toContainText('Capital request approved');
  await shot(panel(p),info,'persisted-review');expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await waitForApplicationRequestsToSettle(p);expect(errors).toEqual([]);
 }finally{await c.close();}
});
test('existing capital > lost response/double click/polled decision > frozen replay without flagging',async({browser},info)=>{
 const {c,errors}=await localContext(browser),p=await c.newPage(),f=existingCapitalFixture({stage:'active_visit'});
 let release;const held=new Promise(r=>{release=r;});const attempts=[];let oldApprovalCalls=0;
 try{
  await view(p,f);await panel(p).getByRole('button',{name:'Record request approval',exact:true}).click();const d=dialog(p);
  await d.getByRole('checkbox').check();const before=snapshot(f);
  await p.route('**/rest/v1/rpc/review_capital_request_v1',route=>{oldApprovalCalls++;return route.continue();});
  await p.route(rpc,async route=>{attempts.push(route.request().postDataJSON());await route.fetch();await held;await route.abort('failed');});
  await d.getByRole('button',{name:'Record approval only',exact:true}).dblclick();await expect(d.getByRole('button',{name:'Saving…',exact:true})).toBeDisabled();
  await expect(d.getByRole('button',{name:'Cancel',exact:true})).toBeDisabled();await p.keyboard.press('Escape');await expect(d).toBeVisible();await shot(d,info,'busy-preserving-job');release();
  await expect(d.getByRole('button',{name:'Retry unchanged request',exact:true})).toBeVisible();await shot(d,info,'ambiguous-existing-approval');
  // Let the independent context poll observe the committed decision while the
  // modal retains the frozen decision-only operation and its original wording.
  await expect.poll(()=>capitalContext(f).requests[0].state).toBe('approved');
  await p.waitForTimeout(16000);await expect(d).toContainText('without re-flagging');
  await expect(d.getByLabel('Review note (optional)',{exact:true})).toBeDisabled();
  await p.unroute(rpc);await p.route(rpc,route=>{attempts.push(route.request().postDataJSON());return route.continue();});
  await d.getByRole('button',{name:'Retry unchanged request',exact:true}).click();await expect(d.getByRole('status')).toContainText('Request approval recorded');
  expect(attempts).toHaveLength(2);expect(attempts[1]).toEqual(attempts[0]);expect(oldApprovalCalls).toBe(0);expect(snapshot(f)).toEqual(before);
  await shot(d,info,'replay-confirmed');expect(errors).toEqual([]);
 }finally{release();await c.close();}
});
test('existing capital > context failure/retry > stale decision stays in modal > reopen with fresh versions',async({browser},info)=>{
 const {c,errors}=await localContext(browser,812,375),p=await c.newPage(),f=existingCapitalFixture({stage:'authorized'});
 try{
  await view(p,f);await p.route('**/rest/v1/rpc/get_capital_review_context_v1',route=>
   route.request().postDataJSON()?.p_request_id===f.request?route.abort('failed'):route.continue());
  await panel(p).getByRole('button',{name:'Record request approval',exact:true}).click();const d=dialog(p);
  await expect(d.getByRole('alert')).toContainText('Could not load');await shot(d,info,'read-error-visible');
  await p.unroute('**/rest/v1/rpc/get_capital_review_context_v1');await d.getByRole('button',{name:'Retry loading request',exact:true}).click();
  await expect(d.getByRole('button',{name:'Record approval only',exact:true})).toBeEnabled();await d.getByRole('checkbox').check();
  let before;await p.route(rpc,route=>{
   // A real concurrent lifecycle update after the UI read, immediately before
   // this command reaches the database. No timers or stale UI assumptions.
   sql(`update public.work_orders set status='parts' where id=${quote(f.work)}`);before=snapshot(f);return route.continue();
  },{times:1});
  await d.getByRole('button',{name:'Record approval only',exact:true}).tap();await expect(d.getByRole('alert')).toBeVisible();await shot(d,info,'stale-error-inside-modal');
  expect(capitalContext(f).requests[0].state).toBe('pending');expect(snapshot(f)).toEqual(before);
  await d.getByRole('button',{name:'Cancel',exact:true}).click();const u=p.getByRole('dialog',{name:'Unsaved changes',exact:true});await u.getByRole('button',{name:'Discard changes',exact:true}).click();await expect(d).toBeHidden();
  await panel(p).getByRole('button',{name:'Record request approval',exact:true}).tap();await d.getByRole('checkbox').check();await d.getByRole('button',{name:'Record approval only',exact:true}).tap();
  await expect(d.getByRole('status')).toContainText('Request approval recorded');expect(snapshot(f)).toEqual(before);await shot(d,info,'short-landscape-recovered');expect(errors).toEqual([]);
 }finally{await c.close();}
});
test('existing capital > contractor sees approved decision; controller has no review action',async({browser},info)=>{
 const f=existingCapitalFixture(),{c,errors}=await localContext(browser,390,740),p=await c.newPage();
 try{
  await view(p,f,accounts.direct);await expect(panel(p)).toContainText('Awaiting P1 review');
  await expect(panel(p).getByRole('button',{name:'Record request approval',exact:true})).toHaveCount(0);await shot(panel(p),info,'contractor-no-staff-action');
 }finally{await c.close();}
 const staff=await localContext(browser),s=await staff.c.newPage();try{
  await view(s,f);await panel(s).getByRole('button',{name:'Record request approval',exact:true}).click();await dialog(s).getByRole('checkbox').check();
  await dialog(s).getByRole('button',{name:'Record approval only',exact:true}).click();await expect(dialog(s).getByRole('status')).toContainText('Request approval recorded');
 }finally{await staff.c.close();}
 const contractor=await localContext(browser,390,740),cp=await contractor.c.newPage();try{
  await view(cp,f,accounts.direct);await expect(panel(cp)).toContainText('Capital request approved');await shot(panel(cp),info,'contractor-approved');
 }finally{await contractor.c.close();}
 const controller=await localContext(browser),q=await controller.c.newPage();try{
  await login(q,accounts.controller);await expect(q.getByRole('complementary',{name:'Capital request alerts',exact:true})).toHaveCount(0);await shot(q.locator('.content-pad'),info,'controller-no-review-alert');
  expect([...errors,...staff.errors,...contractor.errors,...controller.errors]).toEqual([]);
 }finally{await controller.c.close();}
});
