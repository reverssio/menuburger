revoke all on all tables in schema public from public, anon;
grant select on public.branches, public.categories, public.menu_items, public.menu_item_variants, public.menu_item_options, public.branch_menu_items to anon;

revoke all on public.audit_logs, public.price_change_logs from authenticated;
grant select on public.audit_logs, public.price_change_logs to authenticated;

revoke all on public.customers from authenticated;
grant select on public.customers to authenticated;
grant update (
  full_name,
  contact_number,
  default_delivery_address,
  default_delivery_landmark,
  preferred_branch_id,
  preferred_service_mode,
  reduced_motion_pref
) on public.customers to authenticated;

revoke all on public.orders, public.order_items, public.order_status_history, public.payments, public.branch_inventory, public.inventory_adjustments, public.inventory_transactions, public.staff_users, public.roles from authenticated;
grant select on public.orders, public.order_items, public.order_status_history, public.payments, public.branch_inventory, public.inventory_adjustments, public.inventory_transactions, public.staff_users, public.roles to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.current_staff_role() to authenticated;
grant execute on function private.current_staff_branch_id() to authenticated;
grant execute on function private.is_active_staff() to authenticated;
grant execute on function private.is_active_customer() to authenticated;

alter policy audit_logs_insert on public.audit_logs
  with check (false);

alter policy ingredients_staff_write on public.ingredients
  using ((select private.current_staff_role()) in ('administrator','procurement_officer'))
  with check ((select private.current_staff_role()) in ('administrator','procurement_officer'));

alter policy audit_logs_select on public.audit_logs
  using (
    (select private.current_staff_role()) = 'administrator'
    or (
      (select private.current_staff_role()) = 'accountant'
      and actor_customer_id is null
      and event_type not in ('login','failed_login','account_locked','password_changed','logout')
    )
    or (
      (select private.current_staff_role()) = 'branch_manager'
      and branch_id = (select private.current_staff_branch_id())
    )
  );

