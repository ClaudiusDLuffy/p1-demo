import {accounts,expect,login,openSidebarPage,openWorkOrder,test} from './fixtures.mjs';
import {reportedInvoiceFixture,reportedInvoiceSnapshot} from '../../scripts/e2e/reported-invoice-fixtures.mjs';

for(const width of [1440,390])test(`reference-only capital from full detail > History > reopen/reload shows unknown date at ${width}px`,async({browser},info)=>{
  const context=await browser.newContext({viewport:{width,height:width===390?568:900},hasTouch:width===390,bypassCSP:true});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await context.route('**/*',route=>['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
  try{
    const f=reportedInvoiceFixture('capital_different_company'),reference=`SYNTHETIC-HISTORY-${f.work}`;
    await login(page,accounts.backoffice);
    await openSidebarPage(page,'Work orders');
    await openWorkOrder(page,f.work);
    await page.getByRole('button',{name:'Close out',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Close out capital',exact:true});
    await expect(dialog.getByLabel('Actual billing date (required)',{exact:true})).toHaveCount(0);
    await dialog.getByRole('checkbox',{name:/Mark this quote submitted now/}).check();
    await dialog.getByLabel('Existing billed invoice reference (required)',{exact:true}).fill(reference);
    await expect(dialog).toContainText('no billing date is assumed');
    await dialog.screenshot({path:info.outputPath('reference-only-full-detail.png')});
    await dialog.getByRole('button',{name:'Close and send to History',exact:true}).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading',{name:'History',exact:true})).toBeVisible();
    const closedCard=page.getByText(f.work,{exact:true}).filter({visible:true}).first();
    await expect(closedCard).toBeVisible();
    await page.screenshot({path:info.outputPath('closed-capital-history-list.png')});
    // History uses its own clickable cards, not the Work orders table helper.
    await closedCard.click();
    await expect(page.locator('.work-order-reference').filter({hasText:f.work}).first()).toBeVisible();
    const record=page.getByRole('region',{name:'External billing',exact:true});
    await expect(record).toContainText(reference);await expect(record).toContainText('Billing date not recorded');
    await expect(record.getByRole('button',{name:'Billed outside the portal',exact:true})).toHaveCount(0);
    await record.evaluate(el=>el.scrollIntoView({block:'center'}));
    await expect.poll(()=>record.evaluate(el=>{
      const rect=el.getBoundingClientRect(),nav=document.querySelector('.mobile-bottom-nav');
      const bottom=nav&&getComputedStyle(nav).display!=='none'?nav.getBoundingClientRect().top:innerHeight;
      return rect.top>=0&&rect.bottom<=bottom;
    })).toBe(true);
    await record.screenshot({path:info.outputPath('unknown-date-history.png')});
    await page.reload();
    // Reload restores the History collection; open the saved record again.
    await openSidebarPage(page,'History');
    await expect(closedCard).toBeVisible();await closedCard.click();
    await expect(record).toContainText(reference);await expect(record).toContainText('Billing date not recorded');
    expect(reportedInvoiceSnapshot(f).status).toBe('closed');expect(reportedInvoiceSnapshot(f).externalBillings).toBe(1);
    expect(errors).toEqual([]);
  }catch(cause){await page.screenshot({path:info.outputPath('actual-history-failure.png')});throw cause;}
  finally{await context.close();}
});
