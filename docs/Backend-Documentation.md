# MenuBurger — Backend, API & Supabase Database Documentation

## 1. System Architecture

MenuBurger runs on a **zero-dependency Node.js ES-module server** (`server/index.js`) backed by **Supabase PostgreSQL**, serving both the public customer ordering storefront and seven role-scoped staff operations portals.

All application data—branches and addresses, the 18-item menu catalog, variants, customization options, per-branch availability and price overrides, 30 ingredients and packaging SKUs, Bill of Materials (BOM) recipes, per-branch inventory balances, suppliers, purchase orders, staff accounts, discounts, orders, payments, price-change logs, and security audit logs—lives authoritatively in **Supabase PostgreSQL**.

### Zero `service_role` Exposure Architecture

The Node.js server communicates with Supabase strictly via native `fetch()` (`server/db/supabase.js`) using `SUPABASE_PUBLISHABLE_KEY` (`apikey` header) plus:
- **Anon / Public RPC access** for public catalog reads and atomic customer order RPCs (`place_customer_order`, `get_customer_order`, `cancel_customer_order`, `validate_promo_public`).
- **User-scoped Supabase Auth JWTs** (`Authorization: Bearer <access_token>`) stored server-side inside `private.staff_sessions` and attached on every staff PostgREST/RPC call so **PostgreSQL Row-Level Security (RLS) and Branch Isolation Policy execute natively under the authenticated employee's `auth.uid()`**.
- **`private.verify_server_secret(SESSION_SECRET)`** inside server-only session lifecycle RPCs (`staff_auth_precheck`, `staff_auth_record_attempt`, `staff_session_*`).

Neither the browser nor the application runtime ever holds or exposes a Supabase `service_role` key.

```mermaid
flowchart LR
  Browser["Browser (Customer or Staff)"] --> Server["Node.js Server (server/index.js)"]
  Server --> RateLimit["Rate Limiter & Security Headers"]
  RateLimit --> Static["Static & Role-Gated HTML (serveStatic.js)"]
  RateLimit --> Routes["REST API Routers (server/routes/*)"]
  Routes --> Auth["Session Cookie & CSRF Guard (middleware/auth.js)"]
  Auth --> SupabaseAuth["Supabase GoTrue Auth (/auth/v1)"]
  Auth --> PostgREST["Supabase PostgREST & RPCs (/rest/v1)"]
  PostgREST --> RLS["PostgreSQL RLS, Branch Isolation & Triggers"]
  RLS --> DB["23 public 3NF Tables + 3 private Tables"]
```

---

## 2. Project Directory Structure and Entry Points

MenuBurger uses **no bundler, transpiler, or `node_modules` directory** (`package.json`: `"name": "menuburger"`, `"version": "2.0.0"`, `"type": "module"`, zero runtime dependencies):

```text
menuburger/
├── package.json                        # ESM manifest & npm scripts (start, dev, backup, backup:verify)
├── vercel.json                         # Vercel serverless rewrites & {client,shared} asset inclusion
├── .env.example                        # Environment variable contract (no secrets committed)
├── .gitignore                          # Excludes .env, .env.*, node_modules/, *.log, database/backups/, .vercel/
├── .gitattributes                      # Binary asset and LF line-ending rules
├── api/
│   └── index.js                        # Vercel Node.js serverless function adapter
├── server/
│   ├── app.js                          # Shared HTTP requestHandler, API router chain & error boundary
│   ├── index.js                        # Local HTTP server entry point (npm start)
│   ├── config/env.js                   # .env loader, ROOT/CLIENT/SHARED paths & startup assertConfig()
│   ├── db/supabase.js                  # Zero-dependency Supabase PostgREST, RPC & Auth HTTP client
│   ├── middleware/
│   │   ├── securityHeaders.js          # CSP (incl. Draco worker & importmap hash) + security headers
│   │   ├── rateLimit.js                # Sliding-window per-IP rate limits (login, orders, api)
│   │   └── auth.js                     # Opaque session cookies, JWT refresh, RBAC & CSRF verification
│   ├── routes/
│   │   ├── public.js                   # Customer bootstrap, branch menus, promos, orders, status, cancel
│   │   ├── auth.js                     # Staff /me, /login, /logout, /change-password
│   │   ├── staffOrders.js              # Staff order queue & status transitions
│   │   ├── staffMenu.js                # Menu items, variants, branch availability/overrides, branches, discounts
│   │   ├── staffInventory.js           # Branch stock, adjustments (with approval workflow) & ledger
│   │   ├── staffProcurement.js         # Suppliers, purchase orders & atomic PO receiving
│   │   ├── staffAdmin.js               # Branches, staff account lifecycle, audit logs & price logs
│   │   └── staffReports.js             # Financial summary aggregations & formula-safe CSV export
│   ├── static/serveStatic.js           # Customer routes, role-gated staff HTML, safe asset & Range streaming
│   └── utils/http.js                   # sendJson, 64KB readJsonBody & CSV formula-injection escaper
├── shared/
│   ├── config.js                       # Shared constants, storage keys, order/payment enums & 7 STAFF_ROLES
│   ├── statusFlow.js                   # Delivery (6-step) & Pick-up (5-step) lifecycles & role transitions
│   ├── discounts.js                    # Promo validation & statutory RA 9994 / RA 10754 SC/PWD math
│   └── validation.js                   # Customer, PH mobile, delivery address, cash change & password policy
├── database/
│   ├── migrations/
│   │   ├── 001_core_branches_and_auth.sql
│   │   ├── 002_menu_inventory_procurement.sql
│   │   ├── 003_orders_payments_discounts_audit.sql
│   │   ├── 004_functions_triggers_and_transactions.sql
│   │   ├── 005_rls_and_least_privilege.sql
│   │   └── 006_fix_auth_user_tokens.sql
│   ├── seeds/001_seed_menuburger.sql   # Idempotent baseline seed
│   └── scripts/
│       ├── backup.mjs                  # Authenticated admin JSON snapshot with per-table & bundle SHA-256
│       ├── restore-verify.mjs          # Checksum & referential integrity verifier for snapshots
│       └── pg_backup.sh                # Optional pg_dump + pg_restore --list verifier (requires DATABASE_URL)
├── client/                             # Customer & staff HTML, CSS, ES modules, fonts, WebP, GLB, Draco, vendor
└── docs/                               # Architecture documentation (Frontend & Backend)
```

