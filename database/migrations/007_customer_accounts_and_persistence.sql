create table if not exists public.customers (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) between 2 and 80),
  email text unique not null,
  contact_number text not null default '',
  default_delivery_address text,
  default_delivery_landmark text,
  preferred_branch_id text references public.branches(id) on delete set null,
  preferred_service_mode text not null default 'pickup' check (preferred_service_mode in ('delivery','pickup')),
  reduced_motion_pref text not null default 'system' check (reduced_motion_pref in ('system','reduce','no-preference')),
  is_active boolean not null default true,
  failed_login_attempts integer not null default 0 check (failed_login_attempts >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_customers_email_lower on public.customers(lower(email));
create index if not exists idx_customers_preferred_branch on public.customers(preferred_branch_id);

create trigger trg_customers_updated_at before update on public.customers for each row execute function private.fn_set_updated_at();

create table if not exists public.customer_carts (
  customer_id uuid primary key references public.customers(id) on delete cascade,
  branch_id text references public.branches(id) on delete set null,
  items jsonb not null default '[]'::jsonb,
  promo_code text not null default '',
  order_note text not null default '',
  order_type text not null default 'pickup' check (order_type in ('delivery','pickup')),
  updated_at timestamptz not null default now()
);

create index if not exists idx_customer_carts_branch on public.customer_carts(branch_id);

create trigger trg_customer_carts_updated_at before update on public.customer_carts for each row execute function private.fn_set_updated_at();

create table if not exists private.customer_sessions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  token_hash text unique not null,
  csrf_token text not null,
  access_token text not null,
  refresh_token text not null,
  access_expires_at timestamptz not null,
  ip_address text,
  user_agent text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_customer_sessions_customer on private.customer_sessions(customer_id);
create index if not exists idx_customer_sessions_expires on private.customer_sessions(expires_at);

alter table public.orders
  add column if not exists customer_id uuid references public.customers(id) on delete set null;

create index if not exists idx_orders_customer_created on public.orders(customer_id, created_at desc);

alter table public.audit_logs
  add column if not exists actor_customer_id uuid references public.customers(id) on delete set null;

create index if not exists idx_audit_logs_actor_customer on public.audit_logs(actor_customer_id);

create or replace function private.is_active_customer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.customers c
    where c.id = (select auth.uid())
      and c.is_active = true
      and (c.locked_until is null or c.locked_until <= now())
  )
  and not exists (
    select 1
    from public.staff_users su
    where su.id = (select auth.uid())
  );
$$;

revoke all on public.customers from public, anon;
revoke all on public.customer_carts from public, anon;
grant select, insert, update, delete on public.customers, public.customer_carts to authenticated;

alter table public.customers enable row level security;
alter table public.customer_carts enable row level security;

create policy customers_self_select on public.customers for select to authenticated
  using (id = (select auth.uid()) and (select private.is_active_customer()));

create policy customers_self_update on public.customers for update to authenticated
  using (id = (select auth.uid()) and (select private.is_active_customer()))
  with check (id = (select auth.uid()) and (select private.is_active_customer()));

create policy customers_admin_select on public.customers for select to authenticated
  using ((select private.current_staff_role()) in ('administrator','accountant'));

create policy customer_carts_self_all on public.customer_carts for all to authenticated
  using (customer_id = (select auth.uid()) and (select private.is_active_customer()))
  with check (customer_id = (select auth.uid()) and (select private.is_active_customer()));

create policy customer_carts_admin_select on public.customer_carts for select to authenticated
  using ((select private.current_staff_role()) = 'administrator');

create policy orders_customer_select on public.orders for select to authenticated
  using (customer_id = (select auth.uid()) and (select private.is_active_customer()));

create policy order_items_customer_select on public.order_items for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and o.customer_id = (select auth.uid())
        and (select private.is_active_customer())
    )
  );

create policy order_status_history_customer_select on public.order_status_history for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and o.customer_id = (select auth.uid())
        and (select private.is_active_customer())
    )
  );