create or replace function private.verify_server_secret(p_secret text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stored text;
  v_a bytea;
  v_b bytea;
  v_diff integer := 0;
  v_i integer;
begin
  select value into v_stored from private.app_secrets where key = 'session_secret';
  if v_stored is null or p_secret is null or p_secret = '' then
    return false;
  end if;
  v_a := extensions.hmac(convert_to(v_stored, 'utf8'), convert_to('mb-secret-cmp', 'utf8'), 'sha256');
  v_b := extensions.hmac(convert_to(p_secret, 'utf8'), convert_to('mb-secret-cmp', 'utf8'), 'sha256');
  for v_i in 0..31 loop
    v_diff := v_diff | (get_byte(v_a, v_i) # get_byte(v_b, v_i));
  end loop;
  return v_diff = 0;
end;
$$;

revoke all on function private.verify_server_secret(text) from public, anon, authenticated;

create table if not exists private.rate_limit_buckets (
  bucket_key text primary key,
  hit_count integer not null default 1 check (hit_count >= 0),
  window_start timestamptz not null default now(),
  reset_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_rate_limit_buckets_reset_at
  on private.rate_limit_buckets(reset_at);

create or replace function public.server_rate_limit_consume(
  p_server_secret text,
  p_checks jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_item jsonb;
  v_key text;
  v_max integer;
  v_win integer;
  v_cost integer;
  v_count integer;
  v_reset timestamptz;
  v_retry integer;
  v_blocked boolean := false;
  v_max_retry integer := 0;
  v_min_remaining integer := 2147483647;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  if jsonb_typeof(p_checks) <> 'array' or jsonb_array_length(p_checks) = 0 or jsonb_array_length(p_checks) > 6 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input');
  end if;

  for v_item in
    select elem from jsonb_array_elements(p_checks) as elem
    order by elem->>'key'
  loop
    v_key := left(trim(coalesce(v_item->>'key', '')), 160);
    v_max := greatest(1, least(10000, coalesce((v_item->>'max')::integer, 60)));
    v_win := greatest(1, least(86400, coalesce((v_item->>'windowSec')::integer, 60)));
    v_cost := greatest(1, least(50, coalesce((v_item->>'cost')::integer, 1)));
    if v_key = '' then
      continue;
    end if;

    insert into private.rate_limit_buckets(bucket_key, hit_count, window_start, reset_at, updated_at)
    values (v_key, v_cost, v_now, v_now + make_interval(secs => v_win), v_now)
    on conflict (bucket_key) do update
      set hit_count = case
            when private.rate_limit_buckets.reset_at <= v_now then v_cost
            else private.rate_limit_buckets.hit_count + v_cost
          end,
          window_start = case
            when private.rate_limit_buckets.reset_at <= v_now then v_now
            else private.rate_limit_buckets.window_start
          end,
          reset_at = case
            when private.rate_limit_buckets.reset_at <= v_now then v_now + make_interval(secs => v_win)
            else private.rate_limit_buckets.reset_at
          end,
          updated_at = v_now
    returning hit_count, reset_at into v_count, v_reset;

    if v_count > v_max then
      v_blocked := true;
      v_retry := greatest(1, ceil(extract(epoch from (v_reset - v_now)))::integer);
      if v_retry > v_max_retry then
        v_max_retry := v_retry;
      end if;
      v_min_remaining := 0;
    else
      v_min_remaining := least(v_min_remaining, greatest(0, v_max - v_count));
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'allowed', not v_blocked,
    'retryAfterSec', case when v_blocked then v_max_retry else 0 end,
    'remaining', case when v_min_remaining = 2147483647 then 0 else v_min_remaining end
  );
end;
$$;

create or replace function private.fn_guard_purchase_order_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status in ('received', 'cancelled') then
    raise exception 'PO_TERMINAL_IMMUTABLE';
  end if;
  if new.status = 'received' and old.status not in ('submitted', 'approved') then
    raise exception 'PO_INVALID_TRANSITION';
  end if;
  if old.status = 'approved' and new.status = 'draft' then
    raise exception 'PO_INVALID_TRANSITION';
  end if;
  return new;
end;
$$;

revoke all on function private.fn_guard_purchase_order_update() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger where tgname = 'trg_purchase_orders_guard'
  ) then
    create trigger trg_purchase_orders_guard
      before update on public.purchase_orders
      for each row execute function private.fn_guard_purchase_order_update();
  end if;
end;
$$;

create or replace function private.fn_guard_discount_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_staff_role();
begin
  if new.discount_type = 'percent' then
    if new.discount_value <= 0 or new.discount_value > 100 then
      raise exception 'DISCOUNT_PERCENT_RANGE';
    end if;
    if v_role is not null and v_role <> 'administrator' and new.discount_value > 80 then
      raise exception 'DISCOUNT_PERCENT_ROLE_CAP';
    end if;
  elsif new.discount_type = 'fixed' then
    if new.discount_value <= 0 or new.discount_value > 5000 then
      raise exception 'DISCOUNT_FIXED_RANGE';
    end if;
  end if;
  if new.valid_from is not null and new.valid_until is not null and new.valid_until <= new.valid_from then
    raise exception 'DISCOUNT_WINDOW_INVALID';
  end if;
  return new;
end;
$$;

revoke all on function private.fn_guard_discount_write() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger where tgname = 'trg_discounts_guard'
  ) then
    create trigger trg_discounts_guard
      before insert or update on public.discounts
      for each row execute function private.fn_guard_discount_write();
  end if;
end;
$$;

create sequence if not exists public.po_number_seq start with 1000;

create or replace function public.staff_create_purchase_order(
  p_branch_id text,
  p_supplier_id text,
  p_notes text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text := private.current_staff_role();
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

  if not exists (select 1 from public.suppliers where id = p_supplier_id and is_active = true) then
    return jsonb_build_object('ok', false, 'reason', 'invalid-supplier', 'message', 'Selected supplier was not found.');
  end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-items', 'message', 'Include between 1 and 50 line items.');
  end if;

  v_po_number := 'PO-' || to_char(now() at time zone 'Asia/Manila', 'YYMMDD') || '-' || lpad(nextval('public.po_number_seq')::text, 5, '0');

  insert into public.purchase_orders(
    po_number, branch_id, supplier_id, status, total_cost_php, notes, created_by, approved_by
  ) values (
    v_po_number, p_branch_id, p_supplier_id, 'approved', 0,
    left(trim(coalesce(p_notes, '')), 300), v_uid, v_uid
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
    jsonb_build_object('supplier_id', p_supplier_id, 'total_cost_php', v_total, 'item_count', jsonb_array_length(p_items))
  );

  return jsonb_build_object('ok', true, 'id', v_po_id, 'poNumber', v_po_number, 'totalCostPhp', v_total);
exception
  when others then
    if sqlerrm in ('PO_INVALID_INGREDIENT','PO_INVALID_QTY','PO_INVALID_COST') then
      return jsonb_build_object('ok', false, 'reason', 'invalid-items', 'message', 'One or more purchase order line items are invalid.');
    end if;
    raise;
end;
$$;

create or replace function public.staff_update_purchase_order_status(
  p_po_id bigint,
  p_status text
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
  v_next text := lower(trim(coalesce(p_status, '')));
begin
  if v_uid is null or v_role not in ('administrator','procurement_officer') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Insufficient permissions.');
  end if;

  if v_next not in ('submitted', 'approved', 'cancelled') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-status', 'message', 'Invalid purchase order status.');
  end if;

  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Purchase order not found.');
  end if;

  if v_po.status in ('received', 'cancelled') then
    return jsonb_build_object('ok', false, 'reason', 'terminal-status', 'message', 'Completed or cancelled purchase orders cannot be modified.');
  end if;

  update public.purchase_orders
  set status = v_next,
      approved_by = case when v_next = 'approved' then v_uid else approved_by end
  where id = v_po.id;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, v_role, v_po.branch_id, 'purchase_order_status_updated', 'purchase_order', v_po.po_number,
    jsonb_build_object('from', v_po.status, 'to', v_next)
  );

  return jsonb_build_object('ok', true, 'id', v_po.id, 'poNumber', v_po.po_number, 'status', v_next);
end;
$$;

create or replace function public.customer_change_password(p_new_password text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_hist record;
  v_new_hash text;
begin
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'message', 'Customer authentication required.');
  end if;

  if p_new_password is null or char_length(p_new_password) < 12
     or octet_length(p_new_password) > 72
     or p_new_password ~ '\s'
     or p_new_password !~ '[A-Z]'
     or p_new_password !~ '[a-z]'
     or p_new_password !~ '[0-9]'
     or p_new_password !~ '[^A-Za-z0-9]' then
    return jsonb_build_object('ok', false, 'reason', 'weak-password', 'message', 'Password must be 12 to 72 characters with uppercase, lowercase, number, and symbol.');
  end if;

  for v_hist in
    select password_hash from private.password_history where user_id = v_uid order by created_at desc limit 5
  loop
    if extensions.crypt(p_new_password, v_hist.password_hash) = v_hist.password_hash then
      return jsonb_build_object('ok', false, 'reason', 'password-reused', 'message', 'Cannot reuse any of your last 5 passwords.');
    end if;
  end loop;

  v_new_hash := extensions.crypt(p_new_password, extensions.gen_salt('bf', 10));

  update auth.users
  set encrypted_password = v_new_hash,
      updated_at = now()
  where id = v_uid;

  insert into private.password_history(user_id, password_hash) values (v_uid, v_new_hash);

  update private.customer_sessions
  set revoked_at = now()
  where customer_id = v_uid and revoked_at is null;

  update auth.refresh_tokens
  set revoked = true
  where user_id = v_uid::text and revoked = false;

  insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id)
  values (v_uid, 'customer', 'password_changed', 'customer', v_uid::text);

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.staff_change_password(p_new_password text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text := private.current_staff_role();
  v_branch text := private.current_staff_branch_id();
  v_hist record;
  v_new_hash text;
begin
  if v_uid is null or v_role is null then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'message', 'Authentication required.');
  end if;

  if p_new_password is null or char_length(p_new_password) < 12
     or octet_length(p_new_password) > 72
     or p_new_password ~ '\s'
     or p_new_password !~ '[A-Z]'
     or p_new_password !~ '[a-z]'
     or p_new_password !~ '[0-9]'
     or p_new_password !~ '[^A-Za-z0-9]' then
    return jsonb_build_object('ok', false, 'reason', 'weak-password', 'message', 'Password must be 12 to 72 characters with upper, lower, number, and symbol.');
  end if;

  for v_hist in
    select password_hash from private.password_history where user_id = v_uid order by created_at desc limit 5
  loop
    if extensions.crypt(p_new_password, v_hist.password_hash) = v_hist.password_hash then
      return jsonb_build_object('ok', false, 'reason', 'password-reused', 'message', 'Cannot reuse any of your last 5 passwords.');
    end if;
  end loop;

  v_new_hash := extensions.crypt(p_new_password, extensions.gen_salt('bf', 10));

  update auth.users
  set encrypted_password = v_new_hash,
      updated_at = now()
  where id = v_uid;

  insert into private.password_history(user_id, password_hash) values (v_uid, v_new_hash);

  update public.staff_users set must_change_password = false where id = v_uid;

  update private.staff_sessions
  set revoked_at = now()
  where user_id = v_uid and revoked_at is null;

  update auth.refresh_tokens
  set revoked = true
  where user_id = v_uid::text and revoked = false;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id)
  values (v_uid, v_role, v_branch, 'password_changed', 'staff_user', v_uid::text);

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.customer_sessions_revoke_all(
  p_server_secret text,
  p_customer_id uuid,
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
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  update private.customer_sessions
  set revoked_at = now()
  where customer_id = p_customer_id
    and revoked_at is null
    and (p_keep_token_hash is null or token_hash <> p_keep_token_hash);
  get diagnostics v_revoked = row_count;

  if p_keep_token_hash is null then
    update auth.refresh_tokens
    set revoked = true
    where user_id = p_customer_id::text and revoked = false;
  end if;

  insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, details, ip_address)
  values (p_customer_id, 'customer', 'sessions_revoked_all', 'customer', p_customer_id::text, jsonb_build_object('revoked_count', v_revoked), p_ip);

  return jsonb_build_object('ok', true, 'revokedCount', v_revoked);
