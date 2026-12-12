alter table public.orders
  add constraint orders_discount_type_promo_only_chk
  check (discount_type is null or discount_type = 'promo') not valid;

alter table public.orders
  add constraint orders_vat_exempt_disabled_chk
  check (vat_exempt = false) not valid;

update public.roles
set description = 'Chain-wide sales, payment reconciliation, VAT and promo discount reporting, and price/audit review.'
where code = 'accountant';

alter table public.orders
  add constraint orders_mode_payment_strict_chk
  check (
    (order_type = 'delivery' and payment_method = 'cash')
    or (order_type = 'pickup' and payment_method = 'pay_at_counter')
  ) not valid;

alter table public.orders
  add constraint orders_address_by_mode_chk
  check (
    (order_type = 'delivery' and delivery_address is not null and char_length(trim(delivery_address)) >= 10)
    or (order_type = 'pickup' and delivery_address is null and delivery_landmark is null)
  ) not valid;

create or replace function public.place_customer_order(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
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
  if v_uid is null or not private.is_active_customer() then
    return jsonb_build_object('ok', false, 'reason', 'auth-required', 'message', 'Sign in to your customer account to place an order.');
  end if;

  if nullif(trim(coalesce(p_payload->>'seniorPwdType', '')), '') is not null then
    return jsonb_build_object('ok', false, 'reason', 'unsupported-discount', 'message', 'Only promo codes are supported.');
  end if;

  if v_idem is not null then
    select * into v_existing from public.orders where idempotency_key = v_idem and customer_id = v_uid limit 1;
    if found then
      return jsonb_build_object('ok', true, 'order', private.build_order_json(v_existing));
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

  if v_promo_code <> '' then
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

  if v_order_type = 'delivery' and v_cash_change_for is not null and v_cash_change_for < v_total then
    return jsonb_build_object('ok', false, 'reason', 'invalid-cash', 'message', 'Cash amount must be at least the order total.');
  end if;

  v_order_number := 'MB-' || lpad(((floor(random() * 9000) + 1000)::integer)::text, 4, '0');
  while exists (select 1 from public.orders where order_number = v_order_number) loop
    v_order_number := 'MB-' || lpad(((floor(random() * 9000) + 1000)::integer)::text, 4, '0');
  end loop;
  v_tracking_token := encode(extensions.gen_random_bytes(16), 'hex');

  insert into public.orders (
    customer_id, order_number, tracking_token, idempotency_key, branch_id, order_type, payment_method,
    payment_status, status, customer_name, customer_mobile, delivery_address, delivery_landmark,
    cash_change_for_php, order_note, discount_type, discount_code, discount_label,
    subtotal_php, delivery_fee_php, discount_amount_php, vat_included_php, total_php
  ) values (
    v_uid, v_order_number, v_tracking_token, v_idem, v_branch.id, v_order_type, v_payment_method,
    'unpaid', 'placed', v_customer_name, v_customer_mobile, v_delivery_address, v_delivery_landmark,
    case when v_order_type = 'delivery' then v_cash_change_for else null end,
    v_order_note, v_discount_type, v_discount_code, v_discount_label,
    v_subtotal, v_delivery_fee, v_discount_amount, v_vat_included, v_total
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

  insert into public.audit_logs(actor_customer_id, actor_role, branch_id, event_type, entity_type, entity_id, details)
  values (
    v_uid, 'customer', v_branch.id, 'order_placed', 'order', v_order_number,
    jsonb_build_object('order_type', v_order_type, 'payment_method', v_payment_method, 'total_php', v_total)
  );

  select * into v_existing from public.orders where id = v_order_id;
  return jsonb_build_object('ok', true, 'order', private.build_order_json(v_existing));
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

revoke execute on function public.place_customer_order(jsonb) from anon;
grant execute on function public.place_customer_order(jsonb) to authenticated;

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
  where upper(order_number) = upper(trim(coalesce(p_order_number, '')))
    and tracking_token = trim(coalesce(p_tracking_token, ''))
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found', 'message', 'Order not found.');
  end if;

  return jsonb_build_object('ok', true, 'order', private.build_order_json(v_order));
end;
$$;

update public.menu_items set image_meta = '{"smWidth":300,"smHeight":223,"lgWidth":560,"lgHeight":417,"alt":"Crispy Kick Burger on toasted sesame bun with crispy chicken fillet, pickles, lettuce, mayonnaise, and sweet and spicy red sauce","scale":1.04,"offsetX":0,"offsetY":2,"shadowWidth":66}'::jsonb where id = 'mb-b01';
update public.menu_items set image_meta = '{"smWidth":300,"smHeight":270,"lgWidth":560,"lgHeight":504,"alt":"Double Cheese Overload with two seared beef patties, melted cheddar cheese, pickles, and special burger sauce on brioche bun","scale":1.04,"offsetX":0,"offsetY":2,"shadowWidth":64}'::jsonb where id = 'mb-b02';
update public.menu_items set image_meta = '{"smWidth":300,"smHeight":273,"lgWidth":560,"lgHeight":509,"alt":"Smoky Bacon Blast with grilled beef patty, crispy bacon, melted cheddar, red onion rings, tomato, and lettuce on sesame bun","scale":1.04,"offsetX":0,"offsetY":2,"shadowWidth":64}'::jsonb where id = 'mb-b03';
update public.menu_items set image_meta = '{"smWidth":300,"smHeight":305,"lgWidth":560,"lgHeight":570,"alt":"Quadruple Monster Burger with four stacked grilled beef patties, melted cheddar, crispy bacon, lettuce, tomato, and special cheese sauce","scale":1.06,"offsetX":0,"offsetY":0,"shadowWidth":64}'::jsonb where id = 'mb-b04';
update public.menu_items set image_meta = '{"smWidth":300,"smHeight":262,"lgWidth":560,"lgHeight":489,"alt":"Sweet Onion Supreme with grilled beef patty, caramelized red onions, crispy cheese layers, lettuce, and creamy mayonnaise on brioche bun","scale":1.04,"offsetX":0,"offsetY":2,"shadowWidth":66}'::jsonb where id = 'mb-b05';
update public.menu_items set image_meta = '{"smWidth":300,"smHeight":285,"lgWidth":560,"lgHeight":531,"alt":"Double Crunch Chicken with two crispy fried chicken fillets, melted cheddar slices, lettuce, and mayonnaise on brioche bun","scale":1.04,"offsetX":0,"offsetY":2,"shadowWidth":64}'::jsonb where id = 'mb-b06';
update public.menu_items set image_meta = '{"smWidth":300,"smHeight":161,"lgWidth":560,"lgHeight":301,"alt":"Classic Cheese Burger with grilled beef patty, melted cheddar cheese, and creamy cheese sauce on soft burger bun","scale":1.02,"offsetX":0,"offsetY":8,"shadowWidth":68}'::jsonb where id = 'mb-b07';
update public.menu_items set image_meta = '{"smWidth":360,"smHeight":174,"lgWidth":680,"lgHeight":329,"alt":"Combo 1 Crispy Duo Treat with two unpackaged Crispy Kick Burgers and two iced cola drinks","scale":1.04,"offsetX":0,"offsetY":4,"shadowWidth":72,"hasBakedShadow":true}'::jsonb where id = 'mb-c01';
update public.menu_items set image_meta = '{"smWidth":360,"smHeight":160,"lgWidth":680,"lgHeight":301,"alt":"Combo 2 Sweet Onion Buddy Deal with two unpackaged Sweet Onion Supreme burgers side by side","scale":1.04,"offsetX":0,"offsetY":6,"shadowWidth":76}'::jsonb where id = 'mb-c02';
update public.menu_items set image_meta = '{"smWidth":360,"smHeight":103,"lgWidth":680,"lgHeight":194,"alt":"Buy 1 Take 1 Promo with two unpackaged Classic Cheese Burgers side by side","scale":1.06,"offsetX":0,"offsetY":10,"shadowWidth":80}'::jsonb where id = 'mb-p01';
