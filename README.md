<p align="center">
  <img src=".github/assets/banner.svg" alt="MenuBurger — Multi-Branch Burger Ordering and Operations Platform" width="100%">
</p>

# MenuBurger

**Live Website:** [https://menuburger-liart.vercel.app](https://menuburger-liart.vercel.app)

MenuBurger is a full-stack, multi-branch burger-chain ordering storefront and restaurant operations platform built with vanilla HTML, CSS, browser-native ES modules, a zero-dependency Node.js server, and Supabase PostgreSQL.

It combines an interactive 3D landing showcase, a multi-branch customer ordering experience with live status tracking, and seven role-scoped staff workspaces covering front-of-house, kitchen, inventory, procurement, finance, and administration.

---

## Highlights

- **3D Editorial Landing Showcase (`/`)**: Six scroll-choreographed sections powered by Three.js `r170`, Draco-compressed `burger.glb`, GSAP `ScrollTrigger` + `SplitText`, Lenis smooth scrolling, an 800-particle 2D canvas preloader, selective alpha transparency in the Layers walkthrough, and a database-hydrated featured product showcase.
- **Multi-Branch Customer Storefront**: Branch selection gate for **Tunasan Branch** and **Biñan Branch**, branch-filtered menus, Flame-Strip Counter Stage product presentation, instant search, shared-element product customization sheets, unified Barba.js page transitions, server-validated promo codes, statutory Philippine Senior Citizen / PWD (RA 9994 / RA 10754) VAT-exempt discount calculations, and a dedicated checkout flow.
- **Strict Fulfillment & Payment Rules**: Supports **Delivery** (Cash only, with delivery address, landmark, and optional cash-change preparation) and **Pick-up** (Cash or Pay at the Counter), each with its own live order status timeline and atomic inventory restocking on customer cancellation prior to branch confirmation.
- **Role-Based Staff Operations (`/staff/login`)**: Seven dedicated staff workspaces backed by opaque `HttpOnly`/`SameSite=Strict` sessions, CSRF tokens, 12-character password complexity with 5-password history, 5-attempt lockout, and database-enforced **Branch Isolation Policy** via PostgreSQL Row-Level Security (RLS).
- **Atomic BOM Inventory Chain**: Submitting an order atomically deducts exact recipe ingredients (respecting customer exclusions) and delivery packaging from the fulfilling branch's inventory inside PostgreSQL, logging every movement and restoring stock automatically upon cancellation.

---

## Three-Tier Frontend

| Tier | Routes | Stack & Purpose |
| :--- | :--- | :--- |
| **3D Editorial Showcase** | `/` | Three.js `r170` + `GLTFLoader` + `DRACOLoader`, GSAP `3.12.5` + `ScrollTrigger` + `SplitText`, Lenis, Barba.js; exclusive home of the 3D burger experience |
| **Customer Storefront** | `/branches`, `/order`, `/cart`, `/checkout`, `/order-status`, `/orders`, `/404` | Barba.js page transitions, GSAP/Lenis/SplitType motion, Flame-Strip Counter Stage, self-hosted fonts & WebP cutouts (never executes Three.js/WebGL) |
| **Staff Operations** | `/staff/login`, `/staff/{admin,manager,cashier,kitchen,inventory,procurement,accountant}` | Lightweight role-gated operational UI with zero animation/3D overhead, never linked from customer navigation |

---

## Staff Roles & Capabilities

| Role | Portal | Scope | Primary Responsibilities |
| :--- | :--- | :--- | :--- |
| **Administrator** | `/staff/admin` | Chain-Wide | Employee lifecycle, branch configuration, menu/variant pricing, discounts, adjustment approvals, orders, audit & price logs |
| **Branch Manager** | `/staff/manager` | Single Branch | Branch KPIs, large inventory adjustment approvals, branch orders, branch menu availability/overrides, branch promos, branch audit logs |
| **Cashier** | `/staff/cashier` | Single Branch | Confirm incoming orders, dispatch delivery orders, hand off & settle Cash / Pay at the Counter payments, process cancellations |
| **Kitchen Staff** | `/staff/kitchen` | Single Branch | Real-time preparation queue filtered by Delivery / Pick-up with customization notes (`received → preparing → ready`) |
| **Inventory Staff** | `/staff/inventory` | Single Branch | Branch stock & low-stock alerts, reasoned stock adjustments (large deltas route to manager approval), PO receiving, BOM ledger |
| **Procurement Officer** | `/staff/procurement` | Chain-Wide | Chain-wide low-stock monitoring, supplier directory, purchase order creation, approval, and receiving |
| **Accountant** | `/staff/accountant` | Chain-Wide | Financial summary, VAT & SC/PWD discount reporting, PO spend, order ledger, price-change & system audit logs, formula-safe CSV export |

---

## Architecture & Supabase Integration

- **Zero-Dependency Node.js Server (`server/`)**: Built strictly on Node.js built-ins (`node:http`, `node:fs`, `node:path`, `node:crypto`, native `fetch`), handling static asset streaming with RFC byte-range (`206`/`416`) support for `burger.glb`, server-side role gating on `/staff/*`, strict Content Security Policy (with importmap SHA-256 hash and Draco `blob:` worker directives), sliding-window per-IP rate limiting, and REST API routing.
- **3NF PostgreSQL Schema (`database/`)**: 23 `public` tables + 3 `private` tables (`private.server_config`, `private.password_history`, `private.staff_sessions`), 18 `SECURITY DEFINER` RPCs, 13 triggers (including automatic price-change audit logging), and RLS policies across every `public` table.
- **Zero `service_role` Exposure**: Staff API requests forward each employee's server-managed Supabase Auth JWT so PostgreSQL RLS enforces Branch Isolation natively under `auth.uid()`. Customers order as guests protected by 128-bit per-order tracking tokens and idempotency keys.

---

## Tech Stack

- **Frontend**: Vanilla HTML5, CSS3 (logical properties, `svh`/`dvh`, `prefers-reduced-motion`, `forced-colors`), browser-native ES Modules, Three.js `r170` + Draco, GSAP `3.12.5` (`ScrollTrigger`, `SplitText`), SplitType, Lenis `1.1.18`, Barba.js
- **Backend**: Node.js 18+ (ESM, zero npm dependencies)
- **Database & Auth**: Supabase PostgreSQL (3NF, RLS, PL/pgSQL RPCs & triggers) + Supabase GoTrue Auth
- **Assets**: 23 self-hosted `.woff2` font subsets (`Bricolage Grotesque`, `Instrument Serif`, `Manrope`, `IBM Plex Mono`), 36 trimmed `.webp` product cutouts, Draco-compressed `.glb`, pure-vector SVG icon sprite & spot illustrations

---

## Project Structure

```text
menuburger/
├── .github/assets/banner.svg           # Self-contained animated SVG repository banner
├── package.json                        # ESM manifest & npm scripts (0 dependencies)
├── vercel.json                         # Vercel serverless routing & asset bundle config
├── .env.example                        # Required environment variables contract
├── .gitignore                          # Excludes secrets, logs, backups, build dirs
├── .gitattributes                      # Binary asset & LF normalization rules
├── api/
│   └── index.js                        # Vercel Node.js serverless function adapter
├── client/
│   ├── pages/                          # 8 customer HTML pages + 8 staff HTML pages
│   ├── styles/                         # tokens, customer, landing, page & staff CSS
│   ├── scripts/                        # core/, landing/, customer/, staff/ ES modules
│   ├── assets/                         # Brand marks & 36 optimized WebP cutouts
│   ├── media/                          # 23 self-hosted WOFF2 font subsets
│   ├── models/burger.glb               # Draco-compressed 3D burger model
│   ├── draco/                          # Draco WASM & JS decoders
│   ├── vendor/                         # Vendored Three.js, GSAP, Lenis, SplitType, Barba.js
│   └── utils/BufferGeometryUtils.js    # Three.js utility imported by GLTFLoader
├── server/
│   ├── app.js                          # Shared HTTP request handler & API dispatcher
│   ├── index.js                        # Local HTTP server entry point
│   ├── config/env.js                   # Environment loader & startup validation
│   ├── db/supabase.js                  # Native fetch client for PostgREST, RPC & Auth
│   ├── middleware/                     # securityHeaders, rateLimit, auth & CSRF
│   ├── routes/                         # public, auth, staffOrders/Menu/Inventory/Procurement/Admin/Reports
│   ├── static/serveStatic.js           # Safe static/page serving, role gating & Range requests
│   └── utils/http.js                   # JSON helpers & formula-safe CSV escaping
├── shared/                             # Isomorphic config, statusFlow, discounts & validation
├── database/
│   ├── migrations/                     # 001–006 SQL schema, RPC, trigger & RLS migrations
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
| `HOST` | Optional | Bind address (default `0.0.0.0`) |
| `NODE_ENV` | Optional | `development` or `production` (enables `Secure` session cookies in `production`) |
| `SUPABASE_URL` | **Required** | Your Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | **Required** | Your Supabase publishable/anon key (never `service_role`) |
| `SUPABASE_ANON_KEY` | Optional | Fallback alias if `SUPABASE_PUBLISHABLE_KEY` is unset |
| `SESSION_SECRET` | **Required** | 32+ character secret matching `private.server_config` (`key = 'session_secret'`) |
| `DATABASE_URL` | Optional | Direct PostgreSQL URI used only by `database/scripts/pg_backup.sh` |

### 2. Database Setup

Apply the SQL migrations in order (`database/migrations/001_core_branches_and_auth.sql` through `006_fix_auth_user_tokens.sql`), store your `SESSION_SECRET` in `private.server_config`, and run `database/seeds/001_seed_menuburger.sql` to populate branches, categories, ingredients, menu items, BOM recipes, stock, suppliers, and promos.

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
| `npm run backup` | `node database/scripts/backup.mjs` | Create an authenticated JSON snapshot of all 23 `public` tables with SHA-256 checksums (`BACKUP_ADMIN_EMAIL` & `BACKUP_ADMIN_PASSWORD` required) |
| `npm run backup:verify` | `node database/scripts/restore-verify.mjs` | Verify snapshot table checksums, bundle SHA-256, and foreign-key referential integrity |

---

## Documentation

- **[Frontend Documentation](docs/Frontend-Documentation.md)** — Three-tier UI architecture, design tokens, Flame-Strip Counter Stage, Barba.js routing, 3D landing guardrails, customer screens, and staff portals.
- **[Backend & Database Documentation](docs/Backend-Documentation.md)** — Node.js server, security controls, authentication/CSRF/RBAC, complete REST API reference, 3NF ERD, data dictionary, RPCs, triggers, and RLS policies.