create or replace function public.customer_register_profile(
  p_server_secret text,
  p_user_id uuid,
  p_email text,
  p_full_name text,
  p_contact_number text default '',
  p_ip text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := left(trim(coalesce(p_full_name, '')), 80);
  v_phone text := left(trim(coalesce(p_contact_number, '')), 24);
  v_enc_pw text;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  if p_user_id is null or v_email = '' or char_length(v_name) < 2 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Full name and email are required.');
  end if;

  if exists (select 1 from public.staff_users where id = p_user_id or lower(email) = v_email) then
    return jsonb_build_object('ok', false, 'reason', 'email-reserved', 'message', 'This email cannot be used for a customer account.');
  end if;

  insert into public.customers (id, full_name, email, contact_number)
  values (p_user_id, v_name, v_email, v_phone)
  on conflict (id) do update
    set full_name = excluded.full_name,
        email = excluded.email,
        contact_number = case when excluded.contact_number <> '' then excluded.contact_number else public.customers.contact_number end;

  select encrypted_password into v_enc_pw from auth.users where id = p_user_id;
  if v_enc_pw is not null and v_enc_pw <> '' then
    if not exists (select 1 from private.password_history where user_id = p_user_id and password_hash = v_enc_pw) then
      insert into private.password_history(user_id, password_hash) values (p_user_id, v_enc_pw);
    end if;
  end if;

  insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, details, ip_address)
  values (
    p_user_id, 'customer', 'account_created', 'customer', p_user_id::text,
    jsonb_build_object('email', v_email, 'ua', coalesce(p_user_agent, '')),
    p_ip
  );

  return jsonb_build_object('ok', true, 'customerId', p_user_id);
end;
$$;

create or replace function public.customer_auth_precheck(
  p_server_secret text,
  p_email text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_cust public.customers%rowtype;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  if v_email = '' then
    return jsonb_build_object('ok', true, 'found', false, 'allowed', false);
  end if;

  if exists (select 1 from public.staff_users where lower(email) = v_email) then
    return jsonb_build_object('ok', true, 'found', false, 'allowed', false, 'blocked', 'staff');
  end if;

  select * into v_cust from public.customers where lower(email) = v_email limit 1;
  if not found then
    return jsonb_build_object('ok', true, 'found', false, 'allowed', false);
  end if;

  if not v_cust.is_active then
    return jsonb_build_object('ok', true, 'found', true, 'allowed', false, 'reason', 'deactivated', 'customerId', v_cust.id);
  end if;

  if v_cust.locked_until is not null and v_cust.locked_until > now() then
    return jsonb_build_object('ok', true, 'found', true, 'allowed', false, 'reason', 'locked', 'lockedUntil', v_cust.locked_until, 'customerId', v_cust.id);
  end if;

  return jsonb_build_object(
    'ok', true,
    'found', true,
    'allowed', true,
    'customerId', v_cust.id,
    'email', v_cust.email,
    'fullName', v_cust.full_name,
    'contactNumber', v_cust.contact_number
  );
end;
$$;

create or replace function public.customer_auth_record_attempt(
  p_server_secret text,
  p_email text,
  p_success boolean,
  p_ip text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_cust public.customers%rowtype;
  v_attempts integer;
  v_locked timestamptz := null;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_cust from public.customers where lower(email) = v_email for update;
  if not found then
    insert into public.audit_logs(actor_role, event_type, entity_type, entity_id, details, ip_address)
    values ('customer', 'failed_login', 'customer_auth', v_email, jsonb_build_object('reason', 'unknown_email', 'ua', coalesce(p_user_agent, '')), p_ip);
    return jsonb_build_object('ok', true, 'locked', false);
  end if;

  if p_success then
    update public.customers
    set failed_login_attempts = 0,
        locked_until = null,
        last_login_at = now()
    where id = v_cust.id;

    insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, details, ip_address)
    values (v_cust.id, 'customer', 'login', 'customer', v_cust.id::text, jsonb_build_object('ua', coalesce(p_user_agent, '')), p_ip);
    return jsonb_build_object('ok', true, 'locked', false);
  end if;

  v_attempts := v_cust.failed_login_attempts + 1;
  if v_attempts >= 5 then
    v_locked := now() + interval '15 minutes';
  end if;

  update public.customers
  set failed_login_attempts = v_attempts,
      locked_until = v_locked
  where id = v_cust.id;

  insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, details, ip_address)
  values (
    v_cust.id, 'customer',
    case when v_locked is not null then 'account_locked' else 'failed_login' end,
    'customer', v_cust.id::text,
    jsonb_build_object('attempts', v_attempts, 'locked_until', v_locked, 'ua', coalesce(p_user_agent, '')),
    p_ip
  );

  return jsonb_build_object('ok', true, 'locked', v_locked is not null, 'lockedUntil', v_locked, 'attempts', v_attempts);
