create or replace function private.verify_server_secret(p_secret text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stored text;
begin
  select value into v_stored from private.server_config where key = 'session_secret';
  if v_stored is null or p_secret is null then
    return false;
  end if;
  return v_stored = p_secret;
end;
$$;

create or replace function private.current_staff_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select su.role_code
  from public.staff_users su
  where su.id = (select auth.uid())
    and su.is_active = true
    and (su.locked_until is null or su.locked_until <= now())
  limit 1;
$$;

create or replace function private.current_staff_branch_id()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select su.branch_id
  from public.staff_users su
  where su.id = (select auth.uid())
    and su.is_active = true
    and (su.locked_until is null or su.locked_until <= now())
  limit 1;
$$;

create or replace function private.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_users su
    where su.id = (select auth.uid())
      and su.is_active = true
      and (su.locked_until is null or su.locked_until <= now())
  );
$$;

create or replace function private.fn_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger trg_branches_updated_at before update on public.branches for each row execute function private.fn_set_updated_at();
create trigger trg_staff_users_updated_at before update on public.staff_users for each row execute function private.fn_set_updated_at();
create trigger trg_menu_items_updated_at before update on public.menu_items for each row execute function private.fn_set_updated_at();
create trigger trg_branch_menu_items_updated_at before update on public.branch_menu_items for each row execute function private.fn_set_updated_at();
create trigger trg_ingredients_updated_at before update on public.ingredients for each row execute function private.fn_set_updated_at();
create trigger trg_branch_inventory_updated_at before update on public.branch_inventory for each row execute function private.fn_set_updated_at();
create trigger trg_suppliers_updated_at before update on public.suppliers for each row execute function private.fn_set_updated_at();
create trigger trg_purchase_orders_updated_at before update on public.purchase_orders for each row execute function private.fn_set_updated_at();
create trigger trg_discounts_updated_at before update on public.discounts for each row execute function private.fn_set_updated_at();
create trigger trg_orders_updated_at before update on public.orders for each row execute function private.fn_set_updated_at();

create or replace function private.fn_log_base_price_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_role text;
begin
  if old.base_price_php is distinct from new.base_price_php then
    v_actor := (select auth.uid());
    select role_code into v_role from public.staff_users where id = v_actor;
    insert into public.price_change_logs(menu_item_id, variant_key, branch_id, old_price_php, new_price_php, changed_by, reason)
    values (new.id, null, null, old.base_price_php, new.base_price_php, v_actor, 'Base price updated');
    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
    values (v_actor, v_role, null, 'price_changed', 'menu_item', new.id, jsonb_build_object('old_price_php', old.base_price_php, 'new_price_php', new.base_price_php));
  end if;
  return new;
end;
$$;

create trigger trg_menu_items_price_audit after update on public.menu_items for each row execute function private.fn_log_base_price_change();

create or replace function private.fn_log_variant_price_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_role text;
begin
  if old.price_php is distinct from new.price_php then
    v_actor := (select auth.uid());
    select role_code into v_role from public.staff_users where id = v_actor;
    insert into public.price_change_logs(menu_item_id, variant_key, branch_id, old_price_php, new_price_php, changed_by, reason)
    values (new.menu_item_id, new.variant_key, null, old.price_php, new.price_php, v_actor, 'Variant price updated');
    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
    values (v_actor, v_role, null, 'price_changed', 'menu_item_variant', new.id, jsonb_build_object('menu_item_id', new.menu_item_id, 'variant_key', new.variant_key, 'old_price_php', old.price_php, 'new_price_php', new.price_php));
  end if;
  return new;
end;
$$;

create trigger trg_menu_item_variants_price_audit after update on public.menu_item_variants for each row execute function private.fn_log_variant_price_change();

create or replace function private.fn_log_branch_price_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_role text;
begin
  if old.price_override_php is distinct from new.price_override_php then
    v_actor := (select auth.uid());
    select role_code into v_role from public.staff_users where id = v_actor;
    insert into public.price_change_logs(menu_item_id, variant_key, branch_id, old_price_php, new_price_php, changed_by, reason)
    values (new.menu_item_id, null, new.branch_id, old.price_override_php, new.price_override_php, v_actor, 'Branch price override updated');
    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
    values (v_actor, v_role, new.branch_id, 'price_changed', 'branch_menu_item', new.branch_id || ':' || new.menu_item_id, jsonb_build_object('old_price_php', old.price_override_php, 'new_price_php', new.price_override_php));
  end if;
  return new;
