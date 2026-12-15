create or replace function private.fn_normalize_customer_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.email := lower(btrim(coalesce(new.email, '')));
  new.full_name := private.normalize_person_name(new.full_name);
  return new;
end;
$$;

create or replace function private.fn_normalize_order_customer_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.customer_name := private.normalize_person_name(new.customer_name);
  return new;
end;
$$;

create or replace function public.validate_promo_public(
  p_code text,
  p_branch_id text,
  p_subtotal integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_promo public.discounts%rowtype;
  v_sub integer;
  v_discount integer := 0;
begin
  v_code := upper(regexp_replace(trim(coalesce(p_code, '')), '\s+', ' ', 'g'));
  v_sub := greatest(0, coalesce(p_subtotal, 0));
  if v_code = '' then
    return jsonb_build_object('valid', false, 'reason', 'empty', 'message', 'Enter a promo code.', 'discountAmount', 0);
  end if;
  select * into v_promo from public.discounts where upper(code) = v_code limit 1;
  if not found then
    return jsonb_build_object('valid', false, 'reason', 'not-found', 'message', 'Promo code is not recognized.', 'discountAmount', 0);
  end if;
  if not v_promo.is_active then
    return jsonb_build_object('valid', false, 'reason', 'inactive', 'message', 'This promo code is no longer active.', 'discountAmount', 0);
  end if;
  if v_promo.valid_from is not null and now() < v_promo.valid_from then
    return jsonb_build_object('valid', false, 'reason', 'not-started', 'message', 'This promo code is not active yet.', 'discountAmount', 0);
  end if;
  if v_promo.valid_until is not null and now() > v_promo.valid_until then
    return jsonb_build_object('valid', false, 'reason', 'expired', 'message', 'This promo code has expired.', 'discountAmount', 0);
  end if;
  if v_promo.branch_id is not null and p_branch_id is not null and v_promo.branch_id <> p_branch_id then
    return jsonb_build_object('valid', false, 'reason', 'wrong-branch', 'message', 'This promo code is not valid at the selected branch.', 'discountAmount', 0);
  end if;
  if v_promo.max_uses is not null and v_promo.used_count >= v_promo.max_uses then
    return jsonb_build_object('valid', false, 'reason', 'usage-limit', 'message', 'This promo code has reached its redemption limit.', 'discountAmount', 0);
  end if;
  if v_sub < v_promo.min_spend_php then
    return jsonb_build_object('valid', false, 'reason', 'min-spend', 'message', 'Minimum order of ₱' || v_promo.min_spend_php || ' is required for this promo code.', 'discountAmount', 0);
  end if;
  if v_promo.discount_type = 'percent' then
    v_discount := least(v_sub, round((v_sub::numeric * v_promo.discount_value::numeric) / 100.0)::integer);
  else
    v_discount := least(v_sub, v_promo.discount_value);
  end if;
  return jsonb_build_object(
    'valid', true,
    'reason', null,
    'code', v_promo.code,
    'label', v_promo.label,
    'discountType', v_promo.discount_type,
    'discountValue', v_promo.discount_value,
    'minSpendPhp', v_promo.min_spend_php,
    'branchId', v_promo.branch_id,
    'discountAmount', v_discount,
    'message', v_promo.label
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
  v_redemp public.discount_redemptions%rowtype;
  v_allowed boolean := false;
  v_expected_tendered integer := 0;
  v_change integer := 0;
begin
  if v_uid is null or v_role is null then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized', 'message', 'Authentication required.');
  end if;

  if v_role not in ('administrator','branch_manager','cashier','kitchen_staff') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden-role', 'message', 'Role cannot update order status.');
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Order not found.');
  end if;

  if v_role in ('branch_manager','cashier','kitchen_staff') and v_order.branch_id <> v_branch_id then
    return jsonb_build_object('ok', false, 'reason', 'forbidden-branch', 'message', 'Access denied for another branch.');
  end if;

  if v_order.status in ('completed','cancelled') then
    return jsonb_build_object('ok', false, 'reason', 'terminal', 'message', 'Order is already finalized.');
  end if;

  if p_next_status = 'cancelled' then
    v_allowed := v_role in ('administrator','branch_manager','cashier') and v_order.status = 'placed';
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

    select * into v_redemp from public.discount_redemptions where order_id = v_order.id and revoked_at is null for update;
    if found then
      update public.discount_redemptions set revoked_at = now() where id = v_redemp.id;
      update public.discounts set used_count = greatest(0, used_count - 1) where id = v_redemp.discount_id;
    end if;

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

  if p_unlock and (v_target.failed_login_attempts > 0 or v_target.locked_until is not null) then
    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
    values (
      v_actor, v_actor_role, v_next_branch, 'staff_account_unlocked',
      'staff_user', v_target.id::text, jsonb_build_object('username', v_target.username)
    );
  end if;

  return jsonb_build_object('ok', true, 'userId', v_target.id);
end;
$$;

alter policy customers_admin_select on public.customers
  using ((select private.current_staff_role()) = 'administrator');

alter policy orders_select on public.orders
  using (
    (select private.current_staff_role()) in ('administrator','accountant')
    or ((select private.current_staff_role()) in ('branch_manager','cashier') and branch_id = (select private.current_staff_branch_id()))
    or (
      (select private.current_staff_role()) = 'kitchen_staff'
      and branch_id = (select private.current_staff_branch_id())
      and status in ('received','preparing','ready_for_pickup','ready_for_delivery')
    )
  );

alter policy order_items_select on public.order_items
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

revoke delete on
  public.branches,
  public.categories,
  public.menu_items,
  public.menu_item_variants,
  public.menu_item_options,
  public.branch_menu_items,
  public.ingredients,
  public.menu_item_ingredients,
  public.suppliers,
  public.purchase_orders,
  public.purchase_order_items
from authenticated;
