import {randomUUID} from 'node:crypto';
import {accounts,expect,login,openSidebarPage,test} from './fixtures.mjs';
import {invoicePartPriceFixture,invoicePartPriceSnapshot,addContractorPriceSource} from '../../scripts/e2e/invoice-part-price-fixtures.mjs';
import {linkedBillingSql as sql} from '../../scripts/e2e/linked-billing-test-support.mjs';
import {quoteSql as q} from '../../scripts/e2e/reported-billing-reproduction-fixtures.mjs';

test.beforeEach(async({page})=>{
 await page.context().route('**/*',route=>['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
});
const reason='Synthetic receipt verified: duplicate part & customer credit — do not charge.';
async function activate(page,locator){if(await page.evaluate(()=>navigator.maxTouchPoints>0))await locator.tap();else await locator.click();}
async function capture(page,info,name){await page.screenshot({path:info.outputPath(name+'.png'),animations:'disabled'});}
async function create(page,f){
 await login(page,accounts.backoffice);await openSidebarPage(page,'7-Eleven billing');
 await activate(page,page.getByRole('button',{name:'+ Create Invoice',exact:true}));
 const dialog=page.getByRole('dialog',{name:'Create P1 to 7-Eleven invoice',exact:true});
 await dialog.getByLabel('Search work order',{exact:true}).fill(f.work);
 await page.getByRole('listbox',{name:'Matching work orders'}).getByRole('option',{name:new RegExp('^'+f.work+' ')}).click();
 return dialog;
}
async function reloadEdit(page,f){
 // Verify the saved detail has settled before this persistence reload.
 // Rapid navigation during a pending read is a different, recorded branch.
 await expect(page.getByRole('button',{name:'Reload invoice',exact:true})).toBeEnabled();
 await page.reload();await openSidebarPage(page,'7-Eleven billing');
 await page.getByRole('searchbox',{name:'Search billing invoices and work orders',exact:true}).fill(f.number);
 await page.getByText('#'+f.number,{exact:false}).filter({visible:true}).first().click();
 await expect(page.getByRole('button',{name:'Reload invoice',exact:true})).toBeEnabled();
 await activate(page,page.getByRole('button',{name:'Edit invoice',exact:true}));
 return page.getByRole('dialog',{name:`Edit invoice #${f.number}`,exact:true});
}
async function applyZero(page,d,index=0){
 await activate(page,d.getByRole('button',{name:'Do not bill this part ($0)',exact:true}).nth(index));
 await d.getByLabel('Reason / contractor note reference',{exact:true}).fill(reason);
 await d.getByRole('button',{name:'Apply price correction',exact:true}).click();
}
function secondPart(f){
 const second=randomUUID();sql(`begin;insert into public.wo_parts(id,work_order_id,description,part_number,qty)
  values(${q(second)},${q(f.work)},'Synthetic second purchasing part','SYNTH-SECOND',1);
  select set_config('request.jwt.claims',${q(JSON.stringify({role:'authenticated',sub:f.actor}))},true) is not null;set local role authenticated;
  select public.request_p1_part_order(${q(second)});select public.set_p1_part_order_status_with_cost(${q(second)},'ordered',177);commit;`);return second;
}
for(const [width,height] of [[1440,1000],[390,700],[320,568],[768,900],[1024,768],[1280,800],[844,390]]){
 test(`nonbillable P1 part -> validate/cancel -> save -> reload/resave -> restore (${width}x${height})`,async({page},info)=>{
  const f=invoicePartPriceFixture(),second=secondPart(f);
  const parent=sql(`select jsonb_build_object('status',status,'contractor',contractor_id,'cycle',workflow_cycle) from public.work_orders where id=${q(f.work)}`);
  await page.setViewportSize({width,height});let d=await create(page,f);
  await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('221.25');
  await activate(page,d.getByRole('button',{name:'Do not bill this part ($0)',exact:true}).nth(1));
  await expect(d.getByLabel('Amount represents',{exact:true})).toHaveValue('billing_rate');
  await expect(d.getByLabel('Final unit billing price',{exact:true})).toHaveValue('0');
  await expect(d.getByRole('button',{name:'Save as Draft',exact:true})).toBeDisabled();
  await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await expect(d.getByRole('alert')).toBeVisible();
  await d.getByLabel('Reason / contractor note reference',{exact:true}).fill('short');
  await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await expect(d.getByRole('alert')).toContainText('at least 10');
  await capture(page,info,'reason-required');await d.getByRole('button',{name:'Cancel price edit',exact:true}).click();
  await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('221.25');expect(invoicePartPriceSnapshot(f).invoices).toHaveLength(0);
  await activate(page,d.getByRole('button',{name:'Do not bill this part ($0)',exact:true}).nth(1));
  await d.getByLabel('Reason / contractor note reference',{exact:true}).fill(reason);
  await d.getByLabel('Final unit billing price',{exact:true}).fill('');
  await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await expect(d.getByRole('alert')).toBeVisible();
  await d.getByLabel('Final unit billing price',{exact:true}).fill('0');await d.getByRole('button',{name:'Apply price correction',exact:true}).click();
  await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('0');await expect(d.getByRole('status').filter({hasText:'Do not bill · $0'})).toBeVisible();
  await expect(d.getByRole('button',{name:'P1-purchased line 2 is required',exact:true})).toBeDisabled();
  await d.getByRole('status').filter({hasText:'Do not bill · $0'}).scrollIntoViewIfNeeded();await capture(page,info,'zero-applied');
  await d.getByLabel('Invoice #',{exact:true}).fill(f.number);await d.getByLabel('Manual sales tax amount',{exact:true}).fill('0');
  await d.getByRole('button',{name:'Save as Draft',exact:true}).click();await expect(d).toBeHidden();
  let saved=invoicePartPriceSnapshot(f),line=saved.invoices[0].lines.find(l=>l.source_work_order_part_id===second);
  expect(saved.invoices[0].total).toBe(1.26);expect(saved.invoices[0].lines).toHaveLength(2);expect(saved.purchaseCost).toBe(1.01);
  expect(line.rate).toBe(0);expect(line.source_unit_cost).toBe(177);expect(line.price_correction).toEqual({basis:'billing_rate',amount:0,reason});expect(saved.audit).toHaveLength(1);
  expect(Number(sql(`select unit_cost from public.p1_part_costs where part_id=${q(second)}`))).toBe(177);
  expect(sql(`select jsonb_build_object('status',status,'contractor',contractor_id,'cycle',workflow_cycle) from public.work_orders where id=${q(f.work)}`)).toBe(parent);
  d=await reloadEdit(page,f);await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('0');
  await expect(d.getByText('Correction reason: '+reason,{exact:true})).toBeVisible();
  await d.getByRole('status').filter({hasText:'Do not bill · $0'}).scrollIntoViewIfNeeded();await capture(page,info,'zero-reloaded');
  // No synthetic TX address rate is configured. Explicitly reconfirm the
  // manual-tax input for each save, as in the existing positive-price tests.
  await d.getByLabel('Manual sales tax amount',{exact:true}).fill('0');
  await d.getByRole('button',{name:'Save Draft',exact:true}).click();await expect(d).toBeHidden();expect(invoicePartPriceSnapshot(f).audit).toHaveLength(1);
  await page.getByRole('button',{name:'Edit invoice',exact:true}).click();d=page.getByRole('dialog',{name:`Edit invoice #${f.number}`,exact:true});
  await d.getByRole('button',{name:'Edit part price',exact:true}).nth(1).click();
  await d.getByRole('button',{name:'Restore recorded cost + 25%',exact:true}).click();await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('221.25');
  await d.getByLabel('Manual sales tax amount',{exact:true}).fill('0');
  await d.getByRole('button',{name:'Save Draft',exact:true}).click();await expect(d).toBeHidden();
  saved=invoicePartPriceSnapshot(f);expect(saved.invoices[0].total).toBe(222.51);expect(saved.audit).toHaveLength(2);
  line=saved.invoices[0].lines.find(l=>l.source_work_order_part_id===second);expect(line.price_correction).toBeNull();expect(line.source_unit_cost).toBe(177);
  expect(Number(sql(`select previous_rate from public.invoice_part_price_audit where source_work_order_part_id=${q(second)} and correction is null`))).toBe(0);
  await expect(page.getByRole('button',{name:'Reload invoice',exact:true})).toBeEnabled();
 });
}
test('nonbillable contractor part -> pull source again -> save/reload without changing paid source',async({page},info)=>{
 const f=invoicePartPriceFixture(),source=addContractorPriceSource(f,{paid:true});
 const before=sql(`select jsonb_build_object('header',(select to_jsonb(i) from public.invoices i where id=${q(source.id)}),
  'line',(select to_jsonb(l) from public.invoice_lines l where id=${q(source.lineId)}))`);
 let d=await create(page,f);await d.getByRole('checkbox',{name:new RegExp(source.number)}).check();
 await d.getByRole('button',{name:'Pull lines + calculate',exact:true}).click();await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('125');
 await applyZero(page,d,1);await d.getByRole('button',{name:'Pull lines + calculate',exact:true}).click();await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('0');
 await capture(page,info,'contractor-zero-repulled');await d.getByLabel('Invoice #',{exact:true}).fill(f.number);await d.getByLabel('Manual sales tax amount',{exact:true}).fill('0');
 await d.getByRole('button',{name:'Save as Draft',exact:true}).click();await expect(d).toBeHidden();
 const saved=invoicePartPriceSnapshot(f),line=saved.invoices[0].lines.find(l=>l.source_invoice_line_id===source.lineId);
 expect(line.rate).toBe(0);expect(line.source_unit_cost).toBe(100);expect(saved.invoices[0].total).toBe(1.26);
 expect(sql(`select jsonb_build_object('header',(select to_jsonb(i) from public.invoices i where id=${q(source.id)}),
  'line',(select to_jsonb(l) from public.invoice_lines l where id=${q(source.lineId)}))`)).toBe(before);
 d=await reloadEdit(page,f);await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('0');await expect(d.getByText('Correction reason: '+reason,{exact:true})).toBeVisible();
});
test('one nonbillable sourced part -> zero-total draft persists',async({page},info)=>{
 const f=invoicePartPriceFixture();const d=await create(page,f);await applyZero(page,d);
 await d.getByLabel('Invoice #',{exact:true}).fill(f.number);await d.getByLabel('Manual sales tax amount',{exact:true}).fill('0');
 await d.getByRole('button',{name:'Save as Draft',exact:true}).click();await expect(d).toBeHidden();
 expect(invoicePartPriceSnapshot(f).invoices[0].total).toBe(0);await capture(page,info,'zero-total-draft');
 const reopened=await reloadEdit(page,f);await expect(reopened.getByLabel('Line 1 rate',{exact:true})).toHaveValue('0');
});
test('positive correction -> fresh nonbilling reason -> cancel/reapply -> zero submitted invoice',async({page},info)=>{
 const f=invoicePartPriceFixture();let d=await create(page,f);
 await d.getByRole('button',{name:'Edit part price',exact:true}).click();await d.getByLabel('Amount represents',{exact:true}).selectOption('billing_rate');
 await d.getByLabel('Final unit billing price',{exact:true}).fill('20');await d.getByLabel('Reason / contractor note reference',{exact:true}).fill('Synthetic receipt supports a positive price.');
 await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await expect(d.getByLabel('Line 1 rate',{exact:true})).toHaveValue('20');
 await activate(page,d.getByRole('button',{name:'Do not bill this part ($0)',exact:true}));
 await expect(d.getByLabel('Reason / contractor note reference',{exact:true})).toHaveValue('');
 await page.keyboard.press('Escape');await expect(d).toBeVisible();
 await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await expect(d.getByRole('alert')).toContainText('at least 10');
 await capture(page,info,'fresh-nonbilling-reason-required');await d.getByRole('button',{name:'Cancel price edit',exact:true}).click();
 await expect(d.getByLabel('Line 1 rate',{exact:true})).toHaveValue('20');await applyZero(page,d);
 await d.getByLabel('Invoice #',{exact:true}).fill(f.number);await d.getByLabel('Manual sales tax amount',{exact:true}).fill('0');
 await d.getByRole('button',{name:'Submit Invoice',exact:true}).click();await expect(d).toBeHidden();
 const saved=invoicePartPriceSnapshot(f);expect(saved.invoices[0].state).toBe('submitted');expect(saved.invoices[0].total).toBe(0);
 expect(saved.audit).toHaveLength(1);expect(saved.audit[0].correction).toEqual({basis:'billing_rate',amount:0,reason});
 d=await reloadEdit(page,f);await expect(d.getByLabel('Line 1 rate',{exact:true})).toHaveValue('0');await capture(page,info,'submitted-zero-reopened');
});
test('zero draft double click -> saving disabled -> one invoice and one audit',async({page},info)=>{
 const f=invoicePartPriceFixture();const d=await create(page,f);await applyZero(page,d);
 await d.getByLabel('Invoice #',{exact:true}).fill(f.number);await d.getByLabel('Manual sales tax amount',{exact:true}).fill('0');
 let requests=0,release;const pending=new Promise(resolve=>{release=resolve;});
 const endpoint=/\/api\/billing-invoices(?:\?|$)/;
 const hold=async route=>{if(route.request().method()==='POST'){requests++;await pending;}await route.continue();};
 await page.route(endpoint,hold);
 try{
  await d.getByRole('button',{name:'Save as Draft',exact:true}).dblclick();
  await expect.poll(()=>requests).toBe(1);await expect(d.getByRole('button',{name:'Saving...',exact:true})).toBeDisabled();
  await capture(page,info,'zero-save-in-flight');
 }finally{release();}
 await expect(d).toBeHidden();await page.unroute(endpoint,hold);
 const saved=invoicePartPriceSnapshot(f);expect(saved.invoices).toHaveLength(1);expect(saved.invoices[0].total).toBe(0);expect(saved.audit).toHaveLength(1);
 expect(sql(`select count(*) from public.invoice_financial_operations where work_order_id=${q(f.work)}`)).toBe('1');
 await expect(page.getByRole('button',{name:'Reload invoice',exact:true})).toBeEnabled();
});
