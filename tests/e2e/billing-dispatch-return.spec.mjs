import {accounts,expect,login,openSidebarPage,openWorkOrder,test,waitForApplicationRequestsToSettle} from './fixtures.mjs';
import {billingDispatchFixture,billingDispatchSnapshot,billingReturnQuote as q} from '../../scripts/e2e/billing-dispatch-return-fixtures.mjs';
import {linkedBillingSql as sql} from '../../scripts/e2e/linked-billing-test-support.mjs';

const dialog=page=>page.getByRole('dialog',{name:'Return to dispatch',exact:true});
const submit=page=>dialog(page).getByRole('button',{name:'Return to dispatch',exact:true});
const event=after=>{const events=after.activities.filter(a=>a.event_key==='billing_only_returned_to_dispatch');expect(events).toHaveLength(1);
 expect(events[0].is_staff_only).toBe(true);expect(events[0].requires_7eleven_sync).toBe(false);expect(events[0].event_data.contractorDispatched).toBe(false);return events[0];};
async function capture(page,info,name){await waitForApplicationRequestsToSettle(page);await page.screenshot({path:info.outputPath(name+'.png'),fullPage:false,animations:'disabled'});}
async function assignmentControl(page){
 const control=page.getByRole('button',{name:'Assign to contractor…',exact:true});
 if(!await control.isVisible()){
   const section=page.locator('summary').filter({hasText:/^Dispatch and billing actions$/});
   if(await section.isVisible())await section.click();
 }
 await expect(control).toBeVisible();return control;
}
async function open(page,f,{width=1440,simplified=false}={}){
 await page.setViewportSize({width,height:width<500?740:1000});await login(page,accounts.backoffice);
 await openSidebarPage(page,simplified?'Simplified':'Work orders');
 if(simplified){await page.getByPlaceholder('Search WO, store, city, keyword…').fill(f.work);await page.getByRole('button',{name:`Open ${f.work}`,exact:true}).click();}
 else await openWorkOrder(page,f.work);
 await page.getByRole('button',{name:'Return to dispatch',exact:true}).click();await expect(dialog(page).getByRole('checkbox')).toBeVisible();
}
test.beforeEach(async({context},info)=>{
 info.annotations.push({type:'audit-role',description:'Operational P1 back office'},{type:'audit-viewport',description:'Desktop / explicitly resized narrow desktop; not real-device emulation'});
 await context.route('**/*',route=>['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
});

for(const width of [1440,390,320])test(`accidental billing -> cancel/confirm -> same WO unassigned -> reload (${width}px)`,async({page},info)=>{
 const f=billingDispatchFixture(),before=billingDispatchSnapshot(f);await open(page,f,{width,simplified:width<500});await capture(page,info,'return-initial');
 await dialog(page).getByRole('button',{name:'Cancel',exact:true}).click();await expect(dialog(page)).toBeHidden();expect(billingDispatchSnapshot(f)).toEqual(before);
 await page.getByRole('button',{name:'Return to dispatch',exact:true}).click();await submit(page).click();
 await expect(dialog(page).getByRole('alert')).toContainText('Confirm that');expect(billingDispatchSnapshot(f)).toEqual(before);
 await dialog(page).getByLabel('Additional details (optional)',{exact:true}).fill('Synthetic correction; field dispatch required.');
 await page.keyboard.press('Escape');const guard=page.getByRole('dialog',{name:'Unsaved changes',exact:true});await expect(guard).toBeVisible();
 await guard.getByRole('button',{name:'Keep editing',exact:true}).click();await dialog(page).getByRole('checkbox').check();await submit(page).click();
 await expect(dialog(page).getByRole('status')).toContainText('Returned to Unassigned');await capture(page,info,'return-confirmed');
 const after=billingDispatchSnapshot(f);expect(after.work.status).toBe('unassigned');expect(after.work.functional_status).toBe('New');expect(after.work.billing_only).toBe(false);
 expect(after.work.contractor_id).toBeNull();expect(after.work.billing_ready_at).toBeNull();expect(after.work.billing_ready_by).toBeNull();expect(after.work.workflow_cycle).toBe(0);
 expect(after.work.contractor_assignment_version).toBe(0);expect(after.work.lifecycle_version).toBe(before.work.lifecycle_version+1);
 expect(after.invoices).toEqual(before.invoices);expect(after.visits).toEqual(before.visits);expect(after.history).toEqual(before.history);
 for(const key of ['asset_make','asset_model','asset_serial','store_number','created_at','priority'])expect(after.work[key]).toEqual(before.work[key]);
 event(after);expect(after.activities.some(a=>a.id===before.activities[0].id)).toBe(true);
 await dialog(page).getByRole('button',{name:'Done',exact:true}).click();await assignmentControl(page);
 await expect(page.getByRole('button',{name:'Return to dispatch',exact:true})).toHaveCount(0);
 await page.reload();await expect(page.locator('.app-root')).toBeVisible();await openSidebarPage(page,'Work orders');await openWorkOrder(page,f.work);
 await assignmentControl(page);expect(billingDispatchSnapshot(f)).toEqual(after);
 if(width===1440){
   await page.getByRole('button',{name:'Assign to contractor…',exact:true}).click();
   await page.getByRole('option',{name:/^Synthetic Company Admin\b/}).click();
   await expect.poll(()=>billingDispatchSnapshot(f).work.contractor_id).not.toBeNull();
   const assigned=billingDispatchSnapshot(f);expect(assigned.work.status).toBe('assigned');expect(assigned.work.billing_only).toBe(false);
   expect(assigned.work.contractor_assignment_version).toBe(1);expect(assigned.invoices).toHaveLength(0);event(assigned);await capture(page,info,'normal-assignment-after-recovery');
 }
});

test('deleted draft blocks recovery without modifying the draft or work order',async({page},info)=>{
 const f=billingDispatchFixture();sql(`insert into public.invoices(work_order_id,num,invoice_type,state,invoice_date,total,deleted_at)
 values(${q(f.work)},${q('SYNTHETIC-DELETED-'+f.work)},'staff','draft','2026-12-01',100,now())`);const before=billingDispatchSnapshot(f);
 await login(page,accounts.backoffice);await openSidebarPage(page,'Work orders');await openWorkOrder(page,f.work);
 await page.getByRole('button',{name:'Return to dispatch',exact:true}).click();await expect(dialog(page).getByRole('alert')).toContainText('including deleted records');
 await expect(submit(page)).toBeDisabled();await capture(page,info,'deleted-invoice-blocker');expect(billingDispatchSnapshot(f)).toEqual(before);
});

test('invoice added after eligibility check is rejected atomically',async({page},info)=>{
 const f=billingDispatchFixture();await open(page,f);sql(`insert into public.invoices(work_order_id,num,invoice_type,state,invoice_date,total)
 values(${q(f.work)},${q('SYNTHETIC-CONCURRENT-'+f.work)},'staff','draft','2026-12-01',100)`);const before=billingDispatchSnapshot(f);
 await dialog(page).getByRole('checkbox').check();await submit(page).click();await expect(dialog(page).getByRole('alert')).toContainText('invoice or billing history');
 expect(billingDispatchSnapshot(f)).toEqual(before);await capture(page,info,'concurrent-invoice-rejected');
});

test('lost committed response -> unchanged retry -> exactly one recovery event',async({page},info)=>{
 const f=billingDispatchFixture();await open(page,f);let dropped=false;
 await page.route('**/rest/v1/rpc/return_billing_only_to_dispatch_v1',async route=>{
   if(dropped){await route.continue();return;}dropped=true;const response=await route.fetch();expect(response.ok()).toBe(true);await response.body();await route.abort('failed');
 });
 await dialog(page).getByRole('checkbox').check();await submit(page).click();await expect(dialog(page).getByRole('alert')).toContainText('could not be confirmed');
 await expect(dialog(page).getByRole('checkbox')).toBeDisabled();const after=billingDispatchSnapshot(f);event(after);await capture(page,info,'uncertain-retry');
 await dialog(page).getByRole('button',{name:'Retry same request',exact:true}).click();await expect(dialog(page).getByRole('status')).toContainText('Returned to Unassigned');
 expect(billingDispatchSnapshot(f)).toEqual(after);
});

test('rapid submit and Escape during request cannot duplicate or dismiss the save',async({page},info)=>{
 const f=billingDispatchFixture();await open(page,f);await dialog(page).getByRole('checkbox').check();let release;const held=new Promise(resolve=>{release=resolve;});let started=false;
 await page.route('**/rest/v1/rpc/return_billing_only_to_dispatch_v1',async route=>{started=true;await held;await route.continue();});
 await submit(page).dblclick();await expect.poll(()=>started).toBe(true);await page.keyboard.press('Escape');await expect(dialog(page)).toBeVisible();
 await expect(dialog(page).getByRole('button',{name:'Returning…',exact:true})).toBeDisabled();release();await expect(dialog(page).getByRole('status')).toContainText('Returned to Unassigned');
 event(billingDispatchSnapshot(f));await capture(page,info,'single-save-after-double-click');
});

test('stale work-order version is rejected without overwriting newer field status',async({page},info)=>{
 const f=billingDispatchFixture();await open(page,f);sql(`update public.work_orders set functional_status='Awaiting Parts' where id=${q(f.work)}`);const changed=billingDispatchSnapshot(f);
 await dialog(page).getByRole('checkbox').check();await submit(page).click();await expect(dialog(page).getByRole('alert')).toContainText('request changed');
 expect(billingDispatchSnapshot(f)).toEqual(changed);await capture(page,info,'stale-work-rejected');
});

test('eligibility read unavailable -> visible retry -> fresh read without mutation',async({page},info)=>{
 const f=billingDispatchFixture(),before=billingDispatchSnapshot(f);await login(page,accounts.backoffice);await openSidebarPage(page,'Work orders');await openWorkOrder(page,f.work);
 const endpoint='**/rest/v1/rpc/get_billing_dispatch_return_v1';await page.route(endpoint,route=>route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({code:'PGRST202'})}));
 await page.getByRole('button',{name:'Return to dispatch',exact:true}).click();await expect(dialog(page).getByRole('alert')).toContainText('not installed');await expect(submit(page)).toBeDisabled();
 await page.unroute(endpoint);await dialog(page).getByRole('button',{name:'Retry eligibility check',exact:true}).click();await expect(dialog(page).getByRole('checkbox')).toBeVisible();
 expect(billingDispatchSnapshot(f)).toEqual(before);await capture(page,info,'eligibility-retry-restored');
});
