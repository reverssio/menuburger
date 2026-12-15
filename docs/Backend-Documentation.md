# MenuBurger — Backend, API, and Supabase Database Documentation

## 1. System Architecture

MenuBurger runs on a zero-dependency Node.js ES-module backend (`server/app.js`, hosted locally by `server/index.js` and on Vercel via `api/index.js`) connected to **Supabase PostgreSQL 17** and **Supabase GoTrue Auth**. It powers both the customer ordering storefront (with isolated customer accounts, synced carts, optional Email OTP 2FA, and live order tracking) and seven role-scoped staff operations portals across two branches (**Tunasan Branch** and **Biñan Branch**).

Every operational record lives authoritatively in Supabase PostgreSQL: branches, the 18-item catalog, variants, options, branch availability and price overrides, 30 ingredients and packaging SKUs, Bill of Materials (BOM) recipes, per-branch stock, suppliers, purchase orders, staff users, customer accounts, synced carts, promos and redemptions, orders, payments, price-change logs, audit logs, encrypted sessions, MFA challenges and recovery codes, and durable rate-limit buckets.

### Zero `service_role` Architecture

The server calls Supabase strictly through native `fetch()` (`server/db/supabase.js`) using `SUPABASE_PUBLISHABLE_KEY`. `assertConfig()` refuses to start if `SUPABASE_PUBLISHABLE_KEY` begins with `sb_secret_` or decodes to a `service_role` JWT. All database work uses three narrow access paths:

1. **Public Anon Catalog and Guarded RPCs**: Anonymous storefront catalog reads (`branches` and `menu_items` isolated into `TO anon USING (is_active = true)` policies in migration `010`) and public validation/tracking RPCs (`validate_promo_public`, `get_customer_order`, `get_customer_orders_by_tokens`, `cancel_customer_order`).
2. **User-Scoped Supabase Auth JWTs**: Session tokens are encrypted at rest with **AES-256-GCM** inside `private.staff_sessions` and `private.customer_sessions`, decrypted per request, and sent as `Authorization: Bearer <access_token>` so PostgreSQL Row-Level Security enforces customer ownership and single-branch staff isolation natively under `auth.uid()`.
3. **Constant-Time Server Secret Guard (`private.verify_server_secret`)**: Server-only auth, session, 2FA, rate-limit, and audit RPCs verify `SESSION_SECRET` against `private.server_config` (`key = 'session_secret'`) using constant-time HMAC-SHA256 byte-XOR comparison (`migrations/009` and `011`).

```mermaid
flowchart LR
  Browser["Customer or Staff Browser"] --> Entry["Local Node (server/index.js) or Vercel Edge + api/index.js"]
  Entry --> App["Shared Handler (server/app.js)"]
  App --> Guards["X-Request-Id, Method/Origin/CT Guards, Rate Limiter"]
  Guards --> Static["Static Files, /checkout & /staff Gates, 206 Range Streaming"]
  Guards --> Routes["9 REST API Routers (server/routes/*)"]
  Routes --> Auth["Isolated Staff Auth & Customer Auth (+ Email OTP 2FA)"]
  Auth --> GoTrue["Supabase GoTrue Auth (/auth/v1)"]
  Auth --> PostgREST["Supabase PostgREST & SECURITY DEFINER RPCs (/rest/v1)"]
  PostgREST --> RLS["PostgreSQL 17 RLS, Branch Isolation, Triggers & Locks"]
  RLS --> DB["26 public 3NF Tables + 8 private Tables"]
```

---

## 2. Project Structure and Runtime Entry Points

MenuBurger has zero runtime npm dependencies (`package.json`: `"name": "menuburger"`, `"version": "2.0.0"`, `"type": "module"`):

