revoke execute on function public.staff_create_purchase_order(text, text, text, jsonb) from public, anon, authenticated;

create index if not exists idx_backup_runs_recorded_by on public.backup_runs(recorded_by);

create or replace function public.staff_request_po_payment(
  p_po_id bigint,
  p_invoice_number text default '',
  p_notes text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text := private.current_staff_role();
  v_staff_branch text := private.current_staff_branch_id();
  v_po public.purchase_orders%rowtype;
  v_pay public.purchase_order_payments%rowtype;
  v_inv text := left(trim(coalesce(p_invoice_number, '')), 80);
  v_notes text := left(trim(coalesce(p_notes, '')), 240);
  v_final_inv text;
begin
  if v_uid is null or v_role not in ('administrator','procurement_officer','branch_manager') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Your role cannot request supplier payments.');
  end if;

  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Purchase order not found.');
  end if;

  if v_role = 'branch_manager' and v_po.branch_id <> v_staff_branch then
    return jsonb_build_object('ok', false, 'reason', 'forbidden-branch', 'message', 'Branch Managers can only request payment for their own branch.');
  end if;

  if v_po.status <> 'received' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status', 'message', 'Payment can only be requested after the purchase order is received.');
  end if;

  select * into v_pay from public.purchase_order_payments where purchase_order_id = v_po.id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Payable record for this purchase order was not found.');
  end if;

  if v_pay.status <> 'unpaid' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status', 'message', 'Payable is already in status ' || v_pay.status || '.');
  end if;

  v_final_inv := case when v_inv <> '' then v_inv else v_pay.invoice_number end;

  update public.purchase_order_payments
  set status = 'payment_requested',
      invoice_number = v_final_inv,
      notes = case when v_notes <> '' then v_notes else notes end,
      requested_by = v_uid,
      requested_at = now()
  where id = v_pay.id;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, v_role, v_po.branch_id, 'purchase_order_payment_requested', 'purchase_order', v_po.po_number,
    jsonb_build_object(
      'amount_php', v_pay.amount_php,
      'due_date', v_pay.due_date,
      'invoice_number', v_final_inv
    )
  );

  return jsonb_build_object(
    'ok', true,
    'poId', v_po.id,
    'poNumber', v_po.po_number,
    'paymentStatus', 'payment_requested',
    'dueDate', v_pay.due_date,
    'invoiceNumber', v_final_inv
  );
end;
$$;

create or replace function public.staff_record_backup_run(
  p_backup_type text,
  p_trigger_source text,
  p_storage_target text,
  p_encryption_alg text,
  p_bundle_sha256 text,
  p_manifest_hmac_sha256 text,
  p_table_count integer,
  p_total_rows integer,
  p_restore_verified boolean default false,
  p_restore_verified_rows integer default null,
  p_status text default 'completed',
  p_notes text default '',
  p_verify_bundle_sha256 text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text := private.current_staff_role();
  v_btype text := lower(trim(coalesce(p_backup_type, 'full')));
  v_source text := lower(trim(coalesce(p_trigger_source, 'cli_backup')));
  v_target text := left(trim(coalesce(p_storage_target, 'posix-encrypted-vault')), 80);
  v_alg text := left(trim(coalesce(p_encryption_alg, 'aes-256-gcm')), 40);
  v_sha text := left(trim(coalesce(p_bundle_sha256, '')), 128);
  v_hmac text := left(trim(coalesce(p_manifest_hmac_sha256, '')), 128);
  v_status text := lower(trim(coalesce(p_status, 'completed')));
  v_notes text := left(trim(coalesce(p_notes, '')), 240);
  v_verify_sha text := left(trim(coalesce(p_verify_bundle_sha256, '')), 128);
  v_verified_rows integer := case when p_restore_verified_rows is not null then greatest(0, p_restore_verified_rows) else null end;
  v_run_id bigint;
  v_event text;
begin
  if v_uid is null or v_role <> 'administrator' then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Only Administrators can record backup runs.');
  end if;

  if v_btype not in ('full','incremental','pg_dump') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-type', 'message', 'Invalid backup type.');
  end if;
  if v_source not in ('cli_backup','cli_pg_dump','restore_drill') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-source', 'message', 'Invalid trigger source.');
  end if;
  if v_status not in ('completed','verified','failed') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status', 'message', 'Invalid backup run status.');
  end if;
  if v_sha = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-checksum', 'message', 'Bundle SHA-256 checksum is required.');
  end if;

  if v_verify_sha <> '' and coalesce(p_restore_verified, false) = true then
    select id into v_run_id
    from public.backup_runs
    where bundle_sha256 = v_verify_sha
    order by created_at desc
    limit 1
    for update;

    if found then
      update public.backup_runs
      set restore_verified = true,
          restore_verified_at = now(),
          restore_verified_rows = greatest(0, coalesce(v_verified_rows, total_rows)),
          status = 'verified',
          notes = case when v_notes <> '' then v_notes else notes end
      where id = v_run_id;
    else
      insert into public.backup_runs (
        backup_type, trigger_source, storage_target, encryption_alg,
        bundle_sha256, manifest_hmac_sha256, table_count, total_rows,
        restore_verified, restore_verified_at, restore_verified_rows,
        status, notes, recorded_by
      ) values (
        v_btype, 'restore_drill', v_target, v_alg,
        v_sha, v_hmac, greatest(0, coalesce(p_table_count, 0)), greatest(0, coalesce(p_total_rows, 0)),
        true, now(), greatest(0, coalesce(v_verified_rows, greatest(0, coalesce(p_total_rows, 0)))),
        'verified', v_notes, v_uid
      ) returning id into v_run_id;
    end if;
    v_event := 'backup_restore_verified';
  else
    insert into public.backup_runs (
      backup_type, trigger_source, storage_target, encryption_alg,
      bundle_sha256, manifest_hmac_sha256, table_count, total_rows,
      restore_verified, restore_verified_at, restore_verified_rows,
      status, notes, recorded_by
    ) values (
      v_btype, v_source, v_target, v_alg,
      v_sha, v_hmac, greatest(0, coalesce(p_table_count, 0)), greatest(0, coalesce(p_total_rows, 0)),
      coalesce(p_restore_verified, false),
      case when coalesce(p_restore_verified, false) then now() else null end,
      v_verified_rows,
      v_status, v_notes, v_uid
    ) returning id into v_run_id;
    v_event := case when coalesce(p_restore_verified, false) then 'backup_restore_verified' else 'backup_created' end;
  end if;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, v_role, null, v_event, 'backup_run', v_run_id::text,
    jsonb_build_object(
      'backup_type', v_btype,
      'storage_target', v_target,
      'encryption_alg', v_alg,
      'table_count', greatest(0, coalesce(p_table_count, 0)),
      'total_rows', greatest(0, coalesce(p_total_rows, 0)),
      'bundle_sha256_prefix', left(v_sha, 16),
      'restore_verified', coalesce(p_restore_verified, false)
    )
  );

  return jsonb_build_object('ok', true, 'runId', v_run_id, 'event', v_event);
end;
$$;