end;
$$;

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
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_staff from public.staff_users where id = p_user_id;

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

  if found then
    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details, ip_address)
    values (v_staff.id, v_staff.role_code, v_staff.branch_id, 'sessions_revoked_all', 'staff_user', v_staff.id::text, jsonb_build_object('revoked_count', v_revoked), p_ip);
  end if;

  return jsonb_build_object('ok', true, 'revokedCount', v_revoked);
end;
$$;

create or replace function public.staff_admin_update_user(
  p_user_id uuid,
  p_role_code text default null,
  p_branch_id text default null,
  p_is_active boolean default null,
  p_unlock boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_actor_role text := private.current_staff_role();
  v_target public.staff_users%rowtype;
  v_role_row public.roles%rowtype;
  v_next_role text;
  v_next_branch text;
  v_next_active boolean;
  v_other_admins integer := 0;
begin
  if v_actor is null or v_actor_role <> 'administrator' then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Only Administrators can manage staff accounts.');
  end if;

  select * into v_target from public.staff_users where id = p_user_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Staff account not found.');
  end if;

  v_next_role := coalesce(p_role_code, v_target.role_code);
  select * into v_role_row from public.roles where code = v_next_role;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid-role', 'message', 'Invalid role.');
  end if;

  v_next_branch := case when v_role_row.is_branch_scoped then coalesce(p_branch_id, v_target.branch_id) else null end;
  if v_role_row.is_branch_scoped and (v_next_branch is null or not exists (select 1 from public.branches where id = v_next_branch)) then
    return jsonb_build_object('ok', false, 'reason', 'branch-required', 'message', 'Branch is required for this role.');
  end if;

  v_next_active := coalesce(p_is_active, v_target.is_active);

  if v_target.id = v_actor and (not v_next_active or v_next_role <> 'administrator') then
    return jsonb_build_object('ok', false, 'reason', 'self-lockout', 'message', 'You cannot deactivate or demote your own administrator account.');
  end if;

  if v_target.role_code = 'administrator' and (not v_next_active or v_next_role <> 'administrator') then
    select count(*) into v_other_admins
    from public.staff_users
    where role_code = 'administrator' and is_active = true and id <> v_target.id;
    if v_other_admins < 1 then
      return jsonb_build_object('ok', false, 'reason', 'last-admin', 'message', 'At least one active administrator account must remain.');
    end if;
  end if;

  update public.staff_users
  set role_code = v_next_role,
      branch_id = v_next_branch,
      is_active = v_next_active,
      failed_login_attempts = case when p_unlock then 0 else failed_login_attempts end,
      locked_until = case when p_unlock then null else locked_until end
  where id = v_target.id;

  if (not v_next_active) or v_next_role <> v_target.role_code or v_next_branch is distinct from v_target.branch_id then
    update private.staff_sessions set revoked_at = now() where user_id = v_target.id and revoked_at is null;
    update auth.refresh_tokens set revoked = true where user_id = v_target.id::text and revoked = false;
  end if;

  if v_next_role <> v_target.role_code or v_next_branch is distinct from v_target.branch_id then
    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
    values (
      v_actor, v_actor_role, v_next_branch, 'permission_changed', 'staff_user', v_target.id::text,
      jsonb_build_object('old_role', v_target.role_code, 'new_role', v_next_role, 'old_branch', v_target.branch_id, 'new_branch', v_next_branch)
    );
  end if;

  if v_next_active <> v_target.is_active then
    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
    values (
      v_actor, v_actor_role, v_next_branch,
      case when v_next_active then 'account_reactivated' else 'account_deactivated' end,
      'staff_user', v_target.id::text, jsonb_build_object('username', v_target.username)
    );
  end if;

  return jsonb_build_object('ok', true, 'userId', v_target.id);
end;
$$;

alter table public.discounts add column if not exists max_uses integer check (max_uses is null or max_uses > 0);
alter table public.discounts add column if not exists max_uses_per_customer integer check (max_uses_per_customer is null or max_uses_per_customer > 0);
alter table public.discounts add column if not exists used_count integer not null default 0 check (used_count >= 0);

update public.discounts set max_uses_per_customer = 3 where upper(code) = 'WELCOME10' and max_uses_per_customer is null;
update public.discounts set max_uses_per_customer = 5 where upper(code) = 'TUNASAN20' and max_uses_per_customer is null;

create table if not exists public.discount_redemptions (
  id bigint generated always as identity primary key,
  discount_id bigint not null references public.discounts(id),
  customer_id uuid not null references public.customers(id),
  order_id bigint not null references public.orders(id),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (discount_id, order_id)
);

create index if not exists idx_discount_redemptions_discount_customer
  on public.discount_redemptions(discount_id, customer_id) where revoked_at is null;

revoke all on public.discount_redemptions from public, anon, authenticated;
grant select on public.discount_redemptions to authenticated;
alter table public.discount_redemptions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'discount_redemptions' and policyname = 'discount_redemptions_admin_select'
  ) then
    create policy discount_redemptions_admin_select on public.discount_redemptions for select to authenticated
      using ((select private.current_staff_role()) in ('administrator','accountant'));
  end if;
end;
$$;

alter table public.orders add column if not exists tracking_token_expires_at timestamptz default (now() + interval '7 days');

create sequence if not exists public.order_number_seq start with 10000;

create or replace function private.build_order_json(p_order public.orders)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch public.branches%rowtype;
  v_items jsonb;
  v_history jsonb;
