insert into public.branches(id, name, short_name, address, phone, delivery_fee_php, is_active) values
  ('tunasan', 'Tunasan Branch', 'Tunasan', 'Parkhomes Subdivision, 2518 Big Bend, Tunasan, Muntinlupa, 1773 Metro Manila', '+63 2 8861 4210', 0, true),
  ('binan', 'Biñan Branch', 'Biñan', '119 Gonzales Street, Biñan, Laguna', '+63 49 511 3840', 0, true)
on conflict (id) do update set
  name = excluded.name,
  short_name = excluded.short_name,
  address = excluded.address,
  phone = excluded.phone;

insert into public.roles(code, name, is_branch_scoped, description) values
  ('administrator', 'Administrator', false, 'Chain-wide system administration, staff accounts, branches, menu, discounts, and audit oversight.'),
  ('branch_manager', 'Branch Manager', true, 'Branch-level oversight, menu availability, order management, large inventory adjustment approvals, and branch reports.'),
  ('cashier', 'Cashier', true, 'Branch order confirmation, pick-up hand-off, delivery dispatch and hand-off, and cash/counter payment settlement.'),
  ('kitchen_staff', 'Kitchen Staff', true, 'Branch kitchen preparation queue from received to ready for pick-up or delivery.'),
  ('inventory_staff', 'Inventory Staff', true, 'Branch ingredient and packaging stock monitoring, adjustments with reason, and PO receiving.'),
  ('procurement_officer', 'Procurement Officer', false, 'Chain-wide supplier management, purchase order creation, approval, and stock replenishment.'),
  ('accountant', 'Accountant', false, 'Chain-wide sales, payment reconciliation, VAT and promo discount reporting, and price/audit review.')
on conflict (code) do update set
  name = excluded.name,
  is_branch_scoped = excluded.is_branch_scoped,
  description = excluded.description;

insert into public.categories(id, label, sort_order) values
  ('burgers', 'Burgers', 1),
  ('combos', 'Combos and Promos', 2),
  ('drinks', 'Drinks', 3)
on conflict (id) do update set label = excluded.label, sort_order = excluded.sort_order;

insert into public.ingredients(id, sku, name, category, unit, unit_cost_php, reorder_level, large_adjustment_threshold) values
  ('ing-sesame-bun', 'MB-BAK-01', 'Sesame Seed Bun', 'bakery', 'pcs', 9.50, 40, 30),
  ('ing-brioche-bun', 'MB-BAK-02', 'Toasted Brioche Bun', 'bakery', 'pcs', 12.00, 40, 30),
  ('ing-soft-bun', 'MB-BAK-03', 'Soft Burger Bun', 'bakery', 'pcs', 7.50, 50, 30),
  ('ing-chicken-fillet', 'MB-PRO-01', 'Crispy Fried Chicken Fillet', 'protein', 'pcs', 34.00, 35, 25),
  ('ing-beef-patty', 'MB-PRO-02', 'Grilled Beef Patty', 'protein', 'pcs', 32.00, 60, 25),
  ('ing-bacon', 'MB-PRO-03', 'Crispy Bacon Strips', 'protein', 'strips', 14.00, 35, 25),
  ('ing-cheddar', 'MB-DAI-01', 'Cheddar Cheese Slice', 'dairy', 'slices', 8.50, 50, 30),
  ('ing-crispy-cheese', 'MB-DAI-02', 'Crispy Cheese Layer', 'dairy', 'pcs', 11.00, 30, 25),
  ('ing-lettuce', 'MB-PRD-01', 'Fresh Lettuce Leaf', 'produce', 'leaves', 3.00, 50, 35),
  ('ing-tomato', 'MB-PRD-02', 'Sliced Tomato Portion', 'produce', 'portions', 4.00, 40, 30),
  ('ing-pickles', 'MB-PRD-03', 'Sliced Pickles Portion', 'produce', 'portions', 3.50, 40, 30),
  ('ing-red-onion', 'MB-PRD-04', 'Red Onion Rings Portion', 'produce', 'portions', 3.00, 35, 30),
  ('ing-caram-onion', 'MB-PRD-05', 'Caramelized Red Onions', 'produce', 'portions', 5.50, 35, 25),
  ('ing-mayo', 'MB-SAU-01', 'Creamy Mayonnaise', 'sauce', 'servings', 3.00, 50, 35),
  ('ing-red-sauce', 'MB-SAU-02', 'Sweet and Spicy Red Sauce', 'sauce', 'servings', 3.50, 45, 35),
  ('ing-burger-sauce', 'MB-SAU-03', 'Special Burger Sauce', 'sauce', 'servings', 4.00, 50, 35),
  ('ing-cheese-sauce', 'MB-SAU-04', 'Special Cheese Sauce', 'sauce', 'servings', 4.50, 45, 35),
  ('ing-black-tea', 'MB-BEV-01', 'Brewed Black Tea Base', 'beverage', 'servings', 4.00, 50, 35),
  ('ing-calamansi', 'MB-BEV-02', 'Calamansi Juice Concentrate', 'beverage', 'servings', 3.50, 40, 30),
  ('ing-choco-base', 'MB-BEV-03', 'Chocolate Syrup and Cocoa', 'beverage', 'servings', 5.00, 45, 30),
  ('ing-espresso', 'MB-BEV-04', 'Brewed Coffee / Espresso', 'beverage', 'servings', 5.50, 45, 30),
  ('ing-milk', 'MB-BEV-05', 'Milk and Creamer Base', 'beverage', 'servings', 4.50, 45, 30),
  ('ing-cola', 'MB-BEV-06', 'Iced Cola Syrup (Combo)', 'beverage', 'servings', 5.00, 40, 30),
  ('ing-water-sm', 'MB-BEV-07', 'Bottled Water Small (350ml)', 'beverage', 'bottles', 8.00, 40, 25),
  ('ing-water-lg', 'MB-BEV-08', 'Bottled Water Big (500ml)', 'beverage', 'bottles', 14.00, 40, 25),
  ('ing-pkg-burger-box', 'MB-PKG-01', 'Burger Clamshell Box', 'packaging', 'pcs', 5.00, 80, 40),
  ('ing-pkg-combo-box', 'MB-PKG-02', 'Combo Carrier Box', 'packaging', 'pcs', 9.00, 40, 30),
  ('ing-pkg-cold-cup', 'MB-PKG-03', 'Cold Drink Cup with Lid and Straw', 'packaging', 'sets', 4.00, 80, 40),
  ('ing-pkg-hot-cup', 'MB-PKG-04', 'Insulated Hot Cup with Lid', 'packaging', 'sets', 4.50, 60, 35),
  ('ing-pkg-bag', 'MB-PKG-05', 'Kraft Delivery Carrier Bag', 'packaging', 'pcs', 6.00, 60, 35)
