# MenuBurger — Backend, API & Supabase Database Documentation

## 1. System Architecture and Production Reality

MenuBurger runs as a **full-stack, zero-dependency Node.js ES-module backend** (`server/app.js` shared by local HTTP server `server/index.js` and Vercel Serverless Function adapter `api/index.js`) backed by a live **Supabase PostgreSQL database** and **Supabase GoTrue Auth**, serving both the customer storefront (with dedicated customer accounts and persistent cross-device carts/orders) and all seven role-scoped staff operations portals for the multi-branch **MenuBurger** ordering and operations platform.

All application data—branches and real street addresses, the 18-item menu catalog, variants, customization options, per-branch availability and price overrides, 30 ingredients and packaging SKUs, Bill of Materials (BOM) recipes, per-branch inventory balances, suppliers, purchase orders, staff accounts, customer accounts, synced customer carts, discounts and redemption ledgers, orders, payments, price-change logs, security audit logs, encrypted sessions, and durable rate-limit buckets—lives authoritatively in **Supabase PostgreSQL**.

### Zero `service_role` Exposure Architecture

The Node.js server communicates with Supabase strictly via native `fetch()` (`server/db/supabase.js`) using `SUPABASE_PUBLISHABLE_KEY` (`apikey` header)—and `assertConfig()` actively throws on startup if `SUPABASE_PUBLISHABLE_KEY` starts with `sb_secret_` or decodes to a `service_role` JWT—combined with three scoped execution modes:

1. **Anon / Public Catalog & Guarded RPC Access**: Public catalog reads (`branches` & `menu_items` explicitly split into `TO anon USING (is_active = true)` policies in migration `010`) and public validation/tracking RPCs (`validate_promo_public`, `get_customer_order`, `get_customer_orders_by_tokens`, `cancel_customer_order`).
2. **User-Scoped Supabase Auth JWTs**: Encrypted at rest with **AES-256-GCM** inside `private.staff_sessions` and `private.customer_sessions`, decrypted server-side per request, and attached as `Authorization: Bearer <access_token>` so **PostgreSQL Row-Level Security (RLS), Customer Ownership Isolation, and Staff Branch Isolation Policy execute natively under `auth.uid()`**.
3. **Constant-Time Server Secret Guard (`private.verify_server_secret`)**: Server-only auth/session/rate-limit/audit RPCs verify `SESSION_SECRET` against `private.server_config` (`key = 'session_secret'`) using constant-time HMAC-SHA256 byte-XOR comparison (`migrations/009` & `011`).

```mermaid
flowchart LR
  Browser["Browser (Customer or Staff)"] --> Entry["Node.js (server/index.js) or Vercel (api/index.js)"]
  Entry --> App["Shared Request Handler (server/app.js)"]
  App --> Guards["X-Request-Id, Method/Origin/CT Guards & Rate Limiter"]
  Guards --> Static["Static & Role-Gated HTML (serveStatic.js)"]
  Guards --> Routes["9 REST API Routers (server/routes/*)"]
  Routes --> Auth["Isolated Staff Auth (auth.js) & Customer Auth (customerAuth.js)"]
  Auth --> SupabaseAuth["Supabase GoTrue Auth (/auth/v1)"]
  Auth --> PostgREST["Supabase PostgREST & SECURITY DEFINER RPCs (/rest/v1)"]
  PostgREST --> RLS["PostgreSQL RLS, Customer Ownership, Branch Isolation & Triggers"]
  RLS --> DB["26 public 3NF Tables + 5 private Tables"]
```

---

## 2. Project Directory Structure and Entry Points

MenuBurger uses **no bundler, transpiler, or `node_modules` directory** (`package.json`: `"name": "menuburger"`, `"version": "2.0.0"`, `"type": "module"`, zero runtime dependencies):

