# MenuBurger — Frontend Documentation

## 1. Overview and Three-Tier Frontend Architecture

This document describes the frontend implementation inside `client/` for **MenuBurger**, a multi-branch burger-chain ordering storefront and staff operations platform.

MenuBurger is built as a **framework-free, bundler-free web application** using vanilla HTML, CSS, and browser-native ES modules (`<script type="module">`) served by the zero-dependency Node.js server (`server/index.js`) backed by **Supabase PostgreSQL**. Every runtime asset—23 verified `.woff2` typography subsets, 36 trimmed WebP product cutouts (`client/assets/products/`), official SVG/PNG brand marks, `client/models/burger.glb`, Draco WebAssembly/JS decoders, and all vendored animation/3D/routing libraries—is self-hosted locally with **zero external runtime requests**.

The frontend is organized into three cleanly separated tiers:

1. **3D Editorial Landing Showcase (`/`, `client/pages/index.html`)**: A six-section scroll-choreographed 3D burger experience powered by Three.js `r170` (`GLTFLoader` + `DRACOLoader` Web Workers), GSAP `3.12.5` (`ScrollTrigger` + `SplitText 3.15.0`), `SplitType`, `Lenis 1.1.18`, `Barba.js`, a procedural 800-particle 2D canvas preloader (`client/scripts/landing/loader.js`), a live navigation cart indicator, and a database-hydrated `04 · New on the grill` featured showcase.
2. **Customer Storefront & Post-Order Screens (`/branches`, `/order`, `/cart`, `/checkout`, `/order-status`, `/orders`, `/404`)**: Seven choreographed customer screens unified under Barba.js (`client/scripts/core/router-barba.js`) with GSAP, ScrollTrigger, Lenis, and SplitType motion, sharing `client/styles/tokens.css`, `client/styles/customer.css`, `client/scripts/core/ui-shell.js`, `client/scripts/core/icons.js`, and `client/scripts/core/motion.js`. None of these seven routes execute Three.js, WebGL, `burger.glb`, or `/draco/`—the 3D model belongs exclusively to `/`. All eight customer HTML pages include an identical canonical 1-line `<script type="importmap">` solely so Barba soft transitions entering `/` resolve Three.js imports cleanly under Content Security Policy.
3. **Dedicated Staff Operations Workspaces (`/staff/login`, `/staff/{admin,manager,cashier,kitchen,inventory,procurement,accountant}`)**: Eight lightweight, high-clarity operational pages sharing `client/styles/staff.css`, `client/scripts/staff/staff-shell.js`, and `client/scripts/staff/staff-api.js`. Staff pages load zero 3D, Lenis, GSAP, or Barba overhead, are gated server-side by role, and are never linked from the customer storefront.

---

## 2. Design System, Typography, Color Architecture, and Pure-Vector Assets

### Color Tokens & Surface Hierarchy (`client/styles/tokens.css`)

MenuBurger pairs its brand colors (`--brand-primary: #ffe538`, `--brand-secondary: #f6821f`, `--brand-brown: #6d3400`) with borderless warm-parchment structural surfaces and dark espresso ink/CTAs so product packaging and clear operational hierarchy remain primary:

| Token Group | Key Tokens & Values | Role |
| :--- | :--- | :--- |
| **Brand Palette** | `--brand-primary: #ffe538`, `--brand-secondary: #f6821f`, `--brand-brown: #6d3400`, `--bg: #e8971c`, `--ink: #2a1205`, `--cream: #fff2dc`, `--ketchup: #b81f14` | Official brand marks, landing themes, Flame-Strip counter band, and the peelable `NEW` sticker |
| **Customer Surfaces** | `--cart-page-bg: #f6e6c8`, `--cart-sheet: #fff2dc`, `--cart-band: #ecd9b8`, `--cart-well: #f3e2c4`, `--cart-well-hover: #e8d2ad`, `--cart-well-active: #dfc59c`, `--cart-input-bg: #fff2dc`, `--cart-input-sheet-bg: #f6e6c8` | Warm parchment canvas, elevated borderless receipt/checkout panels, and tactile controls |
| **Flame-Strip Stage** | `--flame-stage-bg: #fff2dc`, `--flame-stage-canvas: #f6e6c8`, `--flame-orange: #f6821f`, `--flame-gold: #ffe538`, `--flame-brown: #6d3400`, `--flame-ink: #2a1205`, `--flame-band-line: rgba(109,52,0,0.26)` | Two-tier checkered flame counter stage behind every product cutout |
| **Ink, CTA & Feedback** | `--cart-ink: #2a1205`, `--cart-ink-brand: #6d3400`, `--cart-ink-muted: #5e3c20`, `--cart-ink-inverse: #fff2dc`, `--cart-cta-bg: #2a1205`, `--cart-cta-hover: #421d09`, `--cart-cta-disabled: #8f775d`, `--cart-error: #b81f14`, `--cart-error-surface: #f7dfd4`, `--cart-success: #2a5c1d`, `--cart-success-surface: #e3ecd8` | High-contrast espresso typography, primary action buttons, and accessible validation/status accents |
| **Landing Section Themes** | Intro/Ingredients/Order `#e8971c` (`#2a1205` ink); Layers `#f6e6c8` (`#2a1205` ink); Standard `#b81f14` (`#fff2dc` ink, `theme-dark`); Finale `#2a1205` (`#fff2dc` ink, `theme-dark`) | Crossfaded via `.backdrop__fade` and synchronized to `--nav-bg` on `.nav` |
| **Layout, Radii & Motion** | `--cart-max-width: 1200px`, `--cart-header-height: 64px`, `--radius-xs: 8px`..`--radius-l: 24px`, `--radius-pill: 999px`; `--dur-instant: 110ms`, `--dur-micro: 200ms`, `--dur-standard: 300ms`, `--dur-emphasized: 440ms`, `--dur-cinematic: 620ms`, `--dur-undo: 5000ms`, `--stagger-step: 42ms`; `--ease-standard`, `--ease-decel`, `--ease-accel`, `--ease-spring` | Unified geometry and timing; all durations collapse to `1ms` (`--stagger-step: 0ms`) under `@media (prefers-reduced-motion: reduce)`; `@media (forced-colors: active)` preserves borders and active indicators |

### Self-Hosted Typography (`client/media/`)

All 23 `.woff2` files in `client/media/` carry descriptive filenames matched to their font metadata, with metric-overridden fallback `@font-face` rules and semantic `<html>` classes (`.font-display-var`, `.font-script-var`, `.font-body-var`, `.font-mono-var`):

1. **Bricolage Grotesque (`--font-display`, 3 slices)**: `bricolage-grotesque-var-{latin,latin-ext,vietnamese}.woff2` (`weight: 200 800`, `stretch: 75% 100%`). Powers heavy display headings, tabular peso totals (`₱`), and interactive pointer-driven variable width (`wdth: 75` to `100`) on landing hero characters.
2. **Instrument Serif (`--font-script`, 4 slices)**: `instrument-serif-400-{regular,italic}-{latin,latin-ext}.woff2` for editorial italic accents on `/` and customer screen subheadings.
3. **Manrope (`--font-body`, 6 slices)**: `manrope-var-{latin,latin-ext,vietnamese,greek,cyrillic,cyrillic-ext}.woff2` (`weight: 200 800`) for body copy, form controls, and operational tables.
4. **IBM Plex Mono (`--font-mono`, 10 slices)**: `ibm-plex-mono-{400-regular,500-medium}-{latin,latin-ext,vietnamese,cyrillic,cyrillic-ext}.woff2` for section eyebrows, HUD telemetry, catalog codes (`N°01`–`N°18`), order numbers (`MB-XXXX`), and SKU/timestamp ledgers.

### Pure-Vector Brand Marks, Icon Sprite & Spot Illustrations (`client/scripts/core/icons.js`)

`ensureIconSprite()` injects one hidden `<svg id="mb-icon-sprite">` per document containing:

- **3 Official Brand Symbol Variants**: `icon-mb-symbol` (brown/orange), `icon-mb-symbol-amber` (brown/gold, used in the Barba curtain and staff topbar), and `icon-mb-mono` (`currentColor`), alongside `client/assets/favicon.svg`, `icon.png`, `apple-icon.png`, and `opengraph-image.png`.
- **26 Handcrafted 24px UI Icons (`ico-*`)**: `ico-tray`, `ico-plus`, `ico-minus`, `ico-bin` (with animated `.ico-bin__lid`), `ico-chevron`, `ico-arrow-back`, `ico-arrow-right`, `ico-search`, `ico-close`, `ico-pin`, `ico-check` (`pathLength="1"` `.ico-check__path`), `ico-receipt`, `ico-counter`, `ico-delivery`, `ico-cash`, `ico-bag`, `ico-tag`, `ico-alert`, `ico-orders`, `ico-refresh`, `ico-offline`, `ico-info`, `ico-shield`, `ico-key`, `ico-logout`, and `ico-flame`.
- **Peelable `NEW` Sticker (`createNewStickerSvg`)**: 4-layer tilted vector sticker (`112×64`, `#ffe538` body, `#f6821f` peeled corner, `#6d3400` letters, `#2a1205` lift shadow) stamped onto the featured product (`Quadruple Monster Burger`) on `/` and `/order`.
- **6 Layered Spot Illustrations (`createSpotIllustration`, `240×160`)**: `empty-tray`, `empty-orders`, `offline-error`, `not-found`, `pickup-bag`, and `delivery-dispatch`.