```text
menuburger/
├── package.json                        ESM manifest and scripts (start, dev, backup, backup:verify)
├── vercel.json                         Vercel build (robots.txt + Edge /assets/video/ copy), headers & rewrite
├── .vercelignore                       Excludes database/, docs/, .env*, accounts.txt, and *.log
├── .env.example                        Environment variable contract
├── api/index.js                        Vercel Node.js serverless function adapter
├── server/
│   ├── app.js                          Shared HTTP dispatcher, API guards, and 9-router registry
│   ├── index.js                        Local HTTP server entry point
│   ├── config/env.js                   .env loader, APP_ORIGIN, HKDF token cipher key, assertConfig()
│   ├── db/supabase.js                  Native fetch client for PostgREST, RPC, and GoTrue (incl. Email OTP)
│   ├── middleware/
│   │   ├── securityHeaders.js          4 CSP profiles (Customer, Staff, API, SVG), HSTS, COOP/CORP/XFO
│   │   ├── rateLimit.js                Dual local + Postgres rate limits across 11 groups
│   │   ├── auth.js                     Staff opaque cookies, AES-256-GCM crypto, Same-Origin & CSRF
│   │   └── customerAuth.js             Customer session, recovery, OAuth state & bound 2FA pending cookies
│   ├── routes/
│   │   ├── customerAuth.js             Customer auth, signup conflict, 2FA, OAuth, profile, cart & orders
│   │   ├── public.js                   Bootstrap, branches, menus, promos, order placement & guest tracking
│   │   ├── auth.js                     Staff /me, /login, /logout, /change-password
│   │   ├── staffOrders.js              Order queue (Kitchen scope + PII/totals strip) & locked transitions
│   │   ├── staffMenu.js                Global menu/variants, branch items, branches & discounts
│   │   ├── staffInventory.js           Branch stock, reasoned adjustments (24h threshold) & 250-row ledger
│   │   ├── staffProcurement.js         Suppliers, RPC-backed POs & atomic PO receiving
│   │   ├── staffAdmin.js               Branches, staff lifecycle, audit logs & price logs
│   │   └── staffReports.js             Financial summaries (?branchId= / ?branch=) & formula-safe CSV
│   ├── static/serveStatic.js           12 customer pages, /checkout 302 gate, 8 staff pages & Range streaming
│   └── utils/http.js                   sendJson, 415/64KB readJsonBody, timing pad, redacted logs, CSV escape
├── shared/                             Isomorphic config, statusFlow, discounts, validation
├── database/
│   ├── migrations/                     001–014 SQL migrations
│   ├── seeds/001_seed_menuburger.sql   Idempotent seed reading app.seed_staff_password
│   ├── email-templates/                5 MenuBurger HTML templates for Supabase Auth
│   └── scripts/                        backup.mjs, restore-verify.mjs, pg_backup.sh
├── docs/                               Public frontend and backend documentation
└── client/                             12 customer pages, 8 staff pages, styles, scripts, media & video
```

---

## 3. HTTP Server, Static Delivery, Video Streaming, and Security Controls

### Shared Request Dispatcher (`server/app.js`, `api/index.js`)
- Validates required configuration on boot via `assertConfig()` (HTTPS `SUPABASE_URL` in production, non-`service_role` key, `SESSION_SECRET >= 32` characters).
- Tags every request with `X-Request-Id` (`crypto.randomUUID()`), rejects malformed URLs (`400`), restricts `/api/*` to `GET, POST, PUT, PATCH, DELETE` (`405` with `Allow`), enforces `verifySameOrigin(req)` on all non-`GET` API calls (`403`), applies global `api` rate limiting (`160` req / `60s`), and dispatches through all 9 routers.
- Logs unexpected `5xx` errors via redacted JSON (`logServerEvent`) without exposing secrets or stack traces.

### Static File, Route Gating, and Range Streaming (`server/static/serveStatic.js`)
- Allows only `GET` and `HEAD` (`405` otherwise); blocks dotfiles, `/server`, `/database`, `/accounts.txt`, `/package.json`, NUL bytes, backslashes, and `fs.realpathSync()` traversal escapes (`404`).
- **Server-Side `/checkout` Auth Gate**: Requests to `/checkout` check `getActiveCustomerSession(req)` before streaming HTML and return HTTP `302` (`Location: /login?next=/checkout`) when signed out.
- **Server-Side `/staff/*` Role Gate**: The 7 staff workspaces verify `getActiveStaffSession(req)` before streaming HTML, redirecting unauthenticated or customer-only browsers (`302`) to `/staff/login` and wrong-role staff sessions (`302`) to their own `homePath`.
- **Media Streaming and Caching**: Supports RFC byte-range (`206 Partial Content` / `416`) streaming for `/models/burger.glb` and `.mp4`/`.webm`/`.m4v` video files (`client/assets/video/menuburger-launch.mp4`, `48.0s`, `8.37 MB` / `8,773,804` bytes, served locally by `serveStatic.js` and directly from Vercel Edge CDN via `vercel.json` `public_empty/assets/video/`). Product WebP URLs append startup SHA-256 content hashes (`?v=<8hex>`) with `public, max-age=31536000, immutable` on Vercel; unversioned media uses `max-age=86400, s-maxage=86400, stale-while-revalidate=604800`; localhost dev sends `no-cache` on CSS/JS/WebP so edits show up immediately.