```text

├── package.json                        # ESM manifest & scripts (start, dev, backup, backup:verify)
├── vercel.json                         # Vercel serverless routing, robots.txt build & client/shared bundle
├── .vercelignore                       # Excludes database/, docs/, .env*, accounts.txt, *.log from Vercel
├── .env.example                        # Environment variable contract (no secrets committed)
├── .gitignore                          # Excludes .env*, node_modules/, *.log, database/backups/, .vercel/
├── api/
│   └── index.js                        # Vercel Node.js serverless adapter wrapping server/app.js
├── server/
│   ├── app.js                          # Shared HTTP request handler, API guards & 9-router dispatcher
│   ├── index.js                        # Local HTTP server entry point (binds HOST:PORT)
│   ├── config/env.js                   # .env loader, APP_ORIGIN/ALLOWED_ORIGINS, HKDF cipher key & assertConfig()
│   ├── db/supabase.js                  # Zero-dependency Supabase PostgREST, RPC & GoTrue HTTP client
│   ├── middleware/
│   │   ├── securityHeaders.js          # 4 CSP profiles (Customer, Staff, API, SVG), HSTS, COOP/CORP/XFO
│   │   ├── rateLimit.js                # Dual local + Postgres durable rate limits across 9 groups
│   │   ├── auth.js                     # Staff opaque cookies, AES-256-GCM token crypto, Same-Origin & CSRF
│   │   └── customerAuth.js             # Isolated customer session, recovery & OAuth state cookies + JWT refresh
│   ├── routes/
│   │   ├── customerAuth.js             # 20 customer auth, OAuth, recovery, profile, cart & account order routes
│   │   ├── public.js                   # Bootstrap, branches, menus, promos, order placement & guest tracking
│   │   ├── auth.js                     # Staff /me, /login, /logout, /change-password
│   │   ├── staffOrders.js              # Staff order queue (with Kitchen PII stripping) & status transitions
│   │   ├── staffMenu.js                # Menu items, variants, branch availability/overrides, branches, discounts
│   │   ├── staffInventory.js           # Branch stock, adjustments (with approval workflow) & ledger
│   │   ├── staffProcurement.js         # Suppliers, purchase orders (RPC-backed) & atomic PO receiving
│   │   ├── staffAdmin.js               # Branches, staff lifecycle, audit logs & price logs
│   │   └── staffReports.js             # Financial summary aggregations & formula-safe CSV export
│   ├── static/serveStatic.js           # 12 customer pages, 8 role-gated staff pages, safe assets & Range streaming
│   └── utils/http.js                   # sendJson, strict 415/64KB readJsonBody, enforceMinDelay, logServerEvent, CSV escape
├── shared/
│   ├── config.js                       # Shared storage keys, strict order/payment maps & 7 STAFF_ROLES
│   ├── statusFlow.js                   # Delivery (6-step) & Pick-up (5-step) lifecycles & role transitions
│   ├── discounts.js                    # Promo validation & 12% VAT-inclusive pricing (SC/PWD removed)
│   └── validation.js                   # Customer, PH mobile, delivery address, cash change & 12-char password policy
├── database/
│   ├── migrations/                     # 001 through 011 SQL schema, RPC, trigger, RLS & security migrations
│   ├── seeds/001_seed_menuburger.sql   # Idempotent seed reading staff password from app.seed_staff_password setting
│   ├── email-templates/                # 5 MenuBurger-branded Supabase Auth HTML templates (excluded from Vercel)
│   └── scripts/
│       ├── backup.mjs                  # Authenticated admin JSON snapshot with per-table & bundle SHA-256
│       ├── restore-verify.mjs          # Checksum & referential integrity verifier for snapshots
│       └── pg_backup.sh                # Optional pg_dump + pg_restore --list verifier (requires DATABASE_URL)
├── docs/                               # Neutral public documentation synchronized for the GitHub repo
└── client/                             # 12 customer HTML pages, 8 staff HTML pages, CSS, ES modules & self-hosted assets
```

---

## 3. HTTP Server, Static Delivery, and Production Security Controls (`server/`)

### Shared Request Dispatcher (`server/app.js` & `api/index.js`)
- Calls `assertConfig()` on module load (verifying `SUPABASE_URL`, HTTPS in production, non-placeholder values, non-`service_role` `SUPABASE_PUBLISHABLE_KEY`, and `SESSION_SECRET` `>= 32` chars).
- Assigns a unique `X-Request-Id` (`crypto.randomUUID()`) to every request and parses URLs safely (`400` on malformed URLs).
- On `/api/*`:
  - Enforces `ALLOWED_API_METHODS` (`GET, POST, PUT, PATCH, DELETE`) returning `405` with an `Allow` header for unsupported methods (such as `OPTIONS`/`TRACE`).
  - Enforces `verifySameOrigin(req)` on all non-`GET` API requests (`403 Cross-origin request rejected.`).
  - Applies fast global `api` rate limiting (`160` req / `60s` per IP) before dispatching through all 9 route handlers in order (`customerAuth` → `public` → `auth` → `staffOrders` → `staffMenu` → `staffInventory` → `staffProcurement` → `staffAdmin` → `staffReports`).
  - Logs unexpected `5xx` errors through redacted structured JSON (`logServerEvent`) without leaking stack traces or secrets to clients.
- `api/index.js` bridges Vercel Serverless requests to `requestHandler(req, res)` with clean response stream completion handling.

