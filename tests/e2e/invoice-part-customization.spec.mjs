import {accounts,expect,login,openSidebarPage,test} from './fixtures.mjs';
import {invoicePartPriceFixture,addContractorPriceSource} from '../../scripts/e2e/invoice-part-price-fixtures.mjs';
import {linkedBillingSql as sql} from '../../scripts/e2e/linked-billing-test-support.mjs';
const q=v=>`'${String(v).replaceAll("'","''")}'`;
test.beforeEach(async({context})=>{await context.route('**/*',route=>['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));});
async function click(page,button){if(await page.evaluate(()=>navigator.maxTouchPoints>0))await button.tap();else await button.click();}
async function create(page,f){
 await login(page,accounts.backoffice);await openSidebarPage(page,'7-Eleven billing');await click(page,page.getByRole('button',{name:'+ Create Invoice',exact:true}));
 const d=page.getByRole('dialog',{name:'Create P1 to 7-Eleven invoice',exact:true});
 await d.getByLabel('Search work order',{exact:true}).fill(f.work);
 await page.getByRole('listbox',{name:'Matching work orders'}).getByRole('option',{name:new RegExp('^'+f.work+' ')}).click();
 return d;
}
async function reopen(page,f){
 await expect(page.getByRole('button',{name:'Reload invoice',exact:true})).toBeEnabled();await page.reload();
 await openSidebarPage(page,'7-Eleven billing');await page.getByRole('searchbox',{name:'Search billing invoices and work orders',exact:true}).fill(f.number);
 await page.getByText('#'+f.number,{exact:false}).filter({visible:true}).first().click();
 await expect(page.getByRole('button',{name:'Reload invoice',exact:true})).toBeEnabled();await click(page,page.getByRole('button',{name:'Edit invoice',exact:true}));
 return page.getByRole('dialog',{name:`Edit invoice #${f.number}`,exact:true});
}
async function save(d,{first=false,submitted=false}={}){
 await d.getByLabel('Manual sales tax amount',{exact:true}).fill('0');
 await d.getByRole('button',{name:submitted?(first?'Submit Invoice':'Update Invoice'):first?'Save as Draft':'Save Draft',exact:true}).click();await expect(d).toBeHidden();
}
function snapshot(f){return JSON.parse(sql(`select jsonb_build_object(
 'source',(select to_jsonb(p) from public.wo_parts p where id=${q(f.part)}),
 'cost',(select to_jsonb(c) from public.p1_part_costs c where part_id=${q(f.part)}),
 'invoices',(select coalesce(jsonb_agg(to_jsonb(i)||jsonb_build_object('lines',(select jsonb_agg(to_jsonb(l) order by position) from public.invoice_lines l where invoice_id=i.id))),'[]'::jsonb)
 from public.invoices i where work_order_id=${q(f.work)} and invoice_type='staff'),
 'audit',(select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at),'[]'::jsonb) from public.invoice_part_price_audit a join public.invoices i on i.id=a.invoice_id where i.work_order_id=${q(f.work)}))`));}
async function shot(page,info,name){
 if(name!=='wording-unsaved-guard')await page.getByLabel(name.startsWith('contractor-')?'Line 2 description':'Line 1 description',{exact:true}).scrollIntoViewIfNeeded();
 await page.screenshot({path:info.outputPath(name+'.png'),animations:'disabled'});
}
for(const width of [1440,1280,1024,768,390,320])test(`Mandy P1 wording -> empty validation -> optional positive correction -> save/reload/resave/reword (${width}px)`,async({page},info)=>{
 await page.setViewportSize({width,height:width<=390?700:900});const f=invoicePartPriceFixture(),before=snapshot(f);
 let d=await create(page,f);const description=d.getByLabel('Line 1 description',{exact:true});await expect(description).toBeEditable();
 await description.fill('');await d.getByLabel('Invoice #',{exact:true}).fill(f.number);
 await d.getByRole('button',{name:'Save as Draft',exact:true}).click();await expect(d.getByRole('alert').filter({hasText:/^Line 1: Description is required$/})).toBeVisible();
 expect(snapshot(f).invoices).toHaveLength(0);await expect(description).toHaveValue('');await shot(page,info,'description-required');
 const wording='Customer compressor kit — revised model / A&B #2';await description.fill(wording);
 await click(page,d.getByRole('button',{name:'Edit part price',exact:true}));await d.getByLabel('Corrected purchase unit cost',{exact:true}).fill('100');
 await expect(d.getByLabel('Note (optional)',{exact:true})).toHaveValue('');await d.getByRole('button',{name:'Apply price correction',exact:true}).click();
 await expect(d.getByLabel('Line 1 rate',{exact:true})).toHaveValue('125');await expect(description).toHaveValue(wording);await shot(page,info,'wording-and-price-no-note');
 await save(d,{first:true});let after=snapshot(f);expect(after.source).toEqual(before.source);expect(after.cost).toEqual(before.cost);
 expect(after.invoices[0].lines[0].description).toBe(wording);expect(after.audit).toHaveLength(1);
 expect(after.audit[0]).toMatchObject({actor_id:f.actor,new_description:wording,reason:'Staff updated invoice part price'});
 expect(after.audit[0].previous_description).toContain('SYNTHETIC-PRICE-PART');expect(after.audit[0].correction.reason).toBe('');expect(after.audit[0].created_at).toBeTruthy();
 d=await reopen(page,f);await expect(d.getByLabel('Line 1 description',{exact:true})).toHaveValue(wording);await expect(d.getByLabel('Line 1 rate',{exact:true})).toHaveValue('125');await shot(page,info,'custom-wording-reloaded');
 await save(d);expect(snapshot(f).audit).toHaveLength(1);
 await page.getByRole('button',{name:'Edit invoice',exact:true}).click();d=page.getByRole('dialog',{name:`Edit invoice #${f.number}`,exact:true});
 const next='Compressor kit, part number omitted';await d.getByLabel('Line 1 description',{exact:true}).fill(next);await save(d);
 after=snapshot(f);expect(after.audit).toHaveLength(2);expect(after.audit[1]).toMatchObject({previous_description:wording,new_description:next,reason:'Staff updated invoice part wording'});
 expect(after.source).toEqual(before.source);expect(after.cost).toEqual(before.cost);
 d=await reopen(page,f);await expect(d.getByLabel('Line 1 description',{exact:true})).toHaveValue(next);
});
test('Mandy $0 without reason -> submitted -> reload -> restore keeps customized wording (390px)',async({page},info)=>{
 await page.setViewportSize({width:390,height:700});const f=invoicePartPriceFixture(),before=snapshot(f);let d=await create(page,f);
 const wording='Warranty replacement compressor';await d.getByLabel('Line 1 description',{exact:true}).fill(wording);
 await click(page,d.getByRole('button',{name:'Do not bill this part ($0)',exact:true}));await expect(d.getByLabel('Note (optional)',{exact:true})).toHaveValue('');
 await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await expect(d.getByLabel('Line 1 rate',{exact:true})).toHaveValue('0');
 await shot(page,info,'zero-without-reason');await d.getByLabel('Invoice #',{exact:true}).fill(f.number);await save(d,{first:true,submitted:true});
 let after=snapshot(f);expect(after.invoices[0].state).toBe('submitted');expect(after.invoices[0].total).toBe(0);expect(after.audit).toHaveLength(1);expect(after.audit[0].correction.reason).toBe('');
 d=await reopen(page,f);await expect(d.getByLabel('Line 1 description',{exact:true})).toHaveValue(wording);await expect(d.getByLabel('Line 1 rate',{exact:true})).toHaveValue('0');
 await d.getByRole('button',{name:'Edit part price',exact:true}).click();await d.getByRole('button',{name:'Restore recorded cost + 25%',exact:true}).click();
 await save(d,{submitted:true});after=snapshot(f);expect(after.invoices[0].state).toBe('submitted');expect(after.invoices[0].lines[0].description).toBe(wording);expect(after.invoices[0].lines[0].rate).toBe(1.26);
 expect(after.audit).toHaveLength(2);expect(after.source).toEqual(before.source);expect(after.cost).toEqual(before.cost);
});
test('Mandy contractor wording/part number -> short optional note -> pull again -> zero save/reload preserves paid source',async({page},info)=>{
 const f=invoicePartPriceFixture(),source=addContractorPriceSource(f,{paid:true});
 const original=sql(`select jsonb_build_object('header',(select to_jsonb(i) from public.invoices i where id=${q(source.id)}),'line',(select to_jsonb(l) from public.invoice_lines l where id=${q(source.lineId)}))`);
 let d=await create(page,f);await d.getByRole('checkbox',{name:new RegExp(source.number)}).check();await d.getByRole('button',{name:'Pull lines + calculate',exact:true}).click();
 await expect(d.getByRole('button',{name:'Pull lines + calculate',exact:true})).toBeEnabled();
 const wording='Customer-supplied motor, old part number removed';await d.getByLabel('Line 2 description',{exact:true}).fill(wording);
 await d.getByRole('button',{name:'Do not bill this part ($0)',exact:true}).nth(1).click();await d.getByLabel('Note (optional)',{exact:true}).fill('ok');
 await d.getByRole('button',{name:'Apply price correction',exact:true}).click();await d.getByRole('button',{name:'Pull lines + calculate',exact:true}).click();
 await expect(d.getByRole('button',{name:'Pull lines + calculate',exact:true})).toBeEnabled();
 await expect(d.getByLabel('Line 2 description',{exact:true})).toHaveValue(wording);await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('0');await shot(page,info,'contractor-wording-repulled');
 await d.getByLabel('Invoice #',{exact:true}).fill(f.number);await save(d,{first:true});
 let after=snapshot(f);expect(after.audit).toHaveLength(1);expect(after.audit[0]).toMatchObject({previous_description:'Synthetic contractor-supplied motor',new_description:wording,reason:'ok'});
 expect(sql(`select jsonb_build_object('header',(select to_jsonb(i) from public.invoices i where id=${q(source.id)}),'line',(select to_jsonb(l) from public.invoice_lines l where id=${q(source.lineId)}))`)).toBe(original);
 d=await reopen(page,f);await expect(d.getByLabel('Line 2 description',{exact:true})).toHaveValue(wording);await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('0');
 await d.getByRole('button',{name:'Edit part price',exact:true}).nth(1).click();await d.getByRole('button',{name:'Restore recorded cost + 25%',exact:true}).click();
 await d.getByRole('button',{name:'Pull lines + calculate',exact:true}).click();await expect(d.getByRole('button',{name:'Pull lines + calculate',exact:true})).toBeEnabled();
 await expect(d.getByLabel('Line 2 description',{exact:true})).toHaveValue(wording);await expect(d.getByLabel('Line 2 rate',{exact:true})).toHaveValue('125');
 await shot(page,info,'contractor-price-restored-repulled');
 await save(d);after=snapshot(f);expect(after.audit).toHaveLength(2);expect(after.audit[1].correction).toBeNull();
 expect(after.invoices[0].lines[1].description).toBe(wording);expect(after.invoices[0].lines[1].rate).toBe(125);
 expect(sql(`select jsonb_build_object('header',(select to_jsonb(i) from public.invoices i where id=${q(source.id)}),'line',(select to_jsonb(l) from public.invoice_lines l where id=${q(source.lineId)}))`)).toBe(original);
});
test('Mandy unsaved wording -> Escape -> keep -> Close/discard -> reopen original invoice text',async({page},info)=>{
 const f=invoicePartPriceFixture();let d=await create(page,f);await d.getByLabel('Invoice #',{exact:true}).fill(f.number);await save(d,{first:true});
 d=await reopen(page,f);const original=await d.getByLabel('Line 1 description',{exact:true}).inputValue();await d.getByLabel('Line 1 description',{exact:true}).fill('Unsaved customer wording');
 await page.keyboard.press('Escape');let guard=page.getByRole('dialog',{name:'Unsaved changes',exact:true});await expect(guard).toBeVisible();await shot(page,info,'wording-unsaved-guard');
 await guard.getByRole('button',{name:'Keep editing',exact:true}).click();await expect(d.getByLabel('Line 1 description',{exact:true})).toHaveValue('Unsaved customer wording');
 await d.getByRole('button',{name:'Close',exact:true}).click();guard=page.getByRole('dialog',{name:'Unsaved changes',exact:true});await guard.getByRole('button',{name:/Discard/}).click();await expect(d).toBeHidden();
 d=await reopen(page,f);await expect(d.getByLabel('Line 1 description',{exact:true})).toHaveValue(original);expect(snapshot(f).audit).toHaveLength(0);
});