on conflict (id) do update set
  name = excluded.name,
  unit_cost_php = excluded.unit_cost_php,
  reorder_level = excluded.reorder_level,
  large_adjustment_threshold = excluded.large_adjustment_threshold;

insert into public.menu_items(
  id, code, category_id, stage_kind, name, tagline, base_price_php, size_label,
  ingredients_list, includes_list, is_featured, is_new, is_active, image_sm, image_lg, image_meta, sort_order
) values
  ('mb-b01', 'N°01', 'burgers', 'burger', 'Crispy Kick Burger', 'Crunchy, juicy, and packed with flavor!', 129, '',
    '["Sesame seed bun","Crispy fried chicken fillet","Lettuce","Sliced pickles","Mayonnaise","Sweet and spicy red sauce"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/crispy-kick-sm.webp', '/assets/products/crispy-kick-lg.webp',
    '{"smWidth":300,"smHeight":223,"lgWidth":560,"lgHeight":417,"alt":"Crispy Kick Burger on toasted sesame bun with crispy chicken fillet, pickles, lettuce, mayonnaise, and sweet and spicy red sauce","scale":1.04,"offsetX":0,"offsetY":2,"shadowWidth":66}'::jsonb, 1),
  ('mb-b02', 'N°02', 'burgers', 'burger', 'Double Cheese Overload', 'Double the beef, double the cheesy goodness!', 169, '',
    '["Toasted brioche bun","Two juicy beef patties","Melted cheddar cheese","Sliced pickles","Special burger sauce"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/double-cheese-sm.webp', '/assets/products/double-cheese-lg.webp',
    '{"smWidth":300,"smHeight":270,"lgWidth":560,"lgHeight":504,"alt":"Double Cheese Overload with two seared beef patties, melted cheddar cheese, pickles, and special burger sauce on brioche bun","scale":1.04,"offsetX":0,"offsetY":2,"shadowWidth":64}'::jsonb, 2),
  ('mb-b03', 'N°03', 'burgers', 'burger', 'Smoky Bacon Blast', 'A delicious combination of smoky bacon and juicy beef!', 179, '',
    '["Sesame seed bun","Grilled beef patty","Crispy bacon","Melted cheddar cheese","Red onion rings","Tomato","Lettuce","Creamy burger sauce"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/smoky-bacon-sm.webp', '/assets/products/smoky-bacon-lg.webp',
    '{"smWidth":300,"smHeight":273,"lgWidth":560,"lgHeight":509,"alt":"Smoky Bacon Blast with grilled beef patty, crispy bacon, melted cheddar, red onion rings, tomato, and lettuce on sesame bun","scale":1.04,"offsetX":0,"offsetY":2,"shadowWidth":64}'::jsonb, 3),
  ('mb-b04', 'N°04', 'burgers', 'burger', 'Quadruple Monster Burger', 'Four layers of beef for the ultimate burger lover!', 249, '',
    '["Brioche bun","Four grilled beef patties","Melted cheddar cheese","Crispy bacon","Lettuce","Sliced tomatoes","Special cheese sauce"]'::jsonb, '[]'::jsonb,
    true, true, true, '/assets/products/quadruple-monster-sm.webp', '/assets/products/quadruple-monster-lg.webp',
    '{"smWidth":300,"smHeight":305,"lgWidth":560,"lgHeight":570,"alt":"Quadruple Monster Burger with four stacked grilled beef patties, melted cheddar, crispy bacon, lettuce, tomato, and special cheese sauce","scale":1.06,"offsetX":0,"offsetY":0,"shadowWidth":64}'::jsonb, 4),
  ('mb-b05', 'N°05', 'burgers', 'burger', 'Sweet Onion Supreme', 'Savory beef meets the sweetness of caramelized onions!', 159, '',
    '["Toasted brioche bun","Grilled beef patty","Caramelized red onions","Fresh lettuce","Crispy cheese layers","Creamy mayonnaise"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/sweet-onion-sm.webp', '/assets/products/sweet-onion-lg.webp',
    '{"smWidth":300,"smHeight":262,"lgWidth":560,"lgHeight":489,"alt":"Sweet Onion Supreme with grilled beef patty, caramelized red onions, crispy cheese layers, lettuce, and creamy mayonnaise on brioche bun","scale":1.04,"offsetX":0,"offsetY":2,"shadowWidth":66}'::jsonb, 5),
  ('mb-b06', 'N°06', 'burgers', 'burger', 'Double Crunch Chicken', 'Twice the crunch, twice the satisfaction!', 189, '',
    '["Brioche bun","Two crispy fried chicken fillets","Two slices of cheddar cheese","Lettuce","Creamy mayonnaise"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/double-crunch-chicken-sm.webp', '/assets/products/double-crunch-chicken-lg.webp',
    '{"smWidth":300,"smHeight":285,"lgWidth":560,"lgHeight":531,"alt":"Double Crunch Chicken with two crispy fried chicken fillets, melted cheddar slices, lettuce, and mayonnaise on brioche bun","scale":1.04,"offsetX":0,"offsetY":2,"shadowWidth":64}'::jsonb, 6),
  ('mb-b07', 'N°07', 'burgers', 'burger', 'Classic Cheese Burger', 'A juicy beef patty topped with rich, melted cheese for a simple yet delicious burger experience!', 79, '',
    '["Soft burger bun","Grilled beef patty","Melted cheddar cheese","Creamy cheese sauce"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/classic-cheese-sm.webp', '/assets/products/classic-cheese-lg.webp',
    '{"smWidth":300,"smHeight":161,"lgWidth":560,"lgHeight":301,"alt":"Classic Cheese Burger with grilled beef patty, melted cheddar cheese, and creamy cheese sauce on soft burger bun","scale":1.02,"offsetX":0,"offsetY":8,"shadowWidth":68}'::jsonb, 7),
  ('mb-c01', 'N°08', 'combos', 'combo', 'Combo 1: Crispy Duo Treat', 'Double the crunch, double the fun!', 299, '',
    '["Sesame seed bun","Crispy fried chicken","Lettuce","Sliced pickles","Mayonnaise","Sweet and spicy sauce"]'::jsonb,
    '["2 Crispy Kick Burgers","2 Iced Cola Drinks"]'::jsonb,
    false, false, true, '/assets/products/combo-crispy-duo-sm.webp', '/assets/products/combo-crispy-duo-lg.webp',
    '{"smWidth":360,"smHeight":174,"lgWidth":680,"lgHeight":329,"alt":"Combo 1 Crispy Duo Treat with two unpackaged Crispy Kick Burgers and two iced cola drinks","scale":1.04,"offsetX":0,"offsetY":4,"shadowWidth":72,"hasBakedShadow":true}'::jsonb, 8),
  ('mb-c02', 'N°09', 'combos', 'combo', 'Combo 2: Sweet Onion Buddy Deal', 'Two savory burgers, one satisfying deal!', 279, '',
    '["Toasted brioche bun","Grilled beef patty","Caramelized red onions","Lettuce","Crispy cheese layers","Creamy mayonnaise"]'::jsonb,
    '["2 Sweet Onion Supreme Burgers"]'::jsonb,
    false, false, true, '/assets/products/combo-sweet-onion-sm.webp', '/assets/products/combo-sweet-onion-lg.webp',
    '{"smWidth":360,"smHeight":160,"lgWidth":680,"lgHeight":301,"alt":"Combo 2 Sweet Onion Buddy Deal with two unpackaged Sweet Onion Supreme burgers side by side","scale":1.04,"offsetX":0,"offsetY":6,"shadowWidth":76}'::jsonb, 9),
  ('mb-p01', 'N°10', 'combos', 'combo', 'Buy 1 Take 1 Promo', 'Two Classic Cheese Burgers, perfect for sharing or satisfying your cravings!', 149, '',
    '["Soft burger bun","Grilled beef patty","Melted cheddar cheese","Creamy cheese sauce"]'::jsonb,
    '["2 Classic Cheese Burgers"]'::jsonb,
    false, false, true, '/assets/products/promo-b1t1-sm.webp', '/assets/products/promo-b1t1-lg.webp',
    '{"smWidth":360,"smHeight":103,"lgWidth":680,"lgHeight":194,"alt":"Buy 1 Take 1 Promo with two unpackaged Classic Cheese Burgers side by side","scale":1.06,"offsetX":0,"offsetY":10,"shadowWidth":80}'::jsonb, 10),
  ('mb-d01', 'N°11', 'drinks', 'drink', 'Calamantea', 'A refreshing, sweet, and tangy iced beverage featuring the bright citrus flavor of calamansi mixed with brewed tea.', 25, 'Regular',
    '["Brewed black tea","Calamansi juice","Sugar or syrup","Ice"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/drink-calamantea-sm.webp', '/assets/products/drink-calamantea-lg.webp',
    '{"smWidth":200,"smHeight":394,"lgWidth":380,"lgHeight":750,"alt":"Calamantea iced beverage in MenuBurger cup","scale":1,"offsetX":0,"offsetY":0,"shadowWidth":44}'::jsonb, 11),
  ('mb-d02', 'N°12', 'drinks', 'drink', 'Iced Tea', 'A classic, thirst-quenching sweetened iced tea served ice-cold.', 25, 'Regular',
    '["Brewed black tea","Sugar or syrup","Water","Ice"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/drink-iced-tea-sm.webp', '/assets/products/drink-iced-tea-lg.webp',
    '{"smWidth":200,"smHeight":396,"lgWidth":380,"lgHeight":753,"alt":"Iced Tea in MenuBurger cup","scale":1,"offsetX":0,"offsetY":0,"shadowWidth":44}'::jsonb, 12),
  ('mb-d03', 'N°13', 'drinks', 'drink', 'Iced Choco', 'A rich, creamy, and deeply chocolatey cold drink.', 24, 'Regular',
    '["Chocolate syrup or cocoa powder","Milk","Sugar syrup","Ice"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/drink-iced-choco-sm.webp', '/assets/products/drink-iced-choco-lg.webp',
    '{"smWidth":200,"smHeight":390,"lgWidth":380,"lgHeight":742,"alt":"Iced Choco in MenuBurger cup","scale":1,"offsetX":0,"offsetY":0,"shadowWidth":44}'::jsonb, 13),
  ('mb-d04', 'N°14', 'drinks', 'drink', 'Iced Mocha', 'A delicious blend of bold coffee and rich chocolate, served over ice with a creamy texture.', 26, 'Regular',
    '["Brewed espresso coffee","Chocolate syrup or cocoa powder","Milk","Sugar syrup","Ice"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/drink-iced-mocha-sm.webp', '/assets/products/drink-iced-mocha-lg.webp',
    '{"smWidth":200,"smHeight":387,"lgWidth":380,"lgHeight":735,"alt":"Iced Mocha in MenuBurger cup","scale":1,"offsetX":0,"offsetY":0,"shadowWidth":44}'::jsonb, 14),
  ('mb-d05', 'N°15', 'drinks', 'hot-drink', 'Hot Coffee', 'A traditional, freshly brewed cup of hot coffee. Bold, aromatic, and comforting, served steaming hot.', 18, 'Regular',
    '["Brewed ground coffee beans","Hot water"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/drink-hot-coffee-sm.webp', '/assets/products/drink-hot-coffee-lg.webp',
    '{"smWidth":200,"smHeight":352,"lgWidth":380,"lgHeight":669,"alt":"Steaming Hot Coffee in MenuBurger cup","scale":1,"offsetX":0,"offsetY":0,"shadowWidth":46}'::jsonb, 15),
  ('mb-d06', 'N°16', 'drinks', 'hot-drink', 'Hot Choco', 'A warm, comforting, and decadent hot chocolate beverage.', 20, 'Regular',
    '["Chocolate powder or melted chocolate","Hot milk or water","Sugar"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/drink-hot-choco-sm.webp', '/assets/products/drink-hot-choco-lg.webp',
    '{"smWidth":200,"smHeight":335,"lgWidth":380,"lgHeight":637,"alt":"Steaming Hot Choco in MenuBurger cup","scale":1,"offsetX":0,"offsetY":0,"shadowWidth":46}'::jsonb, 16),
  ('mb-d07', 'N°17', 'drinks', 'drink', 'Iced Milk Tea', 'A popular, creamy, and sweet beverage made with brewed tea and milk, served cold over ice.', 30, 'Regular',
    '["Brewed black tea","Milk or non-dairy creamer","Sugar syrup","Ice"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/drink-iced-milk-tea-sm.webp', '/assets/products/drink-iced-milk-tea-lg.webp',
    '{"smWidth":200,"smHeight":387,"lgWidth":380,"lgHeight":735,"alt":"Iced Milk Tea in MenuBurger cup","scale":1,"offsetX":0,"offsetY":0,"shadowWidth":44}'::jsonb, 17),
  ('mb-d08', 'N°18', 'drinks', 'bottle', 'Bottled Water', 'Pure, refreshing, and crisp bottled water.', null, '',
    '["Purified drinking water"]'::jsonb, '[]'::jsonb,
    false, false, true, '/assets/products/drink-bottled-water-sm.webp', '/assets/products/drink-bottled-water-lg.webp',
    '{"smWidth":140,"smHeight":407,"lgWidth":260,"lgHeight":756,"alt":"MenuBurger Bottled Water","scale":1,"offsetX":0,"offsetY":0,"shadowWidth":36}'::jsonb, 18)