---

## 3. Product Imagery and The Flame-Strip Counter Stage

### Optimized WebP Cutouts (`client/assets/products/`)

All 18 transparent product cutouts are shipped as 36 trimmed, aligned WebP files (`*-sm.webp` at ~280px wide and `*-lg.webp` at ~520px wide, ~1.4 MB combined across all 36 files). Image dimensions and calibration metadata (`smWidth`, `smHeight`, `lgWidth`, `lgHeight`, `alt`, `scale`, `offsetX`, `offsetY`, `shadowWidth`) live in Supabase `public.menu_items.image_meta` rather than hardcoded frontend arrays. Soft semi-transparent steam on **Hot Coffee** and **Hot Choco** and the right-extending cola cups/straws on **Combo 1: Crispy Duo Treat** remain intact, and every `<img>` sets explicit `width`, `height`, `srcset`, `sizes`, `decoding="async"`, and lazy loading below the fold to eliminate layout shift.

### The Flame-Strip Counter Stage (`createProductStage` in `client/scripts/core/ui-shell.js` & `client/styles/customer.css`)

Used across every product surface (landing `04`, `/order` featured & catalog cards, Product Detail sheet, `/cart` item rows & drink upsell, and empty states), **The Flame-Strip Counter Stage** (`.flame-stage`) frames each packaging cutout against a MenuBurger-native architectural band:

1. **Two-Tier Checkered Flame Band (`.flame-stage__band`)**: Spans `40–44%` height horizontally behind the product, framed by `2px solid var(--flame-brown)` top and bottom rules. Two stacked 6-column CSS grids (`.flame-stage__tier--top` and `.flame-stage__tier--bottom`) alternate `--flame-orange` (`#f6821f`) and `--flame-gold` (`#ffe538`) tiles separated by `1.5px solid var(--flame-band-line)`.
2. **Metadata, Grounding & Calibration**: Displays top-left monospace catalog code (`.flame-stage__code`, hidden on compact `.flame-stage--row` thumbnails), elliptical contact shadow (`.flame-stage__shadow` driven by `--shadow-w` and counter-shifted by `--stage-py`), calibrated packaging `<img>` (`.flame-stage__img` using `--img-scale`, `--img-offset-x`, `--img-offset-y`, and scroll parallax `--stage-py`), optional animated `NEW` sticker (`.flame-stage__sticker`), and `.flame-stage__soldout` pill (`opacity: 0.52; filter: grayscale(0.4)` on image when a branch marks an item sold out).
3. **Size & Host Variants**: `flame-stage--card`, `flame-stage--featured`, `flame-stage--detail`, `flame-stage--row`, `flame-stage--upsell`, `flame-stage--on-sheet`, plus category modifiers (`--burger`, `--combo`, `--drink`, `--hot-drink`, `--bottle`).

---

## 4. Unified Navigation, Barba.js Page Transitions, and Shared Motion System

### Barba.js Customer Router (`client/scripts/core/router-barba.js`)

All eight customer HTML documents wrap their body in `<body data-barba="wrapper">` and `<div data-barba="container" data-barba-namespace="...">` (`landing`, `branches`, `order`, `cart`, `checkout`, `order-status`, `orders`, `not-found`):

- **Curtain Wipe Transition (`mb-curtain-wipe`)**: Leaves via a `scaleY` bottom-origin wipe of `#mb-barba-curtain` displaying `#icon-mb-symbol-amber` + `"MenuBurger"`, invokes the active page controller's `cleanup()`/`unmount()`, resets scroll to `(0, 0)`, dynamically loads and mounts the next controller via `registerPageController()` + `PAGE_MODULES`, injects missing route stylesheets via `syncStylesheets()`, and reveals the next screen with a top-origin `scaleY: 0` wipe (`prefers-reduced-motion` skips the curtain animation cleanly).
- **Clean Landing Teardown & Return**: Leaving `/` cancels `heroRaf`, stops the loader, kills all GSAP tickers and `ScrollTrigger` instances, destroys `Lenis`, and disposes the Three.js `WebGLRenderer`, geometries, materials, and `ResizeObserver` via `scene3d.cleanup()`. Returning to `/` mounts a fresh landing instance cleanly.
- **Navigation Guards & bfcache**: `prevent` bypasses `/staff/*`, `/api/*`, external origins, `data-barba-prevent`, and same-page hash anchors (`#anatomy`, etc.). `navigateTo(url)` resolves relative paths via `new URL(url, window.location.origin).href` before calling `window.barba.go(...)`. A `pageshow` listener checks `ev.persisted` to remount cleanly after browser bfcache restores.

