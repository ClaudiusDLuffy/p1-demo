import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {linkedBillingSql as sql} from './linked-billing-test-support.mjs';
assert.equal(process.env.P1_E2E_PROJECT_ID,'p1-demo-recursive-20261125-fi5oom');
assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
assert.equal(sql("select count(*) from information_schema.columns where table_schema='public' and table_name='invoice_part_price_audit' and column_name='new_description'"),'0','0191 already installed; do not rewrite');
const source=readFileSync(new URL('../../supabase/migrations/0191_invoice_part_wording_and_optional_notes.sql',import.meta.url),'utf8');
const body=source.replace(/^begin;\s*$/m,'').replace(/commit;\s*$/,'');
const names="'normalize_part_price_correction','normalize_staff_invoice_payload','save_staff_billing_invoice_v4','save_staff_billing_invoice_v2','protect_invoice_line_billing_metadata','is_nonbillable_sourced_part'";
const inventory=`select jsonb_agg(jsonb_build_object('name',proname,'definition',replace(pg_get_functiondef(oid),E'\\r\\n',E'\\n'),
 'owner',proowner,'acl',proacl,'config',proconfig,'securityDefiner',prosecdef,'volatility',provolatile,'language',prolang)
 order by proname) from pg_proc where pronamespace='public'::regnamespace and proname in (${names})`;
const data=`select jsonb_build_object('invoices',(select md5(coalesce(string_agg(to_jsonb(i)::text,'' order by id),'')) from public.invoices i),
 'lines',(select md5(coalesce(string_agg(to_jsonb(l)::text,'' order by id),'')) from public.invoice_lines l),
 'costs',(select md5(coalesce(string_agg(to_jsonb(c)::text,'' order by part_id),'')) from public.p1_part_costs c),
 'parts',(select md5(coalesce(string_agg(to_jsonb(p)::text,'' order by id),'')) from public.wo_parts p),
 'audit',(select md5(coalesce(string_agg((to_jsonb(a)-'previous_description'-'new_description')::text,'' order by id),'')) from public.invoice_part_price_audit a))`;
const before=JSON.parse(sql(inventory)),beforeData=sql(data),checks=[];
const pass=label=>{checks.push({label,status:'Pass'});console.log('PASS '+label);};
const expected=JSON.parse(sql('begin;'+body+inventory+';rollback;'));
for(const [i,row] of expected.entries()){
 const {definition:oldDefinition,...oldMeta}=before[i],{definition,...meta}=row;
 assert.deepEqual(meta,oldMeta);
 if(['save_staff_billing_invoice_v2','protect_invoice_line_billing_metadata','is_nonbillable_sourced_part'].includes(row.name))assert.equal(definition,oldDefinition);
 else assert.notEqual(definition,oldDefinition);
}
pass('only optional-note normalizers and guarded audit writer change; source trigger, ACLs, ownership and security preserved');
for(const functionCRLF of [false,true])for(const migrationCRLF of [false,true]){
 const convert=functionCRLF?`do $convert$ declare f record;d text;begin
 for f in select oid,prosrc from pg_proc where pronamespace='public'::regnamespace and proname in (${names}) loop
 d:=pg_get_functiondef(f.oid);execute replace(d,f.prosrc,replace(replace(f.prosrc,E'\\r\\n',E'\\n'),E'\\n',E'\\r\\n'));end loop;end $convert$;`:'';
 const result=JSON.parse(sql('begin;'+convert+(migrationCRLF?body.replaceAll('\n','\r\n'):body)+inventory+';rollback;'));
 assert.deepEqual(result,expected);pass(`installer ${functionCRLF?'CRLF':'LF'} functions / ${migrationCRLF?'CRLF':'LF'} migration`);
}
const helper=source.match(/create function pg_temp\.patch_invoice_part_customization[\s\S]*?\n\$\$;/)?.[0];assert.ok(helper);
for(const [label,comments] of [['missing','-- absent'],['duplicate','-- anchor\n-- anchor']]){
 assert.throws(()=>sql(`begin;${helper}create function pg_temp.wording_patch_fixture() returns integer language plpgsql as $f$
 begin ${comments}\nreturn 1;end;$f$; select pg_temp.patch_invoice_part_customization('pg_temp.wording_patch_fixture()','-- anchor','-- replacement');rollback;`),
 error=>/Unexpected function shape/.test(String(error.stderr)));pass(label+' anchor fails closed');
}
assert.deepEqual(JSON.parse(sql(inventory)),before);assert.equal(sql(data),beforeData);pass('all probes rolled back; original financial, purchasing and audit records unchanged');
let applied=false;
if(process.argv.includes('--apply')){
 sql(source);applied=true;assert.deepEqual(JSON.parse(sql(inventory)),expected);assert.equal(sql(data),beforeData);
 assert.equal(sql(`select not has_table_privilege('authenticated','public.invoice_part_price_audit','insert')
 and not has_table_privilege('authenticated','public.invoice_part_price_audit','update')
 and not has_function_privilege('authenticated','public.save_staff_billing_invoice_v4(uuid,text,integer,integer,uuid,bigint,uuid,jsonb)','execute')`),'t');
 pass('0191 applied only to documented disposable synthetic local database; no historical records rewritten or client write capabilities added');
}
const result={project:process.env.P1_E2E_PROJECT_ID,migration:'0191',applied,checks};
if(process.env.P1_PART_CUSTOMIZATION_DIR){assert.ok(process.env.P1_PART_CUSTOMIZATION_DIR.startsWith('/Users/nxs/p1-stabilization-recovery/recursive-audit-'));
 writeFileSync(process.env.P1_PART_CUSTOMIZATION_DIR+'/migration.json',JSON.stringify(result,null,2));}
console.log(JSON.stringify(result));