begin
  select * into v_branch from public.branches where id = p_order.branch_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', oi.id,
    'productId', oi.menu_item_id,
    'name', oi.product_name,
    'variantId', oi.variant_key,
    'variantLabel', oi.variant_label,
    'excluded', oi.excluded_option_keys,
    'addins', oi.addin_option_keys,
    'customizationSummary', oi.customization_summary,
    'note', oi.special_request,
    'unitPrice', oi.unit_price_php,
    'qty', oi.quantity,
    'lineTotal', oi.line_total_php,
    'imageSm', mi.image_sm,
    'imageLg', mi.image_lg,
    'stageKind', mi.stage_kind,
    'imageMeta', mi.image_meta
  ) order by oi.id), '[]'::jsonb)
  into v_items
  from public.order_items oi
  left join public.menu_items mi on mi.id = oi.menu_item_id
  where oi.order_id = p_order.id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'status', h.status,
    'note', h.note,
    'at', h.created_at
  ) order by h.created_at asc, h.id asc), '[]'::jsonb)
  into v_history
  from public.order_status_history h
  where h.order_id = p_order.id;

  return jsonb_build_object(
    'orderNumber', p_order.order_number,
    'trackingToken', case when p_order.customer_id is null then p_order.tracking_token else null end,
    'branch', jsonb_build_object(
      'id', v_branch.id,
      'name', v_branch.name,
      'shortName', v_branch.short_name,
      'address', v_branch.address,
      'phone', v_branch.phone,
      'deliveryFeePhp', v_branch.delivery_fee_php
    ),
    'orderType', p_order.order_type,
    'paymentMethod', p_order.payment_method,
    'paymentStatus', p_order.payment_status,
    'status', p_order.status,
    'customer', jsonb_build_object(
      'name', p_order.customer_name,
      'mobile', p_order.customer_mobile,
      'deliveryAddress', p_order.delivery_address,
      'deliveryLandmark', p_order.delivery_landmark,
      'cashChangeFor', p_order.cash_change_for_php
    ),
    'orderNote', p_order.order_note,
    'discount', case when p_order.discount_type is not null then jsonb_build_object(
      'type', p_order.discount_type,
      'code', p_order.discount_code,
      'label', p_order.discount_label,
      'amount', p_order.discount_amount_php
    ) else null end,
    'totals', jsonb_build_object(
      'subtotal', p_order.subtotal_php,
      'deliveryFeePhp', p_order.delivery_fee_php,
      'discountAmount', p_order.discount_amount_php,
      'vatIncluded', p_order.vat_included_php,
      'total', p_order.total_php
    ),
    'cancelledReason', p_order.cancelled_reason,
    'createdAt', p_order.created_at,
    'updatedAt', p_order.updated_at,
    'items', v_items,
    'statusHistory', v_history
  );
end;
$$;

revoke all on function private.build_order_json(public.orders) from public, anon, authenticated;

