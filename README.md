<p align="center">
  <img src=".github/assets/banner.svg" alt="MenuBurger — Multi-Branch Burger Ordering and Operations Platform" width="100%">
</p>

# MenuBurger

Live site: [https://menuburger-liart.vercel.app](https://menuburger-liart.vercel.app)

MenuBurger is an online ordering storefront and branch operations platform for a two-branch burger chain (**Tunasan Branch** and **Biñan Branch**). It runs on plain HTML, CSS, browser-native ES modules, a zero-dependency Node.js server, and Supabase PostgreSQL with GoTrue Auth.

## Project Objective

The system aims to improve restaurant operations
by providing an organized platform for online
ordering and multi-branch management.

---

## What Is Included

- **3D Landing Page (`/`)**: Six scroll-driven sections built with Three.js `r170`, Draco-compressed `burger.glb`, GSAP `ScrollTrigger` + `SplitText`, Lenis smooth scrolling, an 800-particle 2D canvas preloader, selective alpha transparency on unfocused layers, and a database-backed featured burger section.
- **Multi-Branch Customer Storefront**: Branch picker for **Tunasan Branch** and **Biñan Branch**, branch-filtered menus, Flame-Strip Counter Stage product presentation, instant search, shared-element product customization sheets, Barba.js page transitions, server-validated promo codes, Philippine Senior Citizen / PWD (RA 9994 / RA 10754) VAT-exempt discount calculations, and a dedicated checkout flow.
- **Fulfillment and Payment Rules**: Supports **Delivery** (Cash only, with delivery address, landmark, and optional cash-change preparation) and **Pick-up** (Cash or Pay at the Counter), each with a live order timeline and automatic inventory restocking when a customer cancels before branch confirmation.
- **Role-Based Staff Operations (`/staff/login`)**: Seven staff workspaces protected by opaque `HttpOnly`/`SameSite=Strict` cookies, CSRF tokens, 12-character password complexity with 5-password history, 5-attempt lockout, and database-enforced **Branch Isolation** through PostgreSQL Row-Level Security.
- **Atomic BOM Inventory Chain**: Submitting an order deducts exact recipe ingredients (respecting customer exclusions) and delivery packaging from the fulfilling branch inside PostgreSQL, logging every movement and restoring stock automatically upon cancellation.

---

## Three-Tier Frontend

| Tier | Routes | Stack and Purpose |
| :--- | :--- | :--- |
| 3D Landing Page | `/` | Three.js `r170` + `GLTFLoader` + `DRACOLoader`, GSAP `3.12.5` + `ScrollTrigger` + `SplitText`, Lenis, Barba.js; home of the 3D burger experience |
| Customer Storefront | `/branches`, `/order`, `/cart`, `/checkout`, `/order-status`, `/orders`, `/404` | Barba.js transitions, GSAP/Lenis/SplitType motion, Flame-Strip Counter Stage, self-hosted fonts and WebP cutouts (does not execute Three.js/WebGL) |
| Staff Operations | `/staff/login`, `/staff/{admin,manager,cashier,kitchen,inventory,procurement,accountant}` | Lightweight role-gated operational pages with zero animation or 3D overhead, never linked from customer navigation |

---

## Staff Roles

| Role | Portal | Scope | Daily Work |
| :--- | :--- | :--- | :--- |
| Administrator | `/staff/admin` | Chain-Wide | Staff accounts, branch configuration, menu and variant prices, discounts, adjustment approvals, orders, and audit and price logs |
| Branch Manager | `/staff/manager` | Single Branch | Branch KPIs, large inventory adjustment approvals, branch orders, branch item availability and overrides, branch promos, and branch audit logs |
| Cashier | `/staff/cashier` | Single Branch | Confirm incoming orders, dispatch delivery orders, hand off and settle Cash / Pay at the Counter payments, and handle cancellations |
| Kitchen Staff | `/staff/kitchen` | Single Branch | Live preparation queue filtered by Delivery and Pick-up with customization notes (`received → preparing → ready`) |
| Inventory Staff | `/staff/inventory` | Single Branch | Branch stock and low-stock alerts, reasoned stock adjustments (large deltas route to manager approval), purchase-order receiving, and BOM ledger |
| Procurement Officer | `/staff/procurement` | Chain-Wide | Chain-wide low-stock monitoring, supplier directory, purchase-order creation, approval, and receiving |
| Accountant | `/staff/accountant` | Chain-Wide | Financial summary, VAT and SC/PWD discount reporting, PO spend, order ledger, price-change and system audit logs, and formula-safe CSV export |

---

## Architecture and Supabase Integration

- **Zero-Dependency Node.js Server (`server/`)**: Built strictly on Node.js built-ins (`node:http`, `node:fs`, `node:path`, `node:crypto`, native `fetch`), handling static streaming with RFC byte-range (`206`/`416`) support for `burger.glb`, server-side role gating on `/staff/*`, Content Security Policy (with importmap SHA-256 hash and Draco `blob:` worker directives), per-IP rate limiting, and REST API routing.
- **3NF PostgreSQL Schema (`database/`)**: 23 `public` tables + 3 `private` tables (`private.server_config`, `private.password_history`, `private.staff_sessions`), 18 `SECURITY DEFINER` RPCs, 13 triggers (including automatic price-change audit logging), and RLS policies across every `public` table.
- **No `service_role` Key**: Staff API requests forward each employee's server-managed Supabase Auth JWT so PostgreSQL RLS enforces Branch Isolation natively under `auth.uid()`. Guests order with 128-bit per-order tracking tokens and idempotency keys.

---

## Tech Stack

- **Frontend**: Vanilla HTML5, CSS3 (logical properties, `svh`/`dvh`, `prefers-reduced-motion`, `forced-colors`), browser-native ES modules, Three.js `r170` + Draco, GSAP `3.12.5` (`ScrollTrigger`, `SplitText`), SplitType, Lenis `1.1.18`, Barba.js
- **Backend**: Node.js 18+ ESM (0 npm dependencies) + Vercel Serverless Function adapter (`api/index.js`)
- **Database and Auth**: Supabase PostgreSQL (3NF, RLS, PL/pgSQL RPCs and triggers) + Supabase GoTrue Auth
- **Assets**: 23 self-hosted `.woff2` font subsets (`Bricolage Grotesque`, `Instrument Serif`, `Manrope`, `IBM Plex Mono`), 36 trimmed `.webp` product cutouts, Draco-compressed `.glb`, vector SVG icon sprite, and spot illustrations

---

## Project Layout

```text
menuburger/
├── .github/assets/banner.svg           Repository header banner
├── package.json                        ESM manifest and npm scripts (0 dependencies)
├── vercel.json                         Vercel serverless routing and asset bundle config
├── .env.example                        Required environment variables reference
├── .gitignore                          Excludes secrets, logs, backups, and build dirs
├── .gitattributes                      Binary asset and LF normalization rules
├── api/index.js                        Vercel Node.js serverless function adapter
├── client/
│   ├── pages/                          8 customer HTML pages + 8 staff HTML pages
│   ├── styles/                         tokens, customer, landing, page, and staff CSS
│   ├── scripts/                        core/, landing/, customer/, staff/ ES modules
│   ├── assets/                         Brand marks and 36 optimized WebP cutouts
│   ├── media/                          23 self-hosted WOFF2 font subsets
│   ├── models/burger.glb               Draco-compressed 3D burger model
│   ├── draco/                          Draco WASM and JS decoders
│   ├── vendor/                         Vendored Three.js, GSAP, Lenis, SplitType, Barba.js
│   └── utils/BufferGeometryUtils.js    Three.js utility imported by GLTFLoader
├── server/
│   ├── app.js                          Shared HTTP request handler and API dispatcher
│   ├── index.js                        Local HTTP server entry point
│   ├── config/env.js                   Environment loader and startup validation
│   ├── db/supabase.js                  Native fetch client for PostgREST, RPC, and Auth
│   ├── middleware/                     securityHeaders, rateLimit, auth, and CSRF
│   ├── routes/                         public, auth, staffOrders/Menu/Inventory/Procurement/Admin/Reports
│   ├── static/serveStatic.js           Static/page serving, role gating, and Range requests
│   └── utils/http.js                   JSON helpers and formula-safe CSV escaping
├── shared/                             Isomorphic config, statusFlow, discounts, validation
├── database/
│   ├── migrations/                     001–006 SQL schema, RPC, trigger, and RLS migrations
│   ├── seeds/001_seed_menuburger.sql   Baseline branches, menu, BOM, stock, and suppliers
│   └── scripts/                        backup.mjs, restore-verify.mjs, pg_backup.sh
└── docs/
    ├── Frontend-Documentation.md       Frontend, 3D, UI/UX, and guardrail docs
    └── Backend-Documentation.md        API, security, ERD, and database docs
```

---

## Local Setup

### 1. Environment Variables

Copy `.env.example` to `.env` and fill in your Supabase project values:

```bash
cp .env.example .env
```

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `PORT` | Optional | HTTP port (default `3000`) |
| `HOST` | Optional | Bind address (default `0.0.0.0`) |
| `NODE_ENV` | Optional | `development` or `production` (enables `Secure` session cookies in `production`) |
| `SUPABASE_URL` | Required | Your Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Required | Your Supabase publishable/anon key (never `service_role`) |
| `SUPABASE_ANON_KEY` | Optional | Fallback alias when `SUPABASE_PUBLISHABLE_KEY` is unset |
| `SESSION_SECRET` | Required | 32+ character secret matching `private.server_config` (`key = 'session_secret'`) |
| `DATABASE_URL` | Optional | Direct PostgreSQL URI used only by `database/scripts/pg_backup.sh` |

### 2. Database Setup

Run `database/migrations/001_core_branches_and_auth.sql` through `006_fix_auth_user_tokens.sql` in order, store `SESSION_SECRET` in `private.server_config`, and run `database/seeds/001_seed_menuburger.sql` to populate branches, categories, ingredients, menu items, BOM recipes, stock, suppliers, and promos.

No staff passwords are committed in the seed script. To also create the baseline staff accounts, sample purchase order, and sample pending inventory adjustment on a fresh database, set a 12+ character password in your PostgreSQL session before running the seed (omitting it skips those rows):

```sql
SET app.seed_staff_password = 'Your-Strong-12+-Char-Password!';
```

### 3. Run Locally

Requires **Node.js 18+** (no `npm install` or build step needed):

```bash
npm start
```

- Customer storefront: `http://127.0.0.1:3000/`
- Staff sign-in: `http://127.0.0.1:3000/staff/login`

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `npm start` | `node server/index.js` | Start the HTTP server |
| `npm run dev` | `node server/index.js` | Start the HTTP server in development |
| `npm run backup` | `node database/scripts/backup.mjs` | Save an authenticated JSON snapshot of all 23 `public` tables with SHA-256 checksums (`BACKUP_ADMIN_EMAIL` and `BACKUP_ADMIN_PASSWORD` required) |
| `npm run backup:verify` | `node database/scripts/restore-verify.mjs` | Verify snapshot checksums and foreign-key integrity |

---

## Documentation

- [Frontend Documentation](docs/Frontend-Documentation.md): Three-tier UI architecture, design tokens, Flame-Strip Counter Stage, Barba.js routing, 3D landing guardrails, customer screens, and staff portals.
- [Backend and Database Documentation](docs/Backend-Documentation.md): Node.js server, security controls, auth/CSRF/RBAC, REST API reference, 3NF ERD, data dictionary, RPCs, triggers, and RLS policies.
