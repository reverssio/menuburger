alter table public.suppliers
  add column if not exists default_payment_terms text not null default 'net_15';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'suppliers_default_payment_terms_check'
  ) then
    alter table public.suppliers
      add constraint suppliers_default_payment_terms_check
      check (default_payment_terms in ('cod','net_7','net_15','net_30'));
  end if;
end;
$$;

alter table public.purchase_orders
  add column if not exists payment_terms text not null default 'net_15';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'purchase_orders_payment_terms_check'
  ) then
    alter table public.purchase_orders
      add constraint purchase_orders_payment_terms_check
      check (payment_terms in ('cod','net_7','net_15','net_30'));
  end if;
end;
$$;

create table if not exists public.purchase_order_payments (
  id bigint generated always as identity primary key,
  purchase_order_id bigint unique not null references public.purchase_orders(id) on delete restrict,
  branch_id text not null references public.branches(id),
  supplier_id text not null references public.suppliers(id),
  payment_terms text not null check (payment_terms in ('cod','net_7','net_15','net_30')),
  amount_php numeric(12,2) not null check (amount_php >= 0),
  status text not null check (status in ('unpaid','payment_requested','paid','voided')),
  due_date date not null,
  invoice_number text not null default '',
  payment_method text check (payment_method is null or payment_method in ('cash','bank_transfer','check')),
  payment_reference text not null default '',
  notes text not null default '',
  requested_by uuid references public.staff_users(id),
  requested_at timestamptz,
  paid_by uuid references public.staff_users(id),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_purchase_order_payments_branch_status_due
  on public.purchase_order_payments(branch_id, status, due_date);
create index if not exists idx_purchase_order_payments_supplier
  on public.purchase_order_payments(supplier_id);
create index if not exists idx_purchase_order_payments_requested_by
  on public.purchase_order_payments(requested_by);
create index if not exists idx_purchase_order_payments_paid_by
  on public.purchase_order_payments(paid_by);

do $$
begin
  if not exists (
    select 1 from pg_trigger where tgname = 'trg_purchase_order_payments_updated_at'
  ) then
    create trigger trg_purchase_order_payments_updated_at
      before update on public.purchase_order_payments
      for each row execute function private.fn_set_updated_at();
  end if;
end;
$$;

revoke all on public.purchase_order_payments from public, anon, authenticated;
grant select on public.purchase_order_payments to authenticated;
alter table public.purchase_order_payments enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'purchase_order_payments'
      and policyname = 'purchase_order_payments_select'
  ) then
    create policy purchase_order_payments_select on public.purchase_order_payments
      for select to authenticated
      using (
        (select private.current_staff_role()) in ('administrator','accountant','procurement_officer')
        or (
          (select private.current_staff_role()) in ('branch_manager','inventory_staff')
          and branch_id = (select private.current_staff_branch_id())
        )
      );
  end if;
end;
$$;

insert into public.purchase_order_payments (
  purchase_order_id, branch_id, supplier_id, payment_terms, amount_php, status, due_date
)
select
  po.id,
  po.branch_id,
  po.supplier_id,
  coalesce(po.payment_terms, 'net_15'),
  po.total_cost_php,
  'unpaid',
  ((coalesce(po.received_at, po.created_at) at time zone 'Asia/Manila')::date
    + case coalesce(po.payment_terms, 'net_15')
        when 'cod' then 0
        when 'net_7' then 7
        when 'net_15' then 15
        else 30
      end)
from public.purchase_orders po
where po.status = 'received'
on conflict (purchase_order_id) do nothing;

