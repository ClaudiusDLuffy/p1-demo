-- Capital-only policy: an existing invoice reference and billed attestation
-- suffice when the actual billing date is unknown. Never substitute the quote
-- date, invoice date, or close-out timestamp. Existing dated evidence is intact.
begin;

do $reference_only$
declare patch record; definition text;
begin
  for patch in select * from (values
    ('public.close_out_capital_v1(text,integer,integer,bigint,uuid,jsonb)',
      $old$  if v_outcome='billed' then
    if v_bill_ref='' or jsonb_typeof(p_payload->'billedOn') is distinct from 'string'
      or (p_payload->>'billedOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'CAPITAL_CLOSE_BILLING_REQUIRED' using errcode='22023'; end if;
    begin v_billed_on:=(p_payload->>'billedOn')::date;
    exception when datetime_field_overflow or invalid_datetime_format then
      raise exception 'CAPITAL_CLOSE_BILLING_REQUIRED' using errcode='22023'; end;
    if not isfinite(v_billed_on) or v_billed_on>(clock_timestamp() at time zone 'America/New_York')::date then
      raise exception 'CAPITAL_CLOSE_BILLING_REQUIRED' using errcode='22023'; end if;
  elsif v_bill_ref<>'' or p_payload->'billedOn' is distinct from 'null'::jsonb then$old$,
      $new$  if v_outcome='billed' then
    if v_bill_ref='' then
      raise exception 'CAPITAL_CLOSE_BILLING_REQUIRED' using errcode='22023'; end if;
    -- Old callers may still supply a real date; validate and preserve it.
    -- New callers send null. Missing dates are never manufactured.
    if coalesce(p_payload->'billedOn','null'::jsonb) is distinct from 'null'::jsonb then
      if jsonb_typeof(p_payload->'billedOn') is distinct from 'string'
        or (p_payload->>'billedOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'CAPITAL_CLOSE_BILLING_REQUIRED' using errcode='22023'; end if;
      begin v_billed_on:=(p_payload->>'billedOn')::date;
      exception when datetime_field_overflow or invalid_datetime_format then
        raise exception 'CAPITAL_CLOSE_BILLING_REQUIRED' using errcode='22023'; end;
      if not isfinite(v_billed_on) or v_billed_on>(clock_timestamp() at time zone 'America/New_York')::date then
        raise exception 'CAPITAL_CLOSE_BILLING_REQUIRED' using errcode='22023'; end if;
    end if;
  elsif v_bill_ref<>'' or p_payload->'billedOn' is distinct from 'null'::jsonb then$new$),
    ('public.close_out_capital_v1(text,integer,integer,bigint,uuid,jsonb)',
      $old$'Capital completed and billed. Existing invoice '||v_bill_ref||', billed '||v_billed_on||'. Moved to History.'$old$,
      $new$'Capital completed and billed. Existing invoice '||v_bill_ref
        ||case when v_billed_on is null then ', billing date not recorded'
          else ', billed '||v_billed_on::text end||'. Moved to History.'$new$),
    ('public.record_work_order_external_billing_v1(text,integer,integer,bigint,uuid,text,text,date,text)',
      $old$or length(v_note) not between 5 and 1000 or p_billed_on is null or not isfinite(p_billed_on)$old$,
      $new$or length(v_note) not between 5 and 1000
    or (p_billed_on is null and not exists (
      select 1 from public.work_order_lifecycle_transition_guards g
      join public.work_order_lifecycle_operations o on o.operation_id=g.operation_id
      join public.work_orders w on w.id=g.work_order_id
      where g.transaction_id=txid_current() and g.work_order_id=p_work_order_id
        and g.actor_id=v_actor.id and g.command_kind='capital_close_out'
        and g.operation_id=p_operation_id and o.actor_id=v_actor.id and o.result is null
        and o.command_kind='capital_close_out' and o.work_order_id=w.id
        and o.workflow_cycle=w.workflow_cycle and o.assignment_version=w.contractor_assignment_version
        and o.payload->>'outcome'='billed' and o.payload->'confirmed'='true'::jsonb
        and btrim(o.payload->>'invoiceReference')=v_reference
        and coalesce(o.payload->'billedOn','null'::jsonb)='null'::jsonb
        and w.is_capital and w.status='pending_invoice' and w.functional_status='Completed'
    )) or (p_billed_on is not null and not isfinite(p_billed_on))$new$),
    ('public.record_work_order_external_billing_v1(text,integer,integer,bigint,uuid,text,text,date,text)',
      $old$v_system, v_reference, p_billed_on, v_note),$old$,
      $new$v_system, v_reference, coalesce(p_billed_on::text,'not recorded'), v_note),$new$),
    ('public.record_work_order_external_billing_v1(text,integer,integer,bigint,uuid,text,text,date,text)',
      $old$insert into public.work_order_external_billings(operation_id, work_order_id, actor_id,$old$,
      $new$  if p_billed_on is null then
    v_result:=v_result||jsonb_build_object('billingDateNotRecorded',true,'billingDateSource','capital_close_out');
  end if;
  insert into public.work_order_external_billings(operation_id, work_order_id, actor_id,$new$),
    ('public.protect_external_billing_evidence()',
      $old$  else v_actor := new.actor_id; end if;$old$,
      $new$  else
    v_actor := new.actor_id;
    -- Nullable storage is not a blanket exemption for ordinary external bills.
    -- Only the live private capital command can insert undated evidence.
    if new.billed_on is null and not exists (
      select 1 from public.work_order_lifecycle_transition_guards g
      join public.work_order_lifecycle_operations o on o.operation_id=g.operation_id
      join public.work_orders w on w.id=g.work_order_id
      where g.transaction_id=txid_current() and g.work_order_id=new.work_order_id
        and g.actor_id=auth.uid() and g.operation_id=new.operation_id
        and g.command_kind='capital_close_out' and o.command_kind='capital_close_out'
        and o.actor_id=auth.uid() and o.work_order_id=w.id and o.result is null
        and o.workflow_cycle=w.workflow_cycle and o.assignment_version=w.contractor_assignment_version
        and o.payload->>'outcome'='billed' and o.payload->'confirmed'='true'::jsonb
        and btrim(o.payload->>'invoiceReference')=new.invoice_reference
        and coalesce(o.payload->'billedOn','null'::jsonb)='null'::jsonb
        and new.result @> '{"billingDateNotRecorded":true,"billingDateSource":"capital_close_out"}'::jsonb
        and w.is_capital and w.status='closed' and w.functional_status='Completed'
    ) then
      raise exception 'Unknown billing date requires capital closeout' using errcode='42501';
    end if;
  end if;$new$)
  ) as changes(signature,needle,replacement) loop
    select replace(pg_get_functiondef(patch.signature::regprocedure),chr(13),'') into strict definition;
    if (length(definition)-length(replace(definition,patch.needle,'')))/length(patch.needle)<>1 then
      raise exception 'Capital reference-only anchor drifted: %',patch.signature;
    end if;
    -- Existing owners, grants, security-definer and search paths are preserved.
    execute replace(definition,patch.needle,patch.replacement);
  end loop;
end;
$reference_only$;

alter table public.work_order_external_billings alter column billed_on drop not null;
alter table public.work_order_external_billings add constraint external_billing_unknown_date_provenance
  check (billed_on is not null or coalesce(
    result @> '{"billingDateNotRecorded":true,"billingDateSource":"capital_close_out"}'::jsonb,false));
comment on column public.work_order_external_billings.billed_on is
  'Actual billing date, or unknown only for guarded capital closeout. closed_at is confirmation time, not a substitute billing date.';

notify pgrst,'reload schema';
commit;