### Security Headers (`server/middleware/securityHeaders.js`)
Every response sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`, and HSTS on HTTPS/production:

| Surface | `Content-Security-Policy` and `Referrer-Policy` |
| :--- | :--- |
| Customer HTML | `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-KWcuoEeR1ZrjbQShI1N6CVrBvP7PlrE72/Ld3IYV2Wo='; worker-src 'self' blob:; child-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` (+ `upgrade-insecure-requests` on HTTPS); `strict-origin-when-cross-origin` (`no-referrer` on `/order-status` and auth callbacks) |
| Staff HTML | Stricter `STAFF_CSP` without `'wasm-unsafe-eval'` or `blob:` workers/connect; `Referrer-Policy: no-referrer` |
| JSON APIs | `default-src 'none'; frame-ancestors 'none'`; `Cache-Control: no-store` |
| SVG Assets | `default-src 'none'; sandbox` |

### Dual-Layer Rate Limiting and Body Hygiene (`rateLimit.js`, `http.js`)
`consumeRateLimit()` checks an in-memory sliding window and then atomically consumes hashed IP and account keys in `private.rate_limit_buckets` (`public.server_rate_limit_consume`) across **11 groups**:
`login` (`15/5m` IP, `8/15m` acct), `signup` (`6/15m` IP, `3/1h` acct), `passwordReset` (`6/15m` IP, `3/30m` acct), `passwordChange` (`10/15m` IP, `5/15m` acct), `verifyCallback` (`12/15m` IP), `mfaSend` (`6/15m` IP, `4/15m` acct), `mfaVerify` (`15/15m` IP, `8/15m` acct), `orders` (`12/5m` IP, `8/5m` acct), `promo` (`15/5m` IP, `10/5m` acct), `track` (`20/5m` IP), and `api` (`160/1m` IP). High-risk auth and order groups fail closed (`503`) if Postgres rate limiting is unreachable. `readJsonBody()` enforces `application/json` (`415`) and a `65,536`-byte cap (`413`). `escapeCsvCell()` prefixes `=`, `+`, `-`, `@`, `\t`, and `\r` cells with `'` on CSV export.

---

## 4. Dual Isolated Authentication, Duplicate-Email Handling, and Optional 2FA

### At-Rest Session Token Encryption (`env.js`, `auth.js`, `customerAuth.js`)
Supabase GoTrue access and refresh tokens stored in `private.staff_sessions`, `private.customer_sessions`, the recovery cookie, and the bound 2FA pending cookie are encrypted with **AES-256-GCM** (`enc1:<iv>.<tag>.<ciphertext>`) using an HKDF-SHA256 key derived from `TOKEN_ENCRYPTION_KEY || SESSION_SECRET`.