---

## 3. HTTP Server, Static Delivery, and Security Controls (`server/`)

### Request Dispatcher (`server/index.js`)
- Runs `assertConfig()` at startup (verifying `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SESSION_SECRET` `>= 32` characters) and binds `HOST` (`0.0.0.0`) on `PORT` (`3000`).
- Parses `req.url` safely (`400` on malformed URLs), applies the global `api` rate limit (`300` requests per `60s` per IP) to `/api/*`, dispatches through the 8 route handlers in order, returns `404` for unknown `/api/*` paths, and sanitizes unexpected `5xx` errors so internal stack traces never leak to clients.
- All non-`/api/*` requests fall through to `serveStaticOrPage()`.

### Static File & Page Gatekeeper (`server/static/serveStatic.js`)
- **Allowed Methods**: `GET` and `HEAD` only (`405 Method Not Allowed` otherwise).
- **Path Hardening**: Wraps `decodeURIComponent()` in `try/catch` (`400`), rejects NUL bytes (`\0`) and backslashes (`\`) with `400`, blocks dotfiles (`.env`, `.git`), `/server`, `/database`, `/docs`, `.txt` files, and `/package.json` with `404`, and enforces `isSafeSubpath()` containment against `CLIENT_DIR` and `SHARED_DIR`.
- **Customer Document Routes**: `/`, `/index.html`, `/branches`, `/order`, `/cart`, `/checkout`, `/order-status`, `/orders`, `/404` (serves `client/pages/404.html` with HTTP `404`).
- **Server-Side Staff Portal Gate**: `/staff` and `/staff/login` serve `client/pages/staff/login.html`. The 7 role routes (`/staff/{admin,manager,cashier,kitchen,inventory,procurement,accountant}`) verify `getActiveStaffSession(req)` **before streaming HTML**: unauthenticated requests redirect (`302`) to `/staff/login`, and wrong-role sessions redirect (`302`) to their own `STAFF_ROLES[roleCode].homePath`.
- **Allowed Static Prefixes**: `/shared/` plus `/assets/`, `/media/`, `/models/`, `/draco/`, `/vendor/`, `/utils/`, `/styles/`, `/scripts/`.
- **Byte-Range Streaming & Caching**: Supports bounded, open-ended, and suffix `Range` requests (`206 Partial Content` / `416 Range Not Satisfiable`) plus `HEAD` without opening streams for `/models/burger.glb`. Sets `Cache-Control: no-store` on HTML and JSON, `public, max-age=86400` on `.woff2`/`.glb`/`.wasm`/`.webp`, and `public, max-age=300` on CSS/JS.

### Security Headers, Rate Limiting & Input Hygiene
- **Security Headers (`server/middleware/securityHeaders.js`)**: Sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin`, and `Cross-Origin-Resource-Policy: same-origin` on every response. On HTML responses, attaches Content Security Policy:
  - `default-src 'self'`
  - `script-src 'self' 'wasm-unsafe-eval' 'sha256-KWcuoEeR1ZrjbQShI1N6CVrBvP7PlrE72/Ld3IYV2Wo='`
  - `worker-src 'self' blob:; child-src 'self' blob:` *(required for `DRACOLoader` Web Workers)*
  - `style-src 'self' 'unsafe-inline'`
  - `img-src 'self' data: blob:`
  - `font-src 'self'`
  - `connect-src 'self' blob: data:` *(required for `GLTFLoader` embedded GLB texture fetches)*
  - `object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`
- **Rate Limiting (`server/middleware/rateLimit.js`)**: Sliding-window per-IP buckets (`login`: `20 / 5 min`, `orders`: `30 / 5 min`, `api`: `300 / 1 min`) returning `429` with `Retry-After` and pruning stale entries above 4,000 keys.
- **Body & CSV Guards (`server/utils/http.js`)**: `readJsonBody()` caps request bodies at `65,536` bytes (`413`) and rejects non-object JSON (`400`). `escapeCsvCell()` mitigates spreadsheet formula injection by prefixing cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`.

---

## 4. Authentication, Sessions, RBAC, and Password Policy

### Customer Guest Ordering (No Account Required)
Customers order without creating an account. Each submitted order generates a cryptographically random 128-bit `tracking_token` (`encode(extensions.gen_random_bytes(16), 'hex')`) stored on `public.orders`. Customer order lookup (`GET /api/public/orders/:orderNumber?token=...`, `POST /api/public/orders/lookup`) and cancellation (`POST /api/public/orders/:orderNumber/cancel`) require both `order_number` and exact `tracking_token` match. Duplicate submission on retries/refreshes is prevented by `orders.idempotency_key` (`UNIQUE`). Staff order endpoints explicitly strip `tracking_token` from staff responses.

### Staff Authentication & Session Lifecycle (`server/middleware/auth.js`, `server/routes/auth.js`)
1. **Pre-Check**: `POST /api/auth/login` calls `staff_auth_precheck(SESSION_SECRET, identifier)` matching `username` or `email` case-insensitively and returning `423 Locked` if `locked_until > now()` or `403` if `is_active = false`.
2. **Credential Verification**: Authenticates against Supabase GoTrue (`POST /auth/v1/token?grant_type=password`).
3. **Lockout & Audit Logging**: `staff_auth_record_attempt()` logs `login`, `failed_login`, or `account_locked` to `public.audit_logs` with IP and User-Agent. After **5 consecutive failed logins**, locks the account for **15 minutes** (`MAX_FAILED_LOGINS = 5`, `LOCKOUT_MINUTES = 15`).
4. **Opaque Server Session**: Generates a 256-bit `rawSid`, sends it in cookie `mb_staff_sid` (`Path=/; HttpOnly; SameSite=Strict; Max-Age=28800` + `Secure` when `NODE_ENV=production` or behind HTTPS), stores only its SHA-256 `token_hash` alongside a per-session 192-bit `csrf_token` and Supabase JWT/refresh token in `private.staff_sessions` (8-hour TTL).
5. **Transparent JWT Refresh & Revocation**: `getActiveStaffSession()` looks up `token_hash` via `staff_session_get()`, auto-revokes if the staff account was deactivated or locked, and refreshes the Supabase access token via `authRefresh()` + `staff_session_refresh()` whenever `< 90s` remain before expiry. Logout revokes the row via `staff_session_revoke()` (logging `logout`) and clears the cookie.
6. **CSRF & Same-Origin Enforcement**: Every mutating staff route passes `requireCsrf: true` to `requireStaff()`, enforcing `verifySameOrigin(req)` plus constant-time `crypto.timingSafeEqual()` comparison of `X-CSRF-Token` against `session.csrfToken`.
7. **Password Policy & Reuse Prevention**: Enforced identically in `shared/validation.js` and PostgreSQL (`staff_change_password`, `staff_admin_create_user`): minimum **12 characters**, at least one uppercase letter, lowercase letter, digit, and symbol, zero whitespace, bcrypt (`gen_salt('bf', 10)`), and **blocking reuse of the last 5 passwords** stored in `private.password_history`.

---

## 5. Complete REST API Reference and RBAC Matrix

### Public Customer Endpoints (`server/routes/public.js`)

| Method & Endpoint | Auth / Guard | Purpose |
| :--- | :--- | :--- |
| `GET /api/public/bootstrap` | Public (`anon`) | Returns active branches (with addresses & delivery fees), categories, and the live featured item for `/` |
| `GET /api/public/branches` | Public (`anon`) | Returns active branches for `/branches` and branch switcher |
| `GET /api/public/branches/:branchId/menu` | Public (`anon`) | Returns branch metadata, categories, and branch-available items with effective prices/variant overrides, sold-out flags, options, and image metadata |
| `POST /api/public/discounts/validate` | Public (`anon`) | Validates promo code via `validate_promo_public` (active, date range, branch scope, min spend) |
| `POST /api/public/orders` | Public + `orders` rate limit | Validates checkout details (`shared/validation.js`) and executes atomic `place_customer_order` (returns `201` + `orderNumber`, `trackingToken`, normalized `order`) |
| `POST /api/public/orders/lookup` | Public (`anon`) | Batch-fetches up to 20 saved orders via `get_customer_orders_by_tokens` |
| `GET /api/public/orders/:orderNumber?token=...` | Tracking token | Fetches single order confirmation, items, and status history (`normalizeCustomerOrder()` supplies both nested and flat fields) |
| `POST /api/public/orders/:orderNumber/cancel` | Tracking token | Cancels order **only while `status = 'placed'`** via `cancel_customer_order`, voiding payment and restocking branch inventory |

### Staff Authentication Endpoints (`server/routes/auth.js`)

| Method & Endpoint | Auth & CSRF | Purpose |
| :--- | :--- | :--- |
| `GET /api/auth/me` | Session cookie (optional) | Returns `{ authenticated, user, csrfToken }` |
| `POST /api/auth/login` | Public + `login` rate limit | Authenticates staff, sets `mb_staff_sid` cookie, returns `{ csrfToken, homePath, user }` |
| `POST /api/auth/logout` | Any active staff + CSRF | Revokes session in `private.staff_sessions`, logs `logout`, clears cookie |
| `POST /api/auth/change-password` | Any active staff + CSRF | Validates 12-char policy & 5-password history via `staff_change_password` |

### Staff Operational Endpoints (`server/routes/staff*.js`)

| Method & Endpoint | Permitted Roles | CSRF | Branch Scope / Notes |
| :--- | :--- | :--- | :--- |
| `GET /api/staff/orders` | Admin, Manager, Cashier, Kitchen, Accountant | No | RLS-scoped to branch for Manager/Cashier/Kitchen; strips `tracking_token` |
| `POST /api/staff/orders/:id/status` | Admin, Manager, Cashier, Kitchen | Yes | Enforces strict role/mode transition matrix via `staff_advance_order_status`; collects payment on `completed`; restocks inventory on `cancelled` (reason required) |
| `GET /api/staff/menu` | Admin, Manager, Cashier, Kitchen, Inventory, Accountant | No | Returns categories, menu items, variants, branch menu items, and BOM ingredients |
| `PATCH /api/staff/menu/items/:id` | Administrator | Yes | Updates base price, active/featured/new flags, name, tagline (price change triggers audit) |
| `PATCH /api/staff/menu/variants/:id` | Administrator | Yes | Accepts text IDs (`[a-z0-9_-]+`, e.g. `var-d08-small`); price change triggers audit |
| `PATCH /api/staff/menu/branch-items` | Administrator, Branch Manager | Yes | Toggles `is_available`, `is_sold_out`, or `price_override_php` (Manager locked to own branch) |
| `PATCH /api/staff/branches/:id` | Administrator, Branch Manager | Yes | Updates branch `address`, `phone`, `delivery_fee_php` (`0–500`) (Manager locked to own branch) |
| `GET /api/staff/discounts` | Admin, Manager, Cashier, Accountant | No | RLS-scoped to chain + own branch promos |
| `POST /api/staff/discounts` | Administrator, Branch Manager | Yes | Creates promo code (`percent <= 80%` or `fixed`); Manager forced to own `branch_id` |
| `PATCH / DELETE /api/staff/discounts/:id` | Administrator, Branch Manager | Yes | Toggles/updates or deletes discount within RLS scope |
| `GET /api/staff/inventory` | Admin, Manager, Inventory, Kitchen, Procurement, Accountant | No | Returns `stock` (with `isLowStock` flag), `adjustments`, and `transactions` per role RLS |
| `POST /api/staff/inventory/adjustments` | Administrator, Branch Manager, Inventory Staff | Yes | Requires reason (`>= 4` chars); large `inventory_staff` adjustments route to `pending_approval` |
| `POST /api/staff/inventory/adjustments/:id/review` | Administrator, Branch Manager | Yes | Approves (applies stock delta + transaction) or rejects pending large adjustment |
| `GET /api/staff/suppliers` | Admin, Procurement, Manager, Inventory, Accountant | No | Lists suppliers |
| `POST / PATCH /api/staff/suppliers(/:id)` | Administrator, Procurement Officer | Yes | Creates/updates suppliers |
| `GET /api/staff/purchase-orders` | Admin, Procurement, Manager, Inventory, Accountant | No | RLS-scoped PO list with nested supplier, branch, and PO line items |
| `POST / PATCH /api/staff/purchase-orders(/:id/status)` | Administrator, Procurement Officer | Yes | Creates multi-line POs (`submitted`/`approved`) and updates status (`submitted`/`approved`/`cancelled`) |
| `POST /api/staff/purchase-orders/:id/receive` | Admin, Procurement, Manager, Inventory | Yes | Atomically increments `branch_inventory` & writes `purchase_order_receipt` transactions via `staff_receive_purchase_order` |
| `GET /api/staff/branches` | Any active staff | No | Lists active branches |
| `GET /api/staff/admin/users` | Admin, Manager, Accountant | No | RLS-scoped employee directory (Manager sees own branch only) |
| `POST / PATCH /api/staff/admin/users(/:id)` | Administrator | Yes | Creates staff (`auth.users` + `auth.identities` + `staff_users` + `password_history`) or updates role/branch/active/unlock via RPCs |
| `GET /api/staff/admin/audit-logs` | Admin, Manager, Accountant | No | Returns up to 100 recent security & operational audit records (branch-isolated for Manager) |
| `GET /api/staff/admin/price-logs` | Admin, Manager, Accountant | No | Returns up to 100 price change log records |
| `GET /api/staff/reports/summary` | Admin, Manager, Accountant | No | Aggregates active/completed/cancelled totals, VAT, SC/PWD, promo, branch, order-type, payment, PO spend, and low-stock counts |
| `GET /api/staff/reports/export.csv` | Admin, Manager, Accountant | No | Downloads formula-escaped `text/csv` report (`menuburger-sales-report.csv`) |

---

## 6. Shared Isomorphic Domain Rules (`shared/`) and Client Cart State

### Order Types, Payments & Fulfillment Roles (`shared/config.js`, `shared/statusFlow.js`)
- **Fulfillment Modes & Payments**: Only `delivery` (**Cash only**: `cash`) and `pickup` (**Cash** `cash` or **Pay at the Counter** `pay_at_counter`) are supported.
- **Mode-Specific Status Flows**:
  - **Pick-up**: `placed → received → preparing → ready_for_pickup → completed`
  - **Delivery**: `placed → received → preparing → ready_for_delivery → out_for_delivery → completed`
  - Terminal cancellation: `cancelled` (customer permitted only at `placed`; Cashier, Branch Manager, and Administrator permitted before terminal status with required reason).
- **Delivery Dispatch & Hand-Off**: **Cashier** owns delivery dispatch (`ready_for_delivery → out_for_delivery`) and delivery hand-off / cash settlement (`out_for_delivery → completed`), alongside **Branch Manager** and **Administrator** oversight authority. **Kitchen Staff** owns `received → preparing → ready_for_pickup | ready_for_delivery`.

### Discounts, Validation & Price-Free Cart Persistence (`shared/discounts.js`, `shared/validation.js`, `client/scripts/core/cart-store.js`)
- **Statutory SC/PWD Math (RA 9994 / RA 10754)**: All menu prices are 12% VAT-inclusive. `computeSeniorPwdDiscount(subtotal)` removes VAT first (`vatExemptSales = subtotal / 1.12`), applies 20% discount (`netFoodPayable = Math.round(vatExemptSales * 0.8)`), sets `vatIncluded = 0` (`vatExempt = true`), adds any branch delivery fee post-discount, and strictly prohibits stacking with promo codes.
- **Validation**: Customer name (`2–40` chars, Unicode letters), PH mobile (`09XXXXXXXXX` normalized to `+639XXXXXXXXX`), delivery address (`10–240` chars, Delivery only), landmark (`<= 120` chars), optional `cashChangeFor` (`>= total` and `<= 100000`, Cash only), special request (`<= 100` chars), order note (`<= 200` chars), and 12-char staff password complexity.
- **Client Browser Storage (`v3` Keys)**:
  - `menuburger_branch_v2`: Active branch ID (`"tunasan"` or `"binan"`).
  - `menuburger_cart_v3`: Price-free cart lines (`productId`, `variantId`, `excludedOptions`, `specialRequest`, `qty` `1..20`), `promoCode`, `seniorPwdType`, `orderNote`, `orderType`, `paymentMethod`. Unit prices are **never saved** in `localStorage` and are always recomputed from live Supabase branch menus (and authoritatively recomputed in PostgreSQL inside `place_customer_order`).
  - `menuburger_prefs_v3`: Optional remembered `customerName`, `mobile`, `deliveryAddress`, `deliveryLandmark` (user-clearable on `/orders`).
  - `menuburger_order_tokens_v3`: Up to 20 `{ orderNumber, trackingToken, savedAt }` pairs for `/orders`.
  - `BroadcastChannel("menuburger_sync_v3")` + `storage` events keep tabs synchronized.

---

## 7. Supabase PostgreSQL 3NF Database Design (ERD, Schema & Data Dictionary)

### Entity-Relationship Diagram (All 23 `public` Tables + 3 `private` Tables)

```mermaid
erDiagram
  branches ||--o{ staff_users : "employs"
  roles ||--o{ staff_users : "assigns"
  branches ||--o{ branch_menu_items : "configures"
  categories ||--o{ menu_items : "groups"
  menu_items ||--o{ branch_menu_items : "offered_at"
  menu_items ||--o{ menu_item_variants : "has_variants"
  menu_items ||--o{ menu_item_options : "has_options"
  ingredients ||--o{ menu_item_options : "linked_option"
  menu_items ||--o{ menu_item_ingredients : "bom_recipe"
  ingredients ||--o{ menu_item_ingredients : "component"
  branches ||--o{ branch_inventory : "stocks"
  ingredients ||--o{ branch_inventory : "tracked_in"
  branches ||--o{ inventory_adjustments : "adjusts"
  ingredients ||--o{ inventory_adjustments : "adjusted_item"
  staff_users ||--o{ inventory_adjustments : "requests_reviews"
  branches ||--o{ inventory_transactions : "logs_stock"
  ingredients ||--o{ inventory_transactions : "moved_item"
  suppliers ||--o{ purchase_orders : "supplies"
  branches ||--o{ purchase_orders : "receives"
  purchase_orders ||--o{ purchase_order_items : "contains"
  ingredients ||--o{ purchase_order_items : "ordered_sku"
  branches ||--o{ discounts : "scopes"
  branches ||--o{ orders : "fulfills"
  orders ||--o{ order_items : "line_items"
  menu_items ||--o{ order_items : "references"
  orders ||--o{ order_status_history : "status_log"
  orders ||--|| payments : "settled_by"
  menu_items ||--o{ price_change_logs : "price_audit"
  branches ||--o{ audit_logs : "branch_audit"
  staff_users ||--o{ audit_logs : "actor"
  staff_users ||--o{ private_staff_sessions : "sessions"
  staff_users ||--o{ private_password_history : "pw_history"
```

### 3NF Normalization & Transactional Inventory Deduction Chain

The schema satisfies Third Normal Form (3NF): non-key attributes depend solely on their primary keys, multi-valued menu customizations and BOM recipes live in dedicated child tables (`menu_item_variants`, `menu_item_options`, `menu_item_ingredients`), and branch-specific availability/pricing/stock sit in composite-keyed junction tables (`branch_menu_items`, `branch_inventory`).

Every customer order executes atomically inside `public.place_customer_order(p_payload jsonb)` following the chain `orders` → `order_items` → `menu_items` → `menu_item_ingredients` (BOM) → `branch_inventory` + `inventory_transactions`:

1. **Idempotency & Price Re-Derivation**: Returns the existing order immediately if `idempotency_key` matches. Re-fetches unit prices authoritatively from `menu_items`, `menu_item_variants`, and `branch_menu_items` (`price_override_php` / `variant_price_overrides`).
2. **Row-Locked BOM Stock Deduction**: Loops over each `menu_item_ingredients` row matching `(menu_item_id, variant_key)`, skipping any ingredient whose `removable_option_key` was excluded by the customer. Locks the branch's stock row with `SELECT ... FOR UPDATE`, raises `INSUFFICIENT_STOCK:<ingredient>` (rolling back the entire order atomically) if `quantity_on_hand < need`, decrements `branch_inventory.quantity_on_hand`, and logs an `order_deduction` entry in `inventory_transactions`.
3. **Delivery Packaging Deduction**: For `order_type = 'delivery'`, also locks and deducts `1` unit of `ing-pkg-bag` (Kraft Delivery Carrier Bag) when available.
4. **Automatic Cancel Restock**: Both `cancel_customer_order` and `staff_advance_order_status(..., 'cancelled')` call `private.restock_order_inventory()`, summing all `order_deduction` rows for the order, restoring exact quantities back into `branch_inventory`, and logging `order_cancel_restock` transactions.

### Data Dictionary (23 `public` Tables + 3 `private` Tables)

| Table | Primary Key | Key Foreign Keys | Key Constraints & Indexes |
| :--- | :--- | :--- | :--- |
| `public.branches` | `id` (`text`) | — | `delivery_fee_php >= 0`, `is_active` |
| `public.roles` | `code` (`text`) | — | `is_branch_scoped` (`boolean`) |
| `public.staff_users` | `id` (`uuid`) | `auth.users(id)`, `roles(code)`, `branches(id)` | `UNIQUE(username)`, `UNIQUE(email)`, `failed_login_attempts >= 0`, `locked_until`, indexes on `role_code`, `branch_id` |
| `public.audit_logs` | `id` (`bigint` identity) | `staff_users(id)`, `branches(id)` | `event_type`, `entity_type`, `details` (`jsonb`), indexes on `(created_at desc)`, `(branch_id, created_at desc)`, `actor_user_id`, `event_type` |
| `public.categories` | `id` (`text`) | — | `sort_order` |
| `public.menu_items` | `id` (`text`) | `categories(id)` | `UNIQUE(code)`, `stage_kind` check (`burger`,`combo`,`drink`,`hot-drink`,`bottle`), `base_price_php >= 0`, `ingredients_list`/`includes_list`/`image_meta` (`jsonb`) |
| `public.menu_item_variants` | `id` (`text`) | `menu_items(id)` (`cascade`) | `UNIQUE(menu_item_id, variant_key)`, `price_php >= 0` |
| `public.ingredients` | `id` (`text`) | — | `UNIQUE(sku)`, `category` check (7 groups incl. `packaging`), `unit_cost_php >= 0`, `reorder_level >= 0`, `large_adjustment_threshold > 0` |
| `public.menu_item_options` | `id` (`text`) | `menu_items(id)`, `ingredients(id)` | `option_type` check (`removable`,`addin`), `UNIQUE(menu_item_id, option_type, option_key)` |
| `public.branch_menu_items` | `(branch_id, menu_item_id)` | `branches(id)`, `menu_items(id)` | `is_available`, `is_sold_out`, `price_override_php >= 0`, `variant_price_overrides` (`jsonb`) |
| `public.menu_item_ingredients` | `id` (`bigint` identity) | `menu_items(id)`, `ingredients(id)` (`restrict`) | `UNIQUE(menu_item_id, variant_key, ingredient_id)`, `quantity_per_unit > 0`, `removable_option_key` |
| `public.branch_inventory` | `(branch_id, ingredient_id)` | `branches(id)`, `ingredients(id)` (`restrict`) | `quantity_on_hand >= 0`, `reorder_level >= 0` |
| `public.inventory_adjustments` | `id` (`bigint` identity) | `branches(id)`, `ingredients(id)`, `staff_users(id)` (`requested_by`, `reviewed_by`) | `delta_qty <> 0`, `char_length(trim(reason)) >= 3`, `status` check (`approved`,`pending_approval`,`rejected`) |
| `public.inventory_transactions` | `id` (`bigint` identity) | `branches(id)`, `ingredients(id)`, `staff_users(id)` | `transaction_type` check (`order_deduction`,`order_cancel_restock`,`manual_adjustment`,`purchase_order_receipt`,`initial_seed`), `balance_after >= 0` |
| `public.suppliers` | `id` (`text`) | — | `name`, `contact_person`, `phone`, `email`, `address`, `is_active` |
| `public.purchase_orders` | `id` (`bigint` identity) | `branches(id)`, `suppliers(id)`, `staff_users(id)` (`created/approved/received_by`) | `UNIQUE(po_number)`, `status` check (`draft`,`submitted`,`approved`,`received`,`cancelled`), `total_cost_php >= 0` |
| `public.purchase_order_items` | `id` (`bigint` identity) | `purchase_orders(id)` (`cascade`), `ingredients(id)` | `quantity > 0`, `unit_cost_php >= 0`, `line_total_php >= 0` |
| `public.discounts` | `id` (`bigint` identity) | `branches(id)` (nullable = chain-wide) | `UNIQUE(code)`, `discount_type` check (`percent`,`fixed`), `discount_value > 0`, `min_spend_php >= 0` |
| `public.orders` | `id` (`bigint` identity) | `branches(id)`, `staff_users(id)` (`handled_by`) | `UNIQUE(order_number)`, `UNIQUE(tracking_token)`, `UNIQUE(idempotency_key)`, strict `CHECK` pairing `delivery -> cash` + `delivery_address >= 10 chars` and `pickup -> cash \| pay_at_counter`, 8-status `CHECK`, non-negative peso totals |
| `public.order_items` | `id` (`bigint` identity) | `orders(id)` (`cascade`), `menu_items(id)` | `quantity between 1 and 20`, `unit_price_php >= 0`, `line_total_php >= 0` |
| `public.order_status_history` | `id` (`bigint` identity) | `orders(id)` (`cascade`), `staff_users(id)` | Ordered index `(order_id, created_at asc)` |
| `public.payments` | `id` (`bigint` identity) | `orders(id)` (`UNIQUE`, `cascade`), `branches(id)`, `staff_users(id)` | `payment_method` check (`cash`,`pay_at_counter`), `status` check (`pending`,`paid`,`voided`) |
| `public.price_change_logs` | `id` (`bigint` identity) | `menu_items(id)`, `branches(id)`, `staff_users(id)` | Automatically populated by update triggers on base, variant, and branch prices |
| `private.server_config` | `key` (`text`) | — | Stores `session_secret`; `private` schema revoked from `public`, `anon`, `authenticated` |
| `private.password_history` | `id` (`bigint` identity) | `auth.users(id)` (`cascade`) | Stores bcrypt hashes for 5-password reuse prevention |
| `private.staff_sessions` | `id` (`uuid`) | `auth.users(id)` (`cascade`) | `UNIQUE(token_hash)`, `csrf_token`, `access_token`, `refresh_token`, `expires_at`, `revoked_at` |

### Stored Procedures (RPCs) & Triggers (`migrations/004` & `006`)
- **18 `public` RPCs** (all `SECURITY DEFINER`, `SET search_path = ''`):
  - Customer (`anon`, `authenticated`): `validate_promo_public`, `place_customer_order`, `get_customer_order`, `get_customer_orders_by_tokens`, `cancel_customer_order`.
  - Server-secret auth/session (`anon`, `authenticated` guarded by `private.verify_server_secret`): `staff_auth_precheck`, `staff_auth_record_attempt`, `staff_session_create`, `staff_session_get`, `staff_session_refresh`, `staff_session_revoke`.
  - Staff operational (`authenticated` only): `staff_advance_order_status`, `staff_submit_inventory_adjustment`, `staff_review_inventory_adjustment`, `staff_receive_purchase_order`, `staff_change_password`, `staff_admin_create_user` *(updated in `006`)*, `staff_admin_update_user`.
- **5 `private` Helpers**: `verify_server_secret`, `current_staff_role`, `current_staff_branch_id`, `is_active_staff`, `restock_order_inventory`.
- **13 Triggers**: 10 `before update` `updated_at` triggers (`private.fn_set_updated_at`) + 3 automatic price-audit triggers (`trg_menu_items_price_audit`, `trg_menu_item_variants_price_audit`, `trg_branch_menu_items_price_audit`) writing both `public.price_change_logs` and `public.audit_logs` whenever any base, variant, or branch override price changes.
- **Large Inventory Adjustment Rule**: Inside `staff_submit_inventory_adjustment()`, when `role = 'inventory_staff'` and `abs(p_delta_qty) >= ingredients.large_adjustment_threshold`, the row is inserted as `status = 'pending_approval'` without mutating `branch_inventory` until a Branch Manager (same branch) or Administrator approves it via `staff_review_inventory_adjustment()`.

### Row-Level Security (RLS) & Branch Isolation Policy (`migrations/005`)
- **Least-Privilege Grants**: All default `public` privileges are revoked (`revoke all on all tables/sequences/functions in schema public from public`). `anon` receives `SELECT` **only** on the 6 public catalog tables (`branches`, `categories`, `menu_items`, `menu_item_variants`, `menu_item_options`, `branch_menu_items`) plus `EXECUTE` on the customer and secret-guarded session RPCs. `private` schema is completely revoked from `public`, `anon`, and `authenticated`.
- **RLS Enabled on All 23 `public` Tables**:
  - **Branch-Scoped Roles (`branch_manager`, `cashier`, `kitchen_staff`, `inventory_staff`)**: Every branch-owned table enforces `branch_id = (select private.current_staff_branch_id())`. Employees of one branch can never read or mutate another branch's records at the database layer.
  - **Chain-Wide Roles**: `administrator` has chain-wide administrative access; `procurement_officer` accesses suppliers, purchase orders, ingredients, and chain-wide stock levels; `accountant` has chain-wide read-only access to orders, payments, inventory, POs, staff directory, price logs, and audit logs.

---

## 8. Key Engineering Safeguards

1. **Draco & GLB CSP Alignment (`server/middleware/securityHeaders.js`)**: `worker-src 'self' blob:`, `child-src 'self' blob:`, and `connect-src 'self' blob: data:` allow `DRACOLoader` Web Workers and `GLTFLoader` embedded texture fetches without permitting external origins.
2. **GoTrue Non-Null Token Columns (`database/migrations/006_fix_auth_user_tokens.sql`)**: SQL-inserted `auth.users` rows initialize `confirmation_token`, `recovery_token`, `email_change_token_new`, and `email_change` to empty string `''` so Supabase GoTrue password sign-in scans cleanly.
3. **Order Payload Normalization (`server/routes/public.js`)**: `normalizeCustomerOrder()` returns both nested objects (`branch`, `customer`, `discount`, `totals`) and flat aliases (`branchName`, `branchAddress`, `totalPhp`, `subtotalPhp`, `unitPricePhp`, `lineTotalPhp`).
4. **Text Variant IDs (`server/routes/staffMenu.js`)**: `/api/staff/menu/variants/:id` matches `[a-z0-9_-]+` so text primary keys (`var-d08-small`, `var-d08-big`) update cleanly and trigger `trg_menu_item_variants_price_audit`.
5. **Importmap CSP Digest (`server/middleware/securityHeaders.js`)**: `'sha256-KWcuoEeR1ZrjbQShI1N6CVrBvP7PlrE72/Ld3IYV2Wo='` matches the canonical single-line `<script type="importmap">` tag across all 8 customer HTML pages.

---

## 9. Environment Configuration, Setup, and Backup Tooling

### Environment Variables (`.env.example`)

Copy `.env.example` to `.env` locally (gitignored via `.gitignore`; never commit `.env` or `database/backups/`):

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `PORT` | Optional (default `3000`) | HTTP listen port |
| `HOST` | Optional (default `0.0.0.0`) | Bind address |
| `NODE_ENV` | Optional (`development` / `production`) | Enables `Secure` cookie flag automatically when set to `production` |
| `SUPABASE_URL` | **Required** | Supabase project base URL |
| `SUPABASE_PUBLISHABLE_KEY` | **Required** | Supabase publishable/anon API key (never `service_role`) |
| `SUPABASE_ANON_KEY` | Optional fallback | Fallback alias if `SUPABASE_PUBLISHABLE_KEY` is unset |
| `SESSION_SECRET` | **Required (`>= 32` chars)** | Shared secret matched against `private.server_config` (`session_secret`) |
| `DATABASE_URL` | Optional | Direct Postgres URI used only by `database/scripts/pg_backup.sh` |

*(For `npm run backup`, supply `BACKUP_ADMIN_EMAIL` and `BACKUP_ADMIN_PASSWORD` in the shell environment when invoking the script.)*

### Run & Maintenance Commands

Requires Node.js 18+ (no `npm install` or build step required):

```bash
npm start                            # Starts node server/index.js on http://0.0.0.0:3000
npm run backup                       # Authenticated admin snapshot of all 23 public tables + SHA-256 manifest
npm run backup:verify                # Verifies per-table SHA-256, bundle SHA-256, and FK referential integrity
bash database/scripts/pg_backup.sh   # Optional custom-format pg_dump + pg_restore --list check
```

### Deployment Notes
- **Serverless Hosting (Vercel)**: `vercel.json` routes all requests to `api/index.js` (`server/app.js`) with `includeFiles: "{client,shared}/**"`, keeping `client/pages/staff/*.html` inaccessible via public CDN while Edge-caching immutable static assets (`s-maxage=86400, stale-while-revalidate=604800`) and keeping HTML/API strictly `no-store`. On serverless, the in-memory sliding-window limiter (`server/middleware/rateLimit.js`) applies per warm instance, while persistent cross-instance protection is enforced in PostgreSQL via 5-attempt/15-minute staff account lockout (`public.staff_users`) and order `idempotency_key` uniqueness (`public.orders`).
- **Seed Password Parameterization**: `database/seeds/001_seed_menuburger.sql` reads `current_setting('app.seed_staff_password', true)` rather than storing plaintext passwords. If unset, staff accounts, sample PO, and sample adjustment rows are skipped cleanly.
- **HTTPS Cookies**: Setting `NODE_ENV=production` or forwarding `X-Forwarded-Proto: https` enables the `Secure` attribute on `mb_staff_sid` cookies automatically.
- **Delivery Fees**: Configured per branch in `public.branches.delivery_fee_php` (`0–500` PHP) and editable live by Administrator or Branch Manager accounts.
