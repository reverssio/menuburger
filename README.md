<p align="center">
  <img src=".github/assets/banner.svg" alt="MenuBurger — Multi-Branch Burger Ordering and Operations Platform" width="100%">
</p>

# MenuBurger

Live site: [https://menuburger-liart.vercel.app](https://menuburger-liart.vercel.app)

MenuBurger is an online ordering site and branch operations platform for a two-branch burger chain (**Tunasan Branch** in Muntinlupa and **Biñan Branch** in Laguna). It runs on plain HTML, CSS, browser-native ES modules, a zero-dependency Node.js server, and Supabase PostgreSQL with GoTrue Auth. There is no bundler, no frontend framework, and no `node_modules` folder.

---

## What It Does

### Customer Storefront (12 Routes)
- **3D Landing Page (`/`)**: Six scroll-driven burger sections built with Three.js `r170`, Draco-compressed `burger.glb`, GSAP `ScrollTrigger` + `SplitText`, Lenis smooth scrolling, an 800-particle canvas preloader, true alpha transparency on unfocused burger layers, a featured burger section, an unpinned `#film` launch-video section streamed over HTTP `206` byte ranges, and a personalized greeting card for signed-in customers.
- **Branch-First Ordering (`/branches`, `/order`, `/cart`, `/checkout`)**: Customers choose **Tunasan Branch** or **Biñan Branch** before browsing. Signed-out visitors can read the menu, inspect item details, and review a saved tray, while adding items, editing quantities, applying promos, and checking out require a customer account (`/checkout` redirects signed-out browsers to `/login?next=/checkout` with HTTP `302`, and write APIs return `401`).
- **Clear Fulfillment and Payment Rules**: Delivery orders pay **Cash** on hand-off and collect a delivery address, optional landmark, and optional cash-change request. Pick-up orders pay **At the Counter** and reject delivery or cash-change fields. Prices include 12% VAT, and only branch-checked promo codes apply.
- **Customer Accounts, Optional 2FA, and Themes (`/account`, `/login`, `/signup`, `/settings`, `/orders`, `/order-status`)**: Customer sessions stay isolated from staff accounts. Each email maps to one account, customer names auto-capitalize as you type, and accounts support optional Email OTP two-factor sign-in with 8 hashed single-use recovery codes. Customers can switch between **Default**, **Liquid Glass** (lazy-loaded WebGL2 rim optics with CSS backdrop fallback), and **Dark Mode** from `/settings`, synced across open tabs with zero pre-paint flash.

### Seven Staff Operations Workspaces (`/staff/login`)
Staff routes sit behind server-side role checks, a stricter Content Security Policy with `Referrer-Policy: no-referrer`, and `SameSite=Strict` cookies. Customer accounts cannot enter `/staff/*` or call `/api/staff/*`.

| Role | Portal | Scope | Daily Work |
| :--- | :--- | :--- | :--- |
| Administrator | `/staff/admin` | Chain-Wide | Staff accounts and lockouts, branch settings, menu and variant prices, promo codes, large stock approvals, orders, customer feedback, read-only Backup & Recovery status, and full immutable audit and price logs |
| Branch Manager | `/staff/manager` | Single Branch | Branch sales KPIs, pending large stock approvals, branch orders, branch item availability and overrides, branch promos, branch feedback triage/replies, staff roster, and branch audit logs |
| Cashier | `/staff/cashier` | Single Branch | Confirm new orders, dispatch deliveries, hand off pick-up orders, settle locked payment amounts (`Amount Tendered` is read-only and server-locked), and cancel orders still in `placed` status |
| Kitchen Staff | `/staff/kitchen` | Single Branch | Live preparation queue (`received`, `preparing`, `ready`) split by Delivery and Pick-up, anonymous item sentiment, with customer phone numbers, addresses, and financial totals stripped |
| Inventory Staff | `/staff/inventory` | Single Branch | Branch stock levels, low-stock alerts, reasoned stock adjustments (large or rolling 24-hour deltas route to Branch Manager approval), purchase-order receiving, and Bill of Materials ledger |
| Procurement Officer | `/staff/procurement` | Chain-Wide | Chain-wide low-stock monitoring, supplier directory with default payment terms (`COD`, `Net 7`, `Net 15`, `Net 30`), purchase-order creation, status updates, atomic stock receiving, and sending payment requests to Accounting |
| Accountant | `/staff/accountant` | Chain-Wide | Sales and VAT summaries, promo impact, received purchase-order spend, **PO Payables** tracking and supplier payment settlement (`Bank Transfer`, `Cash`, `Check`), order ledger, aggregate customer ratings summary, audit and price logs, and formula-safe CSV exports |

---

## Architecture

MenuBurger splits cleanly across three frontend tiers, one shared HTTP handler, and a 3NF Supabase PostgreSQL database:

- **Zero-Dependency Server (`server/` and `api/index.js`)**: Written strictly with Node.js built-ins (`node:http`, `node:fs`, `node:path`, `node:crypto`, and native `fetch`). Handles static delivery with RFC `206`/`416` byte-range streaming for `burger.glb` and the launch MP4, cookie-stamped pre-paint theme SSR, server-side route gates on `/checkout` and `/staff/*`, 4 CSP profiles (Customer, Staff, API, SVG), dual local + PostgreSQL rate limiting across 12 groups, AES-256-GCM at-rest token encryption, and 11 REST routers.
- **No `service_role` Key**: Startup checks fail fast if `SUPABASE_PUBLISHABLE_KEY` starts with `sb_secret_` or decodes to a `service_role` JWT. Authenticated requests attach the caller's decrypted Supabase JWT so PostgreSQL Row-Level Security enforces customer ownership and single-branch staff isolation natively under `auth.uid()`.
- **PostgreSQL Schema (`database/migrations/001`–`017`)**: 31 `public` tables, 8 `private` tables (`server_config`, `password_history`, `staff_sessions`, `customer_sessions`, `customer_mfa_settings`, `customer_mfa_challenges`, `customer_recovery_codes`, `rate_limit_buckets`), 54 RLS policies, 25 triggers, and 75 PL/pgSQL functions (`54` active public RPCs, `20` private helpers/triggers). Placing an order atomically deducts recipe ingredients (honoring exclusions) and delivery packaging from the fulfilling branch; cancelling while `placed` restocks inventory and revokes promo redemptions; receiving an approved PO increments branch stock and creates a 1:1 supplier payable (`purchase_order_payments`).

---

## Tech Stack

- **Frontend**: Vanilla HTML5, CSS3 (logical properties, `svh`/`dvh`, `prefers-reduced-motion`, `prefers-reduced-transparency`, `forced-colors`), browser ES modules, Three.js `r170` + Draco, GSAP `3.12.5` (`ScrollTrigger`, `SplitText`), SplitType, Lenis `1.1.18`, Barba.js
- **Backend**: Node.js 18+ ESM (0 npm dependencies) + Vercel Serverless Function adapter (`api/index.js`)
- **Database and Auth**: Supabase PostgreSQL 17 (3NF, RLS, `SECURITY DEFINER` RPCs, triggers) and Supabase GoTrue Auth
- **Self-Hosted Assets**: 23 `.woff2` font subsets (`Bricolage Grotesque`, `Instrument Serif`, `Manrope`, `IBM Plex Mono`), 36 transparent `.webp` product cutouts, Draco-compressed `burger.glb`, 20-second `menuburger-launch.mp4` (`< 1 MB`), 40 vector SVG icons, and 6 spot illustrations

---

## Project Layout

```text
menuburger/
├── .github/assets/banner.svg           Repository header banner
├── package.json                        ESM manifest and scripts (0 dependencies)
├── vercel.json                         Vercel build, Edge video copy, headers, and API rewrite
├── .vercelignore                       Keeps database/, docs/, .env*, and logs out of deploys
├── .env.example                        Environment variable reference
├── api/index.js                        Vercel serverless function entry point
├── client/
│   ├── pages/                          12 customer HTML pages and 8 staff HTML pages
│   ├── styles/                         tokens, themes, customer, landing, page, and staff CSS
│   ├── scripts/                        core/, landing/, customer/, and staff/ ES modules
│   ├── assets/                         Brand marks, 36 WebP cutouts, and launch video/poster
│   ├── media/                          23 self-hosted WOFF2 font subsets
│   ├── models/burger.glb               Draco-compressed 3D burger model
│   ├── draco/                          Draco WASM and JS decoders
│   ├── vendor/                         Vendored Three.js, GSAP, Lenis, SplitType, Barba.js
│   └── utils/BufferGeometryUtils.js    Three.js geometry helper
├── server/
│   ├── app.js                          Shared HTTP dispatcher and API guards
│   ├── index.js                        Local HTTP server entry point
│   ├── config/env.js                   Env loader, APP_ORIGIN, and HKDF token cipher key
│   ├── db/supabase.js                  Native fetch client for PostgREST, RPC, and GoTrue
│   ├── middleware/                     securityHeaders, rateLimit, auth, customerAuth
│   ├── routes/                         customerAuth, public, auth, staff*
│   ├── static/serveStatic.js           Static files, /checkout & /staff gates, Range streaming
│   └── utils/http.js                   JSON/415/64KB parser, timing pad, redacted logs, CSV escape
├── shared/                             Isomorphic config, statusFlow, discounts, validation
├── database/
│   ├── migrations/                     001–017 SQL migrations
│   ├── seeds/001_seed_menuburger.sql   Idempotent seed (reads app.seed_staff_password)
│   ├── email-templates/                5 MenuBurger HTML templates for Supabase Auth
│   └── scripts/                        backup.mjs, backup-crypto.mjs, restore-verify.mjs, restore-test.mjs, restore-postgres.mjs, pg_backup.sh
└── docs/
    ├── Frontend-Documentation.md       Frontend architecture, themes, 3D landing, and guardrails
    └── Backend-Documentation.md        Server, security, REST APIs, schema, and operations
```

---

## Local Setup

### 1. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your Supabase project values:

```bash
cp .env.example .env
```

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `PORT` | Optional | HTTP port (default `3000`) |
| `HOST` | Optional | Bind address (`127.0.0.1` locally, `0.0.0.0` in containers) |
| `NODE_ENV` | Optional | Set `production` to enable `Secure`/`__Host-` cookies and HSTS |
| `APP_ORIGIN` | Recommended | Canonical public origin (for example `https://menuburger-liart.vercel.app`) for Same-Origin checks and auth email links |
| `SUPABASE_URL` | Required | Supabase project HTTPS URL |
| `SUPABASE_PUBLISHABLE_KEY` | Required | Supabase publishable/anon key (never `service_role`) |
| `SUPABASE_ANON_KEY` | Optional | Fallback alias when `SUPABASE_PUBLISHABLE_KEY` is unset |
| `SESSION_SECRET` | Required | 32+ character secret matching `private.server_config` (`key = 'session_secret'`) |
| `TOKEN_ENCRYPTION_KEY` | Optional | Dedicated key for AES-256-GCM token encryption (falls back to `SESSION_SECRET`) |
| `DATABASE_URL` | Optional | Direct Postgres URI used only by `database/scripts/pg_backup.sh` |

### 2. Apply Migrations and Seed

Run `database/migrations/001_core_branches_and_auth.sql` through `017_audit_polish_and_overload_revoke.sql` in order, insert your `SESSION_SECRET` into `private.server_config`, and run `database/seeds/001_seed_menuburger.sql`.

The seed script keeps no passwords in Git. To create the baseline staff accounts, sample purchase order, and sample pending adjustment on a fresh database, set a 12+ character password in your SQL session first (omitting it skips those rows):

```sql
SET app.seed_staff_password = 'Your-Strong-12+-Char-Password!';
```

### 3. Start the Server

Requires **Node.js 18+**. No `npm install` or build step is needed:

```bash
npm start
```

- Customer storefront: `http://127.0.0.1:3000/`
- Staff sign-in: `http://127.0.0.1:3000/staff/login`

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `npm start` | `node server/index.js` | Start the HTTP server |
| `npm run dev` | `node server/index.js` | Start the HTTP server locally |
| `npm run backup` | `node database/scripts/backup.mjs --mode=full` | Create an AES-256-GCM + HKDF-HMAC-SHA256 encrypted full snapshot in the off-repo POSIX vault (`BACKUP_ADMIN_EMAIL` and `BACKUP_ADMIN_PASSWORD` required) |
| `npm run backup:incremental` | `node database/scripts/backup.mjs --mode=incremental` | Create an encrypted daily incremental snapshot since the last backup timestamp |
| `npm run backup:verify` | `node database/scripts/restore-verify.mjs` | Decrypt offline and verify HMAC, AEAD auth tag, per-table SHA-256 checksums, and foreign-key integrity |
| `npm run backup:restore-test` | `node database/scripts/restore-test.mjs` | Boot a scratch local PostgreSQL cluster, replay `001`–`017`, restore, verify parity and wipe-recovery |
| `npm run backup:restore` | `node database/scripts/restore-postgres.mjs` | Guarded operator restore to `DATABASE_URL` (`--confirm-target=<host> --i-understand-overwrite`) |

---

## Documentation

- [Frontend Documentation](docs/Frontend-Documentation.md): Three-tier UI layout, Default / Liquid Glass / Dark Mode themes, 3D landing guardrails, launch video, customer screens, and staff portals.
- [Backend and Database Documentation](docs/Backend-Documentation.md): Node.js and Vercel runtime, security controls, customer accounts and 2FA, REST API reference, 3NF database schema (`001`–`017`), RLS policies, encrypted backups, and email/deployment operations.