create or replace function public.staff_create_purchase_order(
  p_branch_id text,
  p_supplier_id text,
  p_notes text,
  p_items jsonb,
  p_approve_immediately boolean,
  p_payment_terms text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text := private.current_staff_role();
  v_sup_terms text;
  v_terms text;
  v_initial_status text;
  v_approved_by uuid;
  v_po_number text;
  v_po_id bigint;
  v_item jsonb;
  v_ing public.ingredients%rowtype;
  v_qty numeric(12,3);
  v_cost numeric(10,2);
  v_line numeric(12,2);
  v_total numeric(12,2) := 0;
begin
  if v_uid is null or v_role not in ('administrator','procurement_officer') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Insufficient permissions to create purchase orders.');
  end if;

  if not exists (select 1 from public.branches where id = p_branch_id and is_active = true) then
    return jsonb_build_object('ok', false, 'reason', 'invalid-branch', 'message', 'Selected branch was not found.');
  end if;

  select default_payment_terms into v_sup_terms
  from public.suppliers
  where id = p_supplier_id and is_active = true;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid-supplier', 'message', 'Selected supplier was not found.');
  end if;

  v_terms := lower(trim(coalesce(p_payment_terms, '')));
  if v_terms = '' then
    v_terms := coalesce(v_sup_terms, 'net_15');
  end if;
  if v_terms not in ('cod','net_7','net_15','net_30') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-terms', 'message', 'Choose COD, Net 7, Net 15, or Net 30 payment terms.');
  end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-items', 'message', 'Include between 1 and 50 line items.');
  end if;

  v_initial_status := case when coalesce(p_approve_immediately, true) then 'approved' else 'submitted' end;
  v_approved_by := case when v_initial_status = 'approved' then v_uid else null end;
  v_po_number := 'PO-' || to_char(now() at time zone 'Asia/Manila', 'YYMMDD') || '-' || lpad(nextval('public.po_number_seq')::text, 5, '0');

  insert into public.purchase_orders(
    po_number, branch_id, supplier_id, status, payment_terms, total_cost_php, notes, created_by, approved_by
  ) values (
    v_po_number, p_branch_id, p_supplier_id, v_initial_status, v_terms, 0,
    left(trim(coalesce(p_notes, '')), 300), v_uid, v_approved_by
  ) returning id into v_po_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    select * into v_ing from public.ingredients where id = trim(coalesce(v_item->>'ingredientId', ''));
    if not found then
      raise exception 'PO_INVALID_INGREDIENT';
    end if;
    v_qty := round(coalesce((v_item->>'quantity')::numeric, 0), 3);
    if v_qty <= 0 or v_qty > 100000 then
      raise exception 'PO_INVALID_QTY';
    end if;
    v_cost := round(coalesce((v_item->>'unitCostPhp')::numeric, v_ing.unit_cost_php), 2);
    if v_cost < 0 or v_cost > 1000000 then
      raise exception 'PO_INVALID_COST';
    end if;
    v_line := round(v_qty * v_cost, 2);
    v_total := v_total + v_line;

    insert into public.purchase_order_items(
      purchase_order_id, ingredient_id, quantity, unit_cost_php, line_total_php
    ) values (
      v_po_id, v_ing.id, v_qty, v_cost, v_line
    );
  end loop;

  update public.purchase_orders set total_cost_php = v_total where id = v_po_id;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, v_role, p_branch_id, 'purchase_order_created', 'purchase_order', v_po_number,
    jsonb_build_object(
      'supplier_id', p_supplier_id,
      'total_cost_php', v_total,
      'item_count', jsonb_array_length(p_items),
      'status', v_initial_status,
      'payment_terms', v_terms
    )
  );

  return jsonb_build_object(
    'ok', true,
    'id', v_po_id,
    'poNumber', v_po_number,
    'totalCostPhp', v_total,
    'status', v_initial_status,
    'paymentTerms', v_terms
  );
exception
  when others then
    if sqlerrm in ('PO_INVALID_INGREDIENT','PO_INVALID_QTY','PO_INVALID_COST') then
      return jsonb_build_object('ok', false, 'reason', 'invalid-items', 'message', 'One or more purchase order line items are invalid.');
    end if;
    raise;
end;
$$;

revoke all on function public.staff_create_purchase_order(text, text, text, jsonb, boolean, text) from public, anon;
grant execute on function public.staff_create_purchase_order(text, text, text, jsonb, boolean, text) to authenticated;

create or replace function public.staff_receive_purchase_order(p_po_id bigint)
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
  v_line record;
  v_inv public.branch_inventory%rowtype;
  v_new_balance numeric(12,3);
  v_ing_reorder numeric(12,3);
  v_terms text;
  v_due_days integer;
  v_due_date date;
  v_pay_status text;