on conflict (id) do update set
  name = excluded.name,
  tagline = excluded.tagline,
  image_sm = excluded.image_sm,
  image_lg = excluded.image_lg,
  image_meta = excluded.image_meta;

insert into public.menu_item_variants(id, menu_item_id, variant_key, label, price_php, is_default, sort_order) values
  ('var-d08-small', 'mb-d08', 'small', 'Small', 16, true, 1),
  ('var-d08-big', 'mb-d08', 'big', 'Big', 30, false, 2)
on conflict (id) do update set label = excluded.label, price_php = excluded.price_php;

insert into public.menu_item_options(id, menu_item_id, option_type, option_key, label, summary_text, ingredient_id, sort_order) values
  ('opt-b01-lettuce', 'mb-b01', 'removable', 'lettuce', 'Lettuce', 'No lettuce', 'ing-lettuce', 1),
  ('opt-b01-pickles', 'mb-b01', 'removable', 'pickles', 'Sliced pickles', 'No pickles', 'ing-pickles', 2),
  ('opt-b01-mayo', 'mb-b01', 'removable', 'mayonnaise', 'Mayonnaise', 'No mayonnaise', 'ing-mayo', 3),
  ('opt-b01-red', 'mb-b01', 'removable', 'red-sauce', 'Sweet and spicy red sauce', 'No sweet and spicy red sauce', 'ing-red-sauce', 4),
  ('opt-b02-pickles', 'mb-b02', 'removable', 'pickles', 'Sliced pickles', 'No pickles', 'ing-pickles', 1),
  ('opt-b02-sauce', 'mb-b02', 'removable', 'burger-sauce', 'Special burger sauce', 'No special burger sauce', 'ing-burger-sauce', 2),
  ('opt-b03-onion', 'mb-b03', 'removable', 'red-onion', 'Red onion rings', 'No red onion rings', 'ing-red-onion', 1),
  ('opt-b03-tomato', 'mb-b03', 'removable', 'tomato', 'Tomato', 'No tomato', 'ing-tomato', 2),
  ('opt-b03-lettuce', 'mb-b03', 'removable', 'lettuce', 'Lettuce', 'No lettuce', 'ing-lettuce', 3),
  ('opt-b03-sauce', 'mb-b03', 'removable', 'burger-sauce', 'Creamy burger sauce', 'No creamy burger sauce', 'ing-burger-sauce', 4),
  ('opt-b04-lettuce', 'mb-b04', 'removable', 'lettuce', 'Lettuce', 'No lettuce', 'ing-lettuce', 1),
  ('opt-b04-tomato', 'mb-b04', 'removable', 'tomatoes', 'Sliced tomatoes', 'No tomatoes', 'ing-tomato', 2),
  ('opt-b04-cheese-sauce', 'mb-b04', 'removable', 'cheese-sauce', 'Special cheese sauce', 'No cheese sauce', 'ing-cheese-sauce', 3),
  ('opt-b05-lettuce', 'mb-b05', 'removable', 'lettuce', 'Fresh lettuce', 'No lettuce', 'ing-lettuce', 1),
  ('opt-b05-mayo', 'mb-b05', 'removable', 'mayonnaise', 'Creamy mayonnaise', 'No mayonnaise', 'ing-mayo', 2),
  ('opt-b06-lettuce', 'mb-b06', 'removable', 'lettuce', 'Lettuce', 'No lettuce', 'ing-lettuce', 1),
  ('opt-b06-mayo', 'mb-b06', 'removable', 'mayonnaise', 'Creamy mayonnaise', 'No mayonnaise', 'ing-mayo', 2),
  ('opt-b07-cheese-sauce', 'mb-b07', 'removable', 'cheese-sauce', 'Creamy cheese sauce', 'No cheese sauce', 'ing-cheese-sauce', 1),
  ('opt-d05-sugar', 'mb-d05', 'addin', 'sugar', 'Sugar', 'With sugar', null, 1),
  ('opt-d05-milk', 'mb-d05', 'addin', 'milk', 'Milk', 'With milk', 'ing-milk', 2),
  ('opt-d05-creamer', 'mb-d05', 'addin', 'creamer', 'Creamer', 'With creamer', 'ing-milk', 3)