### Shared Motion Library (`client/scripts/core/motion.js`)

| Helper | Purpose |
| :--- | :--- |
| `isReducedMotion()` | Centralized `(prefers-reduced-motion: reduce)` check across all customer pages |
| `animateNumberTick(el, next, prev, fmt)` | Directional vertical numeral tick on item counts and peso totals |
| `flyElementToTarget(srcImg, targetEl)` | Parabolic arc flight clone from product cutout to cart target, followed by `settleTarget()` spring pulse |
| `flipReflow(container, mutateFn)` | FLIP layout animation when cart rows collapse or restore |
| `animateSheetDrag(sheet, handle, onDismiss)` | 1:1 pointer drag-to-dismiss on bottom sheets (`>= 96px` drag or fast flick `> 0.45 px/ms`) with spring snap-back |
| `animateSharedElementOpen(triggerImg, targetImg)` | FLIP shared-element zoom from menu card thumbnail into the Product Detail sheet stage |
| `attachStageParallax(rootEl)` | `IntersectionObserver`-gated `--stage-py` scroll parallax across `.flame-stage` elements |
| `animateNewSticker(stickerEl)` | One-shot GSAP `back.out(1.9)` physical stamp-in plus restrained scroll-driven `--sticker-tilt` |
| `revealTextWithSplitType(els, opts)` | Word-level GSAP `expo.out` entrance using vendored `SplitType`, with cleanup revert |
| `staggerCardsOnScroll(cards, opts)` | Above-the-fold immediate reveal + `IntersectionObserver` (`rootMargin: "140px 0px"`) + scroll/bottom safety fallback guaranteeing below-fold cards never stall at `opacity: 0` |
| `createSubpageLenis()` | Smooth subpage scrolling (`lerp: 0.1`) synced to `gsap.ticker` and `ScrollTrigger.update` (disabled under reduced motion) |

### Shared Customer Shell (`client/scripts/core/ui-shell.js` & `client/styles/customer.css`)

- **Sticky Customer Header (`.mb-header-host` + `mountCustomerHeader`)**: `.mb-header-host` stays `position: sticky; inset-block-start: 0; z-index: 40;` with solid `--cart-page-bg` backing so page content never scrolls behind the logo or controls. Displays brand mark (`/`), active branch button (`#ico-pin` + branch name opening `openBranchSwitcherSheet()`), `Orders` link, and Cart link (omitted on `/order`, `/cart`, and `/checkout` to preserve **single cart affordance** discipline).
- **Sheets & Feedback Primitives**: `openSheet` (bottom sheet on mobile, centered modal on desktop, `Escape`/backdrop/drag dismissal, focus restoration), `openConfirmSheet`, `openBranchInfoSheet` (displays branch address, phone, and delivery fee from the database), `openBranchSwitcherSheet` (previews cart conflicts before switching), `showToast` (with Undo action support), and `mountOfflineBanner` (`navigator.onLine` live status).

---

## 5. Landing Page Architecture (`/`)

### Visual Layering Stack (`client/styles/landing.css`)

| Layer | Selector | `z-index` | Positioning & Pointer Behavior | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| Backdrop | `.backdrop` | `0` | `fixed; inset: 0; pointer-events: none` | Dynamic section theme color, `.backdrop__fade` crossfade, 12-column CSS grid, subtle SVG noise |
| Story Sections | `section` | `1` | `position: relative` | `#hero`, `#anatomy`, `#layers`, `#spin`, `#finale` |
| 3D WebGL Canvas | `.webgl` | `3` | `fixed !important; inset: 0; height: 100lvh !important; pointer-events: none` | Three.js renderer for the 6-piece burger and instanced sesame seeds |
| Anatomy Callouts | `.labels` | `4` | `fixed; inset: 0; pointer-events: none` | 6 projected 2D DOM labels during `01 Ingredients` |
| Featured Showcase | `#order.order` | `5` | `position: relative; scroll-margin-top: var(--nav-h)` | Sits above `.webgl` while 3D burger/seeds vacate via `orderVacate` |
| Navigation & HUD | `.nav`, `.readout` | `10` | `fixed` (solid `--nav-bg` backing on `.nav`) | MenuBurger mark, section links (`Ingredients`, `Layers`, `Standard`, `Featured`, `My Orders`), live Cart count (`#nav-cart-count`), `"Order now"` CTA (`/order`), and left vertical telemetry (`N°00 Welcome`, `ROT 000°`, `00%`) |
| Custom Cursor | `.cursor` | `40` | `fixed; pointer-events: none` | Crosshair + coordinates + hovered layer calorie pill (`Inspect` / `${label} · ${kcal} cal`); hidden on coarse pointers |
| Preloader | `.loader` | `50` | `fixed; inset: 0; pointer-events: none` | `#2a1205` curtain with 800-particle 2D point cloud (`loader.js`), progress counter (`000`–`100`), caption (`Stacking 01/06 The Base` → `Ready to serve 06/06`), and upward `clip-path` wipe |