end;
$$;

create or replace function public.customer_session_create(
  p_server_secret text,
  p_customer_id uuid,
  p_token_hash text,
  p_csrf_token text,
  p_access_token text,
  p_refresh_token text,
  p_access_expires_at timestamptz,
  p_expires_at timestamptz,
  p_ip text default null,
  p_user_agent text default null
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

  if exists (select 1 from public.staff_users where id = p_customer_id) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  insert into private.customer_sessions(
    customer_id, token_hash, csrf_token, access_token, refresh_token,
    access_expires_at, ip_address, user_agent, expires_at
  ) values (
    p_customer_id, p_token_hash, p_csrf_token, p_access_token, p_refresh_token,
    p_access_expires_at, p_ip, p_user_agent, p_expires_at
  );

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.customer_session_get(
  p_server_secret text,
  p_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sess private.customer_sessions%rowtype;
  v_cust public.customers%rowtype;
  v_email_confirmed boolean := false;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_sess
  from private.customer_sessions
  where token_hash = p_token_hash
    and revoked_at is null
    and expires_at > now()
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  select * into v_cust from public.customers where id = v_sess.customer_id;
  if not found or not v_cust.is_active or (v_cust.locked_until is not null and v_cust.locked_until > now())
     or exists (select 1 from public.staff_users where id = v_cust.id) then
    update private.customer_sessions set revoked_at = now() where id = v_sess.id;
    return jsonb_build_object('ok', false, 'reason', 'inactive');
  end if;

  select (email_confirmed_at is not null) into v_email_confirmed from auth.users where id = v_cust.id;

  return jsonb_build_object(
    'ok', true,
    'session', jsonb_build_object(
      'id', v_sess.id,
      'csrfToken', v_sess.csrf_token,
      'accessToken', v_sess.access_token,
      'refreshToken', v_sess.refresh_token,
      'accessExpiresAt', v_sess.access_expires_at,
      'expiresAt', v_sess.expires_at
    ),
    'customer', jsonb_build_object(
      'id', v_cust.id,
      'fullName', v_cust.full_name,
      'email', v_cust.email,
      'contactNumber', v_cust.contact_number,
      'defaultDeliveryAddress', v_cust.default_delivery_address,
      'defaultDeliveryLandmark', v_cust.default_delivery_landmark,
      'preferredBranchId', v_cust.preferred_branch_id,
      'preferredServiceMode', v_cust.preferred_service_mode,
      'reducedMotionPref', v_cust.reduced_motion_pref,
      'emailVerified', coalesce(v_email_confirmed, false),
      'createdAt', v_cust.created_at
    )
  );
end;
$$;

create or replace function public.customer_session_refresh(
  p_server_secret text,
  p_token_hash text,
  p_access_token text,
  p_refresh_token text,
  p_access_expires_at timestamptz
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
  update private.customer_sessions
  set access_token = p_access_token,
      refresh_token = p_refresh_token,
      access_expires_at = p_access_expires_at
  where token_hash = p_token_hash and revoked_at is null;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.customer_session_revoke(
  p_server_secret text,
  p_token_hash text,
  p_ip text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sess private.customer_sessions%rowtype;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  select * into v_sess from private.customer_sessions where token_hash = p_token_hash limit 1;
  if found then
    update private.customer_sessions set revoked_at = now() where id = v_sess.id;
    insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, ip_address)
    values (v_sess.customer_id, 'customer', 'logout', 'customer', v_sess.customer_id::text, p_ip);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.customer_record_audit(
  p_server_secret text,
  p_customer_id uuid,
  p_event_type text,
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
  insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, details, ip_address)
  values (
    p_customer_id,
    'customer',
    left(coalesce(nullif(trim(p_event_type), ''), 'customer_event'), 64),
    'customer',
    coalesce(p_customer_id::text, ''),
    coalesce(p_details, '{}'::jsonb),
    p_ip
  );
  return jsonb_build_object('ok', true);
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
     or p_new_password ~ '\s'
     or p_new_password !~ '[A-Z]'
     or p_new_password !~ '[a-z]'
     or p_new_password !~ '[0-9]'
     or p_new_password !~ '[^A-Za-z0-9]' then
    return jsonb_build_object('ok', false, 'reason', 'weak-password', 'message', 'Password must be at least 12 characters with uppercase, lowercase, number, and symbol.');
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

  insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id)
  values (v_uid, 'customer', 'password_changed', 'customer', v_uid::text);

  return jsonb_build_object('ok', true);
end;
$$;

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
    'id', p_order.id,
    'customerId', p_order.customer_id,
    'orderNumber', p_order.order_number,
    'trackingToken', p_order.tracking_token,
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

create or replace function public.customer_list_orders()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_ord public.orders%rowtype;
  v_list jsonb := '[]'::jsonb;
begin
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'orders', '[]'::jsonb);
  end if;

  for v_ord in
    select * from public.orders
    where customer_id = v_uid
    order by created_at desc, id desc
    limit 100
  loop
    v_list := v_list || jsonb_build_array(private.build_order_json(v_ord));
  end loop;

  return jsonb_build_object('ok', true, 'orders', v_list);
end;
$$;

create or replace function public.customer_get_order(p_order_number text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_ord public.orders%rowtype;
begin
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'message', 'Authentication required.');
  end if;

  select * into v_ord
  from public.orders
  where customer_id = v_uid
    and upper(order_number) = upper(trim(coalesce(p_order_number, '')))
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Order not found.');
  end if;

  return jsonb_build_object('ok', true, 'order', private.build_order_json(v_ord));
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
      cancelled_reason = left(coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer'), 200)
  where id = v_order.id;

  update public.payments set status = 'voided' where order_id = v_order.id;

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
begin
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'claimed', 0);
  end if;

  if jsonb_typeof(p_tokens) <> 'array' then
    return jsonb_build_object('ok', true, 'claimed', 0);
  end if;

  for v_entry in select * from jsonb_array_elements(p_tokens)
  loop
    update public.orders
    set customer_id = v_uid
    where customer_id is null
      and upper(order_number) = upper(trim(coalesce(v_entry->>'orderNumber', '')))
      and tracking_token = trim(coalesce(v_entry->>'trackingToken', ''));
    get diagnostics v_row_count = row_count;
    v_claimed := v_claimed + v_row_count;
  end loop;

  return jsonb_build_object('ok', true, 'claimed', v_claimed);
end;
$$;

revoke all on function public.customer_register_profile(text, uuid, text, text, text, text, text) from public;
revoke all on function public.customer_auth_precheck(text, text) from public;
revoke all on function public.customer_auth_record_attempt(text, text, boolean, text, text) from public;
revoke all on function public.customer_session_create(text, uuid, text, text, text, text, timestamptz, timestamptz, text, text) from public;
revoke all on function public.customer_session_get(text, text) from public;
revoke all on function public.customer_session_refresh(text, text, text, text, timestamptz) from public;
revoke all on function public.customer_session_revoke(text, text, text) from public;
revoke all on function public.customer_record_audit(text, uuid, text, jsonb, text) from public;
revoke all on function public.customer_change_password(text) from public;
revoke all on function public.customer_list_orders() from public;
revoke all on function public.customer_get_order(text) from public;
revoke all on function public.customer_cancel_order(text, text) from public;
revoke all on function public.customer_claim_guest_orders(jsonb) from public;

grant execute on function public.customer_register_profile(text, uuid, text, text, text, text, text) to anon, authenticated;
grant execute on function public.customer_auth_precheck(text, text) to anon, authenticated;
grant execute on function public.customer_auth_record_attempt(text, text, boolean, text, text) to anon, authenticated;
grant execute on function public.customer_session_create(text, uuid, text, text, text, text, timestamptz, timestamptz, text, text) to anon, authenticated;
grant execute on function public.customer_session_get(text, text) to anon, authenticated;
grant execute on function public.customer_session_refresh(text, text, text, text, timestamptz) to anon, authenticated;
grant execute on function public.customer_session_revoke(text, text, text) to anon, authenticated;
grant execute on function public.customer_record_audit(text, uuid, text, jsonb, text) to anon, authenticated;

grant execute on function public.customer_change_password(text) to authenticated;
grant execute on function public.customer_list_orders() to authenticated;
grant execute on function public.customer_get_order(text) to authenticated;
grant execute on function public.customer_cancel_order(text, text) to authenticated;
grant execute on function public.customer_claim_guest_orders(jsonb) to authenticated;
