# MenuBurger — Backend, API, and Supabase Database Documentation

## 1. System Architecture

MenuBurger runs on a zero-dependency Node.js ES-module backend (`server/app.js`, hosted locally by `server/index.js` and on Vercel via `api/index.js`) connected to **Supabase PostgreSQL 17** and **Supabase GoTrue Auth**. It powers both the customer ordering storefront (with isolated customer accounts, synced carts, optional Email OTP 2FA, and live order tracking) and seven role-scoped staff operations portals across two branches (**Tunasan Branch** and **Biñan Branch**).

Every operational record lives authoritatively in Supabase PostgreSQL: branches, the 18-item catalog, variants, options, branch availability and price overrides, 30 ingredients and packaging SKUs, Bill of Materials (BOM) recipes, per-branch stock, suppliers (with default payment terms), purchase orders and 1:1 supplier payables (`purchase_order_payments`), staff users, customer accounts, synced carts, promos and redemptions, orders, payments, customer order feedback (ratings, per-item sentiment, and triage/public replies), immutable price-change and audit logs, encrypted backup run metadata (`backup_runs`), encrypted sessions, MFA challenges and recovery codes, and durable rate-limit buckets.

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
  Guards --> Static["Static Files, Cookie-Stamped Theme SSR, /checkout & /staff Gates, 206 Range Streaming"]
  Guards --> Routes["11 REST API Routers (server/routes/*)"]
  Routes --> Auth["Isolated Staff Auth & Customer Auth (+ Email OTP 2FA)"]
  Auth --> GoTrue["Supabase GoTrue Auth (/auth/v1)"]
  Auth --> PostgREST["Supabase PostgREST & SECURITY DEFINER RPCs (/rest/v1)"]
  PostgREST --> RLS["PostgreSQL 17 RLS, Branch Isolation, Triggers & Locks"]
  RLS --> DB["31 public 3NF Tables + 8 private Tables"]