### Six Scroll Sections (`client/pages/index.html`, `client/scripts/landing/main.js`)

| Section | Trigger & Pinning | Theme | Behavior |
| :--- | :--- | :--- | :--- |
| `00 Welcome` (`#hero`) | `100svh`, unpinned | `#e8971c` | `.loader` lifts cleanly (`sessionStorage.menuburger_seen` shortens repeat visits from `2200ms` to `350ms`); 6 burger meshes fly in from `mulberry32(1967)` offsets; `MENUBURGER` splits into `MENU` / `BURGER` above and below the burger on narrow viewports. The header holds `"Order now"` (`/order`), while `.hero__cta` holds `"Inspect the 6 layers"` (`#anatomy`), preventing duplicate `/order` buttons on mobile. |
| `01 Ingredients` (`#anatomy`) | `top top`, `pin: true`, `+=200%` | `#e8971c` | Burger scales `-28%` and separates vertically; 6 projected `.label` callouts track each mesh edge; calorie counter counts `0 → 617 kcal` from `client/scripts/landing/content.js`. |
| `02 Layers` (`#layers`) | `top top`, `pin: true`, `+=500%` | `#f6e6c8` | Steps top-to-bottom (`01 Toasted Crown` → `06 Toasted Base`); active slice scales `+30%`, stays opaque, and spins while unselected slices fade to `0.18` true alpha transparency. |
| `03 Standard` (`#spin`) | `top top`, `pin: true`, `+=220%` | `#b81f14` | Burger re-centers, grows `+14%`, rotates `360°` Y; dual counter-scrolling marquees scrub horizontally; `.spin__statement` illuminates per-char (or per-word on coarse pointers). |
| `04 New on the grill` (`#order`) | `min-height: 100svh`, unpinned | `#e8971c` | Hydrated live via `fetchBootstrap()` (`GET /api/public/bootstrap`) rendering `Quadruple Monster Burger` (`₱249`) on the **Flame-Strip Counter Stage** with animated `NEW` sticker, `"Order this burger"` (`/order?item=mb-b04`), and `"Browse full menu"` (`/order`). `orderVacate` clears the 3D burger and seeds completely while `#order { z-index: 5 }` guarantees zero overlap. |
| `05 MenuBurger` (`#finale`) | `top top`, `pin: true`, `+=160%` | `#2a1205` | Burger enters left (`-H`) with staggered `easeBack3d` lag, rolls left-to-right (`rz: -2π * y`), flipping `.is-in` across all 10 characters of `MENUBURGER` as `screenX > charItem.cx`. |

---

## 6. Customer Storefront Screens

Every screen loads live branch and menu data from Supabase via `client/scripts/core/api.js`.

### 1. Branch Selection Gate (`/branches` — `branches.html`, `branches.css`, `branches-page.js`)
- Fetches active branches from `GET /api/public/branches` and displays both branches with their addresses:
  - **Tunasan Branch**: `Parkhomes Subdivision, 2518 Big Bend, Tunasan, Muntinlupa, 1773 Metro Manila`
  - **Biñan Branch**: `119 Gonzales Street, Biñan, Laguna`
- Preserves incoming `?next=` intent (e.g., `/order?item=mb-b04` or `/checkout`) after selecting a branch, persists to `menuburger_branch_v2`, and displays a conflict confirmation sheet if switching branches while the cart has items.