### Customer Accounts, One-Account-Per-Email, and Honest Anti-Enumeration Boundary
- **Isolation**: Customer accounts (`public.customers`, `private.customer_sessions`, `mb_customer_sid` / `__Host-mb_customer_sid`, `SameSite=Lax`, 14-day TTL) stay completely isolated from staff accounts (`public.staff_users`, `private.staff_sessions`, `mb_staff_sid` / `__Host-mb_staff_sid`, `SameSite=Strict`, 8-hour TTL).
- **Unique Email Enforcement (`012`)**: `uq_customers_email_lower` and `uq_staff_users_email_lower` enforce case- and whitespace-insensitive uniqueness in PostgreSQL, backed by `chk_customers_email_normalized` and `SECURITY DEFINER` normalization triggers (`private.fn_normalize_customer_row()` and `private.fn_normalize_order_customer_name()`).
- **Honest Anti-Enumeration Note**: To give customers immediate, actionable feedback when they try to register an address that already exists, `POST /api/customer/auth/signup` intentionally returns HTTP `409` (`reason: "email-exists"`) with a generic `"An account with this email already exists."` response (routing both existing customer emails and staff emails through the exact same `409` payload so staff accounts are never distinguished from customer accounts). `POST /api/customer/auth/login`, `POST /api/customer/auth/forgot-password`, and `POST /api/customer/auth/resend-verification` keep strict uniform anti-enumeration responses with `enforceMinDelay()`.
- **Optional Customer Email OTP 2FA (`012`, `server/routes/customerAuth.js`)**:
  - Disabled by default; enabled only after the signed-in customer requests a 6-digit code (`/api/customer/2fa/enable/start`), verifies it (`/api/customer/2fa/enable/confirm`), and receives 8 single-use `XXXX-XXXX` recovery codes (stored solely as peppered HMAC-SHA256 hashes in `private.customer_recovery_codes`).
  - When a 2FA-enabled customer signs in with password, `/api/customer/auth/login` does not issue `mb_customer_sid`. Instead, it creates a hashed server challenge in `private.customer_mfa_challenges`, sends a 6-digit Email OTP through GoTrue `/auth/v1/otp` (`create_user: false`), and sets an AES-256-GCM encrypted, customer- and challenge-bound `mb_mfa_pending` (`__Host-mb_mfa_pending` on HTTPS, `HttpOnly; SameSite=Strict`, 10-minute TTL) cookie.
  - `/api/customer/auth/2fa/verify` verifies the bound cookie, checks the OTP via GoTrue `/auth/v1/verify` (`type: "email"`) or consumes a hashed recovery code atomically, enforces max attempts (`5`) and resend cooldowns, and only then issues `mb_customer_sid`.
  - `/api/customer/auth/verify-callback` unconditionally blocks (`403`, `reason: "mfa-required"`) passwordless session creation for 2FA-enabled customers across `signup`, `magiclink`, `email_change`, `invite`, and unknown callback types (only password `recovery` issues the short-lived `mb_recovery_sid` cookie, never a full session).
  - Staff authentication remains unchanged (username/email + password, 15-minute lockout after 5 failures, 12-character complexity, 5-password reuse history).

---

## 5. Complete REST API Reference

### Customer Auth, 2FA, Profile, Cart, and Account Orders (`server/routes/customerAuth.js`)

| Method and Endpoint | Auth / Guard | Purpose |
| :--- | :--- | :--- |
| `GET /api/customer/auth/providers` | Public | Lists enabled auth providers (`email`, `google`, `facebook`) without exposing server config |
| `GET /api/customer/auth/me` | Optional customer cookie | Returns `{ authenticated, customer, csrfToken }` |
| `POST /api/customer/auth/signup` | Public + `signup` limit | Validates inputs, returns `409 email-exists` on duplicate customer or staff email, creates GoTrue user |
| `POST /api/customer/auth/login` | Public + `login` limit | Authenticates customer; issues session cookie or initiates step-2 Email OTP 2FA (`mb_mfa_pending`) |
| `POST /api/customer/auth/2fa/verify` | Bound `mb_mfa_pending` + `mfaVerify` limit | Verifies 6-digit Email OTP or single-use recovery code and issues customer session |
| `POST /api/customer/auth/2fa/resend` | Bound `mb_mfa_pending` + `mfaSend` limit | Resends 6-digit Email OTP subject to cooldown and resend cap |
| `POST /api/customer/auth/logout` | Customer + CSRF | Revokes current customer session and clears cookie |
| `POST /api/customer/auth/logout-all` | Customer + CSRF | Revokes all active sessions and pending MFA challenges (`customer_sessions_revoke_all`) |
| `POST /api/customer/auth/resend-verification` | Public + `passwordReset` limit | Uniform `200` verification resend using `getTrustedOrigin(req)` (`?redirect_to=`) |
| `POST /api/customer/auth/forgot-password` | Public + `passwordReset` limit | Uniform `200` password recovery using `getTrustedOrigin(req)` |
| `POST /api/customer/auth/verify-callback` | Public + `verifyCallback` limit | Exchanges verification/recovery/OAuth callbacks; blocks non-recovery bypass when 2FA is enabled (`403`) |
| `POST /api/customer/auth/reset-password` | Customer (+ CSRF) or recovery cookie + `passwordChange` limit | Updates password (12-char policy) and revokes prior sessions |
| `GET /api/customer/auth/oauth/:provider` | Public (`google` \| `facebook`) | Sets `mb_oauth_state` cookie and redirects to GoTrue OAuth authorize URL |
| `GET /api/customer/2fa/status` | Customer | Returns `{ enabled, enabledAt, recoveryCodesRemaining, hasPassword }` |
| `POST /api/customer/2fa/enable/start` | Customer + CSRF + `mfaSend` limit | Sends 6-digit setup verification code before enabling 2FA |
| `POST /api/customer/2fa/enable/confirm` | Customer + CSRF + `mfaVerify` limit | Confirms setup OTP, enables 2FA, and returns 8 one-time recovery codes |
| `POST /api/customer/2fa/disable/start` | Customer + CSRF + `mfaSend` limit | Sends 6-digit disable verification code |
| `POST /api/customer/2fa/disable/confirm` | Customer + CSRF + `mfaVerify` limit | Confirms current password or OTP/recovery code and disables 2FA |
| `GET /api/customer/profile` | Customer | Reads authenticated customer profile (`public.customers`) |
| `PATCH /api/customer/profile` | Customer + CSRF | Updates title-cased `fullName`, PH mobile, default delivery address/landmark, preferred branch/mode, `reducedMotionPref`, and `themePref` |
| `GET /api/customer/cart` | Customer (`401` signed out) | Loads account-synced cart (`public.customer_carts`) |
| `PUT /api/customer/cart` | Customer + CSRF (`401` signed out) | Sanitizes and saves customer cart snapshot |
| `GET /api/customer/orders` | Customer (`401` signed out) | Lists orders owned by `auth.uid()` (`customer_list_orders`) |
| `POST /api/customer/orders` | Customer + CSRF + `orders` limit | Places atomic order with BOM deduction (`place_customer_order`) |
| `POST /api/customer/orders/claim` | Customer + CSRF | Claims saved guest `{ orderNumber, trackingToken }` pairs into the account |
| `GET /api/customer/orders/:orderNumber` | Customer | Fetches single owned order detail (`customer_get_order`) |
| `POST /api/customer/orders/:orderNumber/cancel` | Customer + CSRF | Cancels owned order while `placed`, restocks BOM, revokes promo redemption |

