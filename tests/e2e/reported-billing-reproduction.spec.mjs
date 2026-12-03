import {randomUUID} from 'node:crypto';
import {accounts,expect,login,openSidebarPage,openWorkOrder,test} from './fixtures.mjs';
import {reportedBillingReplica,reportedBillingSnapshot,reportedBillingSave,reportedQuoteLines,runReportedBillingCommand,quoteSql,reportedClosedReplica} from '../../scripts/e2e/reported-billing-reproduction-fixtures.mjs';
import {invoicePartPriceFixture,invoicePartPriceSnapshot} from '../../scripts/e2e/invoice-part-price-fixtures.mjs';
import {linkedBillingSql as sql} from '../../scripts/e2e/linked-billing-test-support.mjs';
test.beforeEach(async({page})=>{await page.context().route('**/*',route=>['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));});
async function findInvoice(page,number){await openSidebarPage(page,'7-Eleven billing');
 await page.getByRole('searchbox',{name:'Search billing invoices and work orders',exact:true}).fill(number);
 await page.getByText('#'+number,{exact:false}).filter({visible:true}).first().click();}
async function editRevision(page,f){const button=page.getByRole('button',{name:'Edit capital quote',exact:true});
 if(await page.evaluate(()=>navigator.maxTouchPoints>0))await button.tap();else await button.click();
 return page.getByRole('dialog',{name:`Edit capital quote #${f.number}`,exact:true});}
async function capture(locator,info,name){await locator.evaluate(el=>el.scrollIntoView({block:'center'}));await locator.screenshot({path:info.outputPath(name+'.png'),animations:'disabled'});}
for(const width of [1440,390,320,768,1024,1280])test(`reported capital revision -> fresh save/reopen/submit/reload preserves original and paid bill (${width}px)`,async({page},info)=>{
 const f=reportedBillingReplica(),before=reportedBillingSnapshot(f);expect(before.revision.invoice_version).toBe(11);
 await page.setViewportSize({width,height:width===390?700:1000});await login(page,accounts.backoffice);await findInvoice(page,f.number);
 let d=await editRevision(page,f);await expect(d.getByLabel('Line 4 rate',{exact:true})).toHaveValue('220');
 await d.getByLabel('Line 4 rate',{exact:true}).fill('550');await d.getByLabel('Tax rate percentage',{exact:true}).fill('8.25');
 await capture(d,info,'reported-revision-edited');await d.getByRole('button',{name:'Save Draft',exact:true}).click();await expect(d).toBeHidden();
 let after=reportedBillingSnapshot(f);expect(after.revision.total).toBe(9218.57);expect(after.revision.subtotal).toBe(8516);expect(after.revision.sales_tax).toBe(702.57);
 for(const k of ['original','originalLines','paidBill'])expect(after[k]).toEqual(before[k]);expect(after.parent.status).toBe('pending_capital_completion');
 d=await editRevision(page,f);await expect(d.getByLabel('Line 4 rate',{exact:true})).toHaveValue('550');await d.getByRole('button',{name:'Update Quote',exact:true}).click();await expect(d).toBeHidden();
 after=reportedBillingSnapshot(f);expect(after.revision.state).toBe('submitted');for(const k of ['original','originalLines','paidBill'])expect(after[k]).toEqual(before[k]);
 await page.reload();await findInvoice(page,f.number);await expect(page.getByRole('button',{name:'Edit capital quote',exact:true})).toBeVisible();await capture(page.locator('.content-pad'),info,'reported-revision-persisted');
});
test('reported revision stale editor -> save conflict kept -> unchanged repeat -> close/discard/reopen latest',async({page},info)=>{
 const f=reportedBillingReplica();await login(page,accounts.backoffice);await findInvoice(page,f.number);const d=await editRevision(page,f);
 await expect(d.getByRole('button',{name:'Save Draft',exact:true})).toBeEnabled();
 const fresh=reportedQuoteLines.map((l,i)=>i===3?{...l,rate:550}:l);runReportedBillingCommand(reportedBillingSave(f,{lines:fresh}));
 await d.getByLabel('Line 1 description',{exact:true}).fill('Synthetic stale editor inspection');
 await d.getByRole('button',{name:'Save Draft',exact:true}).click();await expect(d).toBeVisible();
 await expect(d.getByText(/was not saved/).filter({visible:true})).toContainText(/conflicts|changed/);await capture(d,info,'stale-conflict');
 const saved=reportedBillingSnapshot(f);await d.getByRole('button',{name:'Save Draft',exact:true}).click();await expect(d).toBeVisible();expect(reportedBillingSnapshot(f)).toEqual(saved);
 await d.getByRole('button',{name:'Close',exact:true}).click();const guard=page.getByRole('dialog',{name:'Unsaved changes',exact:true});await expect(guard).toBeVisible();
 await guard.getByRole('button',{name:/Discard/}).click();await expect(d).toBeHidden();
 // Reload is explicit reconciliation, never silently advance a dirty draft's token.
 await page.reload();await findInvoice(page,f.number);const current=await editRevision(page,f);await expect(current.getByLabel('Line 4 rate',{exact:true})).toHaveValue('550');
 await current.getByRole('button',{name:'Save Draft',exact:true}).click();await expect(current).toBeHidden();
});
test('manual quote part -> zero invalid -> Escape/keep editing -> remove -> save/reload preserves original',async({page},info)=>{
 const f=reportedBillingReplica(),before=reportedBillingSnapshot(f);await login(page,accounts.backoffice);await findInvoice(page,f.number);
 let d=await editRevision(page,f);await expect(d.getByRole('button',{name:'Delete line 5',exact:true})).toBeEnabled();
 await d.getByLabel('Line 5 rate',{exact:true}).fill('0');await d.getByRole('button',{name:'Save Draft',exact:true}).click();
 await expect(d.getByRole('alert').filter({hasText:'Line 5:'})).toContainText('zero rate');expect(reportedBillingSnapshot(f)).toEqual(before);await capture(d,info,'manual-part-zero-invalid');
 await page.keyboard.press('Escape');const guard=page.getByRole('dialog',{name:'Unsaved changes',exact:true});await expect(guard).toBeVisible();
 await guard.getByRole('button',{name:'Keep editing',exact:true}).click();await expect(d).toBeVisible();
 await d.getByRole('button',{name:'Delete line 5',exact:true}).click();await expect(d.getByLabel('Line 10 rate',{exact:true})).toHaveCount(0);
 await d.getByLabel('Manual sales tax amount',{exact:true}).fill('0');await d.getByRole('button',{name:'Save Draft',exact:true}).click();await expect(d).toBeHidden();
 const saved=reportedBillingSnapshot(f);expect(saved.lines).toHaveLength(9);expect(saved.revision.total).toBe(4980);
 for(const k of ['original','originalLines','paidBill'])expect(saved[k]).toEqual(before[k]);
 await page.reload();await findInvoice(page,f.number);d=await editRevision(page,f);await expect(d.getByLabel('Line 10 rate',{exact:true})).toHaveCount(0);
 await capture(d,info,'manual-part-deletion-persisted');
});
test('revision save -> explicit temporary rejection -> retained inputs -> retry -> one saved revision',async({page,diagnostics},info)=>{
 const f=reportedBillingReplica(),before=reportedBillingSnapshot(f);await login(page,accounts.backoffice);await findInvoice(page,f.number);
 const d=await editRevision(page,f);await d.getByLabel('Line 4 rate',{exact:true}).fill('550');await d.getByLabel('Tax rate percentage',{exact:true}).fill('8.25');
 const reject=async route=>route.request().method()==='PATCH'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'FINANCIAL_COMMAND_UNAVAILABLE',error:'Invoice changes are temporarily unavailable during the release. Please refresh later'})}):route.continue();
 const endpoint=/\/api\/billing-invoices(?:\?|$)/;await page.route(endpoint,reject);await d.getByRole('button',{name:'Save Draft',exact:true}).click();
 await expect(d.getByRole('alert').filter({hasText:'was not saved'})).toBeVisible();await expect(d.getByLabel('Line 4 rate',{exact:true})).toHaveValue('550');
 expect(reportedBillingSnapshot(f)).toEqual(before);
 // Keep the deliberately injected 503 in diagnostics, identified as expected.
 // All other HTTP 5xx responses and runtime errors still fail the fixture.
 const expected=diagnostics.find(event=>event.kind==='http'&&event.status===503&&event.url.endsWith('/api/billing-invoices'));
 expect(expected).toBeDefined();expected.kind='expected-http';
 await capture(d,info,'temporary-rejection-keeps-inputs');await page.unroute(endpoint,reject);
 await d.getByRole('button',{name:'Save Draft',exact:true}).click();await expect(d).toBeHidden();const after=reportedBillingSnapshot(f);expect(after.revision.total).toBe(9218.57);
 for(const k of ['original','originalLines','paidBill'])expect(after[k]).toEqual(before[k]);
 expect(sql(`select count(*) from public.invoices where work_order_id=${quoteSql(f.work)} and invoice_type='staff'`)).toBe('2');
});
for(const width of [1440,390])test(`two P1 parts -> required remove control -> zero purchase-cost restriction -> cancel -> positive correction save/reload (${width}px)`,async({page},info)=>{
 const f=invoicePartPriceFixture(),second=randomUUID();
 sql(`begin;insert into public.wo_parts(id,work_order_id,description,part_number,qty) values(${quoteSql(second)},${quoteSql(f.work)},'Synthetic second part','SYNTH-SECOND',1);
 select set_config('request.jwt.claims',${quoteSql(JSON.stringify({role:'authenticated',sub:f.actor}))},true) is not null;set local role authenticated;
 select public.request_p1_part_order(${quoteSql(second)});select public.set_p1_part_order_status_with_cost(${quoteSql(second)},'ordered',177);commit;`);
 await page.setViewportSize({width,height:width===390?700:1000});await login(page,accounts.backoffice);await openSidebarPage(page,'7-Eleven billing');
 await page.getByRole('button',{name:'+ Create Invoice',exact:true}).click();const d=page.getByRole('dialog',{name:'Create P1 to 7-Eleven invoice',exact:true});
 await d.getByLabel('Search work order',{exact:true}).fill(f.work);await page.getByRole('listbox',{name:'Matching work orders'}).getByRole('option',{name:new RegExp('^'+f.work+' ')}).click();
 await expect(d.getByRole('button',{name:/P1-purchased line .* is required/})).toHaveCount(2);
 await expect(d.getByRole('button',{name:'P1-purchased line 2 is required',exact:true})).toBeDisabled();
 await d.getByRole('button',{name:'Edit part price',exact:true}).nth(1).click();
 await expect(d.getByRole('button',{name:'Save as Draft',exact:true})).toBeDisabled();
 await d.getByLabel('Amount represents',{exact:true}).selectOption('billing_rate');
 for(const invalid of ['','-1']){
  await d.getByLabel('Final unit billing price',{exact:true}).fill(invalid);
  await d.getByLabel('Reason / contractor note reference',{exact:true}).fill('Synthetic invalid amount validation.');
  await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await expect(d.getByRole('alert')).toBeVisible();
 }
 await d.getByLabel('Amount represents',{exact:true}).selectOption('purchase_cost');
 await d.getByLabel('Corrected purchase unit cost',{exact:true}).fill('0');await d.getByLabel('Reason / contractor note reference',{exact:true}).fill('Synthetic duplicate part is not charged to customer.');
 await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await expect(d.getByRole('alert')).toBeVisible();await capture(d,info,'zero-part-price-rejected');
 // A free final price is supported, but the purchase cost cannot be set to zero.
 await expect(d.getByLabel('Corrected purchase unit cost',{exact:true})).toBeVisible();expect(invoicePartPriceSnapshot(f).invoices).toHaveLength(0);
 await d.getByRole('button',{name:'Cancel price edit',exact:true}).click();
 await d.getByRole('button',{name:'Edit part price',exact:true}).nth(1).click();await d.getByLabel('Amount represents',{exact:true}).selectOption('billing_rate');
 await d.getByLabel('Final unit billing price',{exact:true}).fill('1');await d.getByLabel('Reason / contractor note reference',{exact:true}).fill('');
 await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await expect(d.getByRole('alert')).toBeVisible();
 await d.getByLabel('Reason / contractor note reference',{exact:true}).fill('Synthetic valid positive correction baseline.');
 await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await d.getByLabel('Invoice #',{exact:true}).fill(f.number);await d.getByLabel('Manual sales tax amount',{exact:true}).fill('0');
 await d.getByRole('button',{name:'Save as Draft',exact:true}).click();await expect(d).toBeHidden();
 const result=invoicePartPriceSnapshot(f);expect(result.invoices[0].lines).toHaveLength(2);expect(result.purchaseCost).toBe(1.01);
 expect(Number(sql(`select unit_cost from public.p1_part_costs where part_id=${quoteSql(second)}`))).toBe(177);
 const corrected=result.invoices[0].lines.find(line=>line.source_work_order_part_id===second);
 expect(corrected.rate).toBe(1);expect(corrected.source_unit_cost).toBe(177);
 expect(corrected.price_correction).toMatchObject({basis:'billing_rate',amount:1});expect(result.audit).toHaveLength(1);
 await page.reload();await findInvoice(page,f.number);await page.getByRole('button',{name:'Edit invoice',exact:true}).click();
 await expect(page.getByRole('dialog',{name:`Edit invoice #${f.number}`,exact:true}).getByText('Correction reason: Synthetic valid positive correction baseline.',{exact:true})).toBeVisible();
});
test('legacy closed job with Work in Progress label -> closed detail remains read-only, all visits checked out',async({page},info)=>{
 const f=reportedClosedReplica();await login(page,accounts.backoffice);await openSidebarPage(page,'Work orders');await openWorkOrder(page,f.work);
 await expect(page.getByText('This work order is closed',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Resume work',exact:true})).toHaveCount(0);
 expect(sql(`select count(*) from public.work_order_visits where work_order_id=${quoteSql(f.work)} and check_out_at is null`)).toBe('0');
 await capture(page.locator('.content-pad'),info,'legacy-closed-functional-label');
 expect(sql(`select status::text||':'||functional_status::text from public.work_orders where id=${quoteSql(f.work)}`)).toBe('closed:Work in Progress');
});