end;
$$;

create trigger trg_branch_menu_items_price_audit after update on public.branch_menu_items for each row execute function private.fn_log_branch_price_change();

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

create or replace function public.place_customer_order(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_idem text := nullif(trim(coalesce(p_payload->>'idempotencyKey', '')), '');
  v_existing public.orders%rowtype;
  v_branch public.branches%rowtype;
  v_branch_id text := trim(coalesce(p_payload->>'branchId', ''));
  v_order_type text := lower(trim(coalesce(p_payload->>'orderType', '')));
  v_payment_method text := lower(trim(coalesce(p_payload->>'paymentMethod', '')));
  v_customer_name text := trim(coalesce(p_payload->>'customerName', ''));
  v_customer_mobile text := trim(coalesce(p_payload->>'customerMobile', ''));
  v_delivery_address text := nullif(trim(coalesce(p_payload->>'deliveryAddress', '')), '');
  v_delivery_landmark text := nullif(trim(coalesce(p_payload->>'deliveryLandmark', '')), '');
  v_cash_change_for integer := case when nullif(trim(coalesce(p_payload->>'cashChangeFor', '')), '') is not null then (p_payload->>'cashChangeFor')::integer else null end;
  v_order_note text := left(trim(coalesce(p_payload->>'orderNote', '')), 200);
  v_promo_code text := upper(trim(coalesce(p_payload->>'promoCode', '')));
  v_sc_pwd text := lower(trim(coalesce(p_payload->>'seniorPwdType', '')));
  v_items jsonb := coalesce(p_payload->'items', '[]'::jsonb);
  v_item jsonb;
  v_mi public.menu_items%rowtype;
  v_bmi public.branch_menu_items%rowtype;
  v_var public.menu_item_variants%rowtype;
  v_qty integer;
  v_unit_price integer;
  v_line_total integer;
  v_subtotal integer := 0;
  v_delivery_fee integer := 0;
  v_discount_type text := null;
  v_discount_code text := null;
  v_discount_label text := null;
  v_discount_amount integer := 0;
  v_vat_exempt boolean := false;
  v_vat_included integer := 0;
  v_total integer := 0;
  v_promo_res jsonb;
  v_order_id bigint;
  v_order_number text;
  v_tracking_token text;
  v_bom record;
  v_inv public.branch_inventory%rowtype;
  v_need numeric(12,3);
  v_new_balance numeric(12,3);
  v_excluded jsonb;
  v_addins jsonb;
  v_variant_key text;
  v_variant_label text;
  v_summary text;
  v_special_req text;
  v_ing_name text;
begin
  if v_idem is not null then
    select * into v_existing from public.orders where idempotency_key = v_idem limit 1;
    if found then
      return public.get_customer_order(v_existing.order_number, v_existing.tracking_token);
    end if;
  end if;

  select * into v_branch from public.branches where id = v_branch_id and is_active = true;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid-branch', 'message', 'Choose a valid MenuBurger branch.');
  end if;

  if v_order_type not in ('delivery','pickup') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-order-type', 'message', 'Choose Delivery or Pick-up.');
  end if;

  if (v_order_type = 'delivery' and v_payment_method <> 'cash')
     or (v_order_type = 'pickup' and v_payment_method not in ('cash','pay_at_counter')) then
    return jsonb_build_object('ok', false, 'reason', 'invalid-payment', 'message', 'Selected payment method is not allowed for this order type.');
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
  end if;

  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'empty-cart', 'message', 'Add at least one item before placing your order.');
  end if;

  for v_item in select * from jsonb_array_elements(v_items)
  loop
    v_qty := coalesce((v_item->>'qty')::integer, 0);
    if v_qty < 1 or v_qty > 20 then
      return jsonb_build_object('ok', false, 'reason', 'invalid-qty', 'message', 'Item quantities must be between 1 and 20.');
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

  if v_sc_pwd in ('senior','pwd') then
    v_discount_type := v_sc_pwd;
    v_discount_label := case when v_sc_pwd = 'senior' then 'Senior Citizen (20% + VAT-exempt)' else 'PWD (20% + VAT-exempt)' end;
    v_vat_exempt := true;
    v_vat_included := 0;
    v_total := round((v_subtotal::numeric / 1.12) * 0.80)::integer;
    v_discount_amount := v_subtotal - v_total;
    v_total := v_total + v_delivery_fee;
  elsif v_promo_code <> '' then
    v_promo_res := public.validate_promo_public(v_promo_code, v_branch.id, v_subtotal);
    if coalesce((v_promo_res->>'valid')::boolean, false) then
      v_discount_type := 'promo';
      v_discount_code := v_promo_res->>'code';
      v_discount_label := v_promo_res->>'label';
      v_discount_amount := (v_promo_res->>'discountAmount')::integer;
      v_total := greatest(0, v_subtotal - v_discount_amount);
      v_vat_included := round((v_total::numeric * 12.0) / 112.0)::integer;
      v_total := v_total + v_delivery_fee;
    else
      return jsonb_build_object('ok', false, 'reason', 'invalid-promo', 'message', coalesce(v_promo_res->>'message', 'Invalid promo code.'));
    end if;
  else
    v_vat_included := round((v_subtotal::numeric * 12.0) / 112.0)::integer;
    v_total := v_subtotal + v_delivery_fee;
  end if;

  if v_payment_method = 'cash' and v_cash_change_for is not null and v_cash_change_for < v_total then
    return jsonb_build_object('ok', false, 'reason', 'invalid-cash', 'message', 'Cash amount must be at least the order total.');
  end if;

  v_order_number := 'MB-' || lpad(((floor(random() * 9000) + 1000)::integer)::text, 4, '0');
  while exists (select 1 from public.orders where order_number = v_order_number) loop
    v_order_number := 'MB-' || lpad(((floor(random() * 9000) + 1000)::integer)::text, 4, '0');
  end loop;
  v_tracking_token := encode(extensions.gen_random_bytes(16), 'hex');

  insert into public.orders (
    order_number, tracking_token, idempotency_key, branch_id, order_type, payment_method,
    payment_status, status, customer_name, customer_mobile, delivery_address, delivery_landmark,
    cash_change_for_php, order_note, discount_type, discount_code, discount_label,
    subtotal_php, delivery_fee_php, discount_amount_php, vat_exempt, vat_included_php, total_php
  ) values (
    v_order_number, v_tracking_token, v_idem, v_branch.id, v_order_type, v_payment_method,
    'unpaid', 'placed', v_customer_name, v_customer_mobile, v_delivery_address, v_delivery_landmark,
    case when v_payment_method = 'cash' then v_cash_change_for else null end,
    v_order_note, v_discount_type, v_discount_code, v_discount_label,
    v_subtotal, v_delivery_fee, v_discount_amount, v_vat_exempt, v_vat_included, v_total
  ) returning id into v_order_id;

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
    v_excluded := coalesce(v_item->'excluded', '[]'::jsonb);
    v_addins := coalesce(v_item->'addins', '[]'::jsonb);
    v_summary := left(trim(coalesce(v_item->>'summary', '')), 240);
    v_special_req := left(trim(coalesce(v_item->>'note', '')), 100);

    insert into public.order_items (
      order_id, menu_item_id, product_name, variant_key, variant_label,
      excluded_option_keys, addin_option_keys, customization_summary, special_request,
      unit_price_php, quantity, line_total_php
    ) values (
      v_order_id, v_mi.id, v_mi.name, v_variant_key, v_variant_label,
      v_excluded, v_addins, v_summary, v_special_req,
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
      if v_bom.removable_option_key is not null and v_excluded ? v_bom.removable_option_key then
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

  insert into public.audit_logs(branch_id, event_type, entity_type, entity_id, details)
  values (
    v_branch.id, 'order_placed', 'order', v_order_number,
    jsonb_build_object('order_type', v_order_type, 'payment_method', v_payment_method, 'total_php', v_total)
  );

  return public.get_customer_order(v_order_number, v_tracking_token);
exception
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
  v_branch public.branches%rowtype;
  v_items jsonb;
  v_history jsonb;
begin
  select * into v_order
  from public.orders
  where upper(order_number) = upper(trim(coalesce(p_order_number, '')))
    and tracking_token = trim(coalesce(p_tracking_token, ''))
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Order not found.');
  end if;

  select * into v_branch from public.branches where id = v_order.branch_id;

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
    'imageLg', mi.image_lg
  ) order by oi.id), '[]'::jsonb)
  into v_items
  from public.order_items oi
  left join public.menu_items mi on mi.id = oi.menu_item_id
  where oi.order_id = v_order.id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'status', h.status,
    'note', h.note,
    'at', h.created_at
  ) order by h.created_at asc, h.id asc), '[]'::jsonb)
  into v_history
  from public.order_status_history h
  where h.order_id = v_order.id;

  return jsonb_build_object(
    'ok', true,
    'order', jsonb_build_object(
      'id', v_order.id,
      'orderNumber', v_order.order_number,
      'trackingToken', v_order.tracking_token,
      'branch', jsonb_build_object(
        'id', v_branch.id,
        'name', v_branch.name,
        'shortName', v_branch.short_name,
        'address', v_branch.address,
        'phone', v_branch.phone,
        'deliveryFeePhp', v_branch.delivery_fee_php
      ),
      'orderType', v_order.order_type,
      'paymentMethod', v_order.payment_method,
      'paymentStatus', v_order.payment_status,
      'status', v_order.status,
      'customer', jsonb_build_object(
        'name', v_order.customer_name,
        'mobile', v_order.customer_mobile,
        'deliveryAddress', v_order.delivery_address,
        'deliveryLandmark', v_order.delivery_landmark,
        'cashChangeFor', v_order.cash_change_for_php
      ),
      'orderNote', v_order.order_note,
      'discount', case when v_order.discount_type is not null then jsonb_build_object(
        'type', v_order.discount_type,
        'code', v_order.discount_code,
        'label', v_order.discount_label,
        'amount', v_order.discount_amount_php,
        'vatExempt', v_order.vat_exempt
      ) else null end,
      'totals', jsonb_build_object(
        'subtotal', v_order.subtotal_php,
        'deliveryFeePhp', v_order.delivery_fee_php,
        'discountAmount', v_order.discount_amount_php,
        'vatExempt', v_order.vat_exempt,
        'vatIncluded', v_order.vat_included_php,
        'total', v_order.total_php
      ),
      'cancelledReason', v_order.cancelled_reason,
      'createdAt', v_order.created_at,
      'updatedAt', v_order.updated_at,
      'items', v_items,
      'statusHistory', v_history
    )
  );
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
begin
  if jsonb_typeof(p_tokens) <> 'array' then
    return jsonb_build_object('ok', true, 'orders', '[]'::jsonb);
  end if;
  for v_entry in select * from jsonb_array_elements(p_tokens)
  loop
    v_res := public.get_customer_order(v_entry->>'orderNumber', v_entry->>'trackingToken');
    if coalesce((v_res->>'ok')::boolean, false) then
      v_list := v_list || jsonb_build_array(v_res->'order');
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'orders', v_list);
end;
$$;