### Public Storefront and Guest Tracking (`server/routes/public.js`)

| Method and Endpoint | Auth / Guard | Purpose |
| :--- | :--- | :--- |
| `GET /api/public/bootstrap` | Public (`anon`) | Active branches, categories, and live featured item with `?v=<8hex>` WebP hashes |
| `GET /api/public/branches` | Public (`anon`) | Active Tunasan and Biñan branch metadata |
| `GET /api/public/branches/:branchId/menu` | Public (`anon`) | Branch menu items, effective prices, variant prices, sold-out flags, options, and hashed cutouts |
| `POST /api/public/discounts/validate` | Public + `promo` limit | Validates promo code via `validate_promo_public` (active, date window, branch scope, `max_uses`, min spend) |
| `POST /api/public/orders` | Customer + CSRF + `orders` limit (`401` signed out) | Requires customer session; enforces Delivery=`cash` and Pick-up=`pay_at_counter` (rejecting delivery and `cashChangeFor` fields on Pick-up with `400`) |
| `POST /api/public/orders/track` | Public + `track` limit | Tracks a guest order via POST body `{ orderNumber, trackingToken }` |
| `POST /api/public/orders/lookup` | Public + `track` limit | Batch-fetches up to 20 saved guest orders via `get_customer_orders_by_tokens` |
| `GET /api/public/orders/:orderNumber` | Customer cookie or `?token=` + `track` limit | Fetches single order receipt and live timeline |
| `POST /api/public/orders/:orderNumber/cancel` | Customer (+ CSRF) or tracking token | Cancels order while `placed`, voids payment, restocks BOM, revokes promo redemption |