### Static File & Page Gatekeeper (`server/static/serveStatic.js`)
- **Allowed Methods**: `GET` and `HEAD` only (`405` otherwise).
- **Path Hardening**: Rejects malformed URI encoding (`400`), NUL bytes (`\0`), and backslashes (`\`); blocks dotfiles (`.env`, `.git`), `/server`, `/database`, `/accounts.txt`, `/package.json`, and any path escaping `CLIENT_DIR` or `SHARED_DIR` via `fs.realpathSync()` containment (`404`).
- **12 Customer Document Routes**: `/`, `/index.html`, `/branches`, `/order`, `/cart`, `/checkout`, `/order-status`, `/orders`, `/account`, `/login`, `/signup`, `/settings`, `/404` (served with HTTP `404`).
- **Server-Side Staff Portal Gate**: `/staff` and `/staff/login` serve `client/pages/staff/login.html`. The 7 role routes (`/staff/{admin,manager,cashier,kitchen,inventory,procurement,accountant}`) verify `getActiveStaffSession(req)` **before streaming HTML**: unauthenticated or customer-only browsers redirect (`302`) to `/staff/login`, and wrong-role staff sessions redirect (`302`) to their own `homePath`.
- **Byte-Range Streaming & Content-Hash Asset Versioning**: Full RFC `Range` (`206`/`416`) support for `/models/burger.glb`; `Cache-Control: no-store` on HTML and JSON; startup SHA-256 content-hash versioning (`?v=<8hex>`) appended to all 36 `/assets/products/*.webp` URLs by `server/routes/public.js` (`mapMenuItem` and `normalizeCustomerOrder`) so updated cutouts immediately bypass browser and CDN caches; `public, max-age=31536000, immutable` on versioned `?v=` assets in Vercel production, `public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800` on unversioned static media, `public, max-age=300, s-maxage=3600, stale-while-revalidate=86400` on CSS/JS when `IS_VERCEL`, and `Cache-Control: no-cache` on CSS/JS/WebP on localhost development.

### Security Headers (`server/middleware/securityHeaders.js`)
Every response sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`, and on HTTPS/production `Strict-Transport-Security: max-age=31536000; includeSubDomains`:

| Surface | `Content-Security-Policy` & `Referrer-Policy` |
| :--- | :--- |
| **Customer HTML** | `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-KWcuoEeR1ZrjbQShI1N6CVrBvP7PlrE72/Ld3IYV2Wo='; worker-src 'self' blob:; child-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` (+ `upgrade-insecure-requests` on HTTPS); `Referrer-Policy: strict-origin-when-cross-origin` (`no-referrer` on `/order-status` & auth callbacks) |
| **Staff HTML** | Strict `STAFF_CSP` without `'wasm-unsafe-eval'` or `blob:` workers/connect; `Referrer-Policy: no-referrer` |
| **JSON APIs** | `default-src 'none'; frame-ancestors 'none'`; `Cache-Control: no-store` |
| **SVG Assets** | `default-src 'none'; sandbox` |

### Dual-Layer Rate Limiting & Input Hygiene (`server/middleware/rateLimit.js`, `server/utils/http.js`)
- **Dual Local + Durable Postgres Limiting**: `consumeRateLimit()` checks a fast in-memory sliding bucket first, then atomically consumes per-IP and per-account hashed buckets in PostgreSQL (`private.rate_limit_buckets` via `public.server_rate_limit_consume`) so limits survive Vercel serverless cold starts.
  - **9 Rate-Limit Groups**: `login` (`15/5m` IP, `8/15m` acct, fail-closed `503`), `signup` (`6/15m` IP, `3/1h` acct, fail-closed), `passwordReset` (`6/15m` IP, `3/30m` acct, fail-closed), `passwordChange` (`10/15m` IP, `5/15m` acct, fail-closed), `verifyCallback` (`12/15m` IP, fail-closed), `orders` (`12/5m` IP, `8/5m` acct, fail-closed), `promo` (`15/5m` IP, `10/5m` acct), `track` (`20/5m` IP), `api` (`160/1m` IP).
  - Client IP uses Vercel-trusted headers (`x-vercel-forwarded-for` / `x-real-ip` / rightmost `x-forwarded-for`) only when `IS_VERCEL`, and `req.socket.remoteAddress` locally to prevent header spoofing.
- **Strict Body Parsing (`readJsonBody`)**: Rejects non-`application/json` bodies with `415 Unsupported Media Type`, caps payloads at `65,536` bytes (`413`), and rejects invalid/non-object JSON (`400`).
- **Timing & CSV Defenses**: `enforceMinDelay()` pads anti-enumeration auth responses to a minimum floor to reduce timing oracles; `escapeCsvCell()` prefixes `=`, `+`, `-`, `@`, `\t`, `\r` cells with `'` on CSV export.

---

## 4. Dual Isolated Authentication, Token Encryption, CSRF & Anti-Enumeration

### At-Rest Session Token Encryption (`server/config/env.js`, `server/middleware/auth.js`)
Supabase access and refresh tokens stored inside `private.staff_sessions`, `private.customer_sessions`, and the short-lived recovery cookie are encrypted with **AES-256-GCM** (`enc1:<iv>.<tag>.<ciphertext>`), using a 32-byte key derived via `crypto.hkdfSync("sha256", TOKEN_ENCRYPTION_KEY || SESSION_SECRET, "menuburger-session-v1", "token-aes-256-gcm", 32)`.

### Dedicated Customer Account System (`server/middleware/customerAuth.js`, `server/routes/customerAuth.js`)
1. **Strict Staff/Customer Segregation**: Customer accounts live in `public.customers` and `private.customer_sessions`, completely separate from `public.staff_users` and `private.staff_sessions`. Staff emails are blocked from customer signup/login, customer sessions always return `401` on `/api/staff/*` and redirect on `/staff/*`, and `/api/auth/login` rejects customer credentials.
2. **Opaque Session Cookies**: Issues a 256-bit `rawSid` in `mb_customer_sid` (upgraded automatically to `__Host-mb_customer_sid` with `Secure` on HTTPS/Vercel), `Path=/; HttpOnly; SameSite=Lax; Max-Age=1209600` (14-day TTL), storing only its SHA-256 `token_hash` alongside a 192-bit `csrf_token` and encrypted GoTrue tokens. Re-login revokes any prior cookie automatically.
3. **Anti-Enumeration & Canonical Origin**:
   - `POST /api/customer/auth/signup`, `POST /api/customer/auth/forgot-password`, and `POST /api/customer/auth/resend-verification` return uniform HTTP `200` messages with `enforceMinDelay()` regardless of whether an email belongs to an existing customer, a staff account, or no user.
   - `GET /api/customer/auth/providers` omits `mailerAutoconfirm` to avoid disclosing server auth configuration.
   - Email verification and password-recovery redirects resolve strictly through `getTrustedOrigin(req)` backed by `APP_ORIGIN` / `ALLOWED_ORIGINS`—ignoring spoofed `Host` or `X-Forwarded-Host` headers.
4. **Recovery, OAuth & Revocation**: Password recovery callback stores the verified recovery token inside an encrypted `HttpOnly; SameSite=Strict` short-lived cookie (`mb_recovery_sid` / `__Host-mb_recovery_sid`, 10-minute TTL). OAuth flows bind state in `mb_oauth_state` / `__Host-mb_oauth_state`. Customers can revoke a single session (`POST /api/customer/auth/logout`) or every active device at once (`POST /api/customer/auth/logout-all` → `customer_sessions_revoke_all`).
5. **Account-Synced Cart & Guest Order Claiming**: Authenticated customers sync their cart to `public.customer_carts` (`GET/PUT /api/customer/cart`) and automatically claim prior device guest tracking tokens (`POST /api/customer/orders/claim`) into their account (`orders.customer_id`).

### Staff Authentication & Session Lifecycle (`server/middleware/auth.js`, `server/routes/auth.js`)
- Pre-checks `username` or `email` via `staff_auth_precheck`, verifies password via Supabase GoTrue, logs `login`/`failed_login`/`account_locked` to `public.audit_logs`, and locks accounts for **15 minutes after 5 consecutive failures**.
- Issues `mb_staff_sid` (`__Host-mb_staff_sid` on HTTPS) with `HttpOnly; SameSite=Strict; Max-Age=28800` (8-hour TTL), transparent GoTrue JWT refresh `< 90s` before expiry, `X-CSRF-Token` constant-time verification on every mutation, and **12-character complexity + 5-password reuse prevention** (`private.password_history`, revoking all other staff sessions via `staff_sessions_revoke_all` on password change).

---

## 5. Complete REST API Reference and RBAC Matrix

### Customer Auth, Profile, Cart & Account Order Endpoints (`server/routes/customerAuth.js`)

| Method & Endpoint | Auth / Guard | Purpose |
| :--- | :--- | :--- |
| `GET /api/customer/auth/providers` | Public | Returns enabled customer auth providers (`email`, `google`, `facebook`; omits `mailerAutoconfirm`) |
| `GET /api/customer/auth/me` | Customer cookie (optional) | Returns `{ authenticated, customer, csrfToken }` |
| `POST /api/customer/auth/signup` | Public + `signup` rate limit | Validates input, blocks staff/existing-email enumeration with uniform `200` + `enforceMinDelay`, creates GoTrue customer |
| `POST /api/customer/auth/login` | Public + `login` rate limit | Authenticates customer via GoTrue, sets `mb_customer_sid`/`__Host-mb_customer_sid`, returns `{ customer, csrfToken }` |
| `POST /api/customer/auth/logout` | Customer + CSRF | Revokes current customer session & clears cookie |
| `POST /api/customer/auth/logout-all` | Customer + CSRF | Revokes **all** sessions for the customer (`customer_sessions_revoke_all`) & clears cookie |
| `POST /api/customer/auth/resend-verification` | Public + `signup` rate limit | Uniform `200` verification email resend using canonical `getTrustedOrigin(req)` |
| `POST /api/customer/auth/forgot-password` | Public + `passwordReset` rate limit | Uniform `200` password recovery trigger using canonical `getTrustedOrigin(req)` |
| `POST /api/customer/auth/verify-callback` | Public + `verifyCallback` rate limit | Exchanges GoTrue OTP/recovery/OAuth tokens, sets customer session or encrypted recovery cookie |
| `POST /api/customer/auth/reset-password` | Customer (+ CSRF) OR recovery cookie + `passwordChange` limit | Updates customer password enforcing 12-char complexity & revoking prior sessions |
| `GET /api/customer/auth/oauth/:provider` | Public (`google` \| `facebook`) | Sets `mb_oauth_state` cookie and redirects to Supabase GoTrue OAuth authorize URL |
| `GET /api/customer/profile` | Customer | Returns authenticated customer profile from `public.customers` |
| `PATCH /api/customer/profile` | Customer + CSRF | Updates name, PH contact number, default delivery address/landmark, preferred branch/mode, reduced motion pref |
| `GET /api/customer/cart` | Customer | Fetches persisted account cart from `public.customer_carts` |
| `PUT /api/customer/cart` | Customer + CSRF | Sanitizes and upserts customer cart snapshot in `public.customer_carts` |
| `GET /api/customer/orders` | Customer | Lists all orders owned by `auth.uid()` via `customer_list_orders()` |
| `POST /api/customer/orders` | Customer + CSRF + `orders` limit | Places atomic customer order via `handlePlaceCustomerOrder` |
| `POST /api/customer/orders/claim` | Customer + CSRF | Links valid guest `{ orderNumber, trackingToken }` pairs to the customer's account (`customer_claim_guest_orders`) |
| `GET /api/customer/orders/:orderNumber` | Customer | Fetches single owned order detail via `customer_get_order()` |
| `POST /api/customer/orders/:orderNumber/cancel` | Customer + CSRF | Cancels owned order while `status = 'placed'` and restocks branch inventory (`customer_cancel_order`) |

### Public Storefront & Guest Tracking Endpoints (`server/routes/public.js`)

| Method & Endpoint | Auth / Guard | Purpose |
| :--- | :--- | :--- |
| `GET /api/public/bootstrap` | Public (`anon`) | Active branches (real Tunasan/Biñan addresses & delivery fees), categories, and live featured item for `/` |
| `GET /api/public/branches` | Public (`anon`) | Active branches for `/branches` and branch switcher |
| `GET /api/public/branches/:branchId/menu` | Public (`anon`) | Branch metadata, categories, and branch-available items with effective prices/variant overrides, sold-out flags, options, and image metadata |
| `POST /api/public/discounts/validate` | Public + `promo` rate limit | Validates promo code via `validate_promo_public` (active, date window, branch scope, min spend) |
| `POST /api/public/orders` | Customer + CSRF + `orders` rate limit | Validates strict checkout payload (`Delivery=cash`, `Pick-up=pay_at_counter`, zero SC/PWD) and executes atomic `place_customer_order` |
| `POST /api/public/orders/track` | Public + `track` rate limit | Tracks a guest order via POST body `{ orderNumber, trackingToken }` (keeps tracking secrets out of URLs/logs) |
| `POST /api/public/orders/lookup` | Public + `track` rate limit | Batch-fetches up to 20 saved guest orders via `get_customer_orders_by_tokens` |
| `GET /api/public/orders/:orderNumber` | Customer cookie OR `?token=` + `track` limit | Fetches single order status/receipt (`normalizeCustomerOrder()` returns both nested & flat fields) |
| `POST /api/public/orders/:orderNumber/cancel` | Customer (+ CSRF) OR tracking token | Cancels order while `status = 'placed'`, voids payment, and restocks branch inventory |

### Staff Authentication & Operational Endpoints (`server/routes/auth.js`, `server/routes/staff*.js`)

- **Staff Auth (`/api/auth/me`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/change-password`)**: Unchanged role contract, now protected by durable Postgres rate limiting, AES-256-GCM session token encryption, `SameSite=Strict` cookies, and `staff_sessions_revoke_all` on password change.
- **Staff Operations (`/api/staff/*`)**: All 7 role portals retain their full RBAC + Branch Isolation matrix (`orders`, `menu`, `branches`, `discounts`, `inventory`, `suppliers`, `purchase-orders`, `admin/users`, `admin/audit-logs`, `admin/price-logs`, `reports/summary`, `reports/export.csv`), with two Round 2 security upgrades:
  1. **Kitchen PII Minimization (`server/routes/staffOrders.js`)**: When `roleCode === "kitchen_staff"`, `GET /api/staff/orders` strips `customer_mobile`, `delivery_address`, `delivery_landmark`, and `tracking_token` so kitchen screens receive only preparation-relevant ticket fields.
  2. **Transactional PO & Discount Guardrails (`migrations/009`)**: Purchase order creation (`staff_create_purchase_order`) and status updates (`staff_update_purchase_order_status`) execute inside atomic `SECURITY DEFINER` RPCs guarded by `trg_purchase_orders_guard` and `trg_discounts_guard`.

---

## 6. Shared Isomorphic Domain Rules (`shared/`) and Client Storage

### Strict Fulfillment, Payment & Discount Rules (`shared/config.js`, `shared/discounts.js`, `shared/statusFlow.js`, `shared/validation.js`)
- **Strict Mode/Payment Coupling**:
  - **Delivery (`delivery`)**: Payment is locked exclusively to **Cash (`cash`)**, requires `delivery_address` (`10–240` chars), optional `delivery_landmark` (`<= 120` chars), and optional `cashChangeFor`.
  - **Pick-up (`pickup`)**: Payment is locked exclusively to **Pay at the Counter (`pay_at_counter`)**; delivery fields are rejected (`400`) if supplied.
- **Zero SC/PWD & Operating Hours**: Senior Citizen / PWD discounts (`senior_pwd_type`) were retired in migration `008` and removed from `shared/discounts.js`, `place_customer_order`, and all customer screens. Only server-validated promo codes (`percent` or `fixed`, non-negative, branch/date/min-spend/redemption-checked) and **12% VAT-inclusive pricing** apply.
- **Mode-Specific Status Flows**: Pick-up (`placed → received → preparing → ready_for_pickup → completed`), Delivery (`placed → received → preparing → ready_for_delivery → out_for_delivery → completed`), and `cancelled`.
- **Client Browser Storage Keys (`shared/config.js`)**:
  - `menuburger_branch_v2`: Active branch ID (`"tunasan"` or `"binan"`).
  - `menuburger_cart_v3` (`CART_SCHEMA_VERSION = 4`): Price-free cart lines (`productId`, `variantId`, `excludedOptions`, `specialRequest`, `qty` `1..20`), `promoCode`, `orderNote`, `orderType`. Authoritative prices always derive from Supabase branch menus and PostgreSQL `place_customer_order`.
  - `menuburger_prefs_v3`: Optional checkout contact details.
  - `menuburger_order_tokens_v3`: Up to 20 guest `{ orderNumber, trackingToken, savedAt }` entries (auto-claimed on login).
  - `menuburger_orders_cache_v1`: Instant-render cache for authenticated customer orders (revalidated in background).
  - `menuburger_customer_cache_v1`: Cached customer profile summary.
  - `menuburger_ui_prefs_v1`: In-app UI preferences (`defaultServiceMode`, `motionPreference`: `system` | `full` | `reduced`).
  - `menuburger_sync_v3`: `BroadcastChannel` keeping multiple tabs synchronized.

---

## 7. Supabase PostgreSQL 3NF Database Design (Migrations `001`–`011`)

### Entity-Relationship Diagram (26 `public` Tables + 5 `private` Tables)

```mermaid
erDiagram
  branches ||--o{ staff_users : "employs"
  roles ||--o{ staff_users : "assigns"
  branches ||--o{ customers : "preferred_branch"
  customers ||--o| customer_carts : "syncs_cart"
  customers ||--o{ orders : "places"
  customers ||--o{ private_customer_sessions : "sessions"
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
  discounts ||--o{ discount_redemptions : "tracks_usage"
  orders ||--o{ discount_redemptions : "applied_on"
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

### Version 2 Additions to Data Dictionary (Beyond Migrations `001`–`006`)

All 23 baseline `public` tables and 3 baseline `private` tables from `001`–`006` remain intact (with `public.orders` updated in `007`/`008` to include `customer_id uuid references public.customers(id)` and strict `CHECK` pairing `delivery -> cash` + `delivery_address >= 10 chars` and `pickup -> pay_at_counter` + `delivery_address is null`), plus 5 new tables:

| Table | Schema | Primary Key | Purpose & Key Constraints |
| :--- | :--- | :--- | :--- |
| `public.customers` | `public` | `id` (`uuid`, FK `auth.users`) | Customer profile (`full_name`, `email`, `contact_number`, `default_delivery_address`, `default_delivery_landmark`, `preferred_branch_id`, `preferred_service_mode`, `reduced_motion_pref`, lockout counters); RLS restricts reads/writes strictly to `id = auth.uid()` |
| `public.customer_carts` | `public` | `customer_id` (`uuid`, FK `customers`) | Account-synced cart snapshot (`branch_id`, `order_type`, `promo_code`, `order_note`, `items jsonb`); RLS restricts strictly to `customer_id = auth.uid()` |
| `public.discount_redemptions` | `public` | `id` (`bigint` identity) | Tracks per-discount/order/customer promo redemptions (`discounts(id)`, `orders(id)`, `customers(id)`); RLS restricts `SELECT` to `administrator` |
| `private.customer_sessions` | `private` | `id` (`uuid`, FK `customers`) | Server-side opaque customer sessions (`UNIQUE(token_hash)`, `csrf_token`, encrypted `access_token`/`refresh_token`, `expires_at`, `revoked_at`) |
| `private.rate_limit_buckets` | `private` | `bucket_key` (`text`) | Durable Postgres rate-limit counters (`hit_count >= 0`, `window_start`) accessed solely through `public.server_rate_limit_consume` |

### Migrations History (`database/migrations/001`–`011`)
- **`001`–`006`**: Baseline 3NF branches/auth/menu/inventory/procurement/orders/payments/discounts/audit tables, BOM deduction RPCs, triggers, RLS + Branch Isolation Policy, and GoTrue empty-token backfill.
- **`007_customer_accounts_and_persistence.sql`**: Added `public.customers`, `public.customer_carts`, `private.customer_sessions`, `orders.customer_id`, `private.is_active_customer()`, `private.build_order_json()`, and customer lifecycle/order/claim RPCs (`customer_register_profile`, `customer_auth_precheck`, `customer_auth_record_attempt`, `customer_session_{create,get,refresh,revoke}`, `customer_record_audit`, `customer_change_password`, `customer_list_orders`, `customer_get_order`, `customer_cancel_order`, `customer_claim_guest_orders`).
- **`008_remove_senior_pwd_strict_checkout_and_unpackaged_images.sql`**: Enforced strict `delivery -> cash` and `pickup -> pay_at_counter` (with `delivery_address IS NULL` on pick-up), removed SC/PWD discount logic from `place_customer_order`, and updated `menu_items.image_meta` calibration for unpackaged cutouts.
- **`009_production_security_hardening.sql`**: Upgraded `private.verify_server_secret` to constant-time HMAC-SHA256 byte-XOR comparison; added `private.rate_limit_buckets` + `server_rate_limit_consume`; added `public.discount_redemptions`; added `trg_purchase_orders_guard` and `trg_discounts_guard`; added `staff_create_purchase_order`, `staff_update_purchase_order_status`, `customer_sessions_revoke_all`, `staff_sessions_revoke_all`, and `server_record_staff_audit`; hardened password-change, order-placement, and cancellation RPCs.
- **`010_fix_public_catalog_rls.sql`**: Split `branches_public_select` and `menu_items_select` to `TO authenticated` and added dedicated `branches_anon_select` and `menu_items_anon_select` (`TO anon USING (is_active = true)`) so anonymous storefront catalog requests never evaluate `private.current_staff_role()`.
- **`011_fix_verify_server_secret_table.sql`**: Corrected `private.verify_server_secret(text)` to query `private.server_config WHERE key = 'session_secret' LIMIT 1` (resolving `42P01` against `private.app_secrets`).

### Row-Level Security & Least-Privilege Verification
- Direct Supabase PostgREST queries with `anon` return `401`/`406` on `orders`, `order_items`, `customers`, `staff_users`, `audit_logs`, `private.rate_limit_buckets`, and `private.server_config`, while `branches` and `menu_items` return only active public catalog records.
- Direct Supabase PostgREST queries with an authenticated customer JWT return `0` rows from `staff_users` and `audit_logs`, and strictly only `auth.uid()`'s own rows from `orders` and `customers`.
- Branch-scoped staff roles (`branch_manager`, `cashier`, `kitchen_staff`, `inventory_staff`) remain strictly isolated to `branch_id = private.current_staff_branch_id()` (verified with `mgr_tunasan` returning `0` Biñan rows and rejected cross-branch mutations).

---

## 8. Resolved Backend and Security Issues (Regression Prevention Log)

1. **`bug.mp4` Landing Splash-Screen CSP Block (`securityHeaders.js`)**: Added `worker-src 'self' blob:`, `child-src 'self' blob:`, and `connect-src 'self' blob: data:` for `DRACOLoader` Web Workers and embedded GLB textures.
2. **GoTrue `500` on SQL-Seeded `auth.users` (`migration 006`)**: Always populate empty string `''` (never `NULL`) on GoTrue token columns.
3. **PostgREST Column & Route Regex Alignment (`staffOrders.js`, `staffReports.js`, `staffMenu.js`)**: Standardized on `orders.created_at` and `[a-z0-9_-]+` variant IDs.
4. **Seed Password Hygiene (`database/seeds/001_seed_menuburger.sql`)**: Replaced all hardcoded passwords with `current_setting('app.seed_staff_password', true)`; omitting it cleanly skips staff, PO, and adjustment seeding so zero credentials are ever committed to Git.
5. **Anon Catalog RLS Isolation (`migration 010`)**: Never mix `private.current_staff_role()` into a `TO public` or `TO anon` SELECT policy—split `TO anon` (`is_active = true`) from `TO authenticated` policies.
6. **`private.verify_server_secret` Table Reference (`migration 011`)**: Must read `value` from `private.server_config WHERE key = 'session_secret' LIMIT 1`, never `private.app_secrets`.
7. **Kitchen PII Minimization & Host-Header Poisoning (`staffOrders.js`, `env.js`)**: Strip `customer_mobile`, `delivery_address`, `delivery_landmark`, and `tracking_token` for `kitchen_staff`; derive all auth redirect URLs strictly from `getTrustedOrigin(req)` (`APP_ORIGIN`), never raw `Host` / `X-Forwarded-Host`.
8. **Order Approval `"Valid nextStatus is required."` (`server/routes/staffOrders.js`)**: A hardcoded `VALID_ORDER_STATUSES` array in `staffOrders.js` listed `"confirmed"` instead of `"received"`, rejecting every Cashier, Branch Manager, and Administrator approval (`{ nextStatus: "received" }`) and `GET /api/staff/orders?status=received`. Resolved by importing `ALL_ORDER_STATUSES` directly from `shared/statusFlow.js` as the single source of truth; verified end-to-end across both branches (`tunasan`, `binan`) and both modes (`pickup` 5-step, `delivery` 6-step), branch isolation (`403`), skipped-transition rejection (`400`), Kitchen PII stripping, and customer/staff cancellation restock.
9. **Auth Verification Email Redirect & Branded Templates (`server/db/supabase.js`, `database/email-templates/`)**: Fixed `authResendVerification` to pass `?redirect_to=<encodedUrl>` on GoTrue's `/auth/v1/resend` query string instead of JS-SDK `options: { emailRedirectTo }` (which GoTrue HTTP ignores). Added 5 table-based, inline-CSS, zero-comment MenuBurger HTML templates (`confirm-signup.html`, `reset-password.html`, `change-email.html`, `magic-link.html`, `reauthentication.html`) under `database/email-templates/` (excluded from Vercel via `.vercelignore`). Operators must set Supabase Auth **Site URL** to `https://menuburger-liart.vercel.app` and add `https://menuburger-liart.vercel.app/**`, `http://127.0.0.1:3000/**`, and `http://localhost:3000/**` to **Redirect URLs** so GoTrue never falls back to `localhost`.
10. **Stale Packaged Product WebP Cache (`server/routes/public.js`, `server/static/serveStatic.js`)**: Browsers and edge PoPs that visited older packaged WebPs cached unversioned `/assets/products/*.webp` URLs for 24h (`max-age=86400`) + 7d SWR. Resolved by hashing all 36 product WebP files at startup (`?v=<8hex>`) and serving versioned assets with `public, max-age=31536000, immutable` on Vercel.
11. **Promo Rate Clarity & Label/Value Consistency (`shared/discounts.js`)**: `computeOrderPricing()` now returns `discountRuleType` and `discountRuleValue`, and `formatPromoLine()` surfaces both the promo code and authoritative rate (`percent`/`fixed`) alongside any free-text `label` so misleading labels (e.g., a 40% discount labeled `"5% Off"`) can never hide the true deduction rate.

---

## 9. Environment Configuration, Vercel Deployment, Backup, and Security Checklist

### Environment Variables (`.env.example`)

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `PORT` | Optional (`3000`) | Local HTTP listen port |
| `HOST` | Optional (`127.0.0.1` dev / `0.0.0.0` prod) | Local bind address |
| `NODE_ENV` | Optional (`development` / `production`) | Enables HTTPS `Secure` / `__Host-` cookie prefixes and HSTS in production |
| `APP_ORIGIN` | **Recommended in prod** | Canonical public origin (e.g. `https://menuburger-liart.vercel.app`) used for Same-Origin checks and auth email redirect links |
| `ALLOWED_ORIGINS` | Optional | Comma-separated fallback list of allowed origins if `APP_ORIGIN` is unset |
| `SUPABASE_URL` | **Required** | Supabase project HTTPS base URL |
| `SUPABASE_PUBLISHABLE_KEY` | **Required** | Supabase publishable/anon key (runtime explicitly blocks `service_role` / `sb_secret_`) |
| `SUPABASE_ANON_KEY` | Optional fallback | Fallback alias if `SUPABASE_PUBLISHABLE_KEY` is unset |
| `SESSION_SECRET` | **Required (`>= 32` chars)** | Shared secret matched against `private.server_config` (`key = 'session_secret'`) |
| `TOKEN_ENCRYPTION_KEY` | Optional | Dedicated seed for HKDF-SHA256 → AES-256-GCM session token encryption (falls back to `SESSION_SECRET` when unset) |
| `DATABASE_URL` | Optional | Direct Postgres URI used only by `database/scripts/pg_backup.sh` |

### Local Run & Backup Commands (Node.js 18+, Zero `npm install`)

```bash
cd menuburger

npm start                    # Local server (http://127.0.0.1:3000)
npm run backup               # Authenticated admin snapshot of public tables + SHA-256 manifest
npm run backup:verify        # Verifies per-table SHA-256, bundle SHA-256, and FK integrity
bash database/scripts/pg_backup.sh   # Optional custom-format pg_dump + pg_restore --list check
```

*(Supply `BACKUP_ADMIN_EMAIL` and `BACKUP_ADMIN_PASSWORD` in the shell environment when running `npm run backup`.)*

### Vercel Serverless Deployment (`vercel.json`, `api/index.js`, `.vercelignore`)
- `vercel.json` builds `public_empty/robots.txt` (`Disallow: /staff/`), bundles `{client,shared}/**` into `api/index.js`, and rewrites `/(.*)` to `/api/index.js`.
- `.vercelignore` keeps `database/`, `docs/`, `.env*`, `accounts.txt`, and `*.log` out of serverless deployment artifacts.

### Honest Production Security Checklist & Remaining Risks
No web application is "100% secure." Even after Round 2 hardening and passing all automated security and red-team suites (`20/20` security regression + `22/22` red-team checks across PostgREST RLS, Host spoofing, CSRF, cross-origin, cross-branch isolation, traversal, tampered checkout payloads, and `429` rate limiting), operators must maintain:
1. **Canonical `APP_ORIGIN` & Supabase Auth URL Configuration**: Set `APP_ORIGIN=https://menuburger-liart.vercel.app` in Vercel, set Supabase Auth **Site URL** to `https://menuburger-liart.vercel.app`, and allow `https://menuburger-liart.vercel.app/**`, `http://127.0.0.1:3000/**`, and `http://localhost:3000/**` in **Redirect URLs**.
2. **Custom SMTP & Auth Rate Limits in Supabase**: Without Custom SMTP on the Supabase Free Plan, sender name (`Supabase Auth`) and address (`noreply@mail.app.supabase.io`) cannot be changed and built-in sending is hard-capped at **2 emails/hour** (with template editing restricted on newer free projects). Enable Custom SMTP (Gmail SMTP + Google App Password if without a custom domain, ~100–500/day; or Resend 3,000/mo / Brevo 300/day with a verified domain), paste the 5 templates from `database/email-templates/`, and raise **Authentication → Rate Limits** (`Emails per hour`).
3. **Credential Rotation**: Rotate any demo/test staff and customer passwords (demo/test accounts) before onboarding real customers.
4. **Edge WAF / DDoS Mitigation**: Rely on Vercel/CDN WAF controls for volumetric L7 traffic beyond Postgres-backed rate limits.