create or replace function private.restock_order_inventory(
  p_order public.orders,
  p_actor_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tx record;
  v_inv public.branch_inventory%rowtype;
  v_new_balance numeric(12,3);
begin
  for v_tx in
    select ingredient_id, sum(-delta_qty) as restore_qty
    from public.inventory_transactions
    where branch_id = p_order.branch_id
      and reference_type = 'order'
      and reference_id = p_order.order_number
      and transaction_type = 'order_deduction'
    group by ingredient_id
    order by ingredient_id
  loop
    if v_tx.restore_qty <= 0 then
      continue;
    end if;
    select * into v_inv
    from public.branch_inventory
    where branch_id = p_order.branch_id and ingredient_id = v_tx.ingredient_id
    for update;
    if found then
      v_new_balance := v_inv.quantity_on_hand + v_tx.restore_qty;
      update public.branch_inventory
      set quantity_on_hand = v_new_balance
      where branch_id = p_order.branch_id and ingredient_id = v_tx.ingredient_id;
      insert into public.inventory_transactions (
        branch_id, ingredient_id, transaction_type, delta_qty, balance_after,
        reference_type, reference_id, reason, actor_user_id
      ) values (
        p_order.branch_id, v_tx.ingredient_id, 'order_cancel_restock', v_tx.restore_qty, v_new_balance,
        'order', p_order.order_number, p_reason, p_actor_id
      );
    end if;
  end loop;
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
  where upper(order_number) = upper(trim(coalesce(p_order_number, '')))
    and tracking_token = trim(coalesce(p_tracking_token, ''))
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

  update public.payments
  set status = 'voided'
  where order_id = v_order.id;

  insert into public.order_status_history(order_id, status, note)
  values (v_order.id, 'cancelled', left(coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer'), 200));

  perform private.restock_order_inventory(v_order, null, 'Customer cancelled order before confirmation');

  insert into public.audit_logs(branch_id, event_type, entity_type, entity_id, details)
  values (v_order.branch_id, 'order_cancelled', 'order', v_order.order_number, jsonb_build_object('by', 'customer'));

  return public.get_customer_order(v_order.order_number, v_order.tracking_token);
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
    if p_amount_tendered_php is not null and p_amount_tendered_php < v_order.total_php then
      return jsonb_build_object('ok', false, 'reason', 'insufficient-payment', 'message', 'Tendered amount is less than amount due.');
    end if;
    v_change := greatest(0, coalesce(p_amount_tendered_php, v_order.total_php) - v_order.total_php);
    update public.orders
    set status = 'completed',
        payment_status = 'paid',
        handled_by = v_uid
    where id = v_order.id;

    update public.payments
    set status = 'paid',
        amount_tendered_php = coalesce(p_amount_tendered_php, v_order.total_php),
        change_given_php = v_change,
        collected_by = v_uid,
        paid_at = now()
    where order_id = v_order.id;

    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
    values (
      v_uid, v_role, v_order.branch_id, 'payment_collected', 'payment', v_order.order_number,
      jsonb_build_object('method', v_order.payment_method, 'amount_due_php', v_order.total_php, 'amount_tendered_php', coalesce(p_amount_tendered_php, v_order.total_php), 'change_given_php', v_change)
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

  return jsonb_build_object('ok', true, 'orderId', v_order.id, 'orderNumber', v_order.order_number, 'status', p_next_status);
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
  v_requires_approval boolean;
  v_status text;
  v_adj_id bigint;
  v_new_balance numeric(12,3);
begin
  if v_uid is null or v_role not in ('administrator','branch_manager','inventory_staff') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Role cannot submit inventory adjustments.');
  end if;

  v_target_branch := case when v_role = 'administrator' then p_branch_id else v_staff_branch end;
  if v_target_branch is null or (v_role <> 'administrator' and p_branch_id is not null and p_branch_id <> v_staff_branch) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden-branch', 'message', 'Branch isolation violation.');
  end if;

  if p_delta_qty is null or p_delta_qty = 0 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-qty', 'message', 'Adjustment quantity must be non-zero.');
  end if;

  if p_reason is null or char_length(trim(p_reason)) < 3 then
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

  v_requires_approval := (abs(p_delta_qty) >= v_ing.large_adjustment_threshold) and (v_role = 'inventory_staff');
  v_status := case when v_requires_approval then 'pending_approval' else 'approved' end;

  insert into public.inventory_adjustments (
    branch_id, ingredient_id, delta_qty, reason, requires_manager_approval, status,
    requested_by, reviewed_by, reviewed_at
  ) values (
    v_target_branch, p_ingredient_id, p_delta_qty, trim(p_reason), v_requires_approval, v_status,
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
      'inventory_adjustment', v_adj_id::text, trim(p_reason), v_uid
    );
  end if;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, v_role, v_target_branch,
    case when v_requires_approval then 'inventory_adjustment_requested' else 'inventory_adjusted' end,
    'inventory_adjustment', v_adj_id::text,
    jsonb_build_object('ingredient_id', p_ingredient_id, 'delta_qty', p_delta_qty, 'reason', trim(p_reason), 'status', v_status)
  );

  return jsonb_build_object(
    'ok', true,
    'adjustmentId', v_adj_id,
    'status', v_status,
    'requiresManagerApproval', v_requires_approval
  );
end;
$$;

create or replace function public.staff_review_inventory_adjustment(
  p_adjustment_id bigint,
  p_decision text,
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
  v_adj public.inventory_adjustments%rowtype;
  v_inv public.branch_inventory%rowtype;
  v_new_balance numeric(12,3);
begin
  if v_uid is null or v_role not in ('administrator','branch_manager') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Only Branch Managers or Administrators can approve large adjustments.');
  end if;

  if p_decision not in ('approved','rejected') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-decision', 'message', 'Decision must be approved or rejected.');
  end if;

  select * into v_adj from public.inventory_adjustments where id = p_adjustment_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Adjustment not found.');
  end if;

  if v_role = 'branch_manager' and v_adj.branch_id <> v_staff_branch then
    return jsonb_build_object('ok', false, 'reason', 'forbidden-branch', 'message', 'Cannot review another branch adjustment.');
  end if;

  if v_adj.status <> 'pending_approval' then
    return jsonb_build_object('ok', false, 'reason', 'already-reviewed', 'message', 'Adjustment has already been reviewed.');
  end if;

  if p_decision = 'approved' then
    select * into v_inv
    from public.branch_inventory
    where branch_id = v_adj.branch_id and ingredient_id = v_adj.ingredient_id
    for update;
    if (v_inv.quantity_on_hand + v_adj.delta_qty) < 0 then
      return jsonb_build_object('ok', false, 'reason', 'negative-stock', 'message', 'Approval would result in negative stock.');
    end if;
    v_new_balance := v_inv.quantity_on_hand + v_adj.delta_qty;
    update public.branch_inventory
    set quantity_on_hand = v_new_balance
    where branch_id = v_adj.branch_id and ingredient_id = v_adj.ingredient_id;

    insert into public.inventory_transactions (
      branch_id, ingredient_id, transaction_type, delta_qty, balance_after,
      reference_type, reference_id, reason, actor_user_id
    ) values (
      v_adj.branch_id, v_adj.ingredient_id, 'manual_adjustment', v_adj.delta_qty, v_new_balance,
      'inventory_adjustment', v_adj.id::text, v_adj.reason, v_uid
    );
  end if;

  update public.inventory_adjustments
  set status = p_decision,
      reviewed_by = v_uid,
      review_notes = nullif(trim(coalesce(p_notes, '')), ''),
      reviewed_at = now()
  where id = v_adj.id;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, v_role, v_adj.branch_id, 'inventory_adjustment_' || p_decision, 'inventory_adjustment', v_adj.id::text,
    jsonb_build_object('ingredient_id', v_adj.ingredient_id, 'delta_qty', v_adj.delta_qty, 'notes', coalesce(p_notes, ''))
  );

  return jsonb_build_object('ok', true, 'adjustmentId', v_adj.id, 'status', p_decision);
end;
$$;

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
      insert into public.branch_inventory(branch_id, ingredient_id, quantity_on_hand)
      values (v_po.branch_id, v_line.ingredient_id, v_new_balance);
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

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (v_uid, v_role, v_po.branch_id, 'purchase_order_received', 'purchase_order', v_po.po_number, jsonb_build_object('total_cost_php', v_po.total_cost_php));

  return jsonb_build_object('ok', true, 'poId', v_po.id, 'poNumber', v_po.po_number, 'status', 'received');
end;
$$;

create or replace function public.staff_auth_precheck(
  p_server_secret text,
  p_identifier text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user public.staff_users%rowtype;
  v_ident text := lower(trim(coalesce(p_identifier, '')));
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_user
  from public.staff_users
  where lower(username) = v_ident or lower(email) = v_ident
  limit 1;

  if not found then
    return jsonb_build_object('ok', true, 'found', false);
  end if;

  if not v_user.is_active then
    return jsonb_build_object('ok', true, 'found', true, 'allowed', false, 'reason', 'deactivated', 'userId', v_user.id);
  end if;

  if v_user.locked_until is not null and v_user.locked_until > now() then
    return jsonb_build_object('ok', true, 'found', true, 'allowed', false, 'reason', 'locked', 'lockedUntil', v_user.locked_until, 'userId', v_user.id);
  end if;

  return jsonb_build_object(
    'ok', true,
    'found', true,
    'allowed', true,
    'userId', v_user.id,
    'email', v_user.email,
    'username', v_user.username,
    'fullName', v_user.full_name,
    'roleCode', v_user.role_code,
    'branchId', v_user.branch_id,
    'mustChangePassword', v_user.must_change_password
  );
end;
$$;

create or replace function public.staff_auth_record_attempt(
  p_server_secret text,
  p_identifier text,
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
  v_user public.staff_users%rowtype;
  v_ident text := lower(trim(coalesce(p_identifier, '')));
  v_attempts integer;
  v_locked timestamptz := null;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_user
  from public.staff_users
  where lower(username) = v_ident or lower(email) = v_ident
  for update;

  if not found then
    insert into public.audit_logs(event_type, entity_type, entity_id, details, ip_address)
    values ('failed_login', 'auth', v_ident, jsonb_build_object('reason', 'unknown_identifier', 'ua', coalesce(p_user_agent, '')), p_ip);
    return jsonb_build_object('ok', true, 'locked', false);
  end if;

  if p_success then
    update public.staff_users
    set failed_login_attempts = 0,
        locked_until = null,
        last_login_at = now()
    where id = v_user.id;

    insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details, ip_address)
    values (v_user.id, v_user.role_code, v_user.branch_id, 'login', 'staff_user', v_user.id::text, jsonb_build_object('ua', coalesce(p_user_agent, '')), p_ip);
    return jsonb_build_object('ok', true, 'locked', false);
  end if;

  v_attempts := v_user.failed_login_attempts + 1;
  if v_attempts >= 5 then
    v_locked := now() + interval '15 minutes';
  end if;

  update public.staff_users
  set failed_login_attempts = v_attempts,
      locked_until = v_locked
  where id = v_user.id;

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details, ip_address)
  values (
    v_user.id, v_user.role_code, v_user.branch_id,
    case when v_locked is not null then 'account_locked' else 'failed_login' end,
    'staff_user', v_user.id::text,
    jsonb_build_object('attempts', v_attempts, 'locked_until', v_locked, 'ua', coalesce(p_user_agent, '')),
    p_ip
  );

  return jsonb_build_object('ok', true, 'locked', v_locked is not null, 'lockedUntil', v_locked, 'attempts', v_attempts);
end;
$$;

create or replace function public.staff_session_create(
  p_server_secret text,
  p_user_id uuid,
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
  insert into private.staff_sessions(
    user_id, token_hash, csrf_token, access_token, refresh_token,
    access_expires_at, ip_address, user_agent, expires_at
  ) values (
    p_user_id, p_token_hash, p_csrf_token, p_access_token, p_refresh_token,
    p_access_expires_at, p_ip, p_user_agent, p_expires_at
  );
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.staff_session_get(
  p_server_secret text,
  p_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sess private.staff_sessions%rowtype;
  v_user public.staff_users%rowtype;
  v_branch public.branches%rowtype;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  select * into v_sess
  from private.staff_sessions
  where token_hash = p_token_hash
    and revoked_at is null
    and expires_at > now()
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  select * into v_user from public.staff_users where id = v_sess.user_id;
  if not found or not v_user.is_active or (v_user.locked_until is not null and v_user.locked_until > now()) then
    update private.staff_sessions set revoked_at = now() where id = v_sess.id;
    return jsonb_build_object('ok', false, 'reason', 'inactive');
  end if;

  if v_user.branch_id is not null then
    select * into v_branch from public.branches where id = v_user.branch_id;
  end if;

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
    'user', jsonb_build_object(
      'id', v_user.id,
      'username', v_user.username,
      'email', v_user.email,
      'fullName', v_user.full_name,
      'roleCode', v_user.role_code,
      'branchId', v_user.branch_id,
      'branchName', case when v_user.branch_id is not null then v_branch.name else null end,
      'branchAddress', case when v_user.branch_id is not null then v_branch.address else null end,
      'mustChangePassword', v_user.must_change_password
    )
  );
end;
$$;

create or replace function public.staff_session_refresh(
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
  update private.staff_sessions
  set access_token = p_access_token,
      refresh_token = p_refresh_token,
      access_expires_at = p_access_expires_at
  where token_hash = p_token_hash and revoked_at is null;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.staff_session_revoke(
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
  v_sess private.staff_sessions%rowtype;
  v_user public.staff_users%rowtype;
begin
  if not private.verify_server_secret(p_server_secret) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  select * into v_sess from private.staff_sessions where token_hash = p_token_hash limit 1;
  if found then
    update private.staff_sessions set revoked_at = now() where id = v_sess.id;
    select * into v_user from public.staff_users where id = v_sess.user_id;
    if found then
      insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, ip_address)
      values (v_user.id, v_user.role_code, v_user.branch_id, 'logout', 'staff_user', v_user.id::text, p_ip);
    end if;
  end if;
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
     or p_new_password ~ '\s'
     or p_new_password !~ '[A-Z]'
     or p_new_password !~ '[a-z]'
     or p_new_password !~ '[0-9]'
     or p_new_password !~ '[^A-Za-z0-9]' then
    return jsonb_build_object('ok', false, 'reason', 'weak-password', 'message', 'Password must be at least 12 characters with upper, lower, number, and symbol.');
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

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id)
  values (v_uid, v_role, v_branch, 'password_changed', 'staff_user', v_uid::text);

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.staff_admin_create_user(
  p_username text,
  p_email text,
  p_full_name text,
  p_role_code text,
  p_branch_id text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_actor_role text := private.current_staff_role();
  v_role_row public.roles%rowtype;
  v_uid uuid := gen_random_uuid();
  v_hash text;
  v_uname text := lower(trim(coalesce(p_username, '')));
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := trim(coalesce(p_full_name, ''));
begin
  if v_actor is null or v_actor_role <> 'administrator' then
    return jsonb_build_object('ok', false, 'reason', 'forbidden', 'message', 'Only Administrators can create staff accounts.');
  end if;

  if v_uname = '' or v_email = '' or char_length(v_name) < 2 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-input', 'message', 'Username, email, and full name are required.');
  end if;

  select * into v_role_row from public.roles where code = p_role_code;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid-role', 'message', 'Unknown role.');
  end if;

  if v_role_row.is_branch_scoped and (p_branch_id is null or not exists (select 1 from public.branches where id = p_branch_id)) then
    return jsonb_build_object('ok', false, 'reason', 'branch-required', 'message', 'A valid branch is required for ' || v_role_row.name || '.');
  end if;

  if p_password is null or char_length(p_password) < 12
     or p_password ~ '\s'
     or p_password !~ '[A-Z]'
     or p_password !~ '[a-z]'
     or p_password !~ '[0-9]'
     or p_password !~ '[^A-Za-z0-9]' then
    return jsonb_build_object('ok', false, 'reason', 'weak-password', 'message', 'Password must be at least 12 characters with upper, lower, number, and symbol.');
  end if;

  if exists (select 1 from public.staff_users where lower(username) = v_uname or lower(email) = v_email)
     or exists (select 1 from auth.users where lower(email) = v_email) then
    return jsonb_build_object('ok', false, 'reason', 'duplicate', 'message', 'Username or email already exists.');
  end if;

  v_hash := extensions.crypt(p_password, extensions.gen_salt('bf', 10));

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
  ) values (
    '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
    v_email, v_hash, now(),
    jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
    '{}'::jsonb, now(), now(), false, false
  );

  insert into auth.identities (
    id, user_id, provider_id, identity_data, provider, created_at, updated_at
  ) values (
    gen_random_uuid(), v_uid, v_uid::text,
    jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true),
    'email', now(), now()
  );

  insert into public.staff_users(id, username, email, full_name, role_code, branch_id, is_active)
  values (v_uid, v_uname, v_email, v_name, p_role_code, case when v_role_row.is_branch_scoped then p_branch_id else null end, true);

  insert into private.password_history(user_id, password_hash) values (v_uid, v_hash);

  insert into public.audit_logs(actor_user_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_actor, v_actor_role, case when v_role_row.is_branch_scoped then p_branch_id else null end,
    'account_created', 'staff_user', v_uid::text,
    jsonb_build_object('username', v_uname, 'role_code', p_role_code, 'branch_id', p_branch_id)
  );

  return jsonb_build_object('ok', true, 'userId', v_uid, 'username', v_uname, 'email', v_email);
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

  update public.staff_users
  set role_code = v_next_role,
      branch_id = v_next_branch,
      is_active = v_next_active,
      failed_login_attempts = case when p_unlock then 0 else failed_login_attempts end,
      locked_until = case when p_unlock then null else locked_until end
  where id = v_target.id;

  if not v_next_active then
    update private.staff_sessions set revoked_at = now() where user_id = v_target.id and revoked_at is null;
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