### 2. Counter Menu & Product Detail (`/order` — `order.html`, `order.css`, `order-page.js`)
- **Branch Gate**: Redirects immediately to `/branches?next=...` if no branch is selected.
- **Editorial Hero & Featured Spread**: Displays SplitType-revealed heading, branch switcher/info bar, and the featured item (`Quadruple Monster Burger`) on a large Flame-Strip stage with animated `NEW` sticker.
- **Sticky Category Bar & Instant Search**: Category tabs (`01 Burgers`, `02 Combos and Promos`, `03 Drinks`) with active high-contrast dark pill + gold text (`#ffe538`), paired with instant client-side filtering across product names, taglines, ingredients, and combo includes.
- **Flame-Strip Catalog & Product Detail Sheet**: Renders all 18 branch-available products with `staggerCardsOnScroll()` and `attachStageParallax()`. Simple items morph `"Add"` in place into a `- 1 +` stepper and launch `flyElementToTarget()`. Tapping any card or customizable item (**Bottled Water** Small/Big, **Hot Coffee** Sugar/Milk/Creamer add-ins, or burgers with removable ingredients) opens the draggable Product Detail sheet with `animateSharedElementOpen()`, special request input (`<= 100` chars, counter at `75+`), quantity stepper (`1–20`), and live price CTA. Sold-out items display the `.flame-stage__soldout` badge and cannot be added.
- **Single Cart Affordance**: Compact slide-up bottom bar on mobile/tablet (`itemCount > 0`), desktop right-hand tray column on wide screens.

### 3. Cart Review Screen (`/cart` — `cart.html`, `cart.css`, `cart-page.js`)
- **Dedicated Review Step**: Sits as step 2 of the 3-step journey (`1 Menu → 2 Cart → 3 Checkout`).
- **Tray Ledger & Inline Customization**: Each line renders on a compact `.flame-stage--row` with quantity steppers (`1–20`, bin icon at `1`, quiet cap notice at `20`), FLIP reflow, 5-second Undo toast/banner on line removal or `"Clear order"`, and expandable Customize drawers (variant switching with automatic line merging, removable ingredients, Hot Coffee add-ins, special requests).
- **Drink Upsell Rail**: Appears horizontally with `.flame-stage--upsell` cards only when the cart has food items and zero drinks.
- **Server-Validated Discounts**: Promo codes validate live against `POST /api/public/discounts/validate` (checking active status, date windows, branch scope, and minimum spend). Selecting **Senior Citizen** or **PWD** clears/disables promo codes (non-stackable), applies the statutory RA 9994 / RA 10754 calculation (`20%` off VAT-exempt subtotal, `12%` VAT removed to `₱0`), and updates the live receipt ledger.
- **Single Checkout CTA**: `"Proceed to Checkout"` (`<a href="/checkout">`) navigates via Barba; mobile sticky checkout bar suppresses itself whenever the in-flow summary CTA is visible.

### 4. Dedicated Checkout Screen (`/checkout` — `checkout.html`, `checkout.css`, `checkout-page.js`)
- **Route Guards**: Redirects to `/branches?next=/checkout` if no branch is selected, or `/order` if the cart is empty.
- **Fulfillment & Payment Rules**:
  - **Delivery**: Locks payment method strictly to **Cash** (`cash`); mounts required **Delivery Address** (`10–240` chars), optional **Landmark / Delivery Instructions** (`<= 120` chars), and optional **Prepare change for** (`cashChangeFor` quick peso chips + input validated `>= orderTotal` and `<= 100000`). Shows the branch-configured delivery fee from the database.
  - **Pick-up**: Allows choice between **Cash** (`cash`) and **Pay at the Counter** (`pay_at_counter`), displays the selected branch's pick-up address, and hides delivery-only fields.
- **Customer Details, Validation & Idempotency**: Validates Customer Name (`2–40` chars) and Philippine Mobile (`09XXXXXXXXX` or `+639XXXXXXXXX`) using non-color-only errors (`#ico-alert`, bold inline message, `aria-invalid="true"`, auto-scroll/focus to first error). Generates a unique `idempotencyKey` per checkout attempt so refreshes, Back navigation, or double-clicks never create duplicate orders.
- **Atomic Submission**: Posts to `POST /api/public/orders`, saves `{ orderNumber, trackingToken }` to `menuburger_order_tokens_v3` and customer preferences (`customerName`, `mobile`, `deliveryAddress`, `deliveryLandmark`) to `menuburger_prefs_v3`, clears the cart, and routes to `/order-status?order=MB-XXXX&token=...`.

### 5. Order Confirmation & Live Tracking (`/order-status` — `order-status.html`, `post-order.css`, `order-status-page.js`)
- Loads order state live via `GET /api/public/orders/:orderNumber?token=...` (idempotent on refresh/Back; shows recovery state if order/token is missing or invalid).
- **Mode-Specific Status Spine**:
  - **Pick-up (5 steps)**: `Order Placed → Received → Preparing → Ready for Pick-up → Completed` (paired with `pickup-bag` vector art and branch pick-up address).
  - **Delivery (6 steps)**: `Order Placed → Received → Preparing → Ready for Delivery → Out for Delivery → Completed` (paired with `delivery-dispatch` vector art, delivery address/landmark, and cash-change note if provided).