on conflict (id) do nothing;

insert into public.branch_menu_items(branch_id, menu_item_id, is_available, is_sold_out)
select b.id, m.id, true, false
from public.branches b cross join public.menu_items m
on conflict (branch_id, menu_item_id) do nothing;

insert into public.menu_item_ingredients(menu_item_id, variant_key, ingredient_id, quantity_per_unit, removable_option_key) values
  ('mb-b01', '', 'ing-sesame-bun', 1, null),
  ('mb-b01', '', 'ing-chicken-fillet', 1, null),
  ('mb-b01', '', 'ing-lettuce', 1, 'lettuce'),
  ('mb-b01', '', 'ing-pickles', 1, 'pickles'),
  ('mb-b01', '', 'ing-mayo', 1, 'mayonnaise'),
  ('mb-b01', '', 'ing-red-sauce', 1, 'red-sauce'),
  ('mb-b01', '', 'ing-pkg-burger-box', 1, null),

  ('mb-b02', '', 'ing-brioche-bun', 1, null),
  ('mb-b02', '', 'ing-beef-patty', 2, null),
  ('mb-b02', '', 'ing-cheddar', 2, null),
  ('mb-b02', '', 'ing-pickles', 1, 'pickles'),
  ('mb-b02', '', 'ing-burger-sauce', 1, 'burger-sauce'),
  ('mb-b02', '', 'ing-pkg-burger-box', 1, null),

  ('mb-b03', '', 'ing-sesame-bun', 1, null),
  ('mb-b03', '', 'ing-beef-patty', 1, null),
  ('mb-b03', '', 'ing-bacon', 2, null),
  ('mb-b03', '', 'ing-cheddar', 1, null),
  ('mb-b03', '', 'ing-red-onion', 1, 'red-onion'),
  ('mb-b03', '', 'ing-tomato', 1, 'tomato'),
  ('mb-b03', '', 'ing-lettuce', 1, 'lettuce'),
  ('mb-b03', '', 'ing-burger-sauce', 1, 'burger-sauce'),
  ('mb-b03', '', 'ing-pkg-burger-box', 1, null),

  ('mb-b04', '', 'ing-brioche-bun', 1, null),
  ('mb-b04', '', 'ing-beef-patty', 4, null),
  ('mb-b04', '', 'ing-cheddar', 4, null),
  ('mb-b04', '', 'ing-bacon', 2, null),
  ('mb-b04', '', 'ing-lettuce', 1, 'lettuce'),
  ('mb-b04', '', 'ing-tomato', 1, 'tomatoes'),
  ('mb-b04', '', 'ing-cheese-sauce', 1, 'cheese-sauce'),
  ('mb-b04', '', 'ing-pkg-burger-box', 1, null),

  ('mb-b05', '', 'ing-brioche-bun', 1, null),
  ('mb-b05', '', 'ing-beef-patty', 1, null),
  ('mb-b05', '', 'ing-caram-onion', 1, null),
  ('mb-b05', '', 'ing-crispy-cheese', 1, null),
  ('mb-b05', '', 'ing-lettuce', 1, 'lettuce'),
  ('mb-b05', '', 'ing-mayo', 1, 'mayonnaise'),
  ('mb-b05', '', 'ing-pkg-burger-box', 1, null),

  ('mb-b06', '', 'ing-brioche-bun', 1, null),
  ('mb-b06', '', 'ing-chicken-fillet', 2, null),
  ('mb-b06', '', 'ing-cheddar', 2, null),
  ('mb-b06', '', 'ing-lettuce', 1, 'lettuce'),
  ('mb-b06', '', 'ing-mayo', 1, 'mayonnaise'),
  ('mb-b06', '', 'ing-pkg-burger-box', 1, null),

  ('mb-b07', '', 'ing-soft-bun', 1, null),
  ('mb-b07', '', 'ing-beef-patty', 1, null),
  ('mb-b07', '', 'ing-cheddar', 1, null),
  ('mb-b07', '', 'ing-cheese-sauce', 1, 'cheese-sauce'),
  ('mb-b07', '', 'ing-pkg-burger-box', 1, null),

  ('mb-c01', '', 'ing-sesame-bun', 2, null),
  ('mb-c01', '', 'ing-chicken-fillet', 2, null),
  ('mb-c01', '', 'ing-lettuce', 2, null),
  ('mb-c01', '', 'ing-pickles', 2, null),
  ('mb-c01', '', 'ing-mayo', 2, null),
  ('mb-c01', '', 'ing-red-sauce', 2, null),
  ('mb-c01', '', 'ing-cola', 2, null),
  ('mb-c01', '', 'ing-pkg-combo-box', 1, null),
  ('mb-c01', '', 'ing-pkg-cold-cup', 2, null),

  ('mb-c02', '', 'ing-brioche-bun', 2, null),
  ('mb-c02', '', 'ing-beef-patty', 2, null),
  ('mb-c02', '', 'ing-caram-onion', 2, null),
  ('mb-c02', '', 'ing-crispy-cheese', 2, null),
  ('mb-c02', '', 'ing-lettuce', 2, null),
  ('mb-c02', '', 'ing-mayo', 2, null),
  ('mb-c02', '', 'ing-pkg-combo-box', 1, null),

  ('mb-p01', '', 'ing-soft-bun', 2, null),
  ('mb-p01', '', 'ing-beef-patty', 2, null),
  ('mb-p01', '', 'ing-cheddar', 2, null),
  ('mb-p01', '', 'ing-cheese-sauce', 2, null),
  ('mb-p01', '', 'ing-pkg-burger-box', 2, null),

  ('mb-d01', '', 'ing-black-tea', 1, null),
  ('mb-d01', '', 'ing-calamansi', 1, null),
  ('mb-d01', '', 'ing-pkg-cold-cup', 1, null),

  ('mb-d02', '', 'ing-black-tea', 1, null),
  ('mb-d02', '', 'ing-pkg-cold-cup', 1, null),

  ('mb-d03', '', 'ing-choco-base', 1, null),
  ('mb-d03', '', 'ing-milk', 1, null),
  ('mb-d03', '', 'ing-pkg-cold-cup', 1, null),

  ('mb-d04', '', 'ing-espresso', 1, null),
  ('mb-d04', '', 'ing-choco-base', 1, null),
  ('mb-d04', '', 'ing-milk', 1, null),
  ('mb-d04', '', 'ing-pkg-cold-cup', 1, null),

  ('mb-d05', '', 'ing-espresso', 1, null),
  ('mb-d05', '', 'ing-pkg-hot-cup', 1, null),

  ('mb-d06', '', 'ing-choco-base', 1, null),
  ('mb-d06', '', 'ing-milk', 1, null),
  ('mb-d06', '', 'ing-pkg-hot-cup', 1, null),

  ('mb-d07', '', 'ing-black-tea', 1, null),
  ('mb-d07', '', 'ing-milk', 1, null),
  ('mb-d07', '', 'ing-pkg-cold-cup', 1, null),

  ('mb-d08', 'small', 'ing-water-sm', 1, null),
  ('mb-d08', 'big', 'ing-water-lg', 1, null)
