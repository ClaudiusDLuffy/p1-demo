-- Explicit invoice-local $0 billing corrections for sourced parts. Keep the
-- line, source ownership, original purchasing cost and existing price audit.
-- Do not unlock paid/synced documents or change historical financial records.
begin;

do $prerequisites$
begin
  if to_regclass('public.invoice_part_price_audit') is null
    or to_regprocedure('public.normalize_part_price_correction(jsonb)') is null
    or to_regprocedure('public.save_staff_billing_invoice_v4(uuid,text,integer,integer,uuid,bigint,uuid,jsonb)') is null then
    raise exception 'Audited part-price correction migration is required';
  end if;
  if position('insert into public.invoice_part_price_audit' in pg_get_functiondef(
    'public.save_staff_billing_invoice_v4(uuid,text,integer,integer,uuid,bigint,uuid,jsonb)'::regprocedure))=0 then
    raise exception 'Authoritative part-price audit writer is required';
  end if;
end;
$prerequisites$;

-- This predicate grants no write capability. The authoritative command still
-- validates the real source, work order, cost, quantity, versions and actor.
create function public.is_nonbillable_sourced_part(
  p_type text,p_rate numeric,p_invoice_source text,p_part_source text,p_correction jsonb
) returns boolean language plpgsql immutable set search_path=pg_catalog,public as $$
declare v_correction jsonb;
begin
  if p_rate is distinct from 0
    or coalesce(lower(btrim(p_type)) not in ('parts','parts/hardware','hardware'),true)
    or (nullif(p_invoice_source,'') is not null)=(nullif(p_part_source,'') is not null) then
    return false;
  end if;
  v_correction:=public.normalize_part_price_correction(p_correction);
  return coalesce(v_correction->>'basis'='billing_rate'
    and (v_correction->>'amount')::numeric=0,false);
end;
$$;
revoke all on function public.is_nonbillable_sourced_part(text,numeric,text,text,jsonb)
  from public,anon,authenticated,service_role;

-- Preserve installed definitions/security and unrelated literal bytes. Match
-- exactly one known LF or CRLF fragment; abort on unknown/duplicate shapes.
create function pg_temp.patch_nonbillable_part_function(p_signature text,p_old text,p_new text)
returns void language plpgsql as $$
declare
  v_oid oid:=to_regprocedure(p_signature); v_definition text;
  v_old_lf text; v_old_crlf text; v_new_lf text;
  v_lf_count integer; v_crlf_count integer:=0;
begin
  if v_oid is null then raise exception 'Required function missing: %',p_signature; end if;
  if p_old is null or p_old='' or p_new is null then
    raise exception 'Invalid patch template in %; review required',p_signature;
  end if;
  v_definition:=pg_get_functiondef(v_oid);
  v_old_lf:=replace(p_old,E'\r\n',E'\n');
  v_new_lf:=replace(p_new,E'\r\n',E'\n');
  v_old_crlf:=replace(v_old_lf,E'\n',E'\r\n');
  v_lf_count:=(length(v_definition)-length(replace(v_definition,v_old_lf,'')))/length(v_old_lf);
  if v_old_crlf<>v_old_lf then
    v_crlf_count:=(length(v_definition)-length(replace(v_definition,v_old_crlf,'')))/length(v_old_crlf);
  end if;
  if v_lf_count+v_crlf_count<>1 then
    raise exception 'Unexpected function shape in %; review required',p_signature;
  end if;
  if v_crlf_count=1 then
    execute replace(v_definition,v_old_crlf,replace(v_new_lf,E'\n',E'\r\n'));
  else
    execute replace(v_definition,v_old_lf,v_new_lf);
  end if;
end;
$$;

do $patch$
declare
  v_correction text:='public.normalize_part_price_correction(jsonb)';
  v_normalizer text:='public.normalize_staff_invoice_payload(jsonb)';
  v_legacy text:='public.save_staff_billing_invoice(uuid,uuid,text,text,text,text,text,date,date,date,text,text,numeric,text,numeric,text,jsonb,uuid[])';
begin
  perform pg_temp.patch_nonbillable_part_function(v_correction,
    $old$or v_amount<=0 or v_amount>99999999.99$old$,
    $new$or v_amount<0 or (v_amount=0 and p_value->>'basis'<>'billing_rate') or v_amount>99999999.99$new$);
  perform pg_temp.patch_nonbillable_part_function(v_correction,
    $old$Enter a positive cent amount and a correction reason of 10 to 1000 characters$old$,
    $new$Enter a positive purchase cost or a nonnegative final billing price, and a correction reason of 10 to 1000 characters$new$);
  perform pg_temp.patch_nonbillable_part_function(v_normalizer,
    $old$        lower(btrim(line ->> 'type')) <> 'warranty'
        and (line ->> 'rate')::numeric = 0$old$,
    $new$        lower(btrim(line ->> 'type')) <> 'warranty'
        and (line ->> 'rate')::numeric = 0
        and not public.is_nonbillable_sourced_part(line->>'type',(line->>'rate')::numeric,
          line->>'sourceInvoiceLineId',line->>'sourceWorkOrderPartId',line->'priceCorrection')$new$);
  -- Only the validation recordset needs these fields. The legacy writer still
  -- attaches P1 source IDs through V2 in the same authoritative transaction.
  perform pg_temp.patch_nonbillable_part_function(v_legacy,
    $old$      source_unit_cost numeric,
      markup_percent numeric
    )
    where nullif$old$,
    $new$      source_unit_cost numeric,
      markup_percent numeric,
      source_work_order_part_id uuid,
      price_correction jsonb
    )
    where nullif$new$);
  perform pg_temp.patch_nonbillable_part_function(v_legacy,
    $old$         lower(trim(coalesce(line.type, ''))) <> 'warranty'
         and round(line.rate, 2) <= 0$old$,
    $new$         lower(trim(coalesce(line.type, ''))) <> 'warranty'
         and round(line.rate, 2) <= 0
         and not public.is_nonbillable_sourced_part(line.type,line.rate,
           line.source_invoice_line_id::text,line.source_work_order_part_id::text,line.price_correction)$new$);
end;
$patch$;

comment on function public.is_nonbillable_sourced_part(text,numeric,text,text,jsonb) is
  'Private validation predicate: a sourced Parts line may bill $0 only with an explicit final billing-rate correction and mandatory reason. No source or purchasing mutation.';
notify pgrst,'reload schema';
commit;