begin
  if v_uid is null or v_role not in ('administrator','procurement_officer','branch_manager','inventory_staff') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Role cannot receive purchase orders.');
  end if;

  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Purchase order not found.');
  end if;

  if v_role in ('branch_manager','inventory_staff') and v_po.branch_id <> v_staff_branch then
    return jsonb_build_object('ok', false, 'reason', 'forbidden-branch', 'message', 'Branch isolation violation.');
  end if;

  if v_po.status not in ('submitted','approved') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status', 'message', 'Purchase order cannot be received from status ' || v_po.status || '.');
  end if;

  for v_line in
    select ingredient_id, quantity from public.purchase_order_items where purchase_order_id = v_po.id order by ingredient_id
  loop
    select * into v_inv
    from public.branch_inventory
    where branch_id = v_po.branch_id and ingredient_id = v_line.ingredient_id
    for update;
    if found then
      v_new_balance := v_inv.quantity_on_hand + v_line.quantity;
      update public.branch_inventory
      set quantity_on_hand = v_new_balance
      where branch_id = v_po.branch_id and ingredient_id = v_line.ingredient_id;
    else
      v_new_balance := v_line.quantity;
      select coalesce(reorder_level, 20) into v_ing_reorder
      from public.ingredients
      where id = v_line.ingredient_id;
      insert into public.branch_inventory(branch_id, ingredient_id, quantity_on_hand, reorder_level)
      values (v_po.branch_id, v_line.ingredient_id, v_new_balance, coalesce(v_ing_reorder, 20));
    end if;

    insert into public.inventory_transactions (
      branch_id, ingredient_id, transaction_type, delta_qty, balance_after,
      reference_type, reference_id, reason, actor_user_id
    ) values (
      v_po.branch_id, v_line.ingredient_id, 'purchase_order_receipt', v_line.quantity, v_new_balance,
      'purchase_order', v_po.po_number, 'Received via ' || v_po.po_number, v_uid
    );
  end loop;

  update public.purchase_orders
  set status = 'received',
      received_by = v_uid,
      received_at = now()
  where id = v_po.id;

  v_terms := coalesce(v_po.payment_terms, 'net_15');
  v_due_days := case v_terms
    when 'cod' then 0
    when 'net_7' then 7
    when 'net_15' then 15
    else 30
  end;
  v_due_date := (now() at time zone 'Asia/Manila')::date + v_due_days;
  v_pay_status := case when v_terms = 'cod' then 'payment_requested' else 'unpaid' end;

  insert into public.purchase_order_payments (
    purchase_order_id, branch_id, supplier_id, payment_terms, amount_php,
    status, due_date, requested_by, requested_at
  ) values (
    v_po.id, v_po.branch_id, v_po.supplier_id, v_terms, v_po.total_cost_php,
    v_pay_status, v_due_date,
    case when v_terms = 'cod' then v_uid else null end,
    case when v_terms = 'cod' then now() else null end
  ) on conflict (purchase_order_id) do nothing;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, v_role, v_po.branch_id, 'purchase_order_received', 'purchase_order', v_po.po_number,
    jsonb_build_object(
      'total_cost_php', v_po.total_cost_php,
      'payment_terms', v_terms,
      'due_date', v_due_date,
      'payable_status', v_pay_status
    )
  );

  return jsonb_build_object(
    'ok', true,
    'poId', v_po.id,
    'poNumber', v_po.po_number,
    'status', 'received',
    'paymentTerms', v_terms,
    'paymentStatus', v_pay_status,
    'dueDate', v_due_date
  );
end;
$$;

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

  update public.purchase_order_payments
  set status = 'payment_requested',
      invoice_number = case when v_inv <> '' then v_inv else invoice_number end,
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
      'invoice_number', v_inv
    )
  );

  return jsonb_build_object(
    'ok', true,
    'poId', v_po.id,
    'poNumber', v_po.po_number,
    'paymentStatus', 'payment_requested',
    'dueDate', v_pay.due_date,
    'invoiceNumber', v_inv
  );
end;
$$;

revoke all on function public.staff_request_po_payment(bigint, text, text) from public, anon;
grant execute on function public.staff_request_po_payment(bigint, text, text) to authenticated;

