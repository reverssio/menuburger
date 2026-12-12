<p align="center">
  <img src=".github/assets/banner.svg" alt="MenuBurger — Multi-Branch Burger Ordering and Operations Platform" width="100%">
</p>

# MenuBurger

**Live Website:** [https://menuburger-liart.vercel.app](https://menuburger-liart.vercel.app)

MenuBurger is a full-stack, multi-branch burger-chain ordering storefront and restaurant operations platform built with vanilla HTML, CSS, browser-native ES modules, a zero-dependency Node.js server, and Supabase PostgreSQL.

It combines an interactive 3D landing showcase, an Atelier-redesigned multi-branch customer storefront with dedicated customer accounts and persistent cross-device carts/orders, and seven role-scoped staff workspaces covering front-of-house, kitchen, inventory, procurement, finance, and administration.

---

## Highlights

- **3D Editorial Landing Showcase (`/`)**: Six scroll-choreographed sections powered by Three.js `r170`, Draco-compressed `burger.glb`, GSAP `ScrollTrigger` + `SplitText`, Lenis smooth scrolling, an 800-particle 2D canvas preloader, selective alpha transparency with dual-variant shader pre-compilation in `#layers`, container-driven mobile toolbar compensation, and a transparent featured product showcase.
- **Atelier-Redesigned Customer Storefront (12 Routes)**: Branch selection gate for **Tunasan Branch** and **Biñan Branch**, espresso Z-hero menu (`THE GRILL`), saturated flavor-coded product slabs with unpackaged transparent WebP cutouts (zero white/cream boxes), 50/50 split product customizer sheet, unified desktop/tablet top rail + floating mobile bottom navigation with live Cart peso subtotal, zero-blank-frame `sync: true` Barba.js directional transitions, and dedicated `/account`, `/login`, `/signup`, and `/settings` screens.
- **Dedicated Customer Accounts & Persistent Data**: Isolated Supabase GoTrue customer authentication with opaque `HttpOnly`/`SameSite=Lax` sessions, cross-device synced carts (`public.customer_carts`), instant-cached live-polling order history, automatic guest order claiming, profile/address editing, and `"Sign out all devices"` revocation.
- **Strict Fulfillment & Payment Rules**: Supports **Delivery** (Cash only, with delivery address, landmark, and optional cash-change preparation) and **Pick-up** (Pay at the Counter only), server-validated promo codes, 12% VAT-inclusive pricing, mode-specific live order timelines, and atomic inventory restocking on cancellation before branch confirmation.
- **Hardened Security & Role-Based Staff Operations (`/staff/login`)**: Seven dedicated staff workspaces backed by `SameSite=Strict` opaque sessions, AES-256-GCM at-rest session token encryption, CSRF + Same-Origin enforcement, dual in-memory + PostgreSQL durable rate limiting (`private.rate_limit_buckets`), anti-enumeration auth responses, canonical `APP_ORIGIN` protection, Kitchen PII minimization, strict multi-profile CSP headers, and PostgreSQL Row-Level Security (RLS) Branch Isolation.
- **Atomic BOM Inventory Chain**: Submitting an order atomically deducts exact recipe ingredients (respecting customer exclusions) and delivery packaging from the fulfilling branch's inventory inside PostgreSQL, logging every movement and restoring stock automatically upon cancellation.

---

## Three-Tier Frontend

| Tier | Routes | Stack & Purpose |
| :--- | :--- | :--- |
| **3D Editorial Showcase** | `/` | Three.js `r170` + `GLTFLoader` + `DRACOLoader`, GSAP `3.12.5` + `ScrollTrigger` + `SplitText`, Lenis, Barba.js; exclusive home of the 3D burger experience |
| **Customer Storefront & Accounts** | `/branches`, `/order`, `/cart`, `/checkout`, `/order-status`, `/orders`, `/account`, `/login`, `/signup`, `/settings`, `/404` | `sync: true` Barba.js directional transitions, GSAP/Lenis/SplitType motion, saturated flavor-coded cutout stages, unified desktop/tablet header + mobile bottom dock (never executes Three.js/WebGL) |
| **Staff Operations** | `/staff/login`, `/staff/{admin,manager,cashier,kitchen,inventory,procurement,accountant}` | Lightweight role-gated operational UI with strict Staff CSP + `no-referrer`, zero animation/3D overhead, never linked from customer navigation |

---

## Staff Roles & Capabilities

| Role | Portal | Scope | Primary Responsibilities |
| :--- | :--- | :--- | :--- |
| **Administrator** | `/staff/admin` | Chain-Wide | Employee lifecycle, branch configuration, menu/variant pricing, discounts, adjustment approvals, orders, audit & price logs |
| **Branch Manager** | `/staff/manager` | Single Branch | Branch KPIs, large inventory adjustment approvals, branch orders, branch menu availability/overrides, branch promos, branch audit logs |
| **Cashier** | `/staff/cashier` | Single Branch | Confirm incoming orders, dispatch delivery orders, hand off & settle Cash / Pay at the Counter payments, process cancellations |
| **Kitchen Staff** | `/staff/kitchen` | Single Branch | Real-time preparation queue filtered by Delivery / Pick-up with customization notes and PII-minimized tickets (`received → preparing → ready`) |
| **Inventory Staff** | `/staff/inventory` | Single Branch | Branch stock & low-stock alerts, reasoned stock adjustments (large deltas route to manager approval), PO receiving, BOM ledger |
| **Procurement Officer** | `/staff/procurement` | Chain-Wide | Chain-wide low-stock monitoring, supplier directory, RPC-backed purchase order creation, approval, and receiving |
| **Accountant** | `/staff/accountant` | Chain-Wide | Financial summary, VAT & promo discount reporting, PO spend, order ledger, price-change & system audit logs, formula-safe CSV export |

---

## Architecture & Supabase Integration

- **Zero-Dependency Node.js Server (`server/` + `api/index.js`)**: Built strictly on Node.js built-ins (`node:http`, `node:fs`, `node:path`, `node:crypto`, native `fetch`), handling static asset streaming with RFC byte-range (`206`/`416`) support for `burger.glb`, server-side role gating on `/staff/*`, 4 strict CSP profiles (Customer, Staff, API, SVG sandbox), dual local + PostgreSQL durable rate limiting, and 9 REST API routers.
- **3NF PostgreSQL Schema (`database/migrations/001`–`011`)**: 26 `public` tables + 5 `private` tables (`private.server_config`, `private.password_history`, `private.staff_sessions`, `private.customer_sessions`, `private.rate_limit_buckets`), `SECURITY DEFINER` RPCs with constant-time `verify_server_secret`, automatic price-audit and write-guard triggers, and least-privilege RLS policies across every `public` table.
- **Zero `service_role` Exposure**: Startup validation actively rejects `sb_secret_` and `service_role` keys. Authenticated API requests decrypt each user's server-managed Supabase Auth JWT so PostgreSQL RLS enforces Customer Ownership and Staff Branch Isolation natively under `auth.uid()`.

---

## Tech Stack

- **Frontend**: Vanilla HTML5, CSS3 (logical properties, `svh`/`dvh`, `prefers-reduced-motion`, `forced-colors`), browser-native ES Modules, Three.js `r170` + Draco, GSAP `3.12.5` (`ScrollTrigger`, `SplitText`), SplitType, Lenis `1.1.18`, Barba.js
- **Backend**: Node.js 18+ (ESM, zero npm dependencies), Vercel Serverless Function adapter (`api/index.js`)
- **Database & Auth**: Supabase PostgreSQL (3NF, RLS, PL/pgSQL RPCs & triggers) + Supabase GoTrue Auth
- **Assets**: 23 self-hosted `.woff2` font subsets (`Bricolage Grotesque`, `Instrument Serif`, `Manrope`, `IBM Plex Mono`), 36 trimmed unpackaged `.webp` product cutouts, Draco-compressed `.glb`, 40 pure-vector SVG UI icons & 6 spot illustrations

---

## Project Structure

```text
menuburger/
├── .github/assets/banner.svg           # Self-contained animated SVG repository banner
├── package.json                        # ESM manifest & npm scripts (0 dependencies)
├── vercel.json                         # Vercel serverless routing & asset bundle config
├── .vercelignore                       # Excludes database/, docs/, .env*, accounts.txt, *.log
├── .env.example                        # Required environment variables contract
├── .gitignore                          # Excludes secrets, logs, backups, build dirs
├── .gitattributes                      # Binary asset & LF normalization rules
├── api/
│   └── index.js                        # Vercel Node.js serverless function adapter
├── client/
│   ├── pages/                          # 12 customer HTML pages + 8 staff HTML pages
│   ├── styles/                         # tokens, customer, landing, page & staff CSS
│   ├── scripts/                        # core/, landing/, customer/, staff/ ES modules
│   ├── assets/                         # Brand marks & 36 optimized WebP cutouts
│   ├── media/                          # 23 self-hosted WOFF2 font subsets
│   ├── models/burger.glb               # Draco-compressed 3D burger model
│   ├── draco/                          # Draco WASM & JS decoders
│   ├── vendor/                         # Vendored Three.js, GSAP, Lenis, SplitType, Barba.js
│   └── utils/BufferGeometryUtils.js    # Three.js utility imported by GLTFLoader
├── server/
│   ├── app.js                          # Shared HTTP request handler & 9-router API dispatcher
│   ├── index.js                        # Local HTTP server entry point
│   ├── config/env.js                   # Environment loader, APP_ORIGIN & HKDF cipher key
│   ├── db/supabase.js                  # Native fetch client for PostgREST, RPC & Auth
│   ├── middleware/                     # securityHeaders, rateLimit, auth & customerAuth
│   ├── routes/                         # customerAuth, public, auth, staff*
│   ├── static/serveStatic.js           # Safe static/page serving, role gating & Range requests
│   └── utils/http.js                   # JSON/415/64KB helpers, timing pad, redacted logs & CSV escape
├── shared/                             # Isomorphic config, statusFlow, discounts & validation
├── database/
│   ├── migrations/                     # 001–011 SQL schema, RPC, trigger, RLS & security migrations
│   ├── seeds/001_seed_menuburger.sql   # Baseline branches, menu, BOM, stock & suppliers
│   └── scripts/                        # backup.mjs, restore-verify.mjs, pg_backup.sh
└── docs/
    ├── Frontend-Documentation.md       # Detailed frontend, 3D, UI/UX & guardrail docs
    └── Backend-Documentation.md        # Detailed API, security, ERD & database docs
```

---

## Configuration & Local Setup

### 1. Environment Variables

Copy `.env.example` to `.env` and fill in your Supabase project details:

```bash
cp .env.example .env
```

| Variable | Required | Description |
| :--- | :--- | :--- |
| `PORT` | Optional | HTTP port (default `3000`) |
| `HOST` | Optional | Bind address (`127.0.0.1` dev / `0.0.0.0` prod) |
| `NODE_ENV` | Optional | `development` or `production` (enables `Secure`/`__Host-` cookies and HSTS in `production`) |
| `APP_ORIGIN` | Recommended | Canonical public origin (e.g. `https://menuburger-liart.vercel.app`) for Same-Origin checks and auth links |
| `SUPABASE_URL` | **Required** | Your Supabase project HTTPS URL |
| `SUPABASE_PUBLISHABLE_KEY` | **Required** | Your Supabase publishable/anon key (never `service_role`) |
| `SUPABASE_ANON_KEY` | Optional | Fallback alias if `SUPABASE_PUBLISHABLE_KEY` is unset |
| `SESSION_SECRET` | **Required** | 32+ character secret matching `private.server_config` (`key = 'session_secret'`) |
| `TOKEN_ENCRYPTION_KEY` | Optional | Dedicated seed for AES-256-GCM session token encryption (falls back to `SESSION_SECRET`) |
| `DATABASE_URL` | Optional | Direct PostgreSQL URI used only by `database/scripts/pg_backup.sh` |

### 2. Database Setup

Apply the SQL migrations in order (`database/migrations/001_core_branches_and_auth.sql` through `011_fix_verify_server_secret_table.sql`), store your `SESSION_SECRET` in `private.server_config`, and run `database/seeds/001_seed_menuburger.sql` to populate branches, categories, ingredients, menu items, BOM recipes, stock, suppliers, and promos.

No staff passwords are stored in the seed script. To also create the baseline staff accounts, sample purchase order, and sample pending inventory adjustment on a fresh database, set a compliant 12+ character password in your PostgreSQL session before running the seed (omitting it cleanly skips staff, PO, and adjustment rows):

```sql
SET app.seed_staff_password = 'Your-Strong-12+-Char-Password!';
```

### 3. Run Locally

Requires **Node.js 18+** (no `npm install` or build step needed):

```bash
npm start
```

- Customer storefront: `http://127.0.0.1:3000/`
- Staff portal sign-in: `http://127.0.0.1:3000/staff/login`

### Available Scripts

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `npm start` | `node server/index.js` | Start the MenuBurger HTTP server |
| `npm run dev` | `node server/index.js` | Start the MenuBurger server in development |
| `npm run backup` | `node database/scripts/backup.mjs` | Create an authenticated JSON snapshot of public tables with SHA-256 checksums (`BACKUP_ADMIN_EMAIL` & `BACKUP_ADMIN_PASSWORD` required) |
| `npm run backup:verify` | `node database/scripts/restore-verify.mjs` | Verify snapshot table checksums, bundle SHA-256, and foreign-key referential integrity |

---

## Documentation

- **[Frontend Documentation](docs/Frontend-Documentation.md)** — Three-tier UI architecture, Atelier design tokens, saturated cutout staging, `sync: true` Barba.js routing, 3D landing guardrails, customer account/storefront screens, and staff portals.
- **[Backend & Database Documentation](docs/Backend-Documentation.md)** — Node.js/Vercel server, multi-layer security controls, isolated Customer/Staff auth, complete REST API reference, 3NF ERD (`001`–`011`), RPCs, triggers, and RLS policies.
