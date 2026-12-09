revoke all on all tables in schema public from public;
revoke all on all sequences in schema public from public;
revoke all on all functions in schema public from public;

grant usage on schema public to anon, authenticated;

grant select on public.branches, public.categories, public.menu_items, public.menu_item_variants, public.menu_item_options, public.branch_menu_items to anon;

grant execute on function public.validate_promo_public(text, text, integer) to anon, authenticated;
grant execute on function public.place_customer_order(jsonb) to anon, authenticated;
grant execute on function public.get_customer_order(text, text) to anon, authenticated;
grant execute on function public.get_customer_orders_by_tokens(jsonb) to anon, authenticated;
grant execute on function public.cancel_customer_order(text, text, text) to anon, authenticated;
grant execute on function public.staff_auth_precheck(text, text) to anon, authenticated;
grant execute on function public.staff_auth_record_attempt(text, text, boolean, text, text) to anon, authenticated;
grant execute on function public.staff_session_create(text, uuid, text, text, text, text, timestamptz, timestamptz, text, text) to anon, authenticated;
grant execute on function public.staff_session_get(text, text) to anon, authenticated;
grant execute on function public.staff_session_refresh(text, text, text, text, timestamptz) to anon, authenticated;
grant execute on function public.staff_session_revoke(text, text, text) to anon, authenticated;

grant execute on function public.staff_advance_order_status(bigint, text, text, integer) to authenticated;
grant execute on function public.staff_submit_inventory_adjustment(text, text, numeric, text) to authenticated;
grant execute on function public.staff_review_inventory_adjustment(bigint, text, text) to authenticated;
grant execute on function public.staff_receive_purchase_order(bigint) to authenticated;
grant execute on function public.staff_change_password(text) to authenticated;
grant execute on function public.staff_admin_create_user(text, text, text, text, text, text) to authenticated;
grant execute on function public.staff_admin_update_user(uuid, text, text, boolean, boolean) to authenticated;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

alter table public.branches enable row level security;
alter table public.roles enable row level security;
alter table public.staff_users enable row level security;
alter table public.audit_logs enable row level security;
alter table public.categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.menu_item_variants enable row level security;
alter table public.menu_item_options enable row level security;
alter table public.branch_menu_items enable row level security;
alter table public.ingredients enable row level security;
alter table public.menu_item_ingredients enable row level security;
alter table public.branch_inventory enable row level security;
alter table public.inventory_adjustments enable row level security;
alter table public.inventory_transactions enable row level security;
alter table public.suppliers enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.discounts enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_status_history enable row level security;
alter table public.payments enable row level security;
alter table public.price_change_logs enable row level security;

create policy branches_public_select on public.branches for select to anon, authenticated using (is_active = true or (select private.current_staff_role()) = 'administrator');
create policy branches_admin_manager_update on public.branches for update to authenticated
  using ((select private.current_staff_role()) = 'administrator' or ((select private.current_staff_role()) = 'branch_manager' and id = (select private.current_staff_branch_id())))
  with check ((select private.current_staff_role()) = 'administrator' or ((select private.current_staff_role()) = 'branch_manager' and id = (select private.current_staff_branch_id())));
create policy branches_admin_insert on public.branches for insert to authenticated with check ((select private.current_staff_role()) = 'administrator');

create policy roles_staff_select on public.roles for select to authenticated using ((select private.is_active_staff()));

create policy staff_users_select on public.staff_users for select to authenticated
  using (
    id = (select auth.uid())
    or (select private.current_staff_role()) in ('administrator','accountant')
    or ((select private.current_staff_role()) = 'branch_manager' and branch_id = (select private.current_staff_branch_id()))
  );
create policy staff_users_admin_update on public.staff_users for update to authenticated
  using ((select private.current_staff_role()) = 'administrator')
  with check ((select private.current_staff_role()) = 'administrator');

create policy categories_select on public.categories for select to anon, authenticated using (true);
create policy categories_admin_write on public.categories for all to authenticated
  using ((select private.current_staff_role()) = 'administrator')
  with check ((select private.current_staff_role()) = 'administrator');

create policy menu_items_select on public.menu_items for select to anon, authenticated using (is_active = true or (select private.current_staff_role()) in ('administrator','branch_manager'));
create policy menu_items_admin_write on public.menu_items for all to authenticated
  using ((select private.current_staff_role()) = 'administrator')
  with check ((select private.current_staff_role()) = 'administrator');

create policy menu_item_variants_select on public.menu_item_variants for select to anon, authenticated using (true);
create policy menu_item_variants_admin_write on public.menu_item_variants for all to authenticated
  using ((select private.current_staff_role()) = 'administrator')
  with check ((select private.current_staff_role()) = 'administrator');

create policy menu_item_options_select on public.menu_item_options for select to anon, authenticated using (true);
create policy menu_item_options_admin_write on public.menu_item_options for all to authenticated
  using ((select private.current_staff_role()) = 'administrator')
  with check ((select private.current_staff_role()) = 'administrator');

create policy branch_menu_items_select on public.branch_menu_items for select to anon, authenticated using (true);
create policy branch_menu_items_write on public.branch_menu_items for all to authenticated
  using (
    (select private.current_staff_role()) = 'administrator'
    or ((select private.current_staff_role()) = 'branch_manager' and branch_id = (select private.current_staff_branch_id()))
  )
  with check (
    (select private.current_staff_role()) = 'administrator'
    or ((select private.current_staff_role()) = 'branch_manager' and branch_id = (select private.current_staff_branch_id()))
  );

