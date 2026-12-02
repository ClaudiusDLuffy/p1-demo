import {accounts,expect,login,openSidebarPage,openWorkOrder,test} from './fixtures.mjs';
import {capitalFixture,capitalSnapshot,requestCall,readActor,quote,assertOperationalUnchanged,resolveDisposableCapitalAlerts} from '../../scripts/e2e/capital-review-fixtures.mjs';
import {linkedBillingSql as sql} from '../../scripts/e2e/linked-billing-test-support.mjs';
const panel=page=>page.getByRole('region',{name:'Capital review',exact:true});
const inbox=page=>page.getByRole('region',{name:'Capital review inbox',exact:true});
const pageErrors=new Map();
test.afterEach(async()=>{const key=test.info().testId;expect(pageErrors.get(key)||[],'Runtime errors in every opened role context').toEqual([]);pageErrors.delete(key);});
async function view(page,account,f){await login(page,account);await openSidebarPage(page,account===accounts.direct?'My jobs':'Work orders');await openWorkOrder(page,f.work);await expect(panel(page)).toBeVisible();}
async function shot(locator,info,name){await locator.evaluate(el=>el.scrollIntoView({block:'center'}));await locator.screenshot({path:info.outputPath(name+'.png'),animations:'disabled'});}
async function localContext(browser,width){const context=await browser.newContext({viewport:{width,height:width<=390?740:900},hasTouch:width<=1024,
 ...(browser.browserType().name()==='firefox'?{}:{isMobile:width<=390}),bypassCSP:true});
 const key=test.info().testId;context.on('page',page=>page.on('pageerror',e=>{const errors=pageErrors.get(key)||[];errors.push(e.message);pageErrors.set(key,errors);}));
 await context.route('**/*',route=>['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));return context;}
for(const width of [1440,390])test(`contractor > reason/cancel/Escape/discard > pending/reload > persistent staff alert > approve > contractor decision (${width}px)`,async({browser},info)=>{
 const c=await localContext(browser,width),s=await localContext(browser,width),p=await c.newPage(),staff=await s.newPage(),f=capitalFixture(),before=capitalSnapshot(f);
 try{
  await view(p,accounts.direct,f);await shot(panel(p),info,'request-entry');
  if(width<=390)await panel(p).getByRole('button',{name:'Request capital review',exact:true}).tap();
  else await panel(p).getByRole('button',{name:'Request capital review',exact:true}).click();
  const dialog=p.getByRole('dialog',{name:'Request capital review',exact:true});
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await expect(dialog).toBeHidden();
  await panel(p).getByRole('button',{name:'Request capital review',exact:true}).click();await p.keyboard.press('Escape');await expect(dialog).toBeHidden();
  await panel(p).getByRole('button',{name:'Request capital review',exact:true}).click();
  const text=dialog.getByLabel('Reason for capital review (required)',{exact:true});
  await dialog.getByRole('button',{name:'Send request to P1',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('5–1,000');await shot(dialog,info,'empty-validation');
  await text.fill('abcd');await dialog.getByRole('button',{name:'Send request to P1',exact:true}).click();await expect(dialog.getByRole('alert')).toBeVisible();
  await text.fill('x'.repeat(1001));await dialog.getByRole('button',{name:'Send request to P1',exact:true}).click();await expect(dialog.getByRole('alert')).toBeVisible();
  await text.fill('Unsaved synthetic inspection');await p.keyboard.press('Escape');
  const discard=p.getByRole('dialog',{name:'Unsaved changes',exact:true});await expect(discard).toBeVisible();await shot(discard,info,'unsaved-discard');
  await discard.getByRole('button',{name:'Keep editing',exact:true}).click();await expect(text).toHaveValue('Unsaved synthetic inspection');
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await discard.getByRole('button',{name:'Discard changes',exact:true}).click();await expect(dialog).toBeHidden();
  await panel(p).getByRole('button',{name:'Request capital review',exact:true}).click();
  const reason='Synthetic compressor failed & requires replacement.\nPhotos can be reviewed in this job. <script>literal text</script>';
  await text.fill(reason);await shot(dialog,info,'valid-request');await dialog.getByRole('button',{name:'Send request to P1',exact:true}).click();
  await expect(dialog.getByRole('status')).toContainText('Request sent');await shot(dialog,info,'request-saved');await dialog.getByRole('button',{name:'Done',exact:true}).click();
  await expect(panel(p)).toContainText('Awaiting P1 review');await expect(panel(p).getByRole('button',{name:'Request capital review',exact:true})).toHaveCount(0);
  assertOperationalUnchanged(before,capitalSnapshot(f));await p.reload();await openSidebarPage(p,'My jobs');await openWorkOrder(p,f.work);await expect(panel(p)).toContainText(reason);
  await login(staff,accounts.backoffice);const banner=staff.getByRole('complementary',{name:'Capital request alerts',exact:true});await expect(banner).toContainText('awaiting P1 review');
  await banner.getByRole('button',{name:'Review capital requests',exact:true}).click();const row=inbox(staff).locator('article').filter({hasText:f.work});
  await expect(row).toContainText(reason);await shot(row,info,'staff-pending-alert');await row.getByRole('button',{name:`Open job ${f.work}`,exact:true}).click();
  await expect(panel(staff)).toContainText(reason);expect(capitalSnapshot(f).pending).toBe(1);
  await openSidebarPage(staff,'My Work');await expect(row).toContainText(reason);expect(capitalSnapshot(f).pending).toBe(1);
  await row.getByRole('button',{name:'Review for capital',exact:true}).click();const review=staff.getByRole('dialog',{name:'Approve capital request',exact:true});
  await review.getByRole('button',{name:'Approve and flag capital',exact:true}).click();await expect(review.getByRole('alert')).toContainText('Confirm');
  await review.getByRole('checkbox').check();await shot(review,info,'approve-confirmation');await review.getByRole('button',{name:'Approve and flag capital',exact:true}).click();
  await expect(review.getByRole('status')).toContainText('Approved and flagged capital');await shot(review,info,'approved-result');await review.getByRole('button',{name:'Done',exact:true}).click();
  await expect(row).toHaveCount(0);expect(capitalSnapshot(f).parent.status).toBe('capital');
  await p.reload();await openSidebarPage(p,'My jobs');await openWorkOrder(p,f.work);await expect(panel(p)).toContainText('Capital request approved');await shot(panel(p),info,'contractor-approved');
 }finally{await c.close();await s.close();}
});
for(const width of [1280,1024,768,320])test(`contractor full/focused > send > staff decline with reason > contractor sees decision/new request (${width}px)`,async({browser},info)=>{
 const c=await localContext(browser,width),s=await localContext(browser,width),p=await c.newPage(),staff=await s.newPage(),f=capitalFixture({source:'email_intake'}),before=capitalSnapshot(f);
 try{
  await view(p,accounts.direct,f);
  const toggle=p.getByRole('button',{name:/Show (full|simplified) details/,exact:true});await toggle.click();await expect(panel(p).getByRole('button',{name:'Request capital review',exact:true})).toBeVisible();
  await panel(p).getByRole('button',{name:'Request capital review',exact:true}).click();const request=p.getByRole('dialog',{name:'Request capital review',exact:true});
  await request.getByLabel('Reason for capital review (required)',{exact:true}).fill('Synthetic inspection: replacement may be needed.');
  await shot(request,info,'responsive-request');await request.getByRole('button',{name:'Send request to P1',exact:true}).click();await expect(request.getByRole('status')).toContainText('Request sent');await request.getByRole('button',{name:'Done',exact:true}).click();
  await login(staff,accounts.dispatcher);await staff.getByRole('button',{name:'Review capital requests',exact:true}).click();
  const row=inbox(staff).locator('article').filter({hasText:f.work});await row.getByRole('button',{name:'Decline with reason',exact:true}).click();
  const decline=staff.getByRole('dialog',{name:'Decline capital request',exact:true});await decline.getByRole('checkbox').check();await decline.getByRole('button',{name:'Decline request',exact:true}).click();
  await expect(decline.getByRole('alert')).toContainText('5–1,000');await shot(decline,info,'decline-validation');
  await decline.getByLabel('Reason for declining (required)',{exact:true}).fill('Please continue the approved repair; replacement is not needed.');
  await decline.getByRole('button',{name:'Decline request',exact:true}).click();await expect(decline.getByRole('status')).toContainText('Request declined');await decline.getByRole('button',{name:'Done',exact:true}).click();
  await expect(row).toHaveCount(0);assertOperationalUnchanged(before,capitalSnapshot(f));
  await p.reload();await openSidebarPage(p,'My jobs');await openWorkOrder(p,f.work);await expect(panel(p)).toContainText('replacement is not needed');
  await shot(panel(p),info,'responsive-declined');await panel(p).getByRole('button',{name:'Request capital review',exact:true}).click();
  await expect(p.getByRole('dialog',{name:'Request capital review',exact:true}).getByLabel('Reason for capital review (required)',{exact:true})).toHaveValue('');
  expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }finally{await c.close();await s.close();}
});
test('lost response/double activation > frozen retry > one request; lost review response > frozen retry > one decision',async({browser},info)=>{
 const c=await localContext(browser,1440),s=await localContext(browser,1440),p=await c.newPage(),staff=await s.newPage(),f=capitalFixture();
 try{
  await view(p,accounts.direct,f);await panel(p).getByRole('button',{name:'Request capital review',exact:true}).click();const d=p.getByRole('dialog',{name:'Request capital review',exact:true});
  await d.getByLabel('Reason for capital review (required)',{exact:true}).fill('Synthetic frozen retry reason.');
  let release;const held=new Promise(r=>{release=r;});const sent=[];
  await p.route('**/rest/v1/rpc/request_capital_review_v1',async route=>{sent.push(route.request().postDataJSON());await route.fetch();await held;await route.abort('failed');});
  await d.getByRole('button',{name:'Send request to P1',exact:true}).dblclick();await expect(d.getByRole('button',{name:'Saving…',exact:true})).toBeDisabled();
  await expect(d.getByRole('button',{name:'Cancel',exact:true})).toBeDisabled();await p.keyboard.press('Escape');await expect(d).toBeVisible();release();
  await expect(d.getByRole('button',{name:'Retry unchanged request',exact:true})).toBeVisible();await expect(d.getByLabel('Reason for capital review (required)',{exact:true})).toBeDisabled();await shot(d,info,'ambiguous-request');
  await p.unroute('**/rest/v1/rpc/request_capital_review_v1');await d.getByRole('button',{name:'Retry unchanged request',exact:true}).click();await expect(d.getByRole('status')).toContainText('Request sent');
  expect(sent.length).toBe(1);expect(capitalSnapshot(f).requests).toBe(1);await d.getByRole('button',{name:'Done',exact:true}).click();
  await login(staff,accounts.manager);await staff.getByRole('button',{name:'Review capital requests',exact:true}).click();const row=inbox(staff).locator('article').filter({hasText:f.work});await row.getByRole('button',{name:'Decline with reason',exact:true}).click();
  const review=staff.getByRole('dialog',{name:'Decline capital request',exact:true});await review.getByLabel('Reason for declining (required)',{exact:true}).fill('Synthetic reviewed repair remains suitable.');await review.getByRole('checkbox').check();
  await staff.route('**/rest/v1/rpc/review_capital_request_v1',async route=>{await route.fetch();await route.abort('failed');});
  await review.getByRole('button',{name:'Decline request',exact:true}).click();await expect(review.getByRole('button',{name:'Retry unchanged request',exact:true})).toBeVisible();await shot(review,info,'ambiguous-review');
  await staff.unroute('**/rest/v1/rpc/review_capital_request_v1');await review.getByRole('button',{name:'Retry unchanged request',exact:true}).click();await expect(review.getByRole('status')).toContainText('Request declined');
  expect(capitalSnapshot(f).requests).toBe(1);expect(capitalSnapshot(f).pending).toBe(0);
 }finally{await c.close();await s.close();}
});
test('stale assignment review > approval unavailable > decline; recoverable read error and retry',async({browser},info)=>{
 const s=await localContext(browser,1440),staff=await s.newPage(),f=capitalFixture(),r=requestCall(f);readActor(r.call);
 try{
  sql(`update public.work_orders set contractor_id=(select id from public.profiles where email='e2e.company.admin@p1.invalid'),contractor_assignment_version=2 where id=${quote(f.work)}`);
  await login(staff,accounts.manager);await staff.getByRole('button',{name:'Review capital requests',exact:true}).click();const row=inbox(staff).locator('article').filter({hasText:f.work});
  await expect(row).toContainText('assignment or cycle changed');await expect(row.getByRole('button',{name:'Review for capital',exact:true})).toBeDisabled();await shot(row,info,'stale-assignment');
  await row.getByRole('button',{name:'Decline with reason',exact:true}).click();const d=staff.getByRole('dialog',{name:'Decline capital request',exact:true});await d.getByRole('button',{name:'Cancel',exact:true}).click();await expect(d).toBeHidden();
  await staff.route('**/rest/v1/rpc/list_capital_review_inbox_v1',route=>route.abort('failed'));await inbox(staff).getByRole('button',{name:'Refresh capital requests',exact:true}).click();
  await expect(inbox(staff).getByRole('alert')).toContainText('Could not load');await shot(inbox(staff),info,'recoverable-queue-error');
  await staff.unroute('**/rest/v1/rpc/list_capital_review_inbox_v1');await inbox(staff).getByRole('button',{name:'Refresh capital requests',exact:true}).click();await expect(row).toBeVisible();
 }finally{await s.close();}
});
test('assigned report technician can request using touch in a short landscape screen; controller cannot review',async({browser},info)=>{
 const c=await localContext(browser,390),p=await c.newPage();await p.setViewportSize({width:812,height:375});
 const s=await localContext(browser,1440),staff=await s.newPage();
 const f=capitalFixture({owner:'e2e.company.admin@p1.invalid'});
 sql(`update public.work_orders set assigned_technician_profile_id=(select id from public.profiles where email='e2e.report.tech@p1.invalid') where id=${quote(f.work)}`);
 try{
  await login(p,accounts.reportTech);await openSidebarPage(p,'My jobs');await openWorkOrder(p,f.work);
  await panel(p).getByRole('button',{name:'Request capital review',exact:true}).tap();const d=p.getByRole('dialog',{name:'Request capital review',exact:true});
  await d.getByLabel('Reason for capital review (required)',{exact:true}).fill('Synthetic technician finding: capital review needed.');await shot(d,info,'short-landscape-request');
  await d.getByRole('button',{name:'Send request to P1',exact:true}).tap();await expect(d.getByRole('status')).toContainText('Request sent');
  expect(capitalSnapshot(f).requests).toBe(1);
  await login(staff,accounts.controller);await expect(staff.getByRole('complementary',{name:'Capital request alerts',exact:true})).toHaveCount(0);
  await shot(staff.locator('.content-pad'),info,'controller-no-capital-review-alert');
 }finally{await c.close();await s.close();}
});
test('active staff automatically receives new alert > deliberate queue loading > decline > empty queue and contractor live update',async({browser},info)=>{
 resolveDisposableCapitalAlerts();const f=capitalFixture(),before=capitalSnapshot(f);
 const c=await localContext(browser,390),s=await localContext(browser,1440),p=await c.newPage(),staff=await s.newPage();
 try{
  await login(staff,accounts.manager);const banner=staff.getByRole('complementary',{name:'Capital request alerts',exact:true});await expect(banner).toHaveCount(0);
  await view(p,accounts.direct,f);await panel(p).getByRole('button',{name:'Request capital review',exact:true}).tap();const d=p.getByRole('dialog',{name:'Request capital review',exact:true});
  await d.getByLabel('Reason for capital review (required)',{exact:true}).fill('New inspection finding: request an equipment review.');await d.getByRole('button',{name:'Send request to P1',exact:true}).tap();
  await expect(d.getByRole('status')).toContainText('Request sent');await d.getByRole('button',{name:'Done',exact:true}).tap();
  // No navigation or manual refresh: observe the existing staff session poll.
  await expect(banner).toContainText('1 capital review request awaiting P1 review.',{timeout:22000});await shot(banner,info,'automatic-staff-alert');
  let release;const held=new Promise(r=>{release=r;});await staff.route('**/rest/v1/rpc/list_capital_review_inbox_v1',async route=>{const response=await route.fetch();await held;await route.fulfill({response});});
  await banner.getByRole('button',{name:'Review capital requests',exact:true}).click();await expect(inbox(staff).getByRole('status')).toContainText('Loading capital requests');await shot(inbox(staff),info,'queue-loading');release();
  const row=inbox(staff).locator('article').filter({hasText:f.work});await expect(row).toBeVisible();await staff.unroute('**/rest/v1/rpc/list_capital_review_inbox_v1');
  await row.getByRole('button',{name:'Decline with reason',exact:true}).click();const review=staff.getByRole('dialog',{name:'Decline capital request',exact:true});
  await review.getByLabel('Reason for declining (required)',{exact:true}).fill('Use the existing repair scope; replacement is not needed.');await review.getByRole('checkbox').check();await review.getByRole('button',{name:'Decline request',exact:true}).click();
  await expect(review.getByRole('status')).toContainText('Request declined');await review.getByRole('button',{name:'Done',exact:true}).click();
  await expect(inbox(staff)).toContainText('No pending capital review requests.');await expect(banner).toHaveCount(0);await shot(inbox(staff),info,'queue-empty');
  await expect(panel(p)).toContainText('replacement is not needed',{timeout:22000});await shot(panel(p),info,'contractor-live-decision');assertOperationalUnchanged(before,capitalSnapshot(f));
 }finally{await c.close();await s.close();}
});