### Staff Operations Endpoints (`server/routes/auth.js`, `server/routes/staff*.js`)
All 7 staff portals enforce role allowlists, branch isolation, CSRF tokens, and `server_record_staff_audit` logging:
- **Orders (`staffOrders.js`)**: `GET /api/staff/orders` filters `kitchen_staff` strictly to `received`, `preparing`, `ready_for_pickup`, and `ready_for_delivery` while stripping customer contact PII, tokens, and financial totals (`subtotal_php`, `total_php`, discounts, VAT, `payments`). `POST /api/staff/orders/:id/status` validates against `ALL_ORDER_STATUSES` (`shared/statusFlow.js`), enforces system-locked `amountTenderedPhp` (`400 amount-locked` on tampered values), and restricts staff cancellation strictly to `placed` orders.
- **Menu, Branches, and Discounts (`staffMenu.js`)**: Rejects `price_override_php` on variant-priced items (`400`); checks affected rows on `DELETE /api/staff/discounts/:id` (returning `404` without audit spoofing when RLS blocks cross-branch deletion).
- **Inventory (`staffInventory.js`)**: Returns branch stock, adjustments, and up to `250` recent `inventory_transactions`; enforces `>= 4` character adjustment reasons (`>= 3` in DB) and routes large or rolling 24-hour cumulative adjustments to Branch Manager approval.
- **Procurement (`staffProcurement.js`)**: Calls `staff_create_purchase_order` (4 parameters) and `staff_update_purchase_order_status` (`p_status`) returning `{ id, poNumber, po_number, ... }`, and atomic `staff_receive_purchase_order`.
- **Admin and Reports (`staffAdmin.js`, `staffReports.js`)**: Includes `last_login_at` and `locked_until` on `branch_manager`'s own-branch roster; supports both `?branchId=` and `?branch=` on `/api/staff/reports/summary` and `/api/staff/reports/export.csv`; logs `sales_report_exported`, supplier changes, menu/branch/discount changes, and staff account unlocks cleanly via `server_record_staff_audit`.

---

## 6. Shared Domain Rules (`shared/`) and Client Storage

- **Fulfillment and Payment Coupling (`shared/config.js`, `shared/validation.js`)**: Delivery uses `cash` only (requiring `10–240` char address, optional landmark, optional `cashChangeFor >= total`). Pick-up uses `pay_at_counter` only and rejects `deliveryAddress`, `deliveryLandmark`, and `cashChangeFor` (`400 invalid-pickup-fields`).
- **Pricing and Promos (`shared/discounts.js`)**: Prices include 12% VAT. Senior/PWD discounts are removed and rejected (`400`). Only branch- and usage-checked promo codes apply, formatted uniformly via `formatPromoLine()`.
- **Order Lifecycles (`shared/statusFlow.js`)**: Pick-up (`placed → received → preparing → ready_for_pickup → completed`), Delivery (`placed → received → preparing → ready_for_delivery → out_for_delivery → completed`). Cancellation is permitted only while `status === "placed"`.
- **Browser Storage Keys**: `menuburger_branch_v2`, `menuburger_cart_v3` (price-free lines, schema v4), `menuburger_prefs_v3`, `menuburger_order_tokens_v3`, `menuburger_orders_cache_v1`, `menuburger_customer_cache_v1`, `menuburger_ui_prefs_v1` (`themePref`, `motionPref`, `defaultServiceMode`), `menuburger_greeting_seen_v1`, `sessionStorage.menuburger_greeting_shown_session_v1`, `sessionStorage.menuburger_seen`, and `BroadcastChannel("menuburger_sync_v3")`.

---

## 7. Supabase PostgreSQL 3NF Schema (Migrations `001`–`014`)

The live database contains **26 `public` tables**, **8 `private` tables**, **49 RLS policies**, **59 explicit indexes**, **20 triggers**, and **61 PL/pgSQL functions** (`45` public RPCs, `16` private helpers/triggers). Round 2 UI/UX updates required zero new schema migrations (`001`–`014` remain authoritative and unchanged).

### Schema Additions in Migrations `012`–`014`