create or replace function public.staff_settle_po_payment(
  p_po_id bigint,
  p_payment_method text,
  p_payment_reference text default '',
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
  v_po public.purchase_orders%rowtype;
  v_pay public.purchase_order_payments%rowtype;
  v_method text := lower(trim(coalesce(p_payment_method, '')));
  v_ref text := left(trim(coalesce(p_payment_reference, '')), 80);
  v_inv text := left(trim(coalesce(p_invoice_number, '')), 80);
  v_notes text := left(trim(coalesce(p_notes, '')), 240);
  v_paid_at timestamptz := now();
begin
  if v_uid is null or v_role not in ('administrator','accountant') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Only Accountants and Administrators can settle supplier payments.');
  end if;

  if v_method not in ('cash','bank_transfer','check') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-method', 'message', 'Payment method must be cash, bank transfer, or check.');
  end if;

  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Purchase order not found.');
  end if;

  if v_po.status <> 'received' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status', 'message', 'Only received purchase orders can be settled.');
  end if;

  select * into v_pay from public.purchase_order_payments where purchase_order_id = v_po.id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Payable record for this purchase order was not found.');
  end if;

  if v_pay.status not in ('unpaid','payment_requested') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status', 'message', 'Payable cannot be settled from status ' || v_pay.status || '.');
  end if;

  update public.purchase_order_payments
  set status = 'paid',
      payment_method = v_method,
      payment_reference = v_ref,
      invoice_number = case when v_inv <> '' then v_inv else invoice_number end,
      notes = case when v_notes <> '' then v_notes else notes end,
      paid_by = v_uid,
      paid_at = v_paid_at
  where id = v_pay.id;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, v_role, v_po.branch_id, 'purchase_order_paid', 'purchase_order', v_po.po_number,
    jsonb_build_object(
      'amount_php', v_pay.amount_php,
      'payment_method', v_method,
      'payment_reference', v_ref,
      'invoice_number', case when v_inv <> '' then v_inv else v_pay.invoice_number end,
      'supplier_id', v_po.supplier_id
    )
  );

  return jsonb_build_object(
    'ok', true,
    'poId', v_po.id,
    'poNumber', v_po.po_number,
    'paymentStatus', 'paid',
    'paymentMethod', v_method,
    'paidAt', v_paid_at
  );
end;
$$;

revoke all on function public.staff_settle_po_payment(bigint, text, text, text, text) from public, anon;
grant execute on function public.staff_settle_po_payment(bigint, text, text, text, text) to authenticated;

create table if not exists public.backup_runs (
  id bigint generated always as identity primary key,
  backup_type text not null check (backup_type in ('full','incremental','pg_dump')),
  trigger_source text not null check (trigger_source in ('cli_backup','cli_pg_dump','restore_drill')),
  storage_target text not null,
  encryption_alg text not null default 'aes-256-gcm',
  bundle_sha256 text not null,
  manifest_hmac_sha256 text not null default '',
  table_count integer not null default 0 check (table_count >= 0),
  total_rows integer not null default 0 check (total_rows >= 0),
  restore_verified boolean not null default false,
  restore_verified_at timestamptz,
  restore_verified_rows integer,
  status text not null default 'completed' check (status in ('completed','verified','failed')),
  notes text not null default '',
  recorded_by uuid references public.staff_users(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_backup_runs_created on public.backup_runs(created_at desc);
create index if not exists idx_backup_runs_sha on public.backup_runs(bundle_sha256);

revoke all on public.backup_runs from public, anon, authenticated;
grant select on public.backup_runs to authenticated;
alter table public.backup_runs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'backup_runs'
      and policyname = 'backup_runs_select'
  ) then
    create policy backup_runs_select on public.backup_runs
      for select to authenticated
      using ((select private.current_staff_role()) in ('administrator','accountant'));
  end if;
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
    limit 1;

    if found then
      update public.backup_runs
      set restore_verified = true,
          restore_verified_at = now(),
          restore_verified_rows = coalesce(p_restore_verified_rows, total_rows),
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
        true, now(), coalesce(p_restore_verified_rows, greatest(0, coalesce(p_total_rows, 0))),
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
      p_restore_verified_rows,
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

revoke all on function public.staff_record_backup_run(text, text, text, text, text, text, integer, integer, boolean, integer, text, text, text) from public, anon;
grant execute on function public.staff_record_backup_run(text, text, text, text, text, text, integer, integer, boolean, integer, text, text, text) to authenticated;

alter policy purchase_orders_write on public.purchase_orders
  using (false)
  with check (false);
alter policy purchase_order_items_write on public.purchase_order_items
  using (false)
  with check (false);
revoke insert, update on public.purchase_orders, public.purchase_order_items from authenticated;

create or replace function private.fn_block_immutable_log_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'IMMUTABLE_LOG_TABLE';
end;
$$;

revoke all on function private.fn_block_immutable_log_mutation() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger where tgname = 'trg_audit_logs_immutable'
  ) then
    create trigger trg_audit_logs_immutable
      before update or delete on public.audit_logs
      for each row execute function private.fn_block_immutable_log_mutation();
  end if;

  if not exists (
    select 1 from pg_trigger where tgname = 'trg_price_change_logs_immutable'
  ) then
    create trigger trg_price_change_logs_immutable
      before update or delete on public.price_change_logs
      for each row execute function private.fn_block_immutable_log_mutation();
  end if;
