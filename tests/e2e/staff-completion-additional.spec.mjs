import {accounts,expect,login,openSidebarPage,openWorkOrder,test,waitForApplicationRequestsToSettle} from './fixtures.mjs';
import {staffCompletionFixture,staffCompletionSnapshot,staffSqlLiteral as q} from '../../scripts/e2e/staff-completion-fixtures.mjs';
import {linkedBillingSql as sql} from '../../scripts/e2e/linked-billing-test-support.mjs';
test.beforeEach(async({context},info)=>{info.annotations.push({type:'audit-role',description:'Operational staff -> assigned technician'},{type:'audit-viewport',description:'1440x1000 desktop or explicit touch configuration'});
 await context.route('**/*',route=>['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));});
async function open(page,f){await login(page,accounts.manager);await openSidebarPage(page,'Work orders');await openWorkOrder(page,f.work);await page.getByRole('button',{name:'Close out',exact:true}).click();}
async function form(page){await page.getByRole('button',{name:'Confirm work is complete',exact:true}).click();const d=page.getByRole('dialog',{name:'Confirm work is complete',exact:true});await expect(d.getByRole('checkbox')).toBeVisible();return d;}
for(const status of ['assigned','unassigned'])test(`staff confirms ${status} job with unknown equipment, no new visit or fake asset values`,async({page},info)=>{
 const f=staffCompletionFixture({status,functionalStatus:status==='assigned'?'Dispatched':'New'});
 sql(`update public.work_orders set asset_make=null,asset_model=null,asset_serial=null,assigned_technician_profile_id=null where id=${q(f.work)}`);
 await open(page,f);const d=await form(page);await d.getByRole('checkbox').check();await d.getByRole('button',{name:'Confirm work is complete',exact:true}).click();await expect(d.getByRole('status')).toContainText('Field work is complete');
 const saved=staffCompletionSnapshot(f);expect(saved.work.status).toBe('completed');expect(saved.work.asset_make).toBeNull();expect(saved.work.asset_model).toBeNull();expect(saved.work.asset_serial).toBeNull();expect(saved.visits).toHaveLength(0);expect(saved.invoices).toHaveLength(0);
 await d.screenshot({path:info.outputPath('staff-unknown-equipment-preserved.png')});await waitForApplicationRequestsToSettle(page);await page.reload();
 await openSidebarPage(page,'Simplified');await page.getByPlaceholder('Search WO, store, city, keyword…').fill(f.work);await page.getByRole('button',{name:`Open ${f.work}`,exact:true}).click();
 await expect(page.getByRole('banner')).toContainText('Completed');
 // This banner offers a return to an existing contractor assignment. An
 // unassigned completed job correctly has no such action; the job header and
 // saved completion activity still show its authoritative completion state.
 if(status==='assigned')await expect(page.getByText('Field work is marked complete',{exact:true})).toBeVisible();
 else await expect(page.getByRole('button',{name:'Return to field work',exact:true})).toHaveCount(0);
 await page.screenshot({path:info.outputPath('staff-unknown-equipment-reopened.png')});
 await waitForApplicationRequestsToSettle(page);expect(staffCompletionSnapshot(f)).toEqual(saved);
});
test('capital staff completion appears as complete on the assigned technician view, not authorization to start another visit',async({page},info)=>{
 const f=staffCompletionFixture({status:'pending_capital_completion',capital:true,openVisit:true});await open(page,f);const d=await form(page);
 await d.getByLabel('Actual checkout date and time (required)',{exact:true}).fill('2026-08-01T06:00');await d.getByRole('checkbox').check();await d.getByRole('button',{name:'Confirm work is complete',exact:true}).click();await expect(d.getByRole('status')).toContainText('Field work is complete');
 await d.getByRole('button',{name:'Done',exact:true}).click();const signedOut=page.waitForResponse(response=>response.url().includes('/auth/v1/logout')&&response.request().method()==='POST');await page.getByRole('button',{name:'Sign out',exact:true}).click();await signedOut;await expect(page.getByPlaceholder('you@p1pros.com')).toBeVisible();
 await login(page,accounts.reportTech);await openWorkOrder(page,f.work);
 await expect(page.getByText('Field work is complete',{exact:true})).toBeVisible();await expect(page.getByText('Capital work is waiting for P1 authorization',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('list',{name:'Work order progress',exact:true}).getByRole('listitem',{name:'Completed: complete',exact:true})).toBeVisible();
 await expect(page.getByRole('list',{name:'Work order progress',exact:true}).getByRole('listitem',{name:'Work started: not recorded',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Start work',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Mark work complete',exact:true})).toHaveCount(0);
 await page.screenshot({path:info.outputPath('technician-capital-complete.png')});
});
test('short landscape staff completion keeps controls reachable and persists from real form interaction',async({page},info)=>{
 const f=staffCompletionFixture();await open(page,f);const d=await form(page);
 const dimensions=await d.locator('.modal-inner').evaluate(el=>({width:el.clientWidth,content:el.scrollWidth}));expect(dimensions.content).toBeLessThanOrEqual(dimensions.width+1);
 const touch=await page.evaluate(()=>navigator.maxTouchPoints>0);
 if(touch){await d.getByRole('checkbox').tap();await d.getByRole('button',{name:'Confirm work is complete',exact:true}).tap();}
 else {await d.getByRole('checkbox').check();await d.getByRole('button',{name:'Confirm work is complete',exact:true}).click();}
 await expect(d.getByRole('status')).toContainText('Field work is complete');
 await d.screenshot({path:info.outputPath('staff-short-landscape-success.png')});expect(staffCompletionSnapshot(f).work.functional_status).toBe('Completed');
});
test('staff context loading is visible and cancel leaves work unchanged',async({page},info)=>{
 const f=staffCompletionFixture(),before=staffCompletionSnapshot(f);await open(page,f);
 let release;const held=new Promise(resolve=>{release=resolve;});
 await page.route('**/rest/v1/rpc/get_staff_field_completion_v1',async route=>{await held;await route.continue();});
 await page.getByRole('button',{name:'Confirm work is complete',exact:true}).click();const d=page.getByRole('dialog',{name:'Confirm work is complete',exact:true});
 await expect(d.getByRole('status')).toContainText('Checking current work');
 await d.screenshot({path:info.outputPath('staff-context-loading.png')});expect(staffCompletionSnapshot(f)).toEqual(before);
 release();await expect(d.getByRole('checkbox')).toBeVisible();await d.getByRole('button',{name:'Cancel',exact:true}).click();await expect(d).toBeHidden();expect(staffCompletionSnapshot(f)).toEqual(before);
});
test('capital billing edits survive Keep editing before explicit discard into staff completion',async({page},info)=>{
 const f=staffCompletionFixture({status:'pending_capital_completion',capital:true,openVisit:true,invoice:true}),before=staffCompletionSnapshot(f);await open(page,f);
 const capital=page.getByRole('dialog',{name:'Close out capital',exact:true});
 const reference=capital.getByLabel('Existing billed invoice reference (required)',{exact:true});await reference.fill('SYNTHETIC-UNSAVED-BILL');
 await capital.getByRole('button',{name:'Confirm work is complete',exact:true}).click();let guard=page.getByRole('dialog',{name:'Unsaved changes',exact:true});await expect(guard).toBeVisible();
 await guard.screenshot({path:info.outputPath('capital-to-field-unsaved-guard.png')});await guard.getByRole('button',{name:'Keep editing',exact:true}).click();await expect(reference).toHaveValue('SYNTHETIC-UNSAVED-BILL');expect(staffCompletionSnapshot(f)).toEqual(before);
 await capital.getByRole('button',{name:'Confirm work is complete',exact:true}).click();guard=page.getByRole('dialog',{name:'Unsaved changes',exact:true});await guard.getByRole('button',{name:'Discard changes',exact:true}).click();
 const d=page.getByRole('dialog',{name:'Confirm work is complete',exact:true});await expect(d.getByRole('checkbox')).toBeVisible();expect(staffCompletionSnapshot(f)).toEqual(before);
 await d.getByRole('button',{name:'Cancel',exact:true}).click();await expect(d).toBeHidden();expect(staffCompletionSnapshot(f)).toEqual(before);
});