create or replace function public.place_customer_order(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch public.branches%rowtype;
  v_order_type text := lower(trim(coalesce(p_payload->>'orderType', '')));
  v_payment_method text := lower(trim(coalesce(p_payload->>'paymentMethod', '')));
  v_customer_name text := trim(coalesce(p_payload->>'customerName', ''));
  v_customer_mobile text := trim(coalesce(p_payload->>'customerMobile', ''));
  v_delivery_address text := nullif(trim(coalesce(p_payload->>'deliveryAddress', '')), '');
  v_delivery_landmark text := nullif(trim(coalesce(p_payload->>'deliveryLandmark', '')), '');
  v_cash_raw text := nullif(trim(coalesce(p_payload->>'cashChangeFor', '')), '');
  v_cash_change_for integer := null;
  v_order_note text := left(trim(coalesce(p_payload->>'orderNote', '')), 200);
  v_promo_code text := upper(trim(coalesce(p_payload->>'promoCode', '')));
  v_idem_raw text := nullif(left(trim(coalesce(p_payload->>'idempotencyKey', '')), 80), '');
  v_idem text := null;
  v_items jsonb := p_payload->'items';
  v_existing public.orders%rowtype;
  v_active_placed integer := 0;
  v_item jsonb;
  v_mi public.menu_items%rowtype;
  v_bmi public.branch_menu_items%rowtype;
  v_var public.menu_item_variants%rowtype;
  v_qty integer;
  v_total_qty integer := 0;
  v_unit_price integer;
  v_line_total integer;
  v_subtotal integer := 0;
  v_delivery_fee integer := 0;
  v_discount_row public.discounts%rowtype;
  v_discount_type text := null;
  v_discount_code text := null;
  v_discount_label text := null;
  v_discount_amount integer := 0;
  v_customer_redemptions integer := 0;
  v_vat_included integer := 0;
  v_total integer := 0;
  v_order_number text;
  v_tracking_token text;
  v_order_id bigint;
  v_variant_key text;
  v_variant_label text;
  v_excluded jsonb;
  v_addins jsonb;
  v_valid_excluded jsonb;
  v_valid_addins jsonb;
  v_opt_parts text[];
  v_summary text;
  v_special_req text;
  v_bom record;
  v_addin_opt record;
  v_inv public.branch_inventory%rowtype;
  v_need numeric(12,3);
  v_new_balance numeric(12,3);
  v_ing_name text;
begin
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'auth-required', 'message', 'Sign in to your customer account to place an order.');
  end if;

  if nullif(trim(coalesce(p_payload->>'seniorPwdType', '')), '') is not null then
    return jsonb_build_object('ok', false, 'reason', 'unsupported-discount', 'message', 'Only promo codes are supported for discounts.');
  end if;

  if v_cash_raw is not null then
    if v_cash_raw !~ '^\d{1,6}$' then
      return jsonb_build_object('ok', false, 'reason', 'invalid-cash', 'message', 'Enter a valid whole peso amount.');
    end if;
    v_cash_change_for := v_cash_raw::integer;
  end if;

  if v_idem_raw is not null then
    v_idem := v_uid::text || ':' || v_idem_raw;
    perform pg_advisory_xact_lock(hashtextextended('mb_order_idem:' || v_idem, 0));
    select * into v_existing from public.orders where idempotency_key = v_idem and customer_id = v_uid limit 1;
    if found then
      return jsonb_build_object('ok', true, 'idempotent', true, 'order', private.build_order_json(v_existing));
    end if;
  end if;

  select count(*) into v_active_placed
  from public.orders
  where customer_id = v_uid and status = 'placed';
  if v_active_placed >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'too-many-open-orders', 'message', 'You already have 5 pending orders waiting for branch confirmation.');
  end if;

  select * into v_branch from public.branches where id = (p_payload->>'branchId') and is_active = true;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid-branch', 'message', 'Selected branch was not found.');
  end if;

  if v_order_type not in ('delivery','pickup') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-order-type', 'message', 'Choose Delivery or Pick-up.');
  end if;

  if (v_order_type = 'delivery' and v_payment_method <> 'cash')
     or (v_order_type = 'pickup' and v_payment_method <> 'pay_at_counter') then
    return jsonb_build_object(
      'ok', false,
      'reason', 'invalid-payment',
      'message', case
        when v_order_type = 'delivery' then 'Delivery orders use Cash payment only.'
        else 'Pick-up orders use Pay at the Counter only.'
      end
    );
  end if;

  if char_length(v_customer_name) < 2 or char_length(v_customer_name) > 40 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-name', 'message', 'Enter a valid customer name.');
  end if;

  if v_customer_mobile !~ '^\+639\d{9}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-mobile', 'message', 'Enter a valid Philippine mobile number.');
  end if;

  if v_order_type = 'delivery' and (v_delivery_address is null or char_length(v_delivery_address) < 10) then
    return jsonb_build_object('ok', false, 'reason', 'invalid-address', 'message', 'Enter your complete delivery address.');
  end if;

  if v_order_type = 'pickup' then
    v_delivery_address := null;
    v_delivery_landmark := null;
    v_cash_change_for := null;
  end if;

  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'empty-cart', 'message', 'Add at least one item before placing your order.');
  end if;

  if jsonb_array_length(v_items) > 30 then
    return jsonb_build_object('ok', false, 'reason', 'too-many-lines', 'message', 'An order can contain at most 30 distinct line items.');
  end if;

  for v_item in select * from jsonb_array_elements(v_items)
  loop
    if coalesce(v_item->>'qty', '') !~ '^\d{1,2}$' then
      return jsonb_build_object('ok', false, 'reason', 'invalid-qty', 'message', 'Item quantities must be between 1 and 20.');
    end if;
    v_qty := (v_item->>'qty')::integer;
    if v_qty < 1 or v_qty > 20 then
      return jsonb_build_object('ok', false, 'reason', 'invalid-qty', 'message', 'Item quantities must be between 1 and 20.');
    end if;
    v_total_qty := v_total_qty + v_qty;
    if v_total_qty > 50 then
      return jsonb_build_object('ok', false, 'reason', 'too-many-items', 'message', 'An order can contain at most 50 total items.');
    end if;

    select * into v_mi from public.menu_items where id = (v_item->>'productId') and is_active = true;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'unavailable-item', 'message', 'One or more items are no longer available.');
    end if;

    select * into v_bmi from public.branch_menu_items where branch_id = v_branch.id and menu_item_id = v_mi.id;
    if not found or not v_bmi.is_available or v_bmi.is_sold_out then
      return jsonb_build_object('ok', false, 'reason', 'sold-out-item', 'message', v_mi.name || ' is currently unavailable at ' || v_branch.name || '.');
    end if;

    v_variant_key := nullif(trim(coalesce(v_item->>'variantId', '')), '');
    v_unit_price := null;
    if exists (select 1 from public.menu_item_variants where menu_item_id = v_mi.id) then
      if v_variant_key is null then
        select * into v_var from public.menu_item_variants where menu_item_id = v_mi.id and is_default = true limit 1;
      else
        select * into v_var from public.menu_item_variants where menu_item_id = v_mi.id and variant_key = v_variant_key limit 1;
      end if;
      if not found then
        return jsonb_build_object('ok', false, 'reason', 'invalid-variant', 'message', 'Invalid size selected for ' || v_mi.name || '.');
      end if;
      if v_bmi.variant_price_overrides ? v_var.variant_key then
        v_unit_price := (v_bmi.variant_price_overrides->>v_var.variant_key)::integer;
      else
        v_unit_price := v_var.price_php;
      end if;
    else
      v_unit_price := coalesce(v_bmi.price_override_php, v_mi.base_price_php, 0);
    end if;

    v_subtotal := v_subtotal + (v_unit_price * v_qty);
  end loop;

  if v_order_type = 'delivery' then
    v_delivery_fee := v_branch.delivery_fee_php;
  else
    v_delivery_fee := 0;
  end if;

  if v_promo_code <> '' then
    select * into v_discount_row
    from public.discounts
    where upper(code) = v_promo_code
    for update;

    if not found or not v_discount_row.is_active then
      return jsonb_build_object('ok', false, 'reason', 'invalid-promo', 'message', 'Promo code is not recognized or no longer active.');
    end if;
    if v_discount_row.valid_from is not null and now() < v_discount_row.valid_from then
      return jsonb_build_object('ok', false, 'reason', 'invalid-promo', 'message', 'This promo code is not active yet.');
    end if;
    if v_discount_row.valid_until is not null and now() > v_discount_row.valid_until then
      return jsonb_build_object('ok', false, 'reason', 'invalid-promo', 'message', 'This promo code has expired.');
    end if;
    if v_discount_row.branch_id is not null and v_discount_row.branch_id <> v_branch.id then
      return jsonb_build_object('ok', false, 'reason', 'invalid-promo', 'message', 'This promo code is not valid at the selected branch.');
    end if;
    if v_subtotal < v_discount_row.min_spend_php then
      return jsonb_build_object('ok', false, 'reason', 'invalid-promo', 'message', 'Minimum order of ₱' || v_discount_row.min_spend_php::text || ' is required for this promo code.');
    end if;
    if v_discount_row.max_uses is not null and v_discount_row.used_count >= v_discount_row.max_uses then
      return jsonb_build_object('ok', false, 'reason', 'promo-exhausted', 'message', 'This promo code has reached its redemption limit.');
    end if;
    if v_discount_row.max_uses_per_customer is not null then
      select count(*) into v_customer_redemptions
      from public.discount_redemptions
      where discount_id = v_discount_row.id and customer_id = v_uid and revoked_at is null;
      if v_customer_redemptions >= v_discount_row.max_uses_per_customer then
        return jsonb_build_object('ok', false, 'reason', 'promo-limit-reached', 'message', 'You have already reached the usage limit for this promo code.');
      end if;
    end if;

    if v_discount_row.discount_type = 'percent' then
      v_discount_amount := least(v_subtotal, round((v_subtotal::numeric * v_discount_row.discount_value) / 100.0)::integer);
    else
      v_discount_amount := least(v_subtotal, v_discount_row.discount_value::integer);
    end if;

    v_discount_type := 'promo';
    v_discount_code := v_discount_row.code;
    v_discount_label := v_discount_row.label;
    v_total := greatest(0, v_subtotal - v_discount_amount);
    v_vat_included := round((v_total::numeric * 12.0) / 112.0)::integer;
    v_total := v_total + v_delivery_fee;
  else
    v_vat_included := round((v_subtotal::numeric * 12.0) / 112.0)::integer;
    v_total := v_subtotal + v_delivery_fee;
  end if;

  if v_order_type = 'delivery' and v_cash_change_for is not null and v_cash_change_for < v_total then
    return jsonb_build_object('ok', false, 'reason', 'invalid-cash', 'message', 'Cash amount must be at least the order total.');
  end if;

  v_order_number := 'MB-' || nextval('public.order_number_seq')::text;
  while exists (select 1 from public.orders where order_number = v_order_number) loop
    v_order_number := 'MB-' || nextval('public.order_number_seq')::text;
  end loop;
  v_tracking_token := encode(extensions.gen_random_bytes(16), 'hex');

  insert into public.orders (
    customer_id, order_number, tracking_token, tracking_token_expires_at, idempotency_key, branch_id, order_type, payment_method,
    payment_status, status, customer_name, customer_mobile, delivery_address, delivery_landmark,
    cash_change_for_php, order_note, discount_type, discount_code, discount_label,
    subtotal_php, delivery_fee_php, discount_amount_php, vat_included_php, total_php
  ) values (
    v_uid, v_order_number, v_tracking_token, now() + interval '7 days', v_idem, v_branch.id, v_order_type, v_payment_method,
    'unpaid', 'placed', v_customer_name, v_customer_mobile, v_delivery_address, v_delivery_landmark,
    case when v_order_type = 'delivery' then v_cash_change_for else null end,
    v_order_note, v_discount_type, v_discount_code, v_discount_label,
    v_subtotal, v_delivery_fee, v_discount_amount, v_vat_included, v_total
  ) returning id into v_order_id;

  if v_discount_type = 'promo' and v_discount_row.id is not null then
    insert into public.discount_redemptions(discount_id, customer_id, order_id)
    values (v_discount_row.id, v_uid, v_order_id);
    update public.discounts set used_count = used_count + 1 where id = v_discount_row.id;
  end if;

  insert into public.order_status_history(order_id, status, note)
  values (v_order_id, 'placed', 'Order submitted by customer');

  insert into public.payments(order_id, branch_id, payment_method, amount_due_php, status)
  values (v_order_id, v_branch.id, v_payment_method, v_total, 'pending');

  for v_item in select * from jsonb_array_elements(v_items)
  loop
    v_qty := (v_item->>'qty')::integer;
    select * into v_mi from public.menu_items where id = (v_item->>'productId');
    select * into v_bmi from public.branch_menu_items where branch_id = v_branch.id and menu_item_id = v_mi.id;
    v_variant_key := nullif(trim(coalesce(v_item->>'variantId', '')), '');
    v_variant_label := null;

    if exists (select 1 from public.menu_item_variants where menu_item_id = v_mi.id) then
      if v_variant_key is null then
        select * into v_var from public.menu_item_variants where menu_item_id = v_mi.id and is_default = true limit 1;
      else
        select * into v_var from public.menu_item_variants where menu_item_id = v_mi.id and variant_key = v_variant_key limit 1;
      end if;
      v_variant_key := v_var.variant_key;
      v_variant_label := v_var.label;
      if v_bmi.variant_price_overrides ? v_var.variant_key then
        v_unit_price := (v_bmi.variant_price_overrides->>v_var.variant_key)::integer;
      else
        v_unit_price := v_var.price_php;
      end if;
    else
      v_variant_key := null;
      v_unit_price := coalesce(v_bmi.price_override_php, v_mi.base_price_php, 0);
    end if;

    v_line_total := v_unit_price * v_qty;
    v_excluded := case when jsonb_typeof(v_item->'excluded') = 'array' then v_item->'excluded' else '[]'::jsonb end;
    v_addins := case when jsonb_typeof(v_item->'addins') = 'array' then v_item->'addins' else '[]'::jsonb end;

    select coalesce(jsonb_agg(o.option_key order by o.sort_order), '[]'::jsonb)
    into v_valid_excluded
    from public.menu_item_options o
    where o.menu_item_id = v_mi.id
      and o.option_type = 'removable'
      and v_excluded ? o.option_key;

    select coalesce(jsonb_agg(o.option_key order by o.sort_order), '[]'::jsonb)
    into v_valid_addins
    from public.menu_item_options o
    where o.menu_item_id = v_mi.id
      and o.option_type = 'addin'
      and (v_addins ? o.option_key or v_excluded ? o.option_key);

    v_opt_parts := array[]::text[];
    if v_variant_label is not null and v_variant_label <> '' then
      v_opt_parts := array_append(v_opt_parts, v_variant_label);
    end if;

    for v_addin_opt in
      select summary_text
      from public.menu_item_options
      where menu_item_id = v_mi.id
        and (
          (option_type = 'removable' and v_valid_excluded ? option_key)
          or (option_type = 'addin' and v_valid_addins ? option_key)
        )
      order by sort_order
    loop
      v_opt_parts := array_append(v_opt_parts, v_addin_opt.summary_text);
    end loop;

    v_summary := left(array_to_string(v_opt_parts, ' · '), 240);
    v_special_req := left(trim(coalesce(v_item->>'note', '')), 100);

    insert into public.order_items (
      order_id, menu_item_id, product_name, variant_key, variant_label,
      excluded_option_keys, addin_option_keys, customization_summary, special_request,
      unit_price_php, quantity, line_total_php
    ) values (
      v_order_id, v_mi.id, v_mi.name, v_variant_key, v_variant_label,
      v_valid_excluded, v_valid_addins, v_summary, v_special_req,
      v_unit_price, v_qty, v_line_total
    );

    for v_bom in
      select mii.ingredient_id, mii.quantity_per_unit, mii.removable_option_key, i.name as ingredient_name
      from public.menu_item_ingredients mii
      join public.ingredients i on i.id = mii.ingredient_id
      where mii.menu_item_id = v_mi.id
        and (mii.variant_key = '' or mii.variant_key = coalesce(v_variant_key, ''))
      order by mii.ingredient_id
    loop
      if v_bom.removable_option_key is not null and v_valid_excluded ? v_bom.removable_option_key then
        continue;
      end if;
      v_need := v_bom.quantity_per_unit * v_qty;
      select * into v_inv
      from public.branch_inventory
      where branch_id = v_branch.id and ingredient_id = v_bom.ingredient_id
      for update;
      if not found or v_inv.quantity_on_hand < v_need then
        v_ing_name := v_bom.ingredient_name;
        raise exception 'INSUFFICIENT_STOCK:%', v_ing_name;
      end if;
      v_new_balance := v_inv.quantity_on_hand - v_need;
      update public.branch_inventory
      set quantity_on_hand = v_new_balance
      where branch_id = v_branch.id and ingredient_id = v_bom.ingredient_id;

      insert into public.inventory_transactions (
        branch_id, ingredient_id, transaction_type, delta_qty, balance_after,
        reference_type, reference_id, reason
      ) values (
        v_branch.id, v_bom.ingredient_id, 'order_deduction', -v_need, v_new_balance,
        'order', v_order_number, 'Automatic deduction for ' || v_mi.name
      );
    end loop;

    for v_addin_opt in
      select o.ingredient_id, i.name as ingredient_name
      from public.menu_item_options o
      join public.ingredients i on i.id = o.ingredient_id
      where o.menu_item_id = v_mi.id
        and o.option_type = 'addin'
        and o.ingredient_id is not null
        and v_valid_addins ? o.option_key
      order by o.ingredient_id
    loop
      v_need := 1 * v_qty;
      select * into v_inv
      from public.branch_inventory
      where branch_id = v_branch.id and ingredient_id = v_addin_opt.ingredient_id
      for update;
      if found and v_inv.quantity_on_hand >= v_need then
        v_new_balance := v_inv.quantity_on_hand - v_need;
        update public.branch_inventory
        set quantity_on_hand = v_new_balance
        where branch_id = v_branch.id and ingredient_id = v_addin_opt.ingredient_id;
        insert into public.inventory_transactions (
          branch_id, ingredient_id, transaction_type, delta_qty, balance_after,
          reference_type, reference_id, reason
        ) values (
          v_branch.id, v_addin_opt.ingredient_id, 'order_deduction', -v_need, v_new_balance,
          'order', v_order_number, 'Add-in deduction for ' || v_mi.name
        );
      end if;
    end loop;
  end loop;

  if v_order_type = 'delivery' then
    select * into v_inv
    from public.branch_inventory
    where branch_id = v_branch.id and ingredient_id = 'ing-pkg-bag'
    for update;
    if found and v_inv.quantity_on_hand >= 1 then
      v_new_balance := v_inv.quantity_on_hand - 1;
      update public.branch_inventory
      set quantity_on_hand = v_new_balance
      where branch_id = v_branch.id and ingredient_id = 'ing-pkg-bag';
      insert into public.inventory_transactions (
        branch_id, ingredient_id, transaction_type, delta_qty, balance_after,
        reference_type, reference_id, reason
      ) values (
        v_branch.id, 'ing-pkg-bag', 'order_deduction', -1, v_new_balance,
        'order', v_order_number, 'Delivery carrier bag'
      );
    end if;
  end if;

  insert into public.audit_logs(actor_customer_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, 'customer', v_branch.id, 'order_placed', 'order', v_order_number,
    jsonb_build_object('order_type', v_order_type, 'payment_method', v_payment_method, 'total_php', v_total)
  );

  select * into v_existing from public.orders where id = v_order_id;
  return jsonb_build_object('ok', true, 'order', private.build_order_json(v_existing));