end;
$$;

alter policy order_feedback_items_select on public.order_feedback_items
  using (
    (select private.current_staff_role()) = 'administrator'
    or (
      is_active = true
      and exists (
        select 1
        from public.order_feedback f
        join public.orders o on o.id = f.order_id
        where f.id = feedback_id
          and (
            (o.customer_id = (select auth.uid()) and (select private.is_active_customer()))
            or (
              (select private.current_staff_role()) = 'branch_manager'
              and o.branch_id = (select private.current_staff_branch_id())
            )
          )
      )
    )
  );

alter policy order_status_history_select on public.order_status_history
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and (
          (select private.current_staff_role()) in ('administrator','accountant')
          or ((select private.current_staff_role()) in ('branch_manager','cashier') and o.branch_id = (select private.current_staff_branch_id()))
          or (
            (select private.current_staff_role()) = 'kitchen_staff'
            and o.branch_id = (select private.current_staff_branch_id())
            and o.status in ('received','preparing','ready_for_pickup','ready_for_delivery')
          )
        )
    )
  );

create or replace function public.staff_sessions_revoke_all(
  p_server_secret text,
  p_user_id uuid,
  p_keep_token_hash text default null,
  p_ip text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_revoked integer := 0;
  v_staff public.staff_users%rowtype;
  v_staff_found boolean := false;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_staff from public.staff_users where id = p_user_id;
  v_staff_found := found;

  update private.staff_sessions
  set revoked_at = now()
  where user_id = p_user_id
    and revoked_at is null
    and (p_keep_token_hash is null or token_hash <> p_keep_token_hash);
  get diagnostics v_revoked = row_count;

  if p_keep_token_hash is null then
    update auth.refresh_tokens
    set revoked = true
    where user_id = p_user_id::text and revoked = false;
  end if;

  if v_staff_found then
    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details, ip_address)
    values (v_staff.id, v_staff.role_code, v_staff.branch_id, 'sessions_revoked_all', 'staff_user', v_staff.id::text, jsonb_build_object('revoked_count', v_revoked), p_ip);
  end if;

  return jsonb_build_object('ok', true, 'revokedCount', v_revoked);
end;
$$;

create or replace function public.cancel_customer_order(
  p_order_number text,
  p_tracking_token text,
  p_reason text default 'Cancelled by customer'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_redemp public.discount_redemptions%rowtype;
begin
  select * into v_order
  from public.orders
  where customer_id is null
    and upper(order_number) = upper(trim(coalesce(p_order_number, '')))
    and tracking_token = trim(coalesce(p_tracking_token, ''))
    and coalesce(tracking_token_expires_at, created_at + interval '7 days') > now()
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Order not found.');
  end if;

  if v_order.status <> 'placed' then
    return jsonb_build_object('ok', false, 'reason', 'cannot-cancel', 'message', 'Orders can only be cancelled before the branch confirms them.');
  end if;

  update public.orders
  set status = 'cancelled',
      payment_status = 'voided',
      cancelled_reason = left(coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer'), 200),
      tracking_token_expires_at = least(coalesce(tracking_token_expires_at, now() + interval '24 hours'), now() + interval '24 hours')
  where id = v_order.id;

  update public.payments
  set status = 'voided'
  where order_id = v_order.id;

  select * into v_redemp from public.discount_redemptions where order_id = v_order.id and revoked_at is null for update;
  if found then
    update public.discount_redemptions set revoked_at = now() where id = v_redemp.id;
    update public.discounts set used_count = greatest(0, used_count - 1) where id = v_redemp.discount_id;
  end if;

  insert into public.order_status_history(order_id, status, note)
  values (v_order.id, 'cancelled', left(coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer'), 200));

  perform private.restock_order_inventory(v_order, null, 'Customer cancelled order before confirmation');

  insert into public.audit_logs(branch_id, event_type, entity_type, entity_id, details)
  values (v_order.branch_id, 'order_cancelled', 'order', v_order.order_number, jsonb_build_object('by', 'guest'));

  select * into v_order from public.orders where id = v_order.id;
  return jsonb_build_object('ok', true, 'order', private.build_order_json(v_order));
end;
$$;