- Polls live status automatically while active; shows `"Cancel Order"` **only while `status === "placed"`** (backed by `openConfirmSheet()` -> `POST /api/public/orders/:orderNumber/cancel`, confirming deducted branch inventory was restored); displays itemized thermal receipt, VAT/discount breakdown, and `"Reorder"`.

### 6. My Orders (`/orders` — `orders.html`, `orders-page.js`) & Branded 404 (`/404` — `404.html`)
- `/orders` batches saved device order tokens via `POST /api/public/orders/lookup` to display live database statuses, `"Track / Receipt"` links, branch-aware `"Reorder"` (skipping unavailable/sold-out items with toast feedback), `empty-orders` illustration when empty, and `"Clear saved personal details"` (clearing `menuburger_prefs_v3` without deleting order tokens).
- `/404` returns HTTP `404` with the `not-found` spot illustration and recovery links (`/order`, `/`, `/orders`).

---

## 7. Staff Operations Frontend (`/staff/login` & 7 Role Workspaces)

Staff screens live under `client/pages/staff/` and `client/scripts/staff/`, styled by `client/styles/staff.css`. None of these routes are linked from customer navigation.

### Shared Staff Infrastructure
- **`client/pages/staff/login.html` + `client/scripts/staff/login.js`**: Dedicated authentication gate accepting username or email + password, showing lockout (`423`) and inactive (`403`) errors, and auto-redirecting authenticated staff to their role's `homePath`.
- **`client/scripts/staff/staff-api.js`**: Wraps `fetch(..., { credentials: "same-origin" })`, caches the session `csrfToken` from `/api/auth/me` or `/api/auth/login`, automatically attaches `X-CSRF-Token` on all non-GET/HEAD requests, and redirects to `/staff/login` on `401`.
- **`client/scripts/staff/staff-shell.js`**: Verifies `expectedRole` via `initStaffWorkspace(expectedRole)`, renders `.staff-topbar` with `#icon-mb-symbol-amber`, role chip, scope chip (`Chain-Wide` or assigned branch name), user display name (`@username`), Change Password modal (enforcing 12-char complexity & 5-password history), and Sign Out button (`POST /api/auth/logout`).

### Implemented Role Portals

| Role | Route & Script | Scope | Implemented Workspace Tabs & Capabilities |
| :--- | :--- | :--- | :--- |
| **Administrator** | `/staff/admin` (`admin.js`) | Chain-Wide | **8 tabs**: `Overview & Reports`, `Employees` (create, role/branch reassign, activate/deactivate, unlock), `Branches` (edit address, phone, delivery fee), `Menu & Prices` (edit item base price, Bottled Water variant prices, featured/new/active flags, branch overrides), `Discounts` (create/toggle/delete promos), `Approvals` (review large inventory adjustments), `Orders` (chain-wide status control & cancel), `Audit & Price Logs`. |
| **Branch Manager** | `/staff/manager` (`manager.js`) | Single Branch | **6 tabs**: `Branch Overview`, `Approvals` (approve/reject branch pending large inventory adjustments), `Orders` (branch order management & cancel), `Branch Menu` (toggle branch availability/sold-out & price overrides + branch settings), `Branch Discounts` (branch-scoped promos), `Staff & Audit` (branch staff directory, price logs, branch audit logs). |
| **Cashier** | `/staff/cashier` (`cashier.js`) | Single Branch | **5 tabs**: `Incoming (Placed)`, `In Kitchen`, `Ready for Hand-off / Dispatch`, `Out for Delivery`, `Completed & Cancelled`. Confirms placed orders (`placed → received`), dispatches delivery orders (`ready_for_delivery → out_for_delivery`), completes pick-up/delivery orders with cash tendered & change calculation (`completed`), and cancels with required reason. |
| **Kitchen Staff** | `/staff/kitchen` (`kitchen.js`) | Single Branch | **3 filter tabs**: `All Active Tickets`, `Delivery`, `Pick-up`. Displays live queue KPIs (`Waiting in Queue`, `Currently Preparing`, `Ready for Counter / Dispatch`), customization exclusions/add-ins/special requests, and advances `received → preparing → ready_for_pickup \| ready_for_delivery`. |
| **Inventory Staff** | `/staff/inventory` (`inventory.js`) | Single Branch | **4 tabs**: `Branch Stock` (SKU levels & low-stock row highlights), `Submit Adjustment` (mandatory reason; automatically flags large deltas `>= large_adjustment_threshold` for manager approval), `Receive Purchase Orders` (one-click atomic stock receipt for branch POs), `BOM Recipes & Transactions` (menu item BOM view + full stock movement ledger). |
| **Procurement Officer** | `/staff/procurement` (`procurement.js`) | Chain-Wide | **3 tabs**: `Low-Stock Monitor` (chain-wide branch reorder alerts), `Purchase Orders` (create multi-line POs per branch/supplier, approve, cancel, receive), `Suppliers` (create & edit supplier records). |
| **Accountant** | `/staff/accountant` (`accountant.js`) | Chain-Wide | **4 tabs**: `Financial Summary` (branch filter, Net Sales, Completed Revenue, Discounts, 12% VAT Included, SC/PWD Exempt count, PO Spend, order-type & payment breakdowns, and live **Export CSV** download via `/api/staff/reports/export.csv`), `Order Ledger`, `Price Change Audit`, `System Audit Log`. |