| Migration | Key Changes |
| :--- | :--- |
| `001`–`011` | Baseline 3NF branches, staff/roles, catalog/BOM, inventory, procurement, orders/payments, discounts/redemptions, customer accounts/carts/sessions, strict Delivery/Pick-up `CHECK`, durable rate-limit buckets, constant-time `verify_server_secret`, split anon catalog RLS |
| `012_auth_hardening_mfa_and_locked_settlement.sql` | `private.normalize_person_name()` + live name backfill; `uq_customers_email_lower`, `uq_staff_users_email_lower`, `chk_customers_email_normalized`; `public.customers.theme_pref`; normalization triggers; upgraded `customer_auth_precheck` (provider, confirmation, 2FA flags); system-locked `amount_tendered_php` (`amount-locked`) in `staff_advance_order_status`; `private.customer_mfa_settings`, `private.customer_mfa_challenges`, `private.customer_recovery_codes` + 8 MFA RPCs + challenge cleanup in `customer_sessions_revoke_all` |
| `013_grant_customer_theme_pref_update.sql` | `GRANT UPDATE (theme_pref) ON public.customers TO authenticated` so authenticated customer JWTs can persist theme selections |
| `014_audit_hardening_and_fixes.sql` | Added `SECURITY DEFINER` to `private.fn_normalize_customer_row()` and `private.fn_normalize_order_customer_name()`; checked role before order lookup in `staff_advance_order_status`; restricted staff cancellation strictly to `placed` and revoked promo redemptions on staff cancel; added `max_uses` check to `validate_promo_public`; added `staff_account_unlocked` audit logging to `staff_admin_update_user`; restricted `customers_admin_select` strictly to `administrator` (removing `accountant` PII access); restricted `orders_select` and `order_items_select` for `kitchen_staff` to `received`/`preparing`/`ready_for_pickup`/`ready_for_delivery`; revoked direct PostgREST `DELETE` on 11 master, catalog, branch-menu, supplier, and purchase-order tables from `authenticated` |

### Row-Level Security and Role-Audit Verification
All 8 roles (Customer, Branch Manager, Cashier, Kitchen Staff, Inventory Staff, Procurement Officer, Accountant, Administrator) were audited live across REST APIs, direct Supabase PostgREST queries with real JWTs, and headless Chromium:
- `anon` queries can read only active public catalog records (`branches`, `menu_items`, `categories`, etc.) and receive `401`/`406`/`0` rows on protected tables.
- Customer JWTs read only their own `customers`, `customer_carts`, and `orders` rows, see `0` rows on all staff/inventory/audit tables, and get `403` on direct `DELETE`.
- Branch-scoped staff (`branch_manager`, `cashier`, `kitchen_staff`, `inventory_staff`) receive `0` cross-branch rows across all branch tables; `kitchen_staff` sees only kitchen-ready statuses (`0` unapproved `placed` orders); `accountant` sees `0` `customers` rows and cannot mutate any table (`403`/`0` rows).
- Direct PostgREST `DELETE` returns `403` (`42501 permission denied`) across all operational, ledger, branch, catalog, branch-menu, supplier, and purchase-order tables (`orders`, `order_items`, `payments`, `audit_logs`, `price_change_logs`, `branch_inventory`, `inventory_adjustments`, `inventory_transactions`, `staff_users`, `customers`, `branches`, `menu_items`, `branch_menu_items`, `ingredients`, `suppliers`, `purchase_orders`, `purchase_order_items`).

---

## 8. Resolved Backend and Security Issues (Regression Prevention Log)

1. **Draco Worker CSP (`securityHeaders.js`)**: Keep `worker-src 'self' blob:`, `child-src 'self' blob:`, and `connect-src 'self' blob: data:` on Customer HTML.
2. **GoTrue Seeded Empty Tokens (`006`)**: Keep `''` (never `NULL`) on SQL-seeded `auth.users` token columns.
3. **Seed Password Hygiene (`001_seed_menuburger.sql`)**: Staff password comes solely from `current_setting('app.seed_staff_password', true)`; omitting it skips staff, PO, and adjustment rows cleanly.
4. **Anon Catalog RLS Split (`010`) and `verify_server_secret` Table (`011`)**: Keep `TO anon` policies separate from `private.current_staff_role()`, and keep `verify_server_secret` reading `private.server_config`.
5. **Order Approval Status Sync (`staffOrders.js`)**: Always validate against `ALL_ORDER_STATUSES` from `shared/statusFlow.js` (`received`, never hardcoded `confirmed`).
6. **Customer Profile Trigger Permission (`014`)**: `private.fn_normalize_customer_row()` and `private.fn_normalize_order_customer_name()` must stay `SECURITY DEFINER` because `authenticated` has no privilege on schema `private`.
7. **2FA Callback Bypass and Bound Pending Cookie (`customerAuth.js`)**: Keep `mb_mfa_pending` AES-256-GCM bound to `{ customerId, challengeHash, accessToken, refreshToken }` and keep `verify-callback` rejecting non-recovery callbacks (`403`) whenever `twoFactorEnabled` is true.
8. **Procurement RPC Alignment (`staffProcurement.js`) and Audit RPC Callers (`auth.js`, `staffMenu.js`, `staffProcurement.js`, `staffReports.js`)**: Keep `staff_create_purchase_order` on its 4-argument signature, `staff_update_purchase_order_status` on `p_status`, and all `server_record_staff_audit` callers on `p_actor_id`, `p_entity_type`, and `p_entity_id`.
9. **Placed-Only Staff Cancellation and Discount Delete Row Check (`014`, `statusFlow.js`, `staffMenu.js`)**: Keep staff cancellation limited to `status = 'placed'` with promo redemption revocation, and keep `DELETE /api/staff/discounts/:id` checking `deleted.data.length > 0` before returning `200` or logging an audit row.

