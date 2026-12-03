-- Customer-facing part wording is invoice-local. Optional notes do not remove
-- automatic attribution, source checks, financial locks or version guards.
begin;

alter table public.invoice_part_price_audit
  add column previous_description text,
  add column new_description text;

create function pg_temp.patch_invoice_part_customization(p_signature text,p_old text,p_new text)
returns void language plpgsql as $$
declare v_definition text; v_old_lf text; v_old_crlf text; v_new_lf text;
  v_lf_count integer; v_crlf_count integer:=0;
begin
  if to_regprocedure(p_signature) is null then raise exception 'Required function missing: %',p_signature; end if;
  if p_old is null or p_old='' or p_new is null then raise exception 'Invalid patch template'; end if;
  v_definition:=pg_get_functiondef(to_regprocedure(p_signature));
  v_old_lf:=replace(p_old,E'\r\n',E'\n'); v_old_crlf:=replace(v_old_lf,E'\n',E'\r\n');
  v_new_lf:=replace(p_new,E'\r\n',E'\n');
  v_lf_count:=(length(v_definition)-length(replace(v_definition,v_old_lf,'')))/length(v_old_lf);
  if v_old_crlf<>v_old_lf then
    v_crlf_count:=(length(v_definition)-length(replace(v_definition,v_old_crlf,'')))/length(v_old_crlf);
  end if;
  if v_lf_count+v_crlf_count<>1 then raise exception 'Unexpected function shape in %; review required',p_signature; end if;
  if v_crlf_count=1 then
    execute replace(v_definition,v_old_crlf,replace(v_new_lf,E'\n',E'\r\n'));
  else execute replace(v_definition,v_old_lf,v_new_lf); end if;
end;
$$;

do $patch$
declare
  v_normalizer text:='public.normalize_part_price_correction(jsonb)';
  v_save text:='public.save_staff_billing_invoice_v4(uuid,text,integer,integer,uuid,bigint,uuid,jsonb)';
begin
  perform pg_temp.patch_invoice_part_customization(v_normalizer,
    $old$if not (p_value ?& array['basis','amount','reason'])
    or (select count(*) from jsonb_object_keys(p_value))<>3$old$,
    $new$if not (p_value ?& array['basis','amount'])
    or exists(select 1 from jsonb_object_keys(p_value) key where key not in ('basis','amount','reason'))$new$);
  perform pg_temp.patch_invoice_part_customization(v_normalizer,
    $old$or jsonb_typeof(p_value->'reason') is distinct from 'string'$old$,
    $new$or (p_value ? 'reason' and jsonb_typeof(p_value->'reason') is distinct from 'string')$new$);
  perform pg_temp.patch_invoice_part_customization(v_normalizer,
    $old$v_reason:=btrim(p_value->>'reason');$old$,
    $new$v_reason:=btrim(coalesce(p_value->>'reason',''));$new$);
  perform pg_temp.patch_invoice_part_customization(v_normalizer,
    $old$length(v_reason) not between 10 and 1000$old$,
    $new$length(v_reason)>1000$new$);
  perform pg_temp.patch_invoice_part_customization(v_normalizer,
    $old$Enter a positive purchase cost or a nonnegative final billing price, and a correction reason of 10 to 1000 characters$old$,
    $new$Enter a positive purchase cost or a nonnegative final billing price; any optional note must be a single line of at most 1000 characters$new$);
  perform pg_temp.patch_invoice_part_customization('public.normalize_staff_invoice_payload(jsonb)',
    $old$A part correction requires its source, reason and exact calculated billing price$old$,
    $new$A part correction requires its source and exact calculated billing price$new$);
  perform pg_temp.patch_invoice_part_customization(v_save,
    $old$coalesce(l.price_correction->>'reason','Restored recorded source cost plus default markup')$old$,
    $new$coalesce(nullif(l.price_correction->>'reason',''),case when l.price_correction is null
      then 'Restored recorded source cost plus default markup' else 'Staff updated invoice part price' end)$new$);

  -- The existing guarded writer snapshots child rows before replacing them.
  -- Add wording attribution to this operation's price audit, or insert one
  -- wording-only entry. Replays return earlier; unchanged resaves add nothing.
  perform pg_temp.patch_invoice_part_customization(v_save,
    $old$  select invoice.* into strict v_invoice
  from public.invoices invoice where invoice.id = v_invoice_id;$old$,
    $new$  insert into public.invoice_part_price_audit(operation_id,invoice_id,actor_id,line_position,
    source_work_order_part_id,source_invoice_line_id,recorded_unit_cost,previous_rate,new_rate,
    previous_correction,correction,reason,previous_description,new_description)
  select p_operation_id,v_invoice_id,p_actor_id,l.position,l.source_work_order_part_id,l.source_invoice_line_id,
    l.source_unit_cost,(previous.item->>'rate')::numeric,l.rate,
    nullif(previous.item->'price_correction','null'::jsonb),l.price_correction,
    'Staff updated invoice part wording',coalesce(previous.item->>'description',source_text.description),l.description
  from public.invoice_lines l
  left join lateral (
    select item from jsonb_array_elements(v_previous_price_lines) item
    where (l.source_work_order_part_id is not null and item->>'source_work_order_part_id'=l.source_work_order_part_id::text)
      or (l.source_invoice_line_id is not null and item->>'source_invoice_line_id'=l.source_invoice_line_id::text)
    limit 1
  ) previous on true
  left join public.wo_parts source_part on source_part.id=l.source_work_order_part_id
  left join public.invoice_lines source_line on source_line.id=l.source_invoice_line_id
  left join lateral (
    select case when l.source_work_order_part_id is not null then source_part.description || case
      when nullif(btrim(coalesce(source_part.part_number,'')),'') is null then ''
      else ' (' || btrim(source_part.part_number) || ')' end
      else source_line.description end as description
  ) source_text on true
  where l.invoice_id=v_invoice_id
    and lower(btrim(l.type)) in ('parts','parts/hardware','hardware')
    and (l.source_work_order_part_id is not null or l.source_invoice_line_id is not null)
    and (
      exists(select 1 from public.invoice_part_price_audit a where a.operation_id=p_operation_id and a.line_position=l.position)
      or (previous.item is not null and l.description is distinct from previous.item->>'description')
      or (previous.item is null and l.description is distinct from source_text.description
        and (l.source_work_order_part_id is null or l.description is distinct from 'P1 ordered part: '||source_text.description))
    )
  on conflict(operation_id,line_position) do update
    set previous_description=excluded.previous_description,new_description=excluded.new_description;
  select invoice.* into strict v_invoice
  from public.invoices invoice where invoice.id = v_invoice_id;$new$);
end;
$patch$;

comment on column public.invoice_part_price_audit.previous_description is
  'Previous invoice wording, or original source wording on first customization. Historical audit rows are not rewritten.';
comment on column public.invoice_part_price_audit.new_description is
  'Customer-facing invoice wording recorded automatically by the guarded save; original purchasing and contractor descriptions remain unchanged.';
comment on column public.invoice_lines.price_correction is
  'Invoice-local staff part correction; note is optional. Original source_unit_cost is preserved; changes are automatically audited.';
comment on function public.is_nonbillable_sourced_part(text,numeric,text,text,jsonb) is
  'Private validation predicate: a sourced Parts line may bill $0 with an explicit final billing-rate correction. Note is optional; attribution is automatic. No source mutation.';
notify pgrst,'reload schema';
commit;
