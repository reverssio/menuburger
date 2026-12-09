create table public.discounts (
  id bigint generated always as identity primary key,
  code text unique not null,
  label text not null,
  discount_type text not null check (discount_type in ('percent','fixed')),
  discount_value integer not null check (discount_value > 0),
  min_spend_php integer not null default 0 check (min_spend_php >= 0),
  branch_id text references public.branches(id),
  valid_from timestamptz,
  valid_until timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_discounts_branch on public.discounts(branch_id);

create table public.orders (
  id bigint generated always as identity primary key,
  order_number text unique not null,
  tracking_token text unique not null,
  idempotency_key text unique,
  branch_id text not null references public.branches(id),
  order_type text not null check (order_type in ('delivery','pickup')),
  payment_method text not null check (
    (order_type = 'delivery' and payment_method = 'cash')
    or (order_type = 'pickup' and payment_method in ('cash','pay_at_counter'))
  ),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid','paid','voided')),
  status text not null check (status in (
    'placed',
    'received',
    'preparing',
    'ready_for_pickup',
    'ready_for_delivery',
    'out_for_delivery',
    'completed',
    'cancelled'
  )),
  customer_name text not null,
  customer_mobile text not null,
  delivery_address text,
  delivery_landmark text,
  cash_change_for_php integer check (cash_change_for_php is null or cash_change_for_php >= 0),
  order_note text not null default '',
  discount_type text check (discount_type is null or discount_type in ('promo','senior','pwd')),
  discount_code text,
  discount_label text,
  subtotal_php integer not null check (subtotal_php >= 0),
  delivery_fee_php integer not null default 0 check (delivery_fee_php >= 0),
  discount_amount_php integer not null default 0 check (discount_amount_php >= 0),
  vat_exempt boolean not null default false,
  vat_included_php integer not null default 0 check (vat_included_php >= 0),
  total_php integer not null check (total_php >= 0),
  cancelled_reason text,
  handled_by uuid references public.staff_users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (order_type = 'delivery' and delivery_address is not null and char_length(trim(delivery_address)) >= 10)
    or order_type = 'pickup'
  )
);

create index idx_orders_branch_status_created on public.orders(branch_id, status, created_at desc);
create index idx_orders_created_at on public.orders(created_at desc);
create index idx_orders_handled_by on public.orders(handled_by);

create table public.order_items (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders(id) on delete cascade,
  menu_item_id text not null references public.menu_items(id),
  product_name text not null,
  variant_key text,
  variant_label text,
  excluded_option_keys jsonb not null default '[]'::jsonb,
  addin_option_keys jsonb not null default '[]'::jsonb,
  customization_summary text not null default '',
  special_request text not null default '',
  unit_price_php integer not null check (unit_price_php >= 0),
  quantity integer not null check (quantity between 1 and 20),
  line_total_php integer not null check (line_total_php >= 0)
);

create index idx_order_items_order_id on public.order_items(order_id);
create index idx_order_items_menu_item_id on public.order_items(menu_item_id);

create table public.order_status_history (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders(id) on delete cascade,
  status text not null,
  actor_user_id uuid references public.staff_users(id),
  note text,
  created_at timestamptz not null default now()
);

create index idx_order_status_history_order on public.order_status_history(order_id, created_at asc);
create index idx_order_status_history_actor on public.order_status_history(actor_user_id);

create table public.payments (
  id bigint generated always as identity primary key,
  order_id bigint unique not null references public.orders(id) on delete cascade,
  branch_id text not null references public.branches(id),
  payment_method text not null check (payment_method in ('cash','pay_at_counter')),
  amount_due_php integer not null check (amount_due_php >= 0),
  amount_tendered_php integer check (amount_tendered_php is null or amount_tendered_php >= 0),
  change_given_php integer not null default 0 check (change_given_php >= 0),
  status text not null default 'pending' check (status in ('pending','paid','voided')),
  collected_by uuid references public.staff_users(id),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create index idx_payments_branch_created on public.payments(branch_id, created_at desc);
create index idx_payments_collected_by on public.payments(collected_by);

create table public.price_change_logs (
  id bigint generated always as identity primary key,
  menu_item_id text not null references public.menu_items(id),
  variant_key text,
  branch_id text references public.branches(id),
  old_price_php integer,
  new_price_php integer,
  changed_by uuid references public.staff_users(id),
  reason text,
  created_at timestamptz not null default now()
);

create index idx_price_change_logs_item on public.price_change_logs(menu_item_id, created_at desc);
create index idx_price_change_logs_branch on public.price_change_logs(branch_id);
create index idx_price_change_logs_changed_by on public.price_change_logs(changed_by);