on conflict (menu_item_id, variant_key, ingredient_id) do nothing;

insert into public.branch_inventory(branch_id, ingredient_id, quantity_on_hand, reorder_level)
select b.id, i.id,
  case when b.id = 'tunasan' then 240 else 210 end,
  i.reorder_level
from public.branches b cross join public.ingredients i
on conflict (branch_id, ingredient_id) do nothing;

insert into public.suppliers(id, name, contact_person, phone, email, address) values
  ('sup-metro-meats', 'South Metro Meats & Poultry Corp.', 'Ramon Bautista', '+63 917 554 2011', 'orders@southmetromeats.ph', 'Alabang-Zapote Road, Muntinlupa City'),
  ('sup-artisan-bake', 'Laguna Hearth Bakery Supplies', 'Elena Mendoza', '+63 918 332 9084', 'sales@lagunahearth.ph', 'National Highway, San Pedro, Laguna'),
  ('sup-fresh-pack', 'Calabarzon Fresh Produce & Pack', 'Marco Villanueva', '+63 917 889 4412', 'supply@calabarzonpack.ph', 'Biñan Technopark Avenue, Biñan, Laguna')
on conflict (id) do update set name = excluded.name;

insert into public.discounts(code, label, discount_type, discount_value, min_spend_php, branch_id, is_active) values
  ('WELCOME10', 'Welcome 10% Off (Min ₱200)', 'percent', 10, 200, null, true),
  ('TUNASAN20', 'Tunasan ₱20 Off (Min ₱150)', 'fixed', 20, 150, 'tunasan', true)