create policy ingredients_staff_select on public.ingredients for select to authenticated using ((select private.is_active_staff()));
create policy ingredients_staff_write on public.ingredients for all to authenticated
  using ((select private.current_staff_role()) in ('administrator','procurement_officer','inventory_staff'))
  with check ((select private.current_staff_role()) in ('administrator','procurement_officer','inventory_staff'));

create policy menu_item_ingredients_select on public.menu_item_ingredients for select to authenticated using ((select private.is_active_staff()));
create policy menu_item_ingredients_admin_write on public.menu_item_ingredients for all to authenticated
  using ((select private.current_staff_role()) = 'administrator')
  with check ((select private.current_staff_role()) = 'administrator');

create policy branch_inventory_select on public.branch_inventory for select to authenticated
  using (
    (select private.current_staff_role()) in ('administrator','procurement_officer','accountant')
    or ((select private.current_staff_role()) in ('branch_manager','inventory_staff','kitchen_staff') and branch_id = (select private.current_staff_branch_id()))
  );

create policy inventory_adjustments_select on public.inventory_adjustments for select to authenticated
  using (
    (select private.current_staff_role()) in ('administrator','accountant')
    or ((select private.current_staff_role()) in ('branch_manager','inventory_staff') and branch_id = (select private.current_staff_branch_id()))
  );

create policy inventory_transactions_select on public.inventory_transactions for select to authenticated
  using (
    (select private.current_staff_role()) in ('administrator','accountant','procurement_officer')
    or ((select private.current_staff_role()) in ('branch_manager','inventory_staff') and branch_id = (select private.current_staff_branch_id()))
  );

create policy suppliers_select on public.suppliers for select to authenticated
  using ((select private.current_staff_role()) in ('administrator','procurement_officer','branch_manager','inventory_staff','accountant'));
create policy suppliers_write on public.suppliers for all to authenticated
  using ((select private.current_staff_role()) in ('administrator','procurement_officer'))
  with check ((select private.current_staff_role()) in ('administrator','procurement_officer'));

create policy purchase_orders_select on public.purchase_orders for select to authenticated
  using (
    (select private.current_staff_role()) in ('administrator','procurement_officer','accountant')
    or ((select private.current_staff_role()) in ('branch_manager','inventory_staff') and branch_id = (select private.current_staff_branch_id()))
  );
create policy purchase_orders_write on public.purchase_orders for all to authenticated
  using ((select private.current_staff_role()) in ('administrator','procurement_officer'))
  with check ((select private.current_staff_role()) in ('administrator','procurement_officer'));

create policy purchase_order_items_select on public.purchase_order_items for select to authenticated
  using (
    exists (
      select 1 from public.purchase_orders po
      where po.id = purchase_order_id
        and (
          (select private.current_staff_role()) in ('administrator','procurement_officer','accountant')
          or ((select private.current_staff_role()) in ('branch_manager','inventory_staff') and po.branch_id = (select private.current_staff_branch_id()))
        )
    )
  );
create policy purchase_order_items_write on public.purchase_order_items for all to authenticated
  using ((select private.current_staff_role()) in ('administrator','procurement_officer'))
  with check ((select private.current_staff_role()) in ('administrator','procurement_officer'));

create policy discounts_staff_select on public.discounts for select to authenticated
  using (
    (select private.current_staff_role()) in ('administrator','accountant','cashier','branch_manager')
    and (
      (select private.current_staff_role()) in ('administrator','accountant')
      or branch_id is null
      or branch_id = (select private.current_staff_branch_id())
    )
  );
create policy discounts_admin_manager_write on public.discounts for all to authenticated
  using (
    (select private.current_staff_role()) = 'administrator'
    or ((select private.current_staff_role()) = 'branch_manager' and branch_id = (select private.current_staff_branch_id()))
  )
  with check (
    (select private.current_staff_role()) = 'administrator'
    or ((select private.current_staff_role()) = 'branch_manager' and branch_id = (select private.current_staff_branch_id()))
  );

create policy orders_select on public.orders for select to authenticated
  using (
    (select private.current_staff_role()) in ('administrator','accountant')
    or ((select private.current_staff_role()) in ('branch_manager','cashier','kitchen_staff') and branch_id = (select private.current_staff_branch_id()))
  );

create policy order_items_select on public.order_items for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and (
          (select private.current_staff_role()) in ('administrator','accountant')
          or ((select private.current_staff_role()) in ('branch_manager','cashier','kitchen_staff') and o.branch_id = (select private.current_staff_branch_id()))
        )
    )
  );

create policy order_status_history_select on public.order_status_history for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and (
          (select private.current_staff_role()) in ('administrator','accountant')
          or ((select private.current_staff_role()) in ('branch_manager','cashier','kitchen_staff') and o.branch_id = (select private.current_staff_branch_id()))
        )
    )
  );

create policy payments_select on public.payments for select to authenticated
  using (
    (select private.current_staff_role()) in ('administrator','accountant')
    or ((select private.current_staff_role()) in ('branch_manager','cashier') and branch_id = (select private.current_staff_branch_id()))
  );

create policy price_change_logs_select on public.price_change_logs for select to authenticated
  using (
    (select private.current_staff_role()) in ('administrator','accountant')
    or ((select private.current_staff_role()) = 'branch_manager' and (branch_id is null or branch_id = (select private.current_staff_branch_id())))
  );

create policy audit_logs_select on public.audit_logs for select to authenticated
  using (
    (select private.current_staff_role()) in ('administrator','accountant')
    or ((select private.current_staff_role()) = 'branch_manager' and branch_id = (select private.current_staff_branch_id()))
  );
create policy audit_logs_insert on public.audit_logs for insert to authenticated
  with check (
    (select private.is_active_staff())
    and actor_user_id = (select auth.uid())
  );