```

---

## 2. Project Structure and Runtime Entry Points

MenuBurger has zero runtime npm dependencies (`package.json`: `"name": "menuburger"`, `"version": "2.0.0"`, `"type": "module"`):

```text
menuburger/
├── package.json                        ESM manifest and scripts (start, dev, backup, backup:incremental, backup:verify, backup:restore-test, backup:restore)
├── vercel.json                         Vercel build (robots.txt + Edge /assets/video/ copy), headers & rewrite
├── .vercelignore                       Excludes database/, docs/, tests/, .env*, accounts.txt, and *.log
├── .env.example                        Environment variable contract
├── api/index.js                        Vercel Node.js serverless function adapter
├── server/
│   ├── app.js                          Shared HTTP dispatcher, API guards, and 11-router registry
│   ├── index.js                        Local HTTP server entry point
│   ├── config/env.js                   .env loader, APP_ORIGIN, HKDF token cipher key, assertConfig()
│   ├── db/supabase.js                  Native fetch client for PostgREST, RPC, and GoTrue (incl. Email OTP)
│   ├── middleware/
│   │   ├── securityHeaders.js          4 CSP profiles (Customer, Staff, API, SVG), HSTS, COOP/CORP/XFO
│   │   ├── rateLimit.js                Dual local + Postgres rate limits across 12 groups
│   │   ├── auth.js                     Staff opaque cookies, AES-256-GCM crypto, Same-Origin & CSRF
│   │   └── customerAuth.js             Customer session, recovery, OAuth state & bound 2FA pending cookies
│   ├── routes/
│   │   ├── customerAuth.js             Customer auth, signup conflict, 2FA, OAuth, profile, cart & orders
│   │   ├── customerFeedback.js         Customer feedback eligibility, status summary & 24h submit/edit
│   │   ├── public.js                   Bootstrap, branches, menus, promos, order placement & guest tracking
│   │   ├── auth.js                     Staff /me, /login, /logout, /change-password
│   │   ├── staffOrders.js              Order queue (Kitchen scope + PII/totals strip) & locked transitions
│   │   ├── staffMenu.js                Global menu/variants, branch items, branches & discounts
│   │   ├── staffInventory.js           Branch stock, reasoned adjustments (24h threshold) & 250-row ledger
│   │   ├── staffProcurement.js         Suppliers (payment terms), RPC-backed POs, receiving, request-payment & payables settlement
│   │   ├── staffAdmin.js               Branches, staff lifecycle, audit logs, price logs & read-only backup-runs
│   │   ├── staffReports.js             Financial summaries (?branchId= / ?branch=, PO payables) & formula-safe CSV
│   │   └── staffFeedback.js            Role-scoped feedback dashboards, triage updates & single public reply
│   ├── static/serveStatic.js           12 customer pages, cookie-stamped theme SSR, /checkout & /staff gates
│   └── utils/http.js                   sendJson, 415/64KB readJsonBody, timing pad, redacted logs, CSV escape
├── shared/                             Isomorphic config, statusFlow, discounts, validation
├── database/
│   ├── migrations/                     001–017 SQL migrations
│   ├── seeds/001_seed_menuburger.sql   Idempotent seed reading app.seed_staff_password
│   ├── email-templates/                5 MenuBurger HTML templates for Supabase Auth
│   └── scripts/                        backup.mjs, backup-crypto.mjs, restore-verify.mjs, restore-test.mjs, restore-postgres.mjs, pg_backup.sh
├── docs/                               Public frontend and backend documentation
├── tests/viewport-qa.mjs               Zero-dependency CDP QA suite (20 pages × 3 themes × 15 viewports, excluded from Vercel)
└── client/                             12 customer pages, 8 staff pages, styles, scripts, media & video
```

---

## 3. HTTP Server, Static Delivery, Video Streaming, and Security Controls

### Shared Request Dispatcher (`server/app.js`, `api/index.js`)
- Validates required configuration on boot via `assertConfig()` (HTTPS `SUPABASE_URL` in production, non-`service_role` key, `SESSION_SECRET >= 32` characters).
- Tags every request with `X-Request-Id` (`crypto.randomUUID()`), rejects malformed URLs (`400`), restricts `/api/*` to `GET, POST, PUT, PATCH, DELETE` (`405` with `Allow`), enforces `verifySameOrigin(req)` on all non-`GET` API calls (`403`), applies global `api` rate limiting (`160` req / `60s`), and dispatches through all 11 routers.
- Logs unexpected `5xx` errors via redacted JSON (`logServerEvent`) without exposing secrets or stack traces.

### Static File, Route Gating, and Range Streaming (`server/static/serveStatic.js`)
- Allows only `GET` and `HEAD` (`405` otherwise); blocks dotfiles, `/server`, `/database`, `/accounts.txt`, `/package.json`, NUL bytes, backslashes, and `fs.realpathSync()` traversal escapes (`404`).
- **Server-Side `/checkout` Auth Gate**: Requests to `/checkout` check `getActiveCustomerSession(req)` before streaming HTML and return HTTP `302` (`Location: /login?next=/checkout`) when signed out.
- **Server-Side `/staff/*` Role Gate**: The 7 staff workspaces verify `getActiveStaffSession(req)` before streaming HTML, redirecting unauthenticated or customer-only browsers (`302`) to `/staff/login` and wrong-role staff sessions (`302`) to their own `homePath`.
- **Cookie-Stamped Theme SSR**: Before sending any HTML page (customer or staff), `stampHtmlUiPrefs()` reads `mb_ui_prefs` from request cookies against strict allowlists (`default` | `liquid-glass` | `dark`; `system` | `reduce` | `no-preference`), stamps `data-theme`, `data-motion-pref`, `<meta name="color-scheme">`, and `<meta name="theme-color">`, sets `Vary: Cookie`, and recomputes `Content-Length` without altering the canonical 1-line importmap or CSP hashes.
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
`consumeRateLimit()` checks an in-memory sliding window and then atomically consumes hashed IP and account keys in `private.rate_limit_buckets` (`public.server_rate_limit_consume`) across **12 groups**:
`login` (`15/5m` IP, `8/15m` acct), `signup` (`6/15m` IP, `3/1h` acct), `passwordReset` (`6/15m` IP, `3/30m` acct), `passwordChange` (`10/15m` IP, `5/15m` acct), `verifyCallback` (`12/15m` IP), `mfaSend` (`6/15m` IP, `4/15m` acct), `mfaVerify` (`12/15m` IP, `8/15m` acct), `orders` (`12/5m` IP, `8/5m` acct), `feedback` (`15/10m` IP, `10/10m` acct, fail-closed), `promo` (`15/5m` IP, `10/5m` acct), `track` (`20/5m` IP), and `api` (`160/1m` IP). High-risk auth, order, and feedback groups fail closed (`503`) if Postgres rate limiting is unreachable. `readJsonBody()` enforces `application/json` (`415`) and a `65,536`-byte cap (`413`). `escapeCsvCell()` prefixes `=`, `+`, `-`, `@`, `\t`, and `\r` cells with `'` on CSV export.

---

## 4. Dual Isolated Authentication, Duplicate-Email Handling, and Optional 2FA

### At-Rest Session Token Encryption (`env.js`, `auth.js`, `customerAuth.js`)
Supabase GoTrue access and refresh tokens stored in `private.staff_sessions`, `private.customer_sessions`, the recovery cookie, and the bound 2FA pending cookie are encrypted with **AES-256-GCM** (`enc1:<iv>.<tag>.<ciphertext>`) using an HKDF-SHA256 key derived from `TOKEN_ENCRYPTION_KEY || SESSION_SECRET`.

### Customer Accounts, One-Account-Per-Email, and Honest Anti-Enumeration Boundary
- **Isolation**: Customer accounts (`public.customers`, `private.customer_sessions`, `mb_customer_sid` / `__Host-mb_customer_sid`, `SameSite=Lax`, 14-day TTL) stay completely isolated from staff accounts (`public.staff_users`, `private.staff_sessions`, `mb_staff_sid` / `__Host-mb_staff_sid`, `SameSite=Strict`, 8-hour TTL).
- **Unique Email Enforcement (`012`)**: `uq_customers_email_lower` and `uq_staff_users_email_lower` enforce case- and whitespace-insensitive uniqueness in PostgreSQL, backed by `chk_customers_email_normalized` and `SECURITY DEFINER` normalization triggers (`private.fn_normalize_customer_row()` and `private.fn_normalize_order_customer_name()`).
- **Honest Anti-Enumeration Note**: To give customers immediate, actionable feedback when they try to register an address that already exists, `POST /api/customer/auth/signup` intentionally returns HTTP `409` (`reason: "email-exists"` for confirmed customer or staff emails — routing both through the same payload so staff addresses are never distinguished from customer addresses, plus an OAuth-only hint when a customer account has no password — and `reason: "email-exists-unverified"` with `canResendVerification: true` when an unconfirmed customer email retries signup). `POST /api/customer/auth/login`, `POST /api/customer/auth/forgot-password`, and `POST /api/customer/auth/resend-verification` keep strict uniform anti-enumeration responses with `enforceMinDelay()`.
- **Hardened OAuth Callback State Binding (`server/routes/customerAuth.js`, `server/middleware/customerAuth.js`, `client/scripts/customer/auth-page.js`)**: `GET /api/customer/auth/oauth/:provider` generates a random `oauth_state` token, stores it in the `HttpOnly` `mb_oauth_state` cookie, and appends `oauth_state=<token>` to the GoTrue `redirect_to` URL. `POST /api/customer/auth/verify-callback` checks both `body.type === "oauth"` and `user.app_metadata.provider !== "email"` (so a caller cannot bypass state validation by changing `body.type`), verifies `body.oauthState` against the `mb_oauth_state` cookie using `crypto.timingSafeEqual()`, rejects mismatches with `403`, and clears `mb_oauth_state` across every error, MFA, and success path.
- **GoTrue Mail Timeouts, Error Classification, and Redacted Logging (`server/db/supabase.js`, `server/routes/customerAuth.js`, `shared/validation.js`)**: All five email- and OTP-related GoTrue calls (`authSignUp`, `authResendVerification`, `authRecoverPassword`, `authSendEmailOtp`, `authVerifyEmailOtp`) run through `safeMailFetch()` with a 15-second timeout (`MAIL_FETCH_TIMEOUT_MS = 15000`) and `return await parseResponse(res)` inside `try/catch` so network errors or mid-body aborts normalize cleanly to `{ ok: false, status: 0, data: { error_code: "upstream_timeout" | "network_error" } }`. `sanitizeUpstreamMessage()` pre-caps raw upstream payloads at `1,024` characters before regex redaction (preventing quadratic backtracking on large HTML error bodies), masks email addresses, `Bearer`/`Basic` tokens, `=` and `:` secret pairs, and JWTs, and writes server-only structured warnings via `logServerEvent("warn", ...)`. `classifyGoTrueEmailError()` cleanly separates upstream mail delivery failures (`503 email-delivery-failed`), cooldown/rate limits (`429` with `retryAfterSec` in both headers and JSON), invalid email inputs (`400`/`422`), and duplicate emails (`409 email-exists`) while keeping uniform `200` anti-enumeration responses on forgot-password and resend-verification. `validateEmail()` enforces bounded linear-time format checks (rejecting consecutive or leading/trailing dots and local parts over 64 characters) while preserving Gmail `+tag` aliases, uppercase trimming/normalization, and `.local` staff addresses.
- **Optional Customer Email OTP 2FA (`012`, `shared/config.js`, `shared/validation.js`, `server/middleware/customerAuth.js`, `server/routes/customerAuth.js`)**:
  - Single-source OTP settings live in `shared/config.js`: `EMAIL_OTP_LENGTH = 6`, `EMAIL_OTP_MIN_LENGTH = 6`, `EMAIL_OTP_MAX_LENGTH = 10`, `EMAIL_OTP_TTL_SECONDS = 600` (`EMAIL_OTP_TTL_MINUTES = 10`), `EMAIL_OTP_RESEND_COOLDOWN_SEC = 60`, and `MFA_RECOVERY_CODE_LENGTH = 8`. Cookie builders (`buildMfaChallengeCookie`, `buildMfaPendingTokensCookie`), `generateRecoveryCodes()`, and all 2FA endpoints read from these constants and include `codeLength: EMAIL_OTP_LENGTH` in `GET /api/customer/2fa/status`, `POST /api/customer/auth/login` (`requiresTwoFactor`), `POST /api/customer/2fa/enable/start`, `POST /api/customer/2fa/disable/start`, and `POST /api/customer/auth/2fa/resend`.
  - Disabled by default; enabled only after the signed-in customer requests a 6-digit code (`/api/customer/2fa/enable/start`), verifies it (`/api/customer/2fa/enable/confirm`), and receives 8 single-use `XXXX-XXXX` recovery codes (stored solely as peppered HMAC-SHA256 hashes in `private.customer_recovery_codes`).
  - When a 2FA-enabled customer signs in with password, `/api/customer/auth/login` does not issue `mb_customer_sid`. Instead, it creates a hashed server challenge in `private.customer_mfa_challenges`, sends an Email OTP through GoTrue `/auth/v1/otp` (`create_user: false`), and sets an AES-256-GCM encrypted, customer- and challenge-bound `mb_mfa_pending` (`__Host-mb_mfa_pending` on HTTPS, `HttpOnly; SameSite=Strict`, 10-minute TTL) cookie.
  - `validateEmailOtp()` strips spaces and dashes and defensively accepts `6..10` digits (Supabase GoTrue's documented OTP length range) while checking `lengthMatchesExpected` against `EMAIL_OTP_LENGTH`. This prevents in-flight codes or future Supabase dashboard setting drift from locking customers out without weakening security: GoTrue verifies the exact token hash, `private.customer_mfa_challenges` enforces the 10-minute expiry and 5-attempt lock before GoTrue verification, and `mfaVerify` remains fail-closed. Whenever GoTrue verifies a valid code whose length differs from `EMAIL_OTP_LENGTH`, the server writes a redacted `mfa_otp_length_drift` warning via `logServerEvent("warn", ..., req)` logging only `purpose`, `expectedLength`, and `observedLength`.
  - `/api/customer/auth/verify-callback` unconditionally blocks (`403`, `reason: "mfa-required"`) passwordless session creation for 2FA-enabled customers across `signup`, `magiclink`, `email_change`, `invite`, and unknown callback types (only password `recovery` issues the short-lived `mb_recovery_sid` cookie, never a full session).
  - Staff authentication keeps username/email + password login (returning uniform `401 Invalid credentials.` for unknown, wrong-password, or deactivated accounts and `423` for locked accounts), 15-minute lockout after 5 failures, 12-character complexity, 5-password reuse history, and a server-side `mustChangePassword` gate in `requireStaff()` (`403 password-change-required` across operational routes, bypassed only on `/api/auth/logout`, `/api/auth/logout-all`, and `/api/auth/change-password` via `allowPendingPasswordChange: true`). CSRF token comparison in `verifyCsrfToken()` compares UTF-8 `Buffer` lengths before `crypto.timingSafeEqual()`.

---

## 5. Complete REST API Reference

### Customer Auth, 2FA, Profile, Cart, and Account Orders (`server/routes/customerAuth.js`)

| Method and Endpoint | Auth / Guard | Purpose |
| :--- | :--- | :--- |
| `GET /api/customer/auth/providers` | Public | Lists enabled auth providers (`email`, `google`, `facebook`) without exposing server config |
| `GET /api/customer/auth/me` | Optional customer cookie | Returns `{ authenticated, customer, csrfToken }` (including `themePref` and `uiPrefsUpdatedAt`) |
| `POST /api/customer/auth/signup` | Public + `signup` limit | Validates inputs, returns `409 email-exists` (or `email-exists-unverified` with `canResendVerification: true`), creates GoTrue user |
| `POST /api/customer/auth/login` | Public + `login` limit | Authenticates customer; issues session cookie or initiates step-2 Email OTP 2FA (`mb_mfa_pending`) |
| `POST /api/customer/auth/2fa/verify` | Bound `mb_mfa_pending` + `mfaVerify` limit | Verifies 6-digit Email OTP or single-use recovery code and issues customer session |
| `POST /api/customer/auth/2fa/resend` | Bound `mb_mfa_pending` + `mfaSend` limit | Resends 6-digit Email OTP subject to cooldown and resend cap |
| `POST /api/customer/auth/logout` | Customer + CSRF | Revokes current customer session and clears cookie |
| `POST /api/customer/auth/logout-all` | Customer + CSRF | Revokes all active sessions and pending MFA challenges (`customer_sessions_revoke_all`) |
| `POST /api/customer/auth/resend-verification` | Public + `passwordReset` limit | Uniform `200` verification resend using `getTrustedOrigin(req)` (`?redirect_to=`) |
| `POST /api/customer/auth/forgot-password` | Public + `passwordReset` limit | Uniform `200` password recovery using `getTrustedOrigin(req)` |
| `POST /api/customer/auth/verify-callback` | Public + `verifyCallback` limit | Exchanges verification/recovery/OAuth callbacks; enforces bound `oauth_state` (`timingSafeEqual`) + `app_metadata.provider` check (`403`) and blocks non-recovery bypass when 2FA is enabled (`403`) |
| `POST /api/customer/auth/reset-password` | Customer (+ CSRF) or recovery cookie + `passwordChange` limit | Updates password (12-char policy) and revokes prior sessions |
| `GET /api/customer/auth/oauth/:provider` | Public (`google` \| `facebook`) | Sets `mb_oauth_state` cookie and redirects to GoTrue OAuth authorize URL |
| `GET /api/customer/2fa/status` | Customer | Returns `{ enabled, enabledAt, recoveryCodesRemaining, hasPassword, codeLength }` |
| `POST /api/customer/2fa/enable/start` | Customer + CSRF + `mfaSend` limit | Sends 6-digit setup verification code before enabling 2FA |
| `POST /api/customer/2fa/enable/confirm` | Customer + CSRF + `mfaVerify` limit | Confirms setup OTP, enables 2FA, and returns 8 one-time recovery codes |
| `POST /api/customer/2fa/disable/start` | Customer + CSRF + `mfaSend` limit | Sends 6-digit disable verification code |
| `POST /api/customer/2fa/disable/confirm` | Customer + CSRF + `mfaVerify` limit | Requires `currentPassword` **and** (Email OTP or recovery code) for password accounts (OTP/recovery code for OAuth-only accounts), then disables 2FA |
| `GET /api/customer/profile` | Customer | Reads authenticated customer profile (`public.customers`) |
| `PATCH /api/customer/profile` | Customer + CSRF | Updates title-cased `fullName`, PH mobile, default delivery address/landmark, preferred branch/mode, `reducedMotionPref`, `themePref`, and `uiPrefsUpdatedAt`, and sets `Set-Cookie: mb_ui_prefs` |
| `GET /api/customer/feedback/status` | Customer (`401` signed out) | Lists per-order feedback status, unrated completed orders, and latest public branch replies (`customer_list_feedback_status`) |
| `GET /api/customer/orders/:orderNumber/feedback` | Customer (`401` signed out) | Returns order items, rating eligibility, existing feedback, and public branch reply (`customer_get_order_feedback`) |
| `POST` / `PATCH /api/customer/orders/:orderNumber/feedback` | Customer + CSRF + `feedback` limit | Submits (`201`) or edits within 24h (`200`) rating, aspect scores, item sentiment, and markup-stripped note (`<= 500` chars) via `customer_submit_or_edit_feedback` |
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
| `GET /api/public/orders/:orderNumber` | Guest `?token=` + `track` limit | Fetches single guest order receipt and live timeline via tracking token (authenticated accounts use `GET /api/customer/orders/:orderNumber`) |
| `POST /api/public/orders/:orderNumber/cancel` | Guest tracking token | Cancels guest order while `placed`, voids payment, restocks BOM, and revokes promo redemption + decrements `used_count` (`016`) |

### Staff Operations Endpoints (`server/routes/auth.js`, `server/routes/staff*.js`)
All 7 staff portals enforce role allowlists, branch isolation, CSRF tokens, and `server_record_staff_audit` logging:
- **Orders (`staffOrders.js`)**: `GET /api/staff/orders` filters `kitchen_staff` strictly to `received`, `preparing`, `ready_for_pickup`, and `ready_for_delivery` while stripping customer contact PII, tokens, and financial totals (`subtotal_php`, `total_php`, discounts, VAT, `payments`). `POST /api/staff/orders/:id/status` validates against `ALL_ORDER_STATUSES` (`shared/statusFlow.js`), enforces system-locked `amountTenderedPhp` (`400 amount-locked` on tampered values), and restricts staff cancellation strictly to `placed` orders.
- **Menu, Branches, and Discounts (`staffMenu.js`)**: Rejects `price_override_php` on variant-priced items (`400`); caps percent promos at `80%` across all roles (including Administrator); records `branch_id` on `discount_updated` audit entries; checks affected rows on `DELETE /api/staff/discounts/:id` (returning `404` without audit spoofing when RLS blocks cross-branch deletion).
- **Inventory (`staffInventory.js`)**: Returns branch stock, adjustments, and up to `250` recent `inventory_transactions`; enforces `>= 4` character adjustment reasons (`>= 3` in DB) and routes large or rolling 24-hour cumulative adjustments to Branch Manager approval.
- **Procurement and Supplier Payables (`staffProcurement.js`)**: Supports `default_payment_terms` (`cod`, `net_7`, `net_15`, `net_30`) on suppliers; `GET /api/staff/purchase-orders` accepts `?branchId=` / `?branch=` for chain-wide roles, caps at `limit=200`, and attaches the 1:1 `payment` record (`purchase_order_payments`); `POST /api/staff/purchase-orders` calls the 6-argument `staff_create_purchase_order` (`p_approve_immediately`, `p_payment_terms`); `PATCH /api/staff/purchase-orders/:id/status` calls `staff_update_purchase_order_status` (`p_status`); `POST /api/staff/purchase-orders/:id/receive` calls atomic `staff_receive_purchase_order` (updating stock, copying `ingredients.reorder_level`, and creating the supplier payable); `POST /api/staff/purchase-orders/:id/request-payment` (`administrator`, `procurement_officer`, `branch_manager`) invokes `staff_request_po_payment`; `POST /api/staff/purchase-orders/:id/pay` (`administrator`, `accountant`) invokes `staff_settle_po_payment` (`cash` | `bank_transfer` | `check`).
- **Admin and Reports (`staffAdmin.js`, `staffReports.js`)**: Includes `last_login_at` and `locked_until` on `branch_manager`'s own-branch roster; adds read-only `GET /api/staff/admin/backup-runs` (`administrator`, `accountant`) returning up to `30` recent `backup_runs` entries plus schedule/retention/RPO/RTO policy metadata; supports `?branchId=` and `?branch=` on `/api/staff/reports/summary` (latest `500` orders, `200` POs; `netSalesPhp` sums all non-cancelled active + completed orders including delivery fees, while `completedRevenuePhp` counts completed orders only; adds `procurement.unpaidPayablesPhp`, `requestedPayablesPhp`, `paidPoSpendPhp`, and `overduePayablesCount`) and `/api/staff/reports/export.csv` (latest `1,000` orders); logs `sales_report_exported`, supplier changes, menu/branch/discount changes, and staff account unlocks cleanly via `server_record_staff_audit`.
- **Customer Feedback Operations (`staffFeedback.js`)**: `GET /api/staff/feedback` returns role-scoped payloads via `staff_get_feedback_dashboard` (`403` for `inventory_staff` and `procurement_officer`; anonymous item sentiment only for `kitchen_staff`; `awaitingFeedbackCount` only for `cashier`; aggregate ratings and branch totals only for `accountant`; full own-branch feed for `branch_manager` with `403` on cross-branch requests; chain-wide feed plus Tunasan vs. Biñan comparison for `administrator`). `PATCH /api/staff/feedback/:id/triage` advances `triage_status` across the 3 allowed states (`new` | `acknowledged` | `resolved`) and logs `feedback_status_updated`. `POST /api/staff/feedback/:id/reply` posts the single public branch reply (`201`, `409 already-replied` on duplicates) and logs `feedback_replied`. Both write endpoints allow only `branch_manager` (own branch) and `administrator`.

---

## 6. Shared Domain Rules (`shared/`) and Client Storage

- **Fulfillment and Payment Coupling (`shared/config.js`, `shared/validation.js`)**: Delivery uses `cash` only (requiring `10–240` char address, optional landmark, optional `cashChangeFor >= total`). Pick-up uses `pay_at_counter` only and rejects `deliveryAddress`, `deliveryLandmark`, and `cashChangeFor` (`400 invalid-pickup-fields`).
- **Pricing and Promos (`shared/discounts.js`)**: Prices include 12% VAT. Senior/PWD discounts are removed and rejected (`400`). Only branch- and usage-checked promo codes apply, formatted uniformly via `formatPromoLine()`.
- **Order Lifecycles (`shared/statusFlow.js`)**: Pick-up (`placed → received → preparing → ready_for_pickup → completed`), Delivery (`placed → received → preparing → ready_for_delivery → out_for_delivery → completed`). Cancellation is permitted only while `status === "placed"`.
- **Feedback Validation (`shared/validation.js`)**: Enforces `MAX_FEEDBACK_TEXT_LENGTH = 500`, strips HTML tags and control characters via `stripFeedbackMarkup()`, and validates customer submissions (`validateCustomerFeedback`), staff triage transitions (`FEEDBACK_TRIAGE_STATUSES`, `validateStaffFeedbackTriage`), and staff public replies (`validateStaffFeedbackReply`).
- **Browser Storage Keys and Prefs Cookie**: `menuburger_branch_v2`, `menuburger_cart_v3` (price-free lines, schema v4), `menuburger_prefs_v3`, `menuburger_order_tokens_v3`, `menuburger_orders_cache_v1`, `menuburger_customer_cache_v1`, `menuburger_ui_prefs_v1` (`themePref`, `motionPref`, `defaultServiceMode`, `themeUpdatedAt`, `motionUpdatedAt`, `modeUpdatedAt`), cookie `mb_ui_prefs`, `menuburger_fb_snooze_v1`, `menuburger_fb_seen_replies_v1`, `menuburger_greeting_seen_v1`, `sessionStorage.menuburger_greeting_shown_session_v1`, `sessionStorage.menuburger_seen`, and `BroadcastChannel("menuburger_sync_v3")`.

---

## 7. Supabase PostgreSQL 3NF Schema (Migrations `001`–`017`)

The live database contains **31 `public` tables**, **8 `private` tables**, **54 RLS policies**, **133 total indexes** (**94 non-PK indexes**), **25 triggers**, and **75 PL/pgSQL functions** (`55` in `public` — `54` active callable RPCs plus the revoked 4-arg `staff_create_purchase_order` overload — and `20` in `private`). Order numbers allocate from standalone sequence `public.order_number_seq` (`MB-10000+`), and purchase orders allocate from `public.po_number_seq`.

### Schema Additions in Migrations `012`–`017`

| Migration | Key Changes |
| :--- | :--- |
| `001`–`011` | Baseline 3NF branches, staff/roles, catalog/BOM, inventory, procurement, orders/payments, discounts/redemptions, customer accounts/carts/sessions, strict Delivery/Pick-up `CHECK`, durable rate-limit buckets, constant-time `verify_server_secret`, split anon catalog RLS |
| `012_auth_hardening_mfa_and_locked_settlement.sql` | `private.normalize_person_name()` + live name backfill; `uq_customers_email_lower`, `uq_staff_users_email_lower`, `chk_customers_email_normalized`; `public.customers.theme_pref`; normalization triggers; upgraded `customer_auth_precheck` (provider, confirmation, 2FA flags); system-locked `amount_tendered_php` (`amount-locked`) in `staff_advance_order_status`; `private.customer_mfa_settings`, `private.customer_mfa_challenges`, `private.customer_recovery_codes` + 8 MFA RPCs + challenge cleanup in `customer_sessions_revoke_all` |
| `013_grant_customer_theme_pref_update.sql` | `GRANT UPDATE (theme_pref) ON public.customers TO authenticated` so authenticated customer JWTs can persist theme selections |
| `014_audit_hardening_and_fixes.sql` | Added `SECURITY DEFINER` to `private.fn_normalize_customer_row()` and `private.fn_normalize_order_customer_name()`; checked role before order lookup in `staff_advance_order_status`; restricted staff cancellation strictly to `placed` and revoked promo redemptions on staff cancel; added `max_uses` check to `validate_promo_public`; added `staff_account_unlocked` audit logging to `staff_admin_update_user`; restricted `customers_admin_select` strictly to `administrator` (removing `accountant` PII access); restricted `orders_select` and `order_items_select` for `kitchen_staff` to `received`/`preparing`/`ready_for_pickup`/`ready_for_delivery`; revoked direct PostgREST `DELETE` on 11 master, catalog, branch-menu, supplier, and purchase-order tables from `authenticated` |
| `015_customer_feedback_and_prefs_sync.sql` | Added `public.customers.ui_prefs_updated_at` (`GRANT UPDATE`) and returned `themePref` + `uiPrefsUpdatedAt` from `customer_session_get`; created 3NF tables `public.order_feedback`, `public.order_feedback_items` (with `is_active` soft-unset flag for zero-delete immutability), and `public.order_feedback_responses` (with partial unique index `uq_order_feedback_one_public_reply` enforcing one public reply per feedback); added FK/query indexes, guard triggers (`private.fn_guard_order_feedback`, `private.fn_guard_order_feedback_item`), `SELECT`-only RLS policies across all 3 tables with `REVOKE INSERT, UPDATE, DELETE` from `anon` and `authenticated`, and 6 `SECURITY DEFINER` RPCs (`customer_submit_or_edit_feedback`, `customer_get_order_feedback`, `customer_list_feedback_status`, `staff_get_feedback_dashboard`, `staff_update_feedback_triage`, `staff_reply_to_feedback`) |
| `016_purchasing_payables_backup_and_hardening.sql` | Added `suppliers.default_payment_terms` and `purchase_orders.payment_terms` (`cod`/`net_7`/`net_15`/`net_30`); created 1:1 `public.purchase_order_payments` (RLS `SELECT`-only, zero direct writes, backfilled existing received POs) and `public.backup_runs` (RLS `SELECT` for `administrator`/`accountant` only); added 6-arg `staff_create_purchase_order`, updated `staff_receive_purchase_order` (copying `ingredients.reorder_level` and auto-creating payables; `cod` auto-starts as `payment_requested`), and added `staff_request_po_payment`, `staff_settle_po_payment`, and `staff_record_backup_run`; locked `purchase_orders_write` / `purchase_order_items_write` (`USING (false) WITH CHECK (false)`) and revoked direct `INSERT, UPDATE` on `purchase_orders`/`purchase_order_items`; added `BEFORE UPDATE OR DELETE` immutability triggers (`trg_audit_logs_immutable`, `trg_price_change_logs_immutable` raising `IMMUTABLE_LOG_TABLE`); fixed `order_feedback_items_select` for full admin backup visibility; restricted `order_status_history_select` for `kitchen_staff` to 4 kitchen statuses; fixed `staff_sessions_revoke_all` `v_staff_found` audit check; added `discount_redemptions` revoke + `used_count` decrement to `cancel_customer_order` |
| `017_audit_polish_and_overload_revoke.sql` | Revoked `EXECUTE` on the stale 4-argument `public.staff_create_purchase_order(text, text, text, jsonb)` overload from `public, anon, authenticated`; added `idx_backup_runs_recorded_by`; fixed `staff_request_po_payment` `invoiceNumber` return/audit fallback (`v_final_inv`); added `FOR UPDATE` row lock and `greatest(0, ...)` non-negative row clamping to `staff_record_backup_run` |

### Row-Level Security and Role-Audit Verification
All 8 roles (Customer, Branch Manager, Cashier, Kitchen Staff, Inventory Staff, Procurement Officer, Accountant, Administrator) and `anon` were audited live across REST APIs, direct Supabase PostgREST queries with real JWTs, and headless Chromium:
- `anon` queries can read only active public catalog records (`branches`, `menu_items`, `categories`, etc.) and receive `401`/`406`/`0` rows on protected tables including all 3 feedback tables.
- Customer JWTs read only their own `customers`, `customer_carts`, `orders`, `order_feedback`, `order_feedback_items`, and public-reply-only `order_feedback_responses` rows (zero internal `status_change` entries), see `0` rows on all staff/inventory/audit tables, and get `403` on direct `INSERT`/`UPDATE`/`DELETE` against feedback tables.
- Branch-scoped staff (`branch_manager`, `cashier`, `kitchen_staff`, `inventory_staff`) receive `0` cross-branch rows across all branch tables; `kitchen_staff` sees only kitchen-ready order statuses and `0` direct `order_feedback` rows (receiving anonymous item sentiment solely through `staff_get_feedback_dashboard`); `cashier`, `accountant`, `inventory_staff`, and `procurement_officer` see `0` direct `order_feedback` rows (`accountant` sees `0` `customers` rows and cannot mutate any table).
- Direct PostgREST `DELETE` returns `403` (`42501 permission denied`) across all operational, feedback, ledger, branch, catalog, branch-menu, supplier, and purchase-order tables (`orders`, `order_items`, `payments`, `order_feedback`, `order_feedback_items`, `order_feedback_responses`, `audit_logs`, `price_change_logs`, `branch_inventory`, `inventory_adjustments`, `inventory_transactions`, `staff_users`, `customers`, `branches`, `menu_items`, `branch_menu_items`, `ingredients`, `suppliers`, `purchase_orders`, `purchase_order_items`).

---

## 8. Resolved Backend and Security Issues (Regression Prevention Log)

1. **Draco Worker CSP (`securityHeaders.js`)**: Keep `worker-src 'self' blob:`, `child-src 'self' blob:`, and `connect-src 'self' blob: data:` on Customer HTML.
2. **GoTrue Seeded Empty Tokens (`006`)**: Keep `''` (never `NULL`) on SQL-seeded `auth.users` token columns.
3. **Seed Password Hygiene (`001_seed_menuburger.sql`)**: Staff password comes solely from `current_setting('app.seed_staff_password', true)`; omitting it skips staff, PO, and adjustment rows cleanly.
4. **Anon Catalog RLS Split (`010`) and `verify_server_secret` Table (`011`)**: Keep `TO anon` policies separate from `private.current_staff_role()`, and keep `verify_server_secret` reading `private.server_config`.
5. **Order Approval Status Sync (`staffOrders.js`)**: Always validate against `ALL_ORDER_STATUSES` from `shared/statusFlow.js` (`received`, never hardcoded `confirmed`).
6. **Customer Profile Trigger Permission (`014`)**: `private.fn_normalize_customer_row()` and `private.fn_normalize_order_customer_name()` must stay `SECURITY DEFINER` because `authenticated` has no privilege on schema `private`.
7. **2FA Callback Bypass and Bound Pending Cookie (`customerAuth.js`)**: Keep `mb_mfa_pending` AES-256-GCM bound to `{ customerId, challengeHash, accessToken, refreshToken }` and keep `verify-callback` rejecting non-recovery callbacks (`403`) whenever `twoFactorEnabled` is true.
8. **Procurement RPC Alignment (`staffProcurement.js`, `016`, `017`) and Audit RPC Callers (`auth.js`, `staffMenu.js`, `staffProcurement.js`, `staffReports.js`, `staffFeedback.js`)**: Keep `staff_create_purchase_order` on its 6-argument signature (`p_approve_immediately`, `p_payment_terms`) with the stale 4-argument overload revoked from `public, anon, authenticated`, keep `staff_update_purchase_order_status` on `p_status`, keep `staff_request_po_payment` and `staff_settle_po_payment` handling payable transitions exclusively through RPCs, and keep all `server_record_staff_audit` callers on `p_actor_id`, `p_entity_type`, and `p_entity_id`.
9. **Placed-Only Staff Cancellation and Discount Delete Row Check (`014`, `statusFlow.js`, `staffMenu.js`)**: Keep staff cancellation limited to `status = 'placed'` with promo redemption revocation, and keep `DELETE /api/staff/discounts/:id` checking `deleted.data.length > 0` before returning `200` or logging an audit row.
10. **Feedback Immutability, Single Public Reply, and PII Isolation (`015`, `customerFeedback.js`, `staffFeedback.js`)**: Keep `REVOKE INSERT, UPDATE, DELETE` on `order_feedback`, `order_feedback_items`, and `order_feedback_responses` (mutations run strictly through the 6 `SECURITY DEFINER` RPCs using `is_active` soft-unset instead of `DELETE`), keep `uq_order_feedback_one_public_reply` enforcing one public reply (`409 already-replied`), and keep `kitchen_staff`, `cashier`, and `accountant` locked to their anonymous/aggregate payloads.
11. **Theme Persistence Cookie SSR and Timestamp Sync (`015`, `serveStatic.js`, `customerAuth.js`)**: Keep `customer_session_get` returning `themePref` + `uiPrefsUpdatedAt`, keep `PATCH /api/customer/profile` writing `ui_prefs_updated_at` and `Set-Cookie: mb_ui_prefs`, and keep `serveStatic.js` allowlist-stamping HTML with `Vary: Cookie`.
12. **Live Production Overwrite from `main` (`vercel.json`, Vercel Project Settings)**: On `2026-12-15`, collaborator commits merged and pushed to `main` triggered automatic Vercel `production` Git deployments of the older `2026-12-09` V1 codebase (because Vercel's Production Branch was still `main`), temporarily replacing `https://menuburger-liart.vercel.app` and returning `404` on `/settings`, `/styles/themes.css`, and `/styles/feedback.css`. Keep both the Vercel Project Settings `commandForIgnoringBuildStep` (`[ "$VERCEL_GIT_COMMIT_REF" != "version-2" ]`) and the matching `vercel.json` `git.deploymentEnabled.main = false` and `ignoreCommand` rules intact so commits on `main` cancel before building and never replace production.
13. **Gmail Custom SMTP Auth Rejection and GoTrue Error Classification (`supabase.js`, `customerAuth.js`)**: On `2026-12-15`–`2026-12-16`, live Signup (`/auth/v1/signup`), Forgot Password (`/auth/v1/recover`), and Email 2FA (`/auth/v1/otp`) all failed with HTTP `500` (`535 5.7.8 Username and Password not accepted / BadCredentials`) because Supabase Custom SMTP had `Username` set to `MenuBurger` instead of `menuburger2026@gmail.com`. Keep Supabase SMTP `Username` set to the full Gmail address paired with a 16-character Google App Password (under 2-Step Verification), keep `safeMailFetch()` (`15s` timeout with `await parseResponse(res)`), keep `sanitizeUpstreamMessage()` pre-capped at `1,024` chars before redaction, and keep `classifyGoTrueEmailError()` gating `isEmailInvalid` to `400`/`422` so `5xx` SMTP errors always surface as `503 email-delivery-failed` on signup/2FA and log redacted server warnings on anti-enumeration endpoints.
14. **Email OTP 8-Digit vs. 6-Digit Length Mismatch & Expiry Alignment (`shared/config.js`, `shared/validation.js`, `server/middleware/customerAuth.js`, `server/routes/customerAuth.js`)**: Newer hosted Supabase Auth projects default **Email OTP Length** (`mailer_otp_length`, range `6`–`10`) to `8` digits and **Email OTP Expiration** (`mailer_otp_exp`) to `3600` seconds (shared across OTP codes, magic links, signup confirmations, password resets, and email-change links). Because MenuBurger uses only `SUPABASE_PUBLISHABLE_KEY`, the server cannot change project Auth settings programmatically; when GoTrue emitted an 8-digit token (`7 5 6 0 2 3 7 0`), hardcoded `maxLength = 6` inputs truncated it and caused `403 otp_expired`. Consolidate all OTP length, TTL, and cooldown constants in `shared/config.js`, keep `attachEmailOtpInput()` at `maxLength = 24` with paste sanitization, keep `validateEmailOtp()` defensively accepting `6..10` digits after stripping spaces/dashes, keep the redacted `mfa_otp_length_drift` server warning log, and set **Authentication → Sign In / Providers → Email → Email OTP Length** to `6` in Supabase Dashboard.
15. **Immutable Audit & Price Logs, Locked Direct PO Writes, `mustChangePassword` Gate, and Bound OAuth State (`016`, `017`, `middleware/auth.js`, `routes/customerAuth.js`)**: Keep `trg_audit_logs_immutable` and `trg_price_change_logs_immutable` raising `IMMUTABLE_LOG_TABLE` on any `UPDATE` or `DELETE`; keep direct `INSERT`/`UPDATE` revoked on `purchase_orders`, `purchase_order_items`, `purchase_order_payments`, and `backup_runs`; keep `requireStaff()` rejecting `mustChangePassword` sessions (`403 password-change-required`) on all operational endpoints; keep `/api/customer/auth/verify-callback` checking both `body.type` and `user.app_metadata.provider` against `mb_oauth_state` via `timingSafeEqual()` and clearing the state cookie on every exit path.
16. **Encrypted Off-Supabase Backup Vault, Pagination Guard, and Scratch Restore Parity (`database/scripts/*.mjs`, `pg_backup.sh`)**: Never store plaintext `.json` backups or master keys inside the repo or `/storage/emulated/0/`. Keep `backup.mjs` refusing `sb_secret_`/`service_role` keys, stopping pagination when `rows.length >= expectedTotal` (preventing PostgREST `416` on exact 1,000-row multiples), writing `0600` envelopes and `latest-manifest.json` into the POSIX vault, and keeping `ingredients` before `menu_item_options` in `PUBLIC_TABLES`. Keep `restore-postgres.mjs` and `restore-test.mjs` dynamically dropping and re-adding `NOT VALID` check constraints (`pg_constraint`) during bulk replay (covering 6 pre-008 historical order rows) and resyncing `po_number_seq` and `order_number_seq` after restore.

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

### Local Commands and Encrypted Backup & Recovery

```bash
npm start
npm run backup
npm run backup:incremental
npm run backup:verify
npm run backup:restore-test
npm run backup:restore -- --confirm-target=<host> --i-understand-overwrite
bash database/scripts/pg_backup.sh
```

- **Off-Supabase Encrypted Vault**: `npm run backup` (weekly full) and `npm run backup:incremental` (daily incremental) sign in as an Administrator using `BACKUP_ADMIN_EMAIL` and `BACKUP_ADMIN_PASSWORD` (refusing `sb_secret_` / `service_role` keys), paginate all 31 `public` tables with exact `Content-Range` checks, compress and encrypt with **AES-256-GCM** plus an **HKDF-HMAC-SHA256** manifest signature using a separate offline `0600` key (`~/.config/menuburger-backup/backup.key` or `BACKUP_ENCRYPTION_KEY`), store `0600` `.mbk.enc` bundles in `~/.local/share/menuburger-backups/` (`0700`), enforce retention (**14 daily incrementals** and **8 weekly full snapshots**), sign out immediately, and record metadata (zero secrets or vault paths) to `public.backup_runs` and `public.audit_logs`. `database/backups/` stays empty and gitignored.
- **Verified Scratch PostgreSQL Restore Drill**: `npm run backup:verify` decrypts and validates HMAC, AEAD, per-table SHA-256 checksums, and foreign-key integrity offline. `npm run backup:restore-test` boots a disposable local PostgreSQL 18.7 cluster, replays migrations `001`–`017`, restores all 31 tables, verifies exact row counts (`2,710` rows) and financial sums (Orders `₱9,983`, POs `₱5,417.20`, Payables `₱5,190`), proves `IMMUTABLE_LOG_TABLE` and ciphertext/manifest tamper rejection, simulates a catastrophic wipe (`DROP SCHEMA public, private CASCADE`), re-migrates and restores a second time to 100% parity (completing in `14.5s`), and stamps `restore_verified = true` when run with `--record`.
- **Realistic Targets and Honest Tier Limits**: On Supabase Free tier (no automated Point-in-Time Recovery / PITR), **RPO** is up to **24 hours** (daily incremental + weekly full); **RTO** is **under 30 minutes** via operator CLI restore (`restore-postgres.mjs` or encrypted `pg_backup.sh` when `DATABASE_URL` is configured). Upgrading to Supabase Pro with PITR lowers RPO to minutes.

### Vercel Deployment (`vercel.json`, `api/index.js`, `.vercelignore`)
- `vercel.json` builds `public_empty/robots.txt` (`Disallow: /staff/`) and copies `client/assets/video/*` into `public_empty/assets/video/` so Vercel Edge CDN serves the launch video directly with native `206` byte-range streaming and `Cross-Origin-Resource-Policy: same-origin`, while `api/index.js` handles all routes and APIs.
- `.vercelignore` excludes `database/`, `docs/`, `tests/`, `.env*`, `accounts.txt`, and `*.log`.
- Production (`https://menuburger-liart.vercel.app`) deploys strictly from branch `version-2` and is protected by two safeguards so commits on `main` or collaborator patch branches can never overwrite the live site:
  1. **Vercel Project Settings (`commandForIgnoringBuildStep`)**: Set to `[ "$VERCEL_GIT_COMMIT_REF" != "version-2" ]`. Any build triggered by `main` or another non-`version-2` branch exits with code `0`, canceling the deployment before `buildCommand` runs without affecting production or failing commits on `main`. Builds from `version-2` exit with code `1` and proceed normally.
  2. **Repository-Level `vercel.json` (on `version-2`)**: Sets `"git": { "deploymentEnabled": { "main": false } }` and `"ignoreCommand": "[ \"$VERCEL_GIT_COMMIT_REF\" != \"version-2\" ]"` while keeping `buildCommand`, `outputDirectory`, `headers`, `functions`, and `rewrites` unchanged, so the branch filter survives even if project settings are reset.
  3. **Vercel Production Branch Setting**: Setting **Project Settings → Environments → Production → Branch Tracking → Production Branch** to `version-2` in the Vercel Dashboard lets pushes to `version-2` auto-deploy straight to `production` instead of `preview`.

### Git Branching and Sync Procedure
- **`main` vs. `version-2`**: Keep `main` as the GitHub default branch so collaborator commits on `main` continue counting under the repository's Contributors section. Never push production work to `main`, never merge `version-2` into `main`, never change the default branch, and never run `git push --force`, `--force-with-lease`, `git reset --hard`, or `git clean -fd`.
- **Safe Sync Steps**: Before syncing or releasing, create a full backup copy of the project outside the repository folder, run `git status`, `git branch -a`, `git remote -v`, and `git fetch --all --prune`, and compare `version-2...origin/version-2` and `main...origin/main` in both directions. Stop and review if histories diverge. Fast-forward local `main` only via `git fetch origin main:main`, verify `git diff --stat` contains no secrets, `.env*`, `accounts.txt`, backups, logs, or code comments, push strictly to `origin version-2`, and re-fetch to confirm `0/0` ahead/behind with a clean working tree.
- **Post-Deploy Live Verification**: After every production deployment, verify `https://menuburger-liart.vercel.app` directly (not only the build log): `/`, `/robots.txt`, all customer routes (`/branches`, `/order`, `/cart`, `/checkout` `302`, `/order-status`, `/orders`, `/account`, `/login`, `/signup`, `/settings`, `/404`), `/staff/login` and `/staff/admin` (`302`), launch video `206` byte-range streaming, self-hosted assets (`.glb`, `.wasm`, `.woff2`, `.webp`, `themes.css`, `feedback.css`), cookie-stamped theme SSR (`Vary: Cookie`), production APIs including signed-out `401` feedback, PO payables, and backup-runs gates, invalid OAuth state `403`, authenticated read-only Admin backup-runs and Accountant PO payables checks, all 6 production environment variables, `0` Vercel runtime errors, and applied Supabase migrations `001`–`017`.

### Supabase Auth Email Templates and Custom SMTP (`database/email-templates/`)
Five zero-comment, table-based MenuBurger HTML templates reference `https://menuburger-liart.vercel.app/assets/apple-icon.png` and paste directly into Supabase **Authentication → Emails**:
- `confirm-signup.html` (`{{ .Email }}`, `{{ .ConfirmationURL }}`)
- `reset-password.html` (`{{ .Email }}`, `{{ .ConfirmationURL }}`)
- `change-email.html` (`{{ .Email }}`, `{{ .NewEmail }}`, `{{ .ConfirmationURL }}`)
- `magic-link.html` (`{{ .Email }}`, `{{ .Token }}` — updated for 6-digit Email OTP 2FA codes)
- `reauthentication.html` (`{{ .Email }}`, `{{ .Token }}`)

Operators must configure Custom SMTP in Supabase **Authentication → Emails → SMTP Settings** (for Gmail: `Host: smtp.gmail.com`, `Port: 465`, `Sender email: menuburger2026@gmail.com`, `Username: menuburger2026@gmail.com` — the full Gmail address, never the display name — and a 16-character Google App Password created under 2-Step Verification with spaces removed), raise **Authentication → Rate Limits** above the default `2` emails/hour, set **Site URL** to `https://menuburger-liart.vercel.app`, and allow `https://menuburger-liart.vercel.app/**`, `http://127.0.0.1:3000/**`, and `http://localhost:3000/**` in **Redirect URLs**. Under **Authentication → Sign In / Providers → Email**, set **Email OTP Length** to `6` so GoTrue issues 6-digit codes matching `magic-link.html` and the UI; for **Email OTP Expiration**, setting `600` seconds matches the 10-minute 2FA window strictly (and also shortens signup confirmation and password-reset links to 10 minutes because Supabase shares one setting across all email tokens), while keeping `3600` seconds preserves 1-hour signup and reset links because MenuBurger still enforces its own 10-minute server challenge and `mb_mfa_pending` cookie expiry before calling GoTrue `/auth/v1/verify`.