---

## 8. Critical Regression Guardrails

Preserve every invariant below during future changes:

1. **Draco Web Worker & GLB Texture CSP + 12s Load Timeout**: `server/middleware/securityHeaders.js` must retain `worker-src 'self' blob:`, `child-src 'self' blob:`, and `connect-src 'self' blob: data:` so `DRACOLoader` Web Workers and `GLTFLoader` embedded texture fetches never stall `.loader`. `client/scripts/landing/burger3d.js` keeps a 12-second `loadTimeoutId` fallback guard (cleared on `onLoad`, `onError`, and `cleanup()`), and `initLoader({ root, onReady })` scopes DOM queries to the active Barba container.
2. **Unselected Layer Alpha Transparency & Dual-Variant Shader Pre-Compilation (`#layers`)**: `client/scripts/landing/burger3d.js` pre-compiles shaders twice at startup (`transparent = true, depthWrite = false` then opaque `transparent = false, depthWrite = true`) and toggles `targetOpacity = (1 - 0.82 * fadeOut) * orderVisibility` per frame (`shouldBeTransparent = targetOpacity < 0.995`) without emissive tinting.
3. **3D Scroll Size Stability & Mobile Toolbar Compensation**: Container-driven sizing via `getContainerSize()`, `renderer.setSize(canvasW, canvasH, false)`, guarded `onResize` + `ResizeObserver`, `toolbarOffset` world-unit centering, first-frame `hasInitializedState` snap, `ScrollTrigger.config({ ignoreMobileResize: true })`, and post-`document.fonts.ready` refresh.
4. **Landing `#order` Clearance & Single Mobile Hero CTA**: `orderVacate` fades 3D burger pieces and seeds across `#order` while `#order { z-index: 5 }` stays above `.webgl` (`z-index: 3`). `.hero__cta` points to `#anatomy` while `.nav` carries `"Order now"` (`/order`).
5. **Canonical 1-Line Importmap & CSP SHA-256 Hash**: All 8 customer HTML pages share the exact single-line `<script type="importmap">` whose digest `'sha256-KWcuoEeR1ZrjbQShI1N6CVrBvP7PlrE72/Ld3IYV2Wo='` is allowlisted in `script-src`. Do not alter whitespace inside this tag without updating the hash.
6. **Customer Storefront Layout & Motion Invariants**: `.mb-header-host { position: sticky; inset-block-start: 0; z-index: 40; }`, high-contrast `.order-cat-btn.is-active` (`#ffe538` text on dark espresso), `staggerCardsOnScroll()` `IntersectionObserver` + scroll-bottom safety, semantic `<a href="/checkout">` + absolute URL resolution in `navigateTo()`, `white-space: nowrap` on `.co-journey` steps and `/order-status` order numbers, and zero comments in owned files.

---

## 9. Vendored Libraries (`client/vendor/` & `client/utils/`)

| File | Library & Version | Where Loaded |
| :--- | :--- | :--- |
| `client/vendor/three.module.js` | Three.js `r170` *(retains `@license`)* | `/` only (via importmap) |
| `client/vendor/GLTFLoader.js`, `DRACOLoader.js` + `client/utils/BufferGeometryUtils.js` | Three.js Addons & Utilities | `/` only |
| `client/vendor/gsap.min.js`, `ScrollTrigger.min.js` | GSAP `3.12.5` *(retain `@license`)* | Customer routes |
| `client/vendor/SplitText.js` | GSAP SplitText `3.15.0` | `/` only (register via `gsap.registerPlugin(ScrollTrigger, SplitText)` before `SplitText.create`) |
| `client/vendor/split-type.min.js` | SplitType | Customer routes |
| `client/vendor/lenis.min.js` | Lenis `1.1.18` | Customer routes |
| `client/vendor/barba.umd.js` | Barba.js UMD | Customer routes |

*(Staff portals under `/staff/*` load none of these vendor scripts.)*