on conflict (code) do update set label = excluded.label, is_active = excluded.is_active;

do $$
declare
  v_seed_pass text := nullif(trim(coalesce(current_setting('app.seed_staff_password', true), '')), '');
  v_accounts jsonb := '[
    {"username":"admin","email":"admin@menuburger.local","full_name":"Camille Navarro","role":"administrator","branch":null},
    {"username":"accountant","email":"accountant@menuburger.local","full_name":"Miguel Soriano","role":"accountant","branch":null},
    {"username":"procurement","email":"procurement@menuburger.local","full_name":"Trisha Aquino","role":"procurement_officer","branch":null},
    {"username":"mgr_tunasan","email":"manager.tunasan@menuburger.local","full_name":"Paolo Reyes","role":"branch_manager","branch":"tunasan"},
    {"username":"mgr_binan","email":"manager.binan@menuburger.local","full_name":"Andrea Velasco","role":"branch_manager","branch":"binan"},
    {"username":"cashier_tunasan","email":"cashier.tunasan@menuburger.local","full_name":"Jessa Dizon","role":"cashier","branch":"tunasan"},
    {"username":"cashier_binan","email":"cashier.binan@menuburger.local","full_name":"Kevin Ramos","role":"cashier","branch":"binan"},
    {"username":"kitchen_tunasan","email":"kitchen.tunasan@menuburger.local","full_name":"Carlo Lim","role":"kitchen_staff","branch":"tunasan"},
    {"username":"kitchen_binan","email":"kitchen.binan@menuburger.local","full_name":"Mark Bautista","role":"kitchen_staff","branch":"binan"},
    {"username":"inv_tunasan","email":"inventory.tunasan@menuburger.local","full_name":"Bea Santos","role":"inventory_staff","branch":"tunasan"},
    {"username":"inv_binan","email":"inventory.binan@menuburger.local","full_name":"Nico Flores","role":"inventory_staff","branch":"binan"}
  ]'::jsonb;
  v_acc jsonb;
  v_uid uuid;
  v_hash text;
  v_proc_id uuid;
  v_inv_tun_id uuid;
  v_po_id bigint;