---

## 9. Deployment, Email Templates, Backup, and Operations Checklist

### Environment Variables (`.env.example`)

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `PORT` | Optional (`3000`) | Local HTTP listen port |
| `HOST` | Optional (`127.0.0.1` / `0.0.0.0`) | Bind address |
| `NODE_ENV` | Optional | Enables `Secure` / `__Host-` cookies and HSTS in `production` |
| `APP_ORIGIN` | Recommended in prod | Canonical origin (`https://menuburger-liart.vercel.app`) for Same-Origin checks and auth email links |
| `ALLOWED_ORIGINS` | Optional | Comma-separated origin fallback if `APP_ORIGIN` is unset |
| `SUPABASE_URL` | Required | Supabase project HTTPS base URL |
| `SUPABASE_PUBLISHABLE_KEY` | Required | Supabase publishable/anon key (startup blocks `service_role` / `sb_secret_`) |
| `SUPABASE_ANON_KEY` | Optional | Fallback alias when `SUPABASE_PUBLISHABLE_KEY` is unset |
| `SESSION_SECRET` | Required (`>= 32` chars) | Secret matching `private.server_config` (`key = 'session_secret'`) |
| `TOKEN_ENCRYPTION_KEY` | Optional | Dedicated HKDF seed for AES-256-GCM token encryption |
| `DATABASE_URL` | Optional | Direct Postgres URI used only by `database/scripts/pg_backup.sh` |

### Local Commands and Backups

```bash
npm start
npm run backup
npm run backup:verify
bash database/scripts/pg_backup.sh
```

Set `BACKUP_ADMIN_EMAIL` and `BACKUP_ADMIN_PASSWORD` in the shell when running `npm run backup`. Keep automated daily snapshots and weekly full dumps scheduled outside the repository (`database/backups/` is gitignored).

### Vercel Deployment (`vercel.json`, `api/index.js`, `.vercelignore`)
- `vercel.json` builds `public_empty/robots.txt` (`Disallow: /staff/`) and copies `client/assets/video/*` into `public_empty/assets/video/` so Vercel Edge CDN serves the launch video directly with native `206` byte-range streaming and `Cross-Origin-Resource-Policy: same-origin`, while `api/index.js` handles all routes and APIs.
- `.vercelignore` excludes `database/`, `docs/`, `.env*`, `accounts.txt`, and `*.log`.
- Production (`https://menuburger-liart.vercel.app`) deploys from branch `version-2`.

### Supabase Auth Email Templates and Custom SMTP (`database/email-templates/`)
Five zero-comment, table-based MenuBurger HTML templates reference `https://menuburger-liart.vercel.app/assets/apple-icon.png` and paste directly into Supabase **Authentication → Emails**:
- `confirm-signup.html` (`{{ .Email }}`, `{{ .ConfirmationURL }}`)
- `reset-password.html` (`{{ .Email }}`, `{{ .ConfirmationURL }}`)
- `change-email.html` (`{{ .Email }}`, `{{ .NewEmail }}`, `{{ .ConfirmationURL }}`)
- `magic-link.html` (`{{ .Email }}`, `{{ .Token }}` — updated for 6-digit Email OTP 2FA codes)
- `reauthentication.html` (`{{ .Email }}`, `{{ .Token }}`)

Operators must configure Custom SMTP in Supabase **Project Settings → Authentication → SMTP Settings**, raise **Authentication → Rate Limits** above the default `2` emails/hour, set **Site URL** to `https://menuburger-liart.vercel.app`, and allow `https://menuburger-liart.vercel.app/**`, `http://127.0.0.1:3000/**`, and `http://localhost:3000/**` in **Redirect URLs**.
