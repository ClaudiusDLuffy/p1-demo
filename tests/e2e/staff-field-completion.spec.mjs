import {accounts,expect,login,openSidebarPage,openWorkOrder,test,waitForApplicationRequestsToSettle} from './fixtures.mjs';
import {staffCompletionFixture,staffCompletionSnapshot,staffSqlLiteral as q} from '../../scripts/e2e/staff-completion-fixtures.mjs';
import {linkedBillingSql as sql} from '../../scripts/e2e/linked-billing-test-support.mjs';
test.beforeEach(async({context},info)=>{info.annotations.push({type:'audit-role',description:'Operational P1 staff'},{type:'audit-viewport',description:'Default 1440x1000 desktop unless specified'});
 await context.route('**/*',route=>['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));});
async function press(locator,page){if(await page.evaluate(()=>navigator.maxTouchPoints>0))await locator.tap();else await locator.click();}
async function capture(page,info,name){await waitForApplicationRequestsToSettle(page);const dialog=page.getByRole('dialog').last();await dialog.screenshot({path:info.outputPath(name+'.png'),animations:'disabled'});}
async function open(page,f,{account=accounts.backoffice,simplified=false}={}){
 await login(page,account);await openSidebarPage(page,simplified?'Simplified':'Work orders');
 if(simplified){await page.getByPlaceholder('Search WO, store, city, keyword…').fill(f.work);await press(page.getByRole('button',{name:`Open ${f.work}`,exact:true}),page);}
 else await openWorkOrder(page,f.work);
 await press(page.getByRole('button',{name:'Close out',exact:true}),page);
}
async function fieldForm(page){await press(page.getByRole('button',{name:'Confirm work is complete',exact:true}),page);
 const d=page.getByRole('dialog',{name:'Confirm work is complete',exact:true});await expect(d.getByRole('checkbox')).toBeVisible();return d;}
async function submit(page,d){await press(d.getByRole('button',{name:'Confirm work is complete',exact:true}),page);}
async function reopenWork(page,f){
 await openSidebarPage(page,'Work orders');await page.locator('input[placeholder^="Search WO#"]').first().fill(f.work);
 // A pending-update badge shares the ID's text container on narrow cards.
 // Identify the visible row by its existing, exact copy-button label instead.
 const row=page.locator('tr:visible, .card-hover:visible, .mobile-card:visible').filter({has:page.getByRole('button',{name:`Copy work order ${f.work}`,exact:true})}).first();
 await expect(row).toBeVisible();await press(row,page);await expect(page.locator('.work-order-reference').filter({hasText:f.work}).first()).toBeVisible();
}
function preserved(before,after){expect(after.invoices).toEqual(before.invoices);expect(after.lines).toEqual(before.lines);
 for(const key of ['contractor_id','contractor_assignment_version','assigned_technician_profile_id','workflow_cycle','asset_make','asset_model','asset_serial','is_capital','billing_only'])expect(after.work[key]).toEqual(before.work[key]);}
function event(after){const a=after.activities.filter(a=>a.event_key==='job_completed');expect(a).toHaveLength(1);expect(a[0].is_staff_override).toBe(true);expect(a[0].event_data.staffConfirmed).toBe(true);return a[0];}

for(const width of [1440,1280,1024,768,390,320])test(`staff Awaiting Parts -> cancel/validation/confirm/reload -> separate billing (${width}px)`,async({page},info)=>{
 info.annotations.push({type:'audit-role',description:'Back office'},{type:'audit-viewport',description:`${width}x${width<500?700:1000} ${await page.evaluate(()=>navigator.maxTouchPoints>0)?'touch emulation':'resized desktop'}`});
 await page.setViewportSize({width,height:width<500?700:1000});const f=staffCompletionFixture({status:'parts',functionalStatus:'Awaiting Parts'}),before=staffCompletionSnapshot(f);
 await open(page,f,{simplified:width<=768});let d=await fieldForm(page);await capture(page,info,'staff-no-visit-initial');
 await press(d.getByRole('button',{name:'Cancel',exact:true}),page);expect(staffCompletionSnapshot(f)).toEqual(before);
 await press(page.getByRole('button',{name:'Close out',exact:true}),page);d=await fieldForm(page);await submit(page,d);
 await expect(d.getByRole('alert')).toContainText('verified');expect(staffCompletionSnapshot(f)).toEqual(before);await capture(page,info,'staff-confirmation-required');
 await d.getByLabel('Additional details (optional)',{exact:true}).fill('Synthetic verified completion & follow-up #2');await page.keyboard.press('Escape');
 const guard=page.getByRole('dialog',{name:'Unsaved changes',exact:true});await expect(guard).toBeVisible();await capture(page,info,'staff-unsaved-guard');
 await press(guard.getByRole('button',{name:'Keep editing',exact:true}),page);await expect(d.getByLabel('Additional details (optional)',{exact:true})).toHaveValue('Synthetic verified completion & follow-up #2');
 await d.getByRole('checkbox').check();await submit(page,d);await expect(d.getByRole('status')).toContainText('Field work is complete');await capture(page,info,'staff-confirmed-success');
 const after=staffCompletionSnapshot(f);preserved(before,after);expect(after.work.status).toBe('completed');expect(after.work.functional_status).toBe('Completed');expect(after.work.end_time).toBeNull();expect(after.visits).toHaveLength(0);event(after);
 await press(d.getByRole('button',{name:'Done',exact:true}),page);await page.reload();await expect(page.locator('.app-root')).toBeVisible();
 await reopenWork(page,f);
 await press(page.getByRole('button',{name:'Close out',exact:true}),page);await expect(page.getByRole('dialog',{name:'Close out work order',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Confirm work is complete',exact:true})).toHaveCount(0);expect(staffCompletionSnapshot(f)).toEqual(after);await capture(page,info,'staff-complete-billing-still-separate');
});

test('staff open visit -> missing/early/future time -> verified actual checkout -> technician sees complete',async({page},info)=>{
 info.annotations.push({type:'audit-role',description:'Manager -> report-only technician'},{type:'audit-viewport',description:'390x700 resized desktop'});await page.setViewportSize({width:390,height:700});
 const f=staffCompletionFixture({openVisit:true}),before=staffCompletionSnapshot(f);await open(page,f,{account:accounts.manager});const d=await fieldForm(page);
 await d.getByRole('checkbox').check();await submit(page,d);await expect(d.getByRole('alert')).toContainText('actual checkout');await capture(page,info,'staff-actual-checkout-required');
 const time=d.getByLabel('Actual checkout date and time (required)',{exact:true});
 for(const [value,error] of [['2026-08-01T04:00','latest recorded'],['2099-08-01T06:00','future']]){await time.fill(value);await submit(page,d);await expect(d.getByRole('alert')).toContainText(error);expect(staffCompletionSnapshot(f)).toEqual(before);}
 await time.fill('2026-08-01T06:00');await submit(page,d);await expect(d.getByRole('status')).toContainText('Field work is complete');await capture(page,info,'staff-actual-checkout-saved');
 const after=staffCompletionSnapshot(f);preserved(before,after);expect(after.visits).toHaveLength(1);expect(after.visits[0].check_out_at).toBe('2026-08-01T11:00:00+00:00');expect(after.visits[0].checked_out_by).toBe(event(after).author_id);
 await press(d.getByRole('button',{name:'Done',exact:true}),page);
 const signedOut=page.waitForResponse(response=>response.url().includes('/auth/v1/logout')&&response.request().method()==='POST');
 if(await page.locator('.desktop-sidebar').isVisible())await page.getByRole('button',{name:'Sign out',exact:true}).click();
 else {await page.getByRole('button',{name:'Open menu',exact:true}).click();await page.getByRole('dialog',{name:'Navigation menu',exact:true}).getByRole('button',{name:'Sign out',exact:true}).click();}
 await signedOut;
 await expect(page.getByPlaceholder('you@p1pros.com')).toBeVisible();
 await login(page,accounts.reportTech);await openWorkOrder(page,f.work);await expect(page.getByRole('button',{name:'Mark work complete',exact:true})).toHaveCount(0);
 await expect(page.getByRole('region',{name:'Work order close out',exact:true})).toHaveCount(0);expect(staffCompletionSnapshot(f)).toEqual(after);
});
for(const status of ['pending_invoice','pending_approval','pending_payment'])test(`staff field completion preserves ${status} and original invoice`,async({page},info)=>{
 info.annotations.push({type:'audit-role',description:'Dispatcher'},{type:'audit-viewport',description:'1440x1000 desktop'});const f=staffCompletionFixture({status,invoice:true}),before=staffCompletionSnapshot(f);
 await open(page,f,{account:accounts.dispatcher});const d=await fieldForm(page);await d.getByRole('checkbox').check();await submit(page,d);await expect(d.getByRole('status')).toContainText('Field work is complete');
 const after=staffCompletionSnapshot(f);preserved(before,after);expect(after.work.status).toBe(status);expect(after.work.functional_status).toBe('Completed');event(after);await capture(page,info,'staff-financial-queue-preserved');
 await press(d.getByRole('button',{name:'Done',exact:true}),page);await page.reload();expect(staffCompletionSnapshot(f)).toEqual(after);
});
test('capital open visit -> staff-confirmed checkout -> existing capital billing outcomes stay separate',async({page},info)=>{
 info.annotations.push({type:'audit-role',description:'Back office'},{type:'audit-viewport',description:'768x1000 tablet width'});await page.setViewportSize({width:768,height:1000});
 const f=staffCompletionFixture({status:'pending_capital_completion',openVisit:true,capital:true,invoice:true}),before=staffCompletionSnapshot(f);
 await open(page,f);await expect(page.getByRole('dialog',{name:'Close out capital',exact:true})).toBeVisible();const d=await fieldForm(page);
 await d.getByLabel('Actual checkout date and time (required)',{exact:true}).fill('2026-08-01T06:00');await d.getByRole('checkbox').check();await submit(page,d);
 await expect(d.getByRole('status')).toContainText('Field work is complete');const after=staffCompletionSnapshot(f);preserved(before,after);expect(after.work.status).toBe('pending_capital_completion');event(after);
 await press(d.getByRole('button',{name:'Review close-out options',exact:true}),page);const capital=page.getByRole('dialog',{name:'Close out capital',exact:true});
 await expect(capital.getByRole('radio',{name:/Completed and billed/})).toBeVisible();await expect(capital.getByRole('radio',{name:/Completed, send to billing/})).toBeVisible();await capture(page,info,'capital-completion-independent-of-billing');expect(staffCompletionSnapshot(f)).toEqual(after);
});
test('staff confirmation lost response -> frozen input -> same request retry has one completion',async({page},info)=>{
 info.annotations.push({type:'audit-role',description:'Back office'},{type:'audit-viewport',description:'1440x1000 desktop'});const f=staffCompletionFixture();await open(page,f);const d=await fieldForm(page);
 let dropped=false;const endpoint='**/rest/v1/rpc/confirm_staff_field_completion_v1';
 await page.route(endpoint,async route=>{if(dropped){await route.continue();return;}dropped=true;const response=await route.fetch();expect(response.ok()).toBe(true);await response.body();await route.abort('failed');});
 await d.getByRole('checkbox').check();await submit(page,d);await expect(d.getByRole('alert')).toContainText('could not be confirmed');await expect(d.getByRole('checkbox')).toBeDisabled();await capture(page,info,'staff-uncertain-retry');
 const after=staffCompletionSnapshot(f);event(after);await press(d.getByRole('button',{name:'Retry same request',exact:true}),page);await expect(d.getByRole('status')).toContainText('Field work is complete');expect(staffCompletionSnapshot(f)).toEqual(after);
});
test('staff rapid submit and Escape during request -> one completion and protected dialog',async({page},info)=>{
 const f=staffCompletionFixture();await open(page,f);const d=await fieldForm(page);await d.getByRole('checkbox').check();
 let release;const held=new Promise(resolve=>{release=resolve;});let started=false;
 await page.route('**/rest/v1/rpc/confirm_staff_field_completion_v1',async route=>{started=true;await held;await route.continue();});
 await d.getByRole('button',{name:'Confirm work is complete',exact:true}).dblclick();await expect.poll(()=>started).toBe(true);
 await page.keyboard.press('Escape');await expect(d).toBeVisible();await expect(d.getByRole('button',{name:'Confirming…',exact:true})).toBeDisabled();release();
 await expect(d.getByRole('status')).toContainText('Field work is complete');event(staffCompletionSnapshot(f));await capture(page,info,'staff-double-click-saved-once');
});
test('staff stale context -> rejection keeps data -> discard/reopen -> fresh successful completion',async({page},info)=>{
 const f=staffCompletionFixture();await open(page,f);let d=await fieldForm(page);
 sql(`update public.work_orders set asset_model='Synthetic concurrent model' where id=${q(f.work)}`);const changed=staffCompletionSnapshot(f);
 await d.getByRole('checkbox').check();await submit(page,d);await expect(d.getByRole('alert')).toContainText('record changed');expect(staffCompletionSnapshot(f)).toEqual(changed);await capture(page,info,'staff-stale-context-rejected');
 await press(d.getByRole('button',{name:'Cancel',exact:true}),page);const guard=page.getByRole('dialog',{name:'Unsaved changes',exact:true});await press(guard.getByRole('button',{name:'Discard changes',exact:true}),page);
 await press(page.getByRole('button',{name:'Close out',exact:true}),page);d=await fieldForm(page);await expect(d.getByRole('button',{name:'Confirm work is complete',exact:true})).toBeEnabled();await d.getByRole('checkbox').check();await submit(page,d);
 await expect(d.getByRole('status')).toContainText('Field work is complete');expect(staffCompletionSnapshot(f).work.asset_model).toBe('Synthetic concurrent model');event(staffCompletionSnapshot(f));
});
test('staff context failure -> retry loads form without changing work',async({page},info)=>{
 const f=staffCompletionFixture(),before=staffCompletionSnapshot(f);await open(page,f);
 const endpoint='**/rest/v1/rpc/get_staff_field_completion_v1';await page.route(endpoint,route=>route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({code:'PGRST202'})}));
 await press(page.getByRole('button',{name:'Confirm work is complete',exact:true}),page);const d=page.getByRole('dialog',{name:'Confirm work is complete',exact:true});
 await expect(d.getByRole('alert')).toContainText('not installed');await capture(page,info,'staff-context-failure');expect(staffCompletionSnapshot(f)).toEqual(before);
 await page.unroute(endpoint);await press(d.getByRole('button',{name:'Retry work check',exact:true}),page);await expect(d.getByRole('checkbox')).toBeVisible();expect(staffCompletionSnapshot(f)).toEqual(before);
});
