import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {reportedBillingReplica,reportedBillingSave,reportedBillingSnapshot,reportedQuoteLines,runReportedBillingCommand} from './reported-billing-reproduction-fixtures.mjs';
const checks=[];
function preserve(before,after){for(const k of ['original','originalLines','paidBill','paidBillLines'])assert.deepEqual(after[k],before[k],`${k} changed`);}
const f=reportedBillingReplica(),before=reportedBillingSnapshot(f);
assert.equal(before.parent.status,'pending_capital_completion');assert.equal(before.revision.invoice_version,11);assert.equal(before.revision.subtotal,5216);
const changed=reportedQuoteLines.map((l,i)=>i===3?{...l,rate:550}:l);
try{
 const save=reportedBillingSave(f,{lines:changed}),r=runReportedBillingCommand(save);assert.equal(r.total,9218.57);assert.equal(r.subtotal,8516);assert.equal(r.salesTax,702.57);
 preserve(before,reportedBillingSnapshot(f));checks.push({path:'fresh draft revision save / exact screenshot totals',status:'Pass'});
 assert.equal(runReportedBillingCommand(save).reason,'already_applied');checks.push({path:'unchanged operation replay',status:'Pass'});
 const replayBefore=reportedBillingSnapshot(f);
 try{runReportedBillingCommand(save.replace('Synthetic reported line 1','Synthetic changed operation payload'));assert.fail('Changed replay accepted');}
 catch(e){assert.match(String(e.stderr),/operation|payload|different/i);}
 assert.deepEqual(reportedBillingSnapshot(f),replayBefore);checks.push({path:'same operation with changed payload rejected atomically',status:'Pass'});
 const snapshot=reportedBillingSnapshot(f);let rejected;
 try{runReportedBillingCommand(reportedBillingSave(f,{lines:changed,version:11}));}catch(e){rejected=String(e.stderr);}
 assert.ok(rejected?.includes('Invoice changed'));assert.deepEqual(reportedBillingSnapshot(f),snapshot);checks.push({path:'stale revision version rejected without mutation',status:'Pass'});
 const result=runReportedBillingCommand(reportedBillingSave(f,{state:'submitted',lines:changed}));assert.equal(result.state,'submitted');preserve(before,reportedBillingSnapshot(f));
 checks.push({path:'fresh explicit retry -> submit revision',status:'Pass'});
 try{runReportedBillingCommand(reportedBillingSave(f,{invoice:f.original,lines:changed}));assert.fail('Approved quote changed');}catch(e){assert.match(String(e.stderr),/locked/);}
 checks.push({path:'approved original remains locked',status:'Pass'});
 for(const [path,call,pattern] of [
  ['contractor cannot act as staff',reportedBillingSave(f).replace(f.actor,f.contractor),/staff|permission|access/i],
  ['manual non-warranty part cannot be zero',reportedBillingSave(f,{lines:reportedQuoteLines.map((l,i)=>i===4?{...l,rate:0}:l)}),/rate|line|positive|invalid/i],
  ['workflow snapshot mismatch rejected',reportedBillingSave(f).replace(`,0,\n`,`,99,\n`),/changed|cycle|workflow/i],
 ]){
  const snapshot=reportedBillingSnapshot(f);try{runReportedBillingCommand(call);assert.fail(path+' accepted');}catch(e){assert.match(String(e.stderr),pattern);}
  assert.deepEqual(reportedBillingSnapshot(f),snapshot);checks.push({path,status:'Pass'});
 }
}catch(e){checks.push({path:'native reproduction',status:'Fail',error:String(e.stderr||e.message).slice(0,1200)});}
const result={localOnly:true,syntheticIdentities:true,replica:{workOrderId:f.work,revisionNumber:f.number},checks};
if(process.env.P1_BILLING_REPRO_DIR)writeFileSync(process.env.P1_BILLING_REPRO_DIR+'native-baseline.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result));assert.ok(checks.every(c=>c.status==='Pass'));
