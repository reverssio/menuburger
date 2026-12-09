create table public.categories (
  id text primary key,
  label text not null,
  sort_order integer not null default 0
);

create table public.menu_items (
  id text primary key,
  code text unique not null,
  category_id text not null references public.categories(id),
  stage_kind text not null check (stage_kind in ('burger','combo','drink','hot-drink','bottle')),
  name text not null,
  tagline text not null,
  base_price_php integer check (base_price_php is null or base_price_php >= 0),
  size_label text not null default '',
  ingredients_list jsonb not null default '[]'::jsonb,
  includes_list jsonb not null default '[]'::jsonb,
  is_featured boolean not null default false,
  is_new boolean not null default false,
  is_active boolean not null default true,
  image_sm text not null,
  image_lg text not null,
  image_meta jsonb not null default '{}'::jsonb,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_menu_items_category on public.menu_items(category_id, sort_order);

create table public.menu_item_variants (
  id text primary key,
  menu_item_id text not null references public.menu_items(id) on delete cascade,
  variant_key text not null,
  label text not null,
  price_php integer not null check (price_php >= 0),
  is_default boolean not null default false,
  sort_order integer not null default 0,
  unique (menu_item_id, variant_key)
);

create index idx_menu_item_variants_item on public.menu_item_variants(menu_item_id);

create table public.ingredients (
  id text primary key,
  sku text unique not null,
  name text not null,
  category text not null check (category in ('protein','produce','bakery','dairy','sauce','beverage','packaging')),
  unit text not null,
  unit_cost_php numeric(10,2) not null default 0 check (unit_cost_php >= 0),
  reorder_level numeric(10,2) not null default 20 check (reorder_level >= 0),
  large_adjustment_threshold numeric(10,2) not null default 25 check (large_adjustment_threshold > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.menu_item_options (
  id text primary key,
  menu_item_id text not null references public.menu_items(id) on delete cascade,
  option_type text not null check (option_type in ('removable','addin')),
  option_key text not null,
  label text not null,
  summary_text text not null,
  ingredient_id text references public.ingredients(id) on delete set null,
  sort_order integer not null default 0,
  unique (menu_item_id, option_type, option_key)
);

create index idx_menu_item_options_item on public.menu_item_options(menu_item_id);
create index idx_menu_item_options_ingredient on public.menu_item_options(ingredient_id);

create table public.branch_menu_items (
  branch_id text not null references public.branches(id) on delete cascade,
  menu_item_id text not null references public.menu_items(id) on delete cascade,
  is_available boolean not null default true,
  is_sold_out boolean not null default false,
  price_override_php integer check (price_override_php is null or price_override_php >= 0),
  variant_price_overrides jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (branch_id, menu_item_id)
);

create index idx_branch_menu_items_item on public.branch_menu_items(menu_item_id);

create table public.menu_item_ingredients (
  id bigint generated always as identity primary key,
  menu_item_id text not null references public.menu_items(id) on delete cascade,
  variant_key text not null default '',
  ingredient_id text not null references public.ingredients(id) on delete restrict,
  quantity_per_unit numeric(10,3) not null check (quantity_per_unit > 0),
  removable_option_key text,
  unique (menu_item_id, variant_key, ingredient_id)
);

create index idx_menu_item_ingredients_item on public.menu_item_ingredients(menu_item_id, variant_key);
create index idx_menu_item_ingredients_ingredient on public.menu_item_ingredients(ingredient_id);

create table public.branch_inventory (
  branch_id text not null references public.branches(id) on delete cascade,
  ingredient_id text not null references public.ingredients(id) on delete restrict,
  quantity_on_hand numeric(12,3) not null default 0 check (quantity_on_hand >= 0),
  reorder_level numeric(10,2) not null default 20 check (reorder_level >= 0),
  updated_at timestamptz not null default now(),
  primary key (branch_id, ingredient_id)
);

create index idx_branch_inventory_ingredient on public.branch_inventory(ingredient_id);

create table public.inventory_adjustments (
  id bigint generated always as identity primary key,
  branch_id text not null references public.branches(id),
  ingredient_id text not null references public.ingredients(id),
  delta_qty numeric(12,3) not null check (delta_qty <> 0),
  reason text not null check (char_length(trim(reason)) >= 3),
  requires_manager_approval boolean not null default false,
  status text not null check (status in ('approved','pending_approval','rejected')),
  requested_by uuid not null references public.staff_users(id),
  reviewed_by uuid references public.staff_users(id),
  review_notes text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index idx_inventory_adjustments_branch on public.inventory_adjustments(branch_id, status, created_at desc);
create index idx_inventory_adjustments_ingredient on public.inventory_adjustments(ingredient_id);
create index idx_inventory_adjustments_requested_by on public.inventory_adjustments(requested_by);
create index idx_inventory_adjustments_reviewed_by on public.inventory_adjustments(reviewed_by);

create table public.inventory_transactions (
  id bigint generated always as identity primary key,
  branch_id text not null references public.branches(id),
  ingredient_id text not null references public.ingredients(id),
  transaction_type text not null check (transaction_type in ('order_deduction','order_cancel_restock','manual_adjustment','purchase_order_receipt','initial_seed')),
  delta_qty numeric(12,3) not null,
  balance_after numeric(12,3) not null check (balance_after >= 0),
  reference_type text,
  reference_id text,
  reason text,
  actor_user_id uuid references public.staff_users(id),
  created_at timestamptz not null default now()
);

create index idx_inventory_transactions_branch on public.inventory_transactions(branch_id, created_at desc);
create index idx_inventory_transactions_ingredient on public.inventory_transactions(ingredient_id);
create index idx_inventory_transactions_actor on public.inventory_transactions(actor_user_id);

create table public.suppliers (
  id text primary key,
  name text not null,
  contact_person text not null,
  phone text not null,
  email text not null,
  address text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.purchase_orders (
  id bigint generated always as identity primary key,
  po_number text unique not null,
  branch_id text not null references public.branches(id),
  supplier_id text not null references public.suppliers(id),
  status text not null check (status in ('draft','submitted','approved','received','cancelled')),
  total_cost_php numeric(12,2) not null default 0 check (total_cost_php >= 0),
  notes text not null default '',
  created_by uuid not null references public.staff_users(id),
  approved_by uuid references public.staff_users(id),
  received_by uuid references public.staff_users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  received_at timestamptz
);

create index idx_purchase_orders_branch on public.purchase_orders(branch_id, created_at desc);
create index idx_purchase_orders_supplier on public.purchase_orders(supplier_id);
create index idx_purchase_orders_created_by on public.purchase_orders(created_by);
create index idx_purchase_orders_approved_by on public.purchase_orders(approved_by);
create index idx_purchase_orders_received_by on public.purchase_orders(received_by);

create table public.purchase_order_items (
  id bigint generated always as identity primary key,
  purchase_order_id bigint not null references public.purchase_orders(id) on delete cascade,
  ingredient_id text not null references public.ingredients(id),
  quantity numeric(12,3) not null check (quantity > 0),
  unit_cost_php numeric(10,2) not null check (unit_cost_php >= 0),
  line_total_php numeric(12,2) not null check (line_total_php >= 0)
);

create index idx_purchase_order_items_po on public.purchase_order_items(purchase_order_id);
create index idx_purchase_order_items_ingredient on public.purchase_order_items(ingredient_id);