exception
  when unique_violation then
    if v_idem is not null then
      select * into v_existing from public.orders where idempotency_key = v_idem and customer_id = v_uid limit 1;
      if found then
        return jsonb_build_object('ok', true, 'idempotent', true, 'order', private.build_order_json(v_existing));
      end if;
    end if;
    raise;
  when others then
    if sqlerrm like 'INSUFFICIENT_STOCK:%' then
      return jsonb_build_object(
        'ok', false,
        'reason', 'insufficient-stock',
        'message', 'Insufficient branch stock for ' || substring(sqlerrm from 20) || '. Please adjust your tray.'
      );
    end if;
    raise;
end;
$$;

create or replace function public.get_customer_order(
  p_order_number text,
  p_tracking_token text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order
  from public.orders
  where customer_id is null
    and upper(order_number) = upper(trim(coalesce(p_order_number, '')))
    and tracking_token = trim(coalesce(p_tracking_token, ''))
    and coalesce(tracking_token_expires_at, created_at + interval '7 days') > now()
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Order not found or tracking link expired.');
  end if;

  return jsonb_build_object('ok', true, 'order', private.build_order_json(v_order));
end;
$$;

create or replace function public.get_customer_orders_by_tokens(p_tokens jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_res jsonb;
  v_list jsonb := '[]'::jsonb;
  v_seen integer := 0;
begin
  if jsonb_typeof(p_tokens) <> 'array' then
    return jsonb_build_object('ok', true, 'orders', '[]'::jsonb);
  end if;
  for v_entry in select * from jsonb_array_elements(p_tokens)
  loop
    v_seen := v_seen + 1;
    exit when v_seen > 20;
    v_res := public.get_customer_order(v_entry->>'orderNumber', v_entry->>'trackingToken');
    if coalesce((v_res->>'ok')::boolean, false) then
      v_list := v_list || jsonb_build_array(v_res->'order');
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'orders', v_list);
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

  insert into public.order_status_history(order_id, status, note)
  values (v_order.id, 'cancelled', left(coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer'), 200));

  perform private.restock_order_inventory(v_order, null, 'Customer cancelled order before confirmation');

  insert into public.audit_logs(branch_id, event_type, entity_type, entity_id, details)
  values (v_order.branch_id, 'order_cancelled', 'order', v_order.order_number, jsonb_build_object('by', 'guest'));

  select * into v_order from public.orders where id = v_order.id;
  return jsonb_build_object('ok', true, 'order', private.build_order_json(v_order));
end;
$$;

create or replace function public.customer_cancel_order(
  p_order_number text,
  p_reason text default 'Cancelled by customer'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_order public.orders%rowtype;
  v_redemp public.discount_redemptions%rowtype;
begin
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'message', 'Authentication required.');
  end if;

  select * into v_order
  from public.orders
  where customer_id = v_uid
    and upper(order_number) = upper(trim(coalesce(p_order_number, '')))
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
      tracking_token_expires_at = now() + interval '24 hours'
  where id = v_order.id;

  update public.payments set status = 'voided' where order_id = v_order.id;

  select * into v_redemp from public.discount_redemptions where order_id = v_order.id and revoked_at is null for update;
  if found then
    update public.discount_redemptions set revoked_at = now() where id = v_redemp.id;
    update public.discounts set used_count = greatest(0, used_count - 1) where id = v_redemp.discount_id;
  end if;

  insert into public.order_status_history(order_id, status, note)
  values (v_order.id, 'cancelled', left(coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer'), 200));

  perform private.restock_order_inventory(v_order, null, 'Customer cancelled order before confirmation');

  insert into public.audit_logs(actor_customer_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (v_uid, 'customer', v_order.branch_id, 'order_cancelled', 'order', v_order.order_number, jsonb_build_object('by', 'customer'));

  select * into v_order from public.orders where id = v_order.id;
  return jsonb_build_object('ok', true, 'order', private.build_order_json(v_order));
end;
$$;

create or replace function public.customer_claim_guest_orders(p_tokens jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_entry jsonb;
  v_claimed integer := 0;
  v_row_count integer := 0;
  v_seen integer := 0;
begin
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'claimed', 0);
  end if;

  if jsonb_typeof(p_tokens) <> 'array' then
    return jsonb_build_object('ok', true, 'claimed', 0);
  end if;

  for v_entry in select * from jsonb_array_elements(p_tokens)
  loop
    v_seen := v_seen + 1;
    exit when v_seen > 20;
    update public.orders
    set customer_id = v_uid
    where customer_id is null
      and upper(order_number) = upper(trim(coalesce(v_entry->>'orderNumber', '')))
      and tracking_token = trim(coalesce(v_entry->>'trackingToken', ''))
      and coalesce(tracking_token_expires_at, created_at + interval '7 days') > now();
    get diagnostics v_row_count = row_count;
    v_claimed := v_claimed + v_row_count;
  end loop;

  if v_claimed > 0 then
    insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, details)
    values (v_uid, 'customer', 'guest_orders_claimed', 'customer', v_uid::text, jsonb_build_object('claimed', v_claimed));
  end if;

  return jsonb_build_object('ok', true, 'claimed', v_claimed);
end;
$$;

create or replace function public.staff_submit_inventory_adjustment(
  p_branch_id text,
  p_ingredient_id text,
  p_delta_qty numeric,
  p_reason text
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
  v_target_branch text;
  v_ing public.ingredients%rowtype;
  v_inv public.branch_inventory%rowtype;
  v_recent_abs numeric(12,3) := 0;
  v_requires_approval boolean;
  v_status text;
  v_adj_id bigint;
  v_new_balance numeric(12,3);
  v_clean_reason text := left(trim(coalesce(p_reason, '')), 240);
begin
  if v_uid is null or v_role not in ('administrator','branch_manager','inventory_staff') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Role cannot submit inventory adjustments.');
  end if;

  v_target_branch := case when v_role = 'administrator' then p_branch_id else v_staff_branch end;
  if v_target_branch is null or (v_role <> 'administrator' and p_branch_id is not null and p_branch_id <> v_staff_branch) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden-branch', 'message', 'Branch isolation violation.');
  end if;

  if p_delta_qty is null or p_delta_qty = 0 or abs(p_delta_qty) > 100000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-qty', 'message', 'Adjustment quantity must be a valid non-zero number.');
  end if;

  if char_length(v_clean_reason) < 3 then
    return jsonb_build_object('ok', false, 'reason', 'reason-required', 'message', 'Inventory adjustments require a clear reason (at least 3 characters).');
  end if;

  select * into v_ing from public.ingredients where id = p_ingredient_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Ingredient not found.');
  end if;

  select * into v_inv
  from public.branch_inventory
  where branch_id = v_target_branch and ingredient_id = p_ingredient_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Branch inventory record not found.');
  end if;

  if (v_inv.quantity_on_hand + p_delta_qty) < 0 then
    return jsonb_build_object('ok', false, 'reason', 'negative-stock', 'message', 'Adjustment would result in negative stock.');
  end if;

  if v_role = 'inventory_staff' then
    select coalesce(sum(abs(delta_qty)), 0) into v_recent_abs
    from public.inventory_adjustments
    where requested_by = v_uid
      and branch_id = v_target_branch
      and ingredient_id = p_ingredient_id
      and status = 'approved'
      and created_at >= now() - interval '24 hours';
  end if;

  v_requires_approval := (v_role = 'inventory_staff') and ((v_recent_abs + abs(p_delta_qty)) >= v_ing.large_adjustment_threshold);
  v_status := case when v_requires_approval then 'pending_approval' else 'approved' end;

  insert into public.inventory_adjustments (
    branch_id, ingredient_id, delta_qty, reason, requires_manager_approval, status,
    requested_by, reviewed_by, reviewed_at
  ) values (
    v_target_branch, p_ingredient_id, p_delta_qty, v_clean_reason, v_requires_approval, v_status,
    v_uid,
    case when not v_requires_approval then v_uid else null end,
    case when not v_requires_approval then now() else null end
  ) returning id into v_adj_id;

  if not v_requires_approval then
    v_new_balance := v_inv.quantity_on_hand + p_delta_qty;
    update public.branch_inventory
    set quantity_on_hand = v_new_balance
    where branch_id = v_target_branch and ingredient_id = p_ingredient_id;

    insert into public.inventory_transactions (
      branch_id, ingredient_id, transaction_type, delta_qty, balance_after,
      reference_type, reference_id, reason, actor_user_id
    ) values (
      v_target_branch, p_ingredient_id, 'manual_adjustment', p_delta_qty, v_new_balance,
      'inventory_adjustment', v_adj_id::text, v_clean_reason, v_uid
    );
  end if;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, v_role, v_target_branch,
    case when v_requires_approval then 'inventory_adjustment_requested' else 'inventory_adjusted' end,
    'inventory_adjustment', v_adj_id::text,
    jsonb_build_object('ingredient_id', p_ingredient_id, 'delta_qty', p_delta_qty, 'reason', v_clean_reason, 'status', v_status, 'rolling_24h_abs', v_recent_abs + abs(p_delta_qty))
  );

  return jsonb_build_object(
    'ok', true,
    'adjustmentId', v_adj_id,
    'status', v_status,
    'requiresManagerApproval', v_requires_approval
  );
end;
$$;

create or replace function public.server_record_staff_audit(
  p_server_secret text,
  p_actor_id uuid default null,
  p_actor_role text default null,
  p_branch_id text default null,
  p_event_type text default '',
  p_entity_type text default null,
  p_entity_id text default null,
  p_details jsonb default '{}'::jsonb,
  p_ip text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details, ip_address)
  values (
    p_actor_id,
    left(coalesce(p_actor_role, 'system'), 40),
    p_branch_id,
    left(trim(coalesce(p_event_type, 'event')), 64),
    left(coalesce(p_entity_type, ''), 64),
    left(coalesce(p_entity_id, ''), 120),
    coalesce(p_details, '{}'::jsonb),
    left(coalesce(p_ip, ''), 64)
  );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.server_rate_limit_consume(text, jsonb) from public;
revoke all on function public.customer_sessions_revoke_all(text, uuid, text, text) from public;
revoke all on function public.staff_sessions_revoke_all(text, uuid, text, text) from public;
revoke all on function public.staff_create_purchase_order(text, text, text, jsonb) from public;
revoke all on function public.staff_update_purchase_order_status(bigint, text) from public;
revoke all on function public.server_record_staff_audit(text, uuid, text, text, text, text, text, jsonb, text) from public;

grant execute on function public.server_rate_limit_consume(text, jsonb) to anon, authenticated;
grant execute on function public.customer_sessions_revoke_all(text, uuid, text, text) to anon, authenticated;
grant execute on function public.staff_sessions_revoke_all(text, uuid, text, text) to anon, authenticated;
grant execute on function public.server_record_staff_audit(text, uuid, text, text, text, text, text, jsonb, text) to anon, authenticated;
grant execute on function public.staff_create_purchase_order(text, text, text, jsonb) to authenticated;
grant execute on function public.staff_update_purchase_order_status(bigint, text) to authenticated;
