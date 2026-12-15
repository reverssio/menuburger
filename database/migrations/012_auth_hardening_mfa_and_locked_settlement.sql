create or replace function private.normalize_person_name(p_raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_clean text := regexp_replace(btrim(coalesce(p_raw, '')), '\s+', ' ', 'g');
  v_words text[];
  v_word text;
  v_lower text;
  v_sub text[];
  v_seg text;
  v_apos text[];
  v_ap text;
  v_out text[] := '{}';
  v_hyph_out text[];
  v_apos_out text[];
  v_idx integer := 0;
  v_particles text[] := array['de', 'del', 'dela', 'la', 'las', 'los', 'da', 'dos', 'das', 'van', 'von', 'der', 'den', 'y'];
  v_romans text[] := array['ii', 'iii', 'iv', 'vi', 'vii', 'viii'];
  v_res text;
begin
  if v_clean = '' then
    return '';
  end if;

  v_words := regexp_split_to_array(v_clean, ' ');
  for v_idx in 1..array_length(v_words, 1) loop
    v_word := v_words[v_idx];
    v_lower := lower(v_word);

    if v_idx > 1 and v_lower = any(v_particles) then
      v_res := v_lower;
    elsif v_idx > 1 and v_lower = any(v_romans) then
      v_res := upper(v_word);
    elsif v_idx > 1 and v_lower in ('jr', 'jr.') then
      v_res := case when right(v_word, 1) = '.' then 'Jr.' else 'Jr' end;
    elsif v_idx > 1 and v_lower in ('sr', 'sr.') then
      v_res := case when right(v_word, 1) = '.' then 'Sr.' else 'Sr' end;
    else
      v_hyph_out := '{}';
      v_sub := string_to_array(v_word, '-');
      for i in 1..array_length(v_sub, 1) loop
        v_seg := v_sub[i];
        v_apos_out := '{}';
        v_apos := string_to_array(replace(v_seg, E'\u2019', ''''), '''');
        for j in 1..array_length(v_apos, 1) loop
          v_ap := v_apos[j];
          if v_ap = '' then
            v_apos_out := array_append(v_apos_out, '');
          else
            v_apos_out := array_append(v_apos_out, upper(substring(v_ap from 1 for 1)) || lower(substring(v_ap from 2)));
          end if;
        end loop;
        v_hyph_out := array_append(v_hyph_out, array_to_string(v_apos_out, ''''));
      end loop;
      v_res := array_to_string(v_hyph_out, '-');
    end if;

    v_out := array_append(v_out, v_res);
  end loop;

  return left(array_to_string(v_out, ' '), 80);
end;
$$;

update public.customers
set email = lower(btrim(email)),
    full_name = private.normalize_person_name(full_name)
where email <> lower(btrim(email))
   or full_name <> private.normalize_person_name(full_name);

update public.orders
set customer_name = private.normalize_person_name(customer_name)
where customer_name <> private.normalize_person_name(customer_name);

update public.staff_users
set email = lower(btrim(email))
where email <> lower(btrim(email));

create unique index if not exists uq_customers_email_lower on public.customers (lower(btrim(email)));
create unique index if not exists uq_staff_users_email_lower on public.staff_users (lower(btrim(email)));

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_customers_email_normalized'
      and conrelid = 'public.customers'::regclass
  ) then
    alter table public.customers
      add constraint chk_customers_email_normalized
      check (email = lower(btrim(email)));
  end if;
end $$;

alter table public.customers
  add column if not exists theme_pref text not null default 'default';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_customers_theme_pref'
      and conrelid = 'public.customers'::regclass
  ) then
    alter table public.customers
      add constraint chk_customers_theme_pref
      check (theme_pref in ('default', 'liquid-glass', 'dark'));
  end if;
end $$;

create or replace function private.fn_normalize_customer_row()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.email := lower(btrim(coalesce(new.email, '')));
  new.full_name := private.normalize_person_name(new.full_name);
  return new;
end;
$$;

create or replace trigger trg_customers_normalize_row
  before insert or update on public.customers
  for each row execute function private.fn_normalize_customer_row();

create or replace function private.fn_normalize_order_customer_name()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.customer_name := private.normalize_person_name(new.customer_name);
  return new;
end;
$$;

create or replace trigger trg_orders_normalize_customer_name
  before insert or update of customer_name on public.orders
  for each row execute function private.fn_normalize_order_customer_name();

create table if not exists private.customer_mfa_settings (
  customer_id uuid primary key references public.customers(id) on delete cascade,
  enabled boolean not null default false,
  enabled_at timestamptz,
  updated_at timestamptz not null default now()
);

create or replace trigger trg_customer_mfa_settings_updated_at
  before update on private.customer_mfa_settings
  for each row execute function private.fn_set_updated_at();

create table if not exists private.customer_mfa_challenges (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  token_hash text unique not null,
  purpose text not null check (purpose in ('login', 'enable', 'disable')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 10),
  resend_count integer not null default 0 check (resend_count >= 0),
  last_sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  ip_address text,
  created_at timestamptz not null default now()
);

create index if not exists idx_customer_mfa_challenges_customer on private.customer_mfa_challenges (customer_id, purpose);
create index if not exists idx_customer_mfa_challenges_expires on private.customer_mfa_challenges (expires_at);

create table if not exists private.customer_recovery_codes (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_customer_recovery_codes_customer on private.customer_recovery_codes (customer_id);
create unique index if not exists uq_customer_recovery_codes_hash on private.customer_recovery_codes (customer_id, code_hash);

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
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_cust public.customers%rowtype;
  v_auth_id uuid := null;
  v_email_confirmed boolean := false;
  v_has_password boolean := false;
  v_providers text[] := '{}';
  v_mfa_enabled boolean := false;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  if v_email = '' then
    return jsonb_build_object('ok', true, 'found', false, 'allowed', false);
  end if;

  if exists (select 1 from public.staff_users where lower(btrim(email)) = v_email) then
    return jsonb_build_object('ok', true, 'found', false, 'allowed', false, 'blocked', 'staff');
  end if;

  select u.id, (u.email_confirmed_at is not null), (coalesce(u.encrypted_password, '') <> '')
  into v_auth_id, v_email_confirmed, v_has_password
  from auth.users u
  where lower(btrim(coalesce(u.email, ''))) = v_email
  limit 1;

  if v_auth_id is not null then
    select coalesce(array_agg(distinct i.provider::text), '{}')
    into v_providers
    from auth.identities i
    where i.user_id = v_auth_id;
  end if;

  select * into v_cust from public.customers where lower(btrim(email)) = v_email limit 1;
  if not found then
    if v_auth_id is not null then
      return jsonb_build_object(
        'ok', true,
        'found', true,
        'allowed', false,
        'authOnly', true,
        'customerId', v_auth_id,
        'email', v_email,
        'emailConfirmed', v_email_confirmed,
        'hasPassword', v_has_password,
        'providers', to_jsonb(v_providers),
        'twoFactorEnabled', false
      );
    end if;
    return jsonb_build_object('ok', true, 'found', false, 'allowed', false);
  end if;

  select coalesce(m.enabled, false)
  into v_mfa_enabled
  from private.customer_mfa_settings m
  where m.customer_id = v_cust.id;

  if not v_cust.is_active then
    return jsonb_build_object(
      'ok', true,
      'found', true,
      'allowed', false,
      'reason', 'deactivated',
      'customerId', v_cust.id,
      'emailConfirmed', v_email_confirmed,
      'hasPassword', v_has_password,
      'providers', to_jsonb(v_providers),
      'twoFactorEnabled', coalesce(v_mfa_enabled, false)
    );
  end if;

  if v_cust.locked_until is not null and v_cust.locked_until > now() then
    return jsonb_build_object(
      'ok', true,
      'found', true,
      'allowed', false,
      'reason', 'locked',
      'lockedUntil', v_cust.locked_until,
      'customerId', v_cust.id,
      'emailConfirmed', v_email_confirmed,
      'hasPassword', v_has_password,
      'providers', to_jsonb(v_providers),
      'twoFactorEnabled', coalesce(v_mfa_enabled, false)
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'found', true,
    'allowed', true,
    'customerId', v_cust.id,
    'email', v_cust.email,
    'fullName', v_cust.full_name,
    'contactNumber', v_cust.contact_number,
    'emailConfirmed', v_email_confirmed,
    'hasPassword', v_has_password,
    'providers', to_jsonb(v_providers),
    'twoFactorEnabled', coalesce(v_mfa_enabled, false)
  );
end;
$$;

create or replace function public.staff_advance_order_status(
  p_order_id bigint,
  p_next_status text,
  p_note text default '',
  p_amount_tendered_php integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text := private.current_staff_role();
  v_branch_id text := private.current_staff_branch_id();
  v_order public.orders%rowtype;
  v_allowed boolean := false;
  v_expected_tendered integer := 0;
  v_change integer := 0;
begin
  if v_uid is null or v_role is null then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'message', 'Authentication required.');
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Order not found.');
  end if;

  if v_role in ('branch_manager','cashier','kitchen_staff') and v_order.branch_id <> v_branch_id then
    return jsonb_build_object('ok', false, 'reason', 'forbidden-branch', 'message', 'Access denied for another branch.');
  end if;

  if v_role not in ('administrator','branch_manager','cashier','kitchen_staff') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden-role', 'message', 'Role cannot update order status.');
  end if;

  if v_order.status in ('completed','cancelled') then
    return jsonb_build_object('ok', false, 'reason', 'terminal', 'message', 'Order is already finalized.');
  end if;

  if p_next_status = 'cancelled' then
    v_allowed := v_role in ('administrator','branch_manager','cashier');
  elsif v_order.status = 'placed' and p_next_status = 'received' then
    v_allowed := v_role in ('administrator','branch_manager','cashier');
  elsif v_order.status = 'received' and p_next_status = 'preparing' then
    v_allowed := v_role in ('administrator','branch_manager','kitchen_staff');
  elsif v_order.status = 'preparing' and v_order.order_type = 'pickup' and p_next_status = 'ready_for_pickup' then
    v_allowed := v_role in ('administrator','branch_manager','kitchen_staff');
  elsif v_order.status = 'preparing' and v_order.order_type = 'delivery' and p_next_status = 'ready_for_delivery' then
    v_allowed := v_role in ('administrator','branch_manager','kitchen_staff');
  elsif v_order.status = 'ready_for_delivery' and v_order.order_type = 'delivery' and p_next_status = 'out_for_delivery' then
    v_allowed := v_role in ('administrator','branch_manager','cashier');
  elsif ((v_order.status = 'ready_for_pickup' and v_order.order_type = 'pickup')
      or (v_order.status = 'out_for_delivery' and v_order.order_type = 'delivery'))
      and p_next_status = 'completed' then
    v_allowed := v_role in ('administrator','branch_manager','cashier');
  end if;

  if not v_allowed then
    return jsonb_build_object('ok', false, 'reason', 'invalid-transition', 'message', 'Transition from ' || v_order.status || ' to ' || p_next_status || ' is not permitted for your role.');
  end if;

  if p_next_status = 'cancelled' then
    update public.orders
    set status = 'cancelled',
        payment_status = 'voided',
        cancelled_reason = left(coalesce(nullif(trim(p_note), ''), 'Cancelled by staff'), 200),
        handled_by = v_uid
    where id = v_order.id;

    update public.payments set status = 'voided' where order_id = v_order.id;
    perform private.restock_order_inventory(v_order, v_uid, 'Restocked after staff cancellation');
  elsif p_next_status = 'completed' then
    v_expected_tendered := case
      when v_order.order_type = 'delivery'
        and v_order.cash_change_for_php is not null
        and v_order.cash_change_for_php >= v_order.total_php
      then v_order.cash_change_for_php
      else v_order.total_php
    end;

    if p_amount_tendered_php is not null and p_amount_tendered_php <> v_expected_tendered then
      return jsonb_build_object(
        'ok', false,
        'reason', 'amount-locked',
        'message', 'Amount tendered is locked to the order amount and cannot be changed.'
      );
    end if;

    v_change := greatest(0, v_expected_tendered - v_order.total_php);
    update public.orders
    set status = 'completed',
        payment_status = 'paid',
        handled_by = v_uid
    where id = v_order.id;

    update public.payments
    set status = 'paid',
        amount_tendered_php = v_expected_tendered,
        change_given_php = v_change,
        collected_by = v_uid,
        paid_at = now()
    where order_id = v_order.id;

    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
    values (
      v_uid, v_role, v_order.branch_id, 'payment_collected', 'payment', v_order.order_number,
      jsonb_build_object(
        'method', v_order.payment_method,
        'amount_due_php', v_order.total_php,
        'amount_tendered_php', v_expected_tendered,
        'change_given_php', v_change
      )
    );
  else
    update public.orders
    set status = p_next_status,
        handled_by = v_uid
    where id = v_order.id;
  end if;

  insert into public.order_status_history(order_id, status, actor_user_id, note)
  values (v_order.id, p_next_status, v_uid, nullif(left(trim(coalesce(p_note, '')), 200), ''));

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, v_role, v_order.branch_id, 'order_status_changed', 'order', v_order.order_number,
    jsonb_build_object('from', v_order.status, 'to', p_next_status, 'note', coalesce(p_note, ''))
  );

  return jsonb_build_object(
    'ok', true,
    'orderId', v_order.id,
    'orderNumber', v_order.order_number,
    'status', p_next_status,
    'amountTenderedPhp', case when p_next_status = 'completed' then v_expected_tendered else null end,
    'changeGivenPhp', case when p_next_status = 'completed' then v_change else null end
  );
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

  update private.customer_mfa_challenges
  set consumed_at = now()
  where customer_id = p_customer_id
    and consumed_at is null;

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

create or replace function public.customer_mfa_get_status(
  p_server_secret text,
  p_customer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean := false;
  v_enabled_at timestamptz := null;
  v_remaining integer := 0;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select enabled, enabled_at
  into v_enabled, v_enabled_at
  from private.customer_mfa_settings
  where customer_id = p_customer_id;

  select count(*)::integer
  into v_remaining
  from private.customer_recovery_codes
  where customer_id = p_customer_id and used_at is null;

  return jsonb_build_object(
    'ok', true,
    'enabled', coalesce(v_enabled, false),
    'enabledAt', v_enabled_at,
    'recoveryCodesRemaining', coalesce(v_remaining, 0)
  );
end;
$$;

create or replace function public.customer_mfa_challenge_create(
  p_server_secret text,
  p_customer_id uuid,
  p_token_hash text,
  p_purpose text,
  p_ttl_seconds integer default 600,
  p_ip text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ttl integer := greatest(60, least(1800, coalesce(p_ttl_seconds, 600)));
  v_expires timestamptz := now() + make_interval(secs => v_ttl);
  v_id uuid;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  if p_customer_id is null or coalesce(p_token_hash, '') = '' or p_purpose not in ('login', 'enable', 'disable') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input');
  end if;

  update private.customer_mfa_challenges
  set consumed_at = now()
  where customer_id = p_customer_id
    and purpose = p_purpose
    and consumed_at is null;

  insert into private.customer_mfa_challenges(customer_id, token_hash, purpose, expires_at, ip_address)
  values (p_customer_id, p_token_hash, p_purpose, v_expires, left(coalesce(p_ip, ''), 64))
  returning id into v_id;

  return jsonb_build_object('ok', true, 'challengeId', v_id, 'expiresAt', v_expires);
end;
$$;

create or replace function public.customer_mfa_challenge_get(
  p_server_secret text,
  p_token_hash text,
  p_purpose text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.customer_mfa_challenges%rowtype;
  v_cust public.customers%rowtype;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_row
  from private.customer_mfa_challenges
  where token_hash = p_token_hash
    and purpose = p_purpose
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  if v_row.consumed_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'consumed');
  end if;

  if v_row.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;

  if v_row.attempts >= v_row.max_attempts then
    return jsonb_build_object('ok', false, 'reason', 'max-attempts');
  end if;

  select * into v_cust from public.customers where id = v_row.customer_id and is_active = true limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  return jsonb_build_object(
    'ok', true,
    'challengeId', v_row.id,
    'customerId', v_cust.id,
    'email', v_cust.email,
    'fullName', v_cust.full_name,
    'attempts', v_row.attempts,
    'maxAttempts', v_row.max_attempts,
    'resendCount', v_row.resend_count,
    'lastSentAt', v_row.last_sent_at,
    'expiresAt', v_row.expires_at
  );
end;
$$;

create or replace function public.customer_mfa_challenge_record_failure(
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
  v_row private.customer_mfa_challenges%rowtype;
  v_next integer;
  v_locked boolean := false;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_row
  from private.customer_mfa_challenges
  where token_hash = p_token_hash
    and consumed_at is null
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  v_next := v_row.attempts + 1;
  v_locked := v_next >= v_row.max_attempts;

  update private.customer_mfa_challenges
  set attempts = v_next,
      consumed_at = case when v_locked then now() else null end
  where id = v_row.id;

  insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, details, ip_address)
  values (
    v_row.customer_id,
    'customer',
    'mfa_failed',
    'customer_mfa',
    v_row.customer_id::text,
    jsonb_build_object('purpose', v_row.purpose, 'attempts', v_next, 'locked', v_locked),
    left(coalesce(p_ip, ''), 64)
  );

  return jsonb_build_object(
    'ok', true,
    'attempts', v_next,
    'remaining', greatest(0, v_row.max_attempts - v_next),
    'locked', v_locked
  );
end;
$$;

create or replace function public.customer_mfa_challenge_touch_resend(
  p_server_secret text,
  p_token_hash text,
  p_cooldown_seconds integer default 60
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.customer_mfa_challenges%rowtype;
  v_elapsed integer;
  v_cd integer := greatest(15, least(300, coalesce(p_cooldown_seconds, 60)));
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_row
  from private.customer_mfa_challenges
  where token_hash = p_token_hash
    and consumed_at is null
    and expires_at > now()
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  if v_row.resend_count >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'max-resends');
  end if;

  v_elapsed := floor(extract(epoch from (now() - v_row.last_sent_at)))::integer;
  if v_elapsed < v_cd then
    return jsonb_build_object('ok', false, 'reason', 'cooldown', 'retryAfterSec', greatest(1, v_cd - v_elapsed));
  end if;

  update private.customer_mfa_challenges
  set resend_count = v_row.resend_count + 1,
      last_sent_at = now()
  where id = v_row.id;

  return jsonb_build_object('ok', true, 'resendCount', v_row.resend_count + 1);
end;
$$;

create or replace function public.customer_mfa_challenge_consume(
  p_server_secret text,
  p_token_hash text,
  p_ip text default null,
  p_event_type text default 'mfa_login_verified'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.customer_mfa_challenges%rowtype;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  update private.customer_mfa_challenges
  set consumed_at = now()
  where token_hash = p_token_hash
    and consumed_at is null
    and expires_at > now()
    and attempts < max_attempts
  returning * into v_row;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid-challenge');
  end if;

  insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, details, ip_address)
  values (
    v_row.customer_id,
    'customer',
    coalesce(nullif(p_event_type, ''), 'mfa_login_verified'),
    'customer_mfa',
    v_row.customer_id::text,
    jsonb_build_object('purpose', v_row.purpose),
    left(coalesce(p_ip, ''), 64)
  );

  return jsonb_build_object('ok', true, 'customerId', v_row.customer_id);
end;
$$;

create or replace function public.customer_mfa_set_enabled(
  p_server_secret text,
  p_customer_id uuid,
  p_enabled boolean,
  p_recovery_hashes text[] default null,
  p_ip text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  if p_customer_id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input');
  end if;

  insert into private.customer_mfa_settings(customer_id, enabled, enabled_at)
  values (p_customer_id, p_enabled, case when p_enabled then now() else null end)
  on conflict (customer_id) do update
    set enabled = excluded.enabled,
        enabled_at = case when excluded.enabled then coalesce(private.customer_mfa_settings.enabled_at, now()) else null end,
        updated_at = now();

  update private.customer_recovery_codes
  set used_at = now()
  where customer_id = p_customer_id and used_at is null;

  if p_enabled and p_recovery_hashes is not null then
    foreach v_hash in array p_recovery_hashes loop
      if coalesce(v_hash, '') <> '' then
        insert into private.customer_recovery_codes(customer_id, code_hash)
        values (p_customer_id, v_hash)
        on conflict do nothing;
      end if;
    end loop;
  end if;

  insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, details, ip_address)
  values (
    p_customer_id,
    'customer',
    case when p_enabled then 'mfa_enabled' else 'mfa_disabled' end,
    'customer_mfa',
    p_customer_id::text,
    jsonb_build_object('enabled', p_enabled),
    left(coalesce(p_ip, ''), 64)
  );

  return jsonb_build_object('ok', true, 'enabled', p_enabled);
end;
$$;

create or replace function public.customer_mfa_consume_recovery_code(
  p_server_secret text,
  p_customer_id uuid,
  p_code_hash text,
  p_ip text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_remaining integer := 0;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  update private.customer_recovery_codes
  set used_at = now()
  where customer_id = p_customer_id
    and code_hash = p_code_hash
    and used_at is null
  returning id into v_id;

  if v_id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid-code');
  end if;

  select count(*)::integer
  into v_remaining
  from private.customer_recovery_codes
  where customer_id = p_customer_id and used_at is null;

  insert into public.audit_logs(actor_customer_id, actor_role, event_type, entity_type, entity_id, details, ip_address)
  values (
    p_customer_id,
    'customer',
    'mfa_recovery_used',
    'customer_mfa',
    p_customer_id::text,
    jsonb_build_object('remaining', v_remaining),
    left(coalesce(p_ip, ''), 64)
  );

  return jsonb_build_object('ok', true, 'remaining', v_remaining);
end;
$$;

revoke all on function private.normalize_person_name(text) from public;
revoke all on function public.customer_mfa_get_status(text, uuid) from public;
revoke all on function public.customer_mfa_challenge_create(text, uuid, text, text, integer, text) from public;
revoke all on function public.customer_mfa_challenge_get(text, text, text) from public;
revoke all on function public.customer_mfa_challenge_record_failure(text, text, text) from public;
revoke all on function public.customer_mfa_challenge_touch_resend(text, text, integer) from public;
revoke all on function public.customer_mfa_challenge_consume(text, text, text, text) from public;
revoke all on function public.customer_mfa_set_enabled(text, uuid, boolean, text[], text) from public;
revoke all on function public.customer_mfa_consume_recovery_code(text, uuid, text, text) from public;

grant execute on function public.customer_mfa_get_status(text, uuid) to anon, authenticated;
grant execute on function public.customer_mfa_challenge_create(text, uuid, text, text, integer, text) to anon, authenticated;
grant execute on function public.customer_mfa_challenge_get(text, text, text) to anon, authenticated;
grant execute on function public.customer_mfa_challenge_record_failure(text, text, text) to anon, authenticated;
grant execute on function public.customer_mfa_challenge_touch_resend(text, text, integer) to anon, authenticated;
grant execute on function public.customer_mfa_challenge_consume(text, text, text, text) to anon, authenticated;
grant execute on function public.customer_mfa_set_enabled(text, uuid, boolean, text[], text) to anon, authenticated;
grant execute on function public.customer_mfa_consume_recovery_code(text, uuid, text, text) to anon, authenticated;