begin
  if v_seed_pass is null then
    raise notice 'app.seed_staff_password not set; skipping staff, purchase order, and adjustment seed rows.';
    return;
  end if;

  if char_length(v_seed_pass) < 12
     or v_seed_pass ~ '\s'
     or v_seed_pass !~ '[A-Z]'
     or v_seed_pass !~ '[a-z]'
     or v_seed_pass !~ '[0-9]'
     or v_seed_pass !~ '[^A-Za-z0-9]' then
    raise exception 'app.seed_staff_password must be at least 12 characters with upper, lower, number, symbol, and no spaces.';
  end if;

  for v_acc in select * from jsonb_array_elements(v_accounts)
  loop
    select id into v_uid from public.staff_users where username = v_acc->>'username';
    if v_uid is null then
      v_uid := gen_random_uuid();
      v_hash := extensions.crypt(v_seed_pass, extensions.gen_salt('bf', 10));
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        confirmation_token, recovery_token, email_change_token_new, email_change,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
      ) values (
        '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
        v_acc->>'email', v_hash, now(),
        '', '', '', '',
        jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
        '{}'::jsonb, now(), now(), false, false
      );
      insert into auth.identities (
        id, user_id, provider_id, identity_data, provider, created_at, updated_at
      ) values (
        gen_random_uuid(), v_uid, v_uid::text,
        jsonb_build_object('sub', v_uid::text, 'email', v_acc->>'email', 'email_verified', true),
        'email', now(), now()
      );
      insert into public.staff_users(id, username, email, full_name, role_code, branch_id, is_active, must_change_password)
      values (v_uid, v_acc->>'username', v_acc->>'email', v_acc->>'full_name', v_acc->>'role', nullif(v_acc->>'branch', ''), true, true);
      insert into private.password_history(user_id, password_hash) values (v_uid, v_hash);
    end if;
  end loop;

  select id into v_proc_id from public.staff_users where username = 'procurement';
  select id into v_inv_tun_id from public.staff_users where username = 'inv_tunasan';

  if v_proc_id is not null and not exists (select 1 from public.purchase_orders where po_number = 'PO-2026-0001') then
    insert into public.purchase_orders(po_number, branch_id, supplier_id, status, total_cost_php, notes, created_by, approved_by)
    values ('PO-2026-0001', 'tunasan', 'sup-metro-meats', 'approved', 5000.00, 'Weekly beef patty and chicken fillet replenishment', v_proc_id, v_proc_id)
    returning id into v_po_id;
    insert into public.purchase_order_items(purchase_order_id, ingredient_id, quantity, unit_cost_php, line_total_php) values
      (v_po_id, 'ing-beef-patty', 100, 32.00, 3200.00),
      (v_po_id, 'ing-chicken-fillet', 50, 36.00, 1800.00);
  end if;

  if v_inv_tun_id is not null and not exists (select 1 from public.inventory_adjustments where branch_id = 'tunasan' and status = 'pending_approval') then
    insert into public.inventory_adjustments(branch_id, ingredient_id, delta_qty, reason, requires_manager_approval, status, requested_by)
    values ('tunasan', 'ing-lettuce', -35, 'Wilted lettuce batch discarded during morning cold-room inspection', true, 'pending_approval', v_inv_tun_id);
  end if;
end $$;
