// Approved local 0190 installer verification. No hosted database is accepted.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {linkedBillingSql as sql} from './linked-billing-test-support.mjs';

assert.equal(process.env.P1_E2E_PROJECT_ID,'p1-demo-recursive-20261125-fi5oom');
assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
assert.equal(sql("select to_regprocedure('public.is_nonbillable_sourced_part(text,numeric,text,text,jsonb)') is null"),'t',
  '0190 must not already be installed; do not silently rewrite an applied migration');
const source=readFileSync(new URL('../../supabase/migrations/0190_audited_nonbillable_sourced_parts.sql',import.meta.url),'utf8');
const body=source.replace(/^begin;\s*$/m,'').replace(/commit;\s*$/,'');
const names=['normalize_part_price_correction','normalize_staff_invoice_payload','save_staff_billing_invoice',
 'save_staff_billing_invoice_v4','save_staff_billing_invoice_v2','protect_invoice_line_billing_metadata'];
const quoted=names.map(n=>`'${n}'`).join(',');
const inventory=`select jsonb_agg(jsonb_build_object('name',proname,'definition',replace(pg_get_functiondef(oid),E'\\r\\n',E'\\n'),
 'owner',proowner,'acl',proacl,'config',proconfig,'securityDefiner',prosecdef,'volatility',provolatile,'language',prolang)
 order by proname) from pg_proc where pronamespace='public'::regnamespace and proname in (${quoted})`;
const data=`select jsonb_build_object('invoices',(select md5(coalesce(string_agg(to_jsonb(i)::text,'' order by id),'')) from public.invoices i),
 'lines',(select md5(coalesce(string_agg(to_jsonb(l)::text,'' order by id),'')) from public.invoice_lines l),
 'costs',(select md5(coalesce(string_agg(to_jsonb(c)::text,'' order by part_id),'')) from public.p1_part_costs c),
 'audit',(select md5(coalesce(string_agg(to_jsonb(a)::text,'' order by id),'')) from public.invoice_part_price_audit a))`;
const before=JSON.parse(sql(inventory)),beforeData=sql(data),checks=[];
const pass=label=>{checks.push({label,status:'Pass'});console.log('PASS '+label);};
const expected=JSON.parse(sql('begin;'+body+inventory+';rollback;'));
for(const [i,row] of expected.entries()){
 const {definition:oldDefinition,...oldMeta}=before[i],{definition,...meta}=row;
 assert.deepEqual(meta,oldMeta);
 if(['save_staff_billing_invoice_v4','save_staff_billing_invoice_v2','protect_invoice_line_billing_metadata'].includes(row.name))assert.equal(definition,oldDefinition);
 else assert.notEqual(definition,oldDefinition);
}
pass('only three validators change; authoritative writer, trigger, owners, ACLs and security settings preserved');
for(const functionCRLF of [false,true])for(const migrationCRLF of [false,true]){
 const convert=functionCRLF?`do $convert$ declare f record;definition text;begin
  for f in select oid,prosrc from pg_proc where pronamespace='public'::regnamespace and proname in (${quoted}) loop
   definition:=pg_get_functiondef(f.oid);execute replace(definition,f.prosrc,replace(replace(f.prosrc,E'\\r\\n',E'\\n'),E'\\n',E'\\r\\n'));
  end loop;end $convert$;`:'';
 const result=JSON.parse(sql('begin;'+convert+(migrationCRLF?body.replaceAll('\n','\r\n'):body)+inventory+';rollback;'));
 assert.deepEqual(result,expected);pass(`complete installer: ${functionCRLF?'CRLF':'LF'} functions / ${migrationCRLF?'CRLF':'LF'} migration`);
}
const helper=source.match(/create function pg_temp\.patch_nonbillable_part_function[\s\S]*?\n\$\$;/)?.[0];assert.ok(helper);
for(const [label,comments] of [['missing','-- absent'],['duplicate','-- anchor\n-- anchor']]){
 assert.throws(()=>sql(`begin;${helper}create function pg_temp.zero_patch_fixture() returns integer language plpgsql as $f$
 begin ${comments}\nreturn 1;end;$f$;
 select pg_temp.patch_nonbillable_part_function('pg_temp.zero_patch_fixture()','-- anchor','-- replacement');rollback;`),
  error=>/Unexpected function shape/.test(String(error.stderr)));
 pass(label+' patch anchor fails closed');
}
const unknownShape=`do $unknown$ declare d text;begin d:=pg_get_functiondef('public.normalize_part_price_correction(jsonb)'::regprocedure);
 execute replace(d,'or v_amount<=0 or v_amount>99999999.99','or v_amount <=0 or v_amount>99999999.99');end $unknown$;`;
assert.throws(()=>sql('begin;'+unknownShape+body+'rollback;'),error=>/Unexpected function shape/.test(String(error.stderr)));
assert.deepEqual(JSON.parse(sql(inventory)),before);assert.equal(sql(data),beforeData);
pass('unrecognized installed validator aborts full migration; all probes rolled back and financial rows unchanged');
let applied=false;
if(process.argv.includes('--apply')){
 sql(source);applied=true;assert.deepEqual(JSON.parse(sql(inventory)),expected);assert.equal(sql(data),beforeData);
 assert.equal(sql(`select not has_function_privilege('authenticated','public.is_nonbillable_sourced_part(text,numeric,text,text,jsonb)','execute')
  and not has_function_privilege('anon','public.is_nonbillable_sourced_part(text,numeric,text,text,jsonb)','execute')
  and not has_function_privilege('service_role','public.is_nonbillable_sourced_part(text,numeric,text,text,jsonb)','execute')`),'t');
 pass('approved 0190 applied only to disposable local project; no financial rows changed and helper remains private');
}
const result={project:process.env.P1_E2E_PROJECT_ID,syntheticOnly:true,migration:'0190',applied,checks};
if(process.env.P1_NONBILLABLE_EVIDENCE_DIR){assert.ok(process.env.P1_NONBILLABLE_EVIDENCE_DIR.startsWith('/Users/nxs/p1-stabilization-recovery/recursive-audit-'));
 writeFileSync(process.env.P1_NONBILLABLE_EVIDENCE_DIR+'/migration.json',JSON.stringify(result,null,2));}
console.log(JSON.stringify(result));
