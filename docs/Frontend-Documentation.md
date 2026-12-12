# MenuBurger — Frontend Documentation

## 1. Overview and Three-Tier Frontend Architecture

This document describes the complete Version 2 frontend residing in `client/` for **MenuBurger**, the customer storefront and staff operations frontend for the multi-branch **MenuBurger** ordering and operations platform.

MenuBurger is built as a **framework-free, bundler-free web application** using vanilla HTML5, CSS3, and browser-native ES modules (`<script type="module">`) served by a zero-dependency Node.js server (`server/app.js` / `server/index.js`, adapted for Vercel Serverless Functions via `api/index.js`) backed by **Supabase PostgreSQL** and **Supabase GoTrue Auth**. Every runtime asset—23 verified `.woff2` typography subsets, 36 trimmed unpackaged WebP product cutouts (`client/assets/products/`), official SVG/PNG brand marks, `client/models/burger.glb`, Draco WebAssembly/JS decoders, and all vendored animation/3D/routing libraries—is self-hosted locally with **zero external runtime requests**.

The frontend is organized into three cleanly separated tiers:

1. **3D Editorial Landing Showcase (`/`, `client/pages/index.html`)**: A six-section scroll-choreographed 3D burger experience powered by Three.js `r170` (`GLTFLoader` + `DRACOLoader` Web Workers), GSAP `3.12.5` (`ScrollTrigger` + `SplitText 3.15.0`), `SplitType`, `Lenis 1.1.18`, `Barba.js`, a procedural 800-particle 2D canvas preloader (`client/scripts/landing/loader.js`), a responsive desktop/tablet top nav + mobile floating bottom nav, and a synchronous-plus-hydrated `04 · New on the grill` transparent featured showcase.
2. **Atelier-Redesigned Customer Storefront, Accounts & Post-Order Screens (`/branches`, `/order`, `/cart`, `/checkout`, `/order-status`, `/orders`, `/account`, `/login`, `/signup`, `/settings`, `/404`)**: Eleven customer screens unified under `sync: true` Barba.js directional transitions (`client/scripts/core/router-barba.js`) with GSAP, ScrollTrigger, Lenis, and SplitType motion, sharing `client/styles/tokens.css`, `client/styles/customer.css`, `client/scripts/core/ui-shell.js`, `client/scripts/core/icons.js`, `client/scripts/core/motion.js`, `client/scripts/core/scroll-lock.js`, `client/scripts/core/cart-store.js`, and `client/scripts/core/customer-auth.js`. None of these eleven routes execute Three.js, WebGL, `burger.glb`, or `/draco/`—the 3D model belongs exclusively to `/`. All twelve customer HTML pages carry an identical canonical 1-line `<script type="importmap">` solely so Barba soft transitions entering `/` resolve Three.js imports cleanly under Content Security Policy.
3. **Dedicated Staff Operations Workspaces (`/staff/login`, `/staff/{admin,manager,cashier,kitchen,inventory,procurement,accountant}`)**: Eight lightweight operational pages sharing `client/styles/staff.css`, `client/scripts/staff/staff-shell.js`, and `client/scripts/staff/staff-api.js`. Staff pages load zero 3D, Lenis, GSAP, or Barba overhead, enforce a stricter Staff CSP with `Referrer-Policy: no-referrer`, are gated server-side by role, and are never linked from customer navigation.

---

## 2. Design System, Typography, Color Architecture, and Pure-Vector Assets

### Color Tokens & Atelier Surface Hierarchy (`client/styles/tokens.css`)

MenuBurger pairs its brand colors (`--brand-primary: #ffe538`, `--brand-secondary: #f6821f`, `--brand-brown: #6d3400`) with warm-parchment page surfaces, deep espresso structural hero/ledger panels (`--slab-espresso: #2a1205`), and saturated flavor-coded product slabs so transparent unpackaged food photography stands out with high contrast and zero white/cream boxes:

| Token Group | Key Tokens & Values | Role |
| :--- | :--- | :--- |
| **Brand Palette** | `--brand-primary: #ffe538`, `--brand-secondary: #f6821f`, `--brand-brown: #6d3400`, `--bg: #e8971c`, `--ink: #2a1205`, `--cream: #fff2dc`, `--ketchup: #b81f14` | Official brand marks, landing section themes, tilted status ribbons, and the peelable `NEW` sticker |
| **Customer Surfaces** | `--cart-page-bg: #f6e6c8`, `--cart-sheet: #fff2dc`, `--cart-band: #ecd9b8`, `--cart-well: #f3e2c4`, `--cart-well-hover: #e8d2ad`, `--cart-well-active: #dfc59c`, `--cart-input-bg: #fff2dc`, `--cart-input-sheet-bg: #f6e6c8` | Warm parchment canvas, elevated ticket/profile/settings panels, and tactile controls |
| **Atelier Product Slabs & Grid** | `--flame-stage-bg: transparent`, `--flame-stage-canvas: #f6e6c8`, `--slab-gold: #e8971c`, `--slab-flame: #f6821f`, `--slab-grill: #6d3400`, `--slab-crimson: #b81f14`, `--slab-espresso: #2a1205`, `--grid-hairline: rgba(42,18,5,0.065)`, `--grid-hairline-dark: rgba(255,242,220,0.08)` | Saturated flavor-coded product slabs, transparent landing/hero cutout stages, and architectural vertical column hairlines |
| **Ink, CTA & Feedback** | `--cart-ink: #2a1205`, `--cart-ink-brand: #6d3400`, `--cart-ink-muted: #5e3c20`, `--cart-ink-inverse: #fff2dc`, `--cart-cta-bg: #2a1205`, `--cart-cta-hover: #421d09`, `--cart-cta-disabled: #8f775d`, `--cart-error: #b81f14`, `--cart-error-surface: #f7dfd4`, `--cart-success: #6d3400`, `--cart-success-surface: #f3e2c4` | High-contrast espresso typography, primary action buttons, and accessible validation/status feedback |
| **Landing Section Themes** | Intro/Ingredients/Order `#e8971c` (`#2a1205` ink); Layers `#f6e6c8` (`#2a1205` ink); Standard `#b81f14` (`#fff2dc` ink, `theme-dark`); Finale `#2a1205` (`#fff2dc` ink, `theme-dark`) | Crossfaded via `.backdrop__fade` and synchronized to `--nav-bg` on `.nav` |
| **Layout, Radii & Motion** | `--cart-max-width: 1200px`, `--cart-header-height: 64px`, `--nav-height: 64px`, `--radius-xs: 8px`..`--radius-l: 24px`, `--radius-pill: 999px`; `--dur-instant: 110ms`, `--dur-micro: 200ms`, `--dur-standard: 300ms`, `--dur-emphasized: 440ms`, `--dur-cinematic: 620ms`, `--dur-undo: 5000ms`, `--stagger-step: 42ms`; `--ease-standard`, `--ease-decel`, `--ease-accel`, `--ease-spring` | Unified geometry and timing; durations collapse to `1ms` (`--stagger-step: 0ms`) under `@media (prefers-reduced-motion: reduce)` or user Settings preference; `@media (forced-colors: active)` preserves borders and active indicators |

### Self-Hosted Typography (`client/media/`)

All 23 `.woff2` files in `client/media/` carry verified descriptive filenames with metric-overridden fallback `@font-face` rules and semantic `<html>` classes (`.font-display-var`, `.font-script-var`, `.font-body-var`, `.font-mono-var`):

1. **Bricolage Grotesque (`--font-display`, 3 slices)**: `bricolage-grotesque-var-{latin,latin-ext,vietnamese}.woff2` (`weight: 200 800`, `stretch: 75% 100%`). Powers display headings, tabular peso totals (`₱`), and pointer-driven variable width (`wdth: 75`–`100`) on landing hero characters. Display hero titles on customer pages use relaxed width and tracking (`"wdth" 84–94`, `letter-spacing: -0.015em` to `0.015em`) to prevent condensed glyph collisions.
2. **Instrument Serif (`--font-script`, 4 slices)**: `instrument-serif-400-{regular,italic}-{latin,latin-ext}.woff2` for italic editorial subheadings on `/` and customer heroes.
3. **Manrope (`--font-body`, 6 slices)**: `manrope-var-{latin,latin-ext,vietnamese,greek,cyrillic,cyrillic-ext}.woff2` (`weight: 200 800`) for body copy, form inputs (`>= 16px` to prevent iOS/Android auto-zoom), and operational tables.
4. **IBM Plex Mono (`--font-mono`, 10 slices)**: `ibm-plex-mono-{400-regular,500-medium}-{latin,latin-ext,vietnamese,cyrillic,cyrillic-ext}.woff2` for navigation rails, section eyebrows, HUD telemetry, catalog codes (`N°01`–`N°18`), order numbers (`MB-XXXX`), and ticket timestamps.

### Pure-Vector Brand Marks, Icon Sprite & Spot Illustrations (`client/scripts/core/icons.js`)

`ensureIconSprite()` injects one hidden `<svg id="mb-icon-sprite">` per document containing:

- **3 Official Brand Symbol Variants**: `icon-mb-symbol` (brown/orange), `icon-mb-symbol-amber` (brown/gold, used on staff topbar and account pass), and `icon-mb-mono` (`currentColor`), alongside `client/assets/favicon.svg`, `icon.png`, `apple-icon.png`, and `opengraph-image.png`.
- **40 Handcrafted 24px UI Icons (`ico-*`)**: `ico-tray`, `ico-plus`, `ico-minus`, `ico-bin` (animated `.ico-bin__lid`), `ico-chevron`, `ico-arrow-back`, `ico-arrow-right`, `ico-search`, `ico-close`, `ico-pin`, `ico-check` (`pathLength="1"` `.ico-check__path`), `ico-receipt`, `ico-counter`, `ico-delivery`, `ico-cash`, `ico-bag`, `ico-tag`, `ico-alert`, `ico-orders`, `ico-refresh`, `ico-offline`, `ico-info`, `ico-shield`, `ico-key`, `ico-logout`, `ico-flame`, `ico-home`, `ico-menu-grid`, `ico-user`, `ico-settings`, `ico-mail`, `ico-lock`, `ico-eye`, `ico-eye-off`, `ico-phone`, `ico-edit`, `ico-help`, `ico-motion`, `ico-clock`, and `ico-check-circle`.
- **Peelable `NEW` Sticker (`createNewStickerSvg`)**: 4-layer tilted vector sticker (`112×64`, `#ffe538` body, `#f6821f` peeled corner, `#6d3400` letters, `#2a1205` lift shadow) stamped onto the featured product (`Quadruple Monster Burger`) on `/` and `/order`.
- **6 Layered Spot Illustrations (`createSpotIllustration`, `240×160`)**: `empty-tray`, `empty-orders`, `offline-error`, `not-found`, `pickup-bag`, and `delivery-dispatch`.

---

## 3. Product Imagery and Atelier Saturated Product Stage

### Unpackaged Optimized WebP Cutouts (`client/assets/products/`)

All 18 transparent product cutouts are shipped as 36 trimmed, aligned WebP files (`*-sm.webp` and `*-lg.webp`), updated in Round 1/Round 2 to use clean unpackaged transparent food cutouts for burgers and combos while preserving semi-transparent steam on **Hot Coffee** and **Hot Choco** and full cola cups on **Combo 1: Crispy Duo Treat**. Image dimensions and calibration metadata (`smWidth`, `smHeight`, `lgWidth`, `lgHeight`, `alt`, `scale`, `offsetX`, `offsetY`, `shadowWidth`, `hasBakedShadow`) live in Supabase `public.menu_items.image_meta` (updated in migration `008`), with explicit `width`, `height`, `srcset`, `sizes`, `decoding="async"`, lazy loading below the fold, and automatic SHA-256 content-hash query versioning (`?v=<8hex>`) applied by `server/routes/public.js` (plus matching hashes on `DEFAULT_FEATURED_ITEM` in `client/scripts/landing/main.js`) so updated cutouts immediately bypass browser and CDN caches.

### Atelier Product Stage (`createProductStage` in `client/scripts/core/ui-shell.js` & `client/styles/customer.css`)

In Round 2, all light cream/white framing boxes behind burger cutouts were eliminated across every surface in favor of saturated, palette-native staging (`.flame-stage`):

1. **Flavor-Coded Saturated Slabs (Menu Cards & 50/50 Product Sheet)**: Deterministic per-item tone assignment (`--tone-gold`, `--tone-flame`, `--tone-grill`, `--tone-crimson`; combos default to `flame`, drinks to `grill`) frames each transparent cutout directly on bold color slabs with a radial halo aura (`.flame-stage__halo`), elliptical contact shadow (`.flame-stage__shadow`), and top-left display code (`.flame-stage__code`).
2. **Circular Halo Discs (Cart Rows, Drink Upsell & Order Status Hero)**: Compact `.flame-stage--row` and `.flame-stage--upsell` stages seat cutouts cleanly over circular warm amber/gold discs inside espresso or cream rows—never inside flat white rectangles.
3. **Transparent Featured Stage (Landing `#order` & `/order` Z-Hero)**: `.flame-stage--featured` sets `--flame-stage-bg: transparent` (`rgba(0, 0, 0, 0)`) so the `Quadruple Monster Burger` floats seamlessly over the landing orange grid or the `/order` espresso Z-hero with a soft yellow aura, contact shadow, `N°04` badge, and animated `NEW` sticker.

---

## 4. Unified Navigation, Seamless `sync: true` Barba.js Transitions, and Shared Motion

### Zero Tap Highlight & Accessible Keyboard Focus (`tokens.css`, `customer.css`)

- Global `-webkit-tap-highlight-color: transparent` removes default mobile browser blue tap flashes across every bottom-nav tab, button, card, stepper, pill, and icon control.
- Keyboard accessibility is preserved with MenuBurger-palette `:focus-visible` outlines (`2px solid` espresso ink on light surfaces, `2px solid #ffe538` gold on dark espresso surfaces and `.mb-bottom-nav`), appearing only for keyboard navigation.

### Dual-Tier Responsive Navigation (`client/scripts/core/ui-shell.js`, `client/styles/customer.css`)

1. **Floating Mobile Bottom Navigation (`.mb-bottom-nav`, active on `(max-width: 767px) and (min-height: 501px)`)**:
   - Persistent espresso dock pinned at the bottom (`z-index: 80`) with a sliding gold pill indicator (`.mb-bottom-nav__indicator`) across 5 tabs: **Home (`/`)**, **Menu (`/order`)**, **Cart (`/cart`)**, **Orders (`/orders`)**, and **Account (`/account`)**.
   - **Live Cart Affordance**: The Cart tab displays a numeric badge (`#mb-bottom-cart-count`) and switches its sub-label from `"Cart"` to the live peso total whisper (reflecting post-promo total when a promo is active, e.g., `₱247`) with a spring pulse animation whenever items are added—eliminating the need for crowded floating `"View Cart"` / `"Checkout"` bars above the dock.
   - **Smart Visibility**: Automatically hides via CSS transform/opacity on focused linear flows (`/checkout`, `/login`, `/signup`), while an on-screen mobile keyboard is open (`visualViewport` height drop `> 140px`), while a modal sheet holds a scroll lock (`html.mb-scroll-locked`), and during the cold initial landing preloader (`html.mb-loader-active`).
2. **Unified Desktop & Tablet Top Header (`.mb-header`, `>= 768px` and landscape `max-height: 500px`)**:
   - Sticky single-row bar (`64px` height, solid `--cart-page-bg` backing) uniting the MenuBurger brand mark + active branch pill (`openBranchSwitcherSheet`), a centered UND-style uppercase mono navigation rail (`HOME`, `MENU`, `ORDERS`, `ACCOUNT`/`SIGN IN` or authenticated first name), and a right-side Bucks utility tile cluster (`CART` with live badge + `SETTINGS` gear button).
   - Active underlines map nested routes accurately (`/branches → MENU`, `/order-status → ORDERS`, `/login` & `/signup → ACCOUNT`). On portrait mobile (`<= 767px`), the center rail and desktop Cart tile collapse out so `.mb-header` stays lightweight (brand mark, compact branch pill, and Settings gear).

### Seamless `sync: true` Barba.js Transitions (`client/scripts/core/router-barba.js`)

All twelve customer HTML pages wrap their body in `<body data-barba="wrapper">` and `<div data-barba="container" data-barba-namespace="...">` (`landing`, `branches`, `order`, `cart`, `checkout`, `order-status`, `orders`, `account`, `login`, `signup`, `settings`, `not-found`):

- **Zero-Blank-Frame Directional Slide (`mb-directional-slide`, `sync: true`)**: Replaces the retired solid `#mb-barba-curtain` wipe (which caused dark-brown blank flashes on mobile). Direction (`+1` forward, `-1` backward) is derived from `ROUTE_RANK` (`landing: 0` → `branches/order: 1` → `cart/checkout: 2` → `orders/order-status: 3` → `account/login/signup: 4` → `settings/not-found: 5`).
  - `beforeLeave`: Closes active overlays via `closeAllOverlays()`, updates `.mb-bottom-nav` active tab immediately, preloads target CSS (`preloadStylesheets`) and JS controller (`resolveController`) while the outgoing view stays visible, and tears down the outgoing page controller cleanly.
  - `leave` & `enter` (parallel via `sync: true`): Pins `data.current.container` (`position: fixed; z-index: 1; pointer-events: none`) preserving scroll offset and slides it out (`x: -16 * dir, opacity: 0, 0.22s`), while resetting scroll to `(0, 0)` and mounting/sliding `data.next.container` (`position: relative; z-index: 2`) from `{ x: 22 * dir, opacity: 0.38 }` to `{ x: 0, opacity: 1, 0.24s }`. At every frame at least one container stays visible (`opacity >= 0.38`), eliminating empty dark frames.
  - `after`: Removes the outgoing container, prunes unused route stylesheets (`pruneStaleStylesheets`, always keeping `customer.css`), and runs a restrained `[data-enter]` stagger on incoming cards.
- **Scroll-Lock Coordinator (`client/scripts/core/scroll-lock.js`)**: Reference-counted overlay & Lenis scroll lock (`acquireScrollLock`, `registerOverlay`, `closeAllOverlays`, `forceReleaseAllScrollLocks`) preventing stuck scroll locks across sheets, Escape dismissal, `popstate`, and Barba transitions.
- **Shared Motion Helpers (`client/scripts/core/motion.js`)**: Respects both OS `prefers-reduced-motion` and the user's explicit in-app motion setting (`menuburger_ui_prefs_v1`: `system`, `full`, or `reduced`), providing `animateNumberTick`, `flyElementToTarget`, `flipReflow`, `animateSheetDrag`, `animateSharedElementOpen`, `attachStageParallax`, `animateNewSticker`, `revealTextWithSplitType`, `staggerCardsOnScroll`, and `createSubpageLenis`.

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
| Top Navigation & HUD | `.nav`, `.readout` | `10` | `fixed` (solid `--nav-bg` backing on `.nav`) | Unified MenuBurger landing header (`Ingredients`, `Layers`, `Standard`, `Featured`, `My Orders`, live Cart count, `"Order now"` CTA) and vertical telemetry (`N°00 Welcome`, `ROT 000°`, `00%`) |
| Custom Cursor | `.cursor` | `40` | `fixed; pointer-events: none` | Crosshair + coordinates + hovered layer calorie pill; hidden on coarse pointers |
| Preloader | `.loader` | `50` | `fixed; inset: 0; pointer-events: none` | `#2a1205` curtain with 800-particle 2D point cloud (`loader.js`), progress counter (`000`–`100`), caption (`Stacking 01/06 The Base` → `Ready to serve 06/06`), and upward `clip-path` wipe |
| Mobile Bottom Dock | `.mb-bottom-nav` | `80` | `fixed` (mobile portrait only) | Hidden behind `html.mb-loader-active` on cold splash; pinned at `0px` delta on same-session Barba returns |

### Six Scroll Sections & Round 2 Landing Fixes (`client/pages/index.html`, `client/scripts/landing/main.js`)

| Section | Trigger & Pinning | Theme | Behavior & Round 2 Fixes |
| :--- | :--- | :--- | :--- |
| `00 Welcome` (`#hero`) | `100svh`, unpinned | `#e8971c` | Cold visit plays the 2.2s splash while `mb-loader-active` keeps `.mb-bottom-nav` hidden; repeat Barba returns within the same session (`sessionStorage.menuburger_seen === "1"`) hide `.loader` immediately without toggling `mb-loader-active` so `.mb-bottom-nav` has `0px` vertical jump. **Mobile CTA physical removal**: `syncHeroCta()` bound to `matchMedia("(max-width: 767px) and (min-height: 501px)")` physically removes `.hero__cta` (`"Inspect the 6 layers"`) from the DOM on portrait mobile (leaving zero reserved space) and dynamically re-attaches it with magnetic + Lenis scroll bindings on desktop and landscape (`844×390`, `1280×800`), cleaning up listeners on every transition with zero orphaned handlers. |
| `01 Ingredients` (`#anatomy`) | `top top`, `pin: true`, `+=200%` | `#e8971c` | Burger scales `-28%` and separates vertically; 6 projected `.label` callouts track each mesh edge; calorie counter animates `0 → 617 kcal`. |
| `02 Layers` (`#layers`) | `top top`, `pin: true`, `+=500%` | `#f6e6c8` | Steps top-to-bottom (`01 Toasted Crown` → `06 Toasted Base`); active slice scales `+30%`, stays opaque, and spins while unselected slices fade to `0.18` true alpha transparency. |
| `03 Standard` (`#spin`) | `top top`, `pin: true`, `+=220%` | `#b81f14` | Burger re-centers, grows `+14%`, rotates `360°` Y; dual counter-scrolling marquees scrub horizontally; `.spin__statement` illuminates per-char/word. |
| `04 New on the grill` (`#order`) | `min-height: 100svh`, unpinned | `#e8971c` | Renders `Quadruple Monster Burger` (`₱249`) synchronously on mount from `DEFAULT_FEATURED_ITEM` (then hydrates live via `fetchBootstrap()`) on a **transparent stage (`rgba(0,0,0,0)`)** with amber halo, shadow, `N°04`, and `NEW` sticker—eliminating both blank scroll renders and the old light cream box. `orderVacate` clears the 3D burger/seeds cleanly while `#order { z-index: 5 }` prevents overlap. |
| `05 MenuBurger` (`#finale`) | `top top`, `pin: true`, `+=160%` | `#2a1205` | Burger enters left (`-H`) with `easeBack3d` lag, rolls left-to-right, flipping `.is-in` across all 10 characters of `MENUBURGER`. Clean kinetic wordmark footer with zero duplicate mobile navigation links. |

---

## 6. Customer Storefront & Account Screens (Atelier Round 2 Redesign)

Grounded in four live Awwwards SOTD food/commerce references (**Crav Burgers**, **SPYLT Milk**, **Bucks Sauce**, **UND NY**) adapted strictly to MenuBurger's palette and four self-hosted fonts. All operating-hours UI, Dine-in/Take-out UI, and Senior Citizen/PWD UI have been completely removed.

### 1. Branch Selection Gate (`/branches` — `branches.html`, `branches.css`, `branches-page.js`)
- Espresso masthead (`01 – 02`) displaying a high-contrast cream-on-espresso fulfillment ledger (`Delivery: Cash on hand-off`, `Pick-up: Pay at the Counter`).
- Fetches active branches live from `GET /api/public/branches` displaying real addresses (**Tunasan Branch**: `Parkhomes Subdivision, 2518 Big Bend, Tunasan, Muntinlupa, 1773 Metro Manila`; **Biñan Branch**: `119 Gonzales Street, Biñan, Laguna`), preserves `?next=` navigation intent, persists to `menuburger_branch_v2`, and confirms before clearing a conflicting branch cart.

### 2. Redesigned Counter Menu & 50/50 Product Sheet (`/order` — `order.html`, `order.css`, `order-page.js`)
- **Crav-Style Espresso Z-Hero (`THE GRILL`)**: Two-column dark espresso hero with ghost display backdrop, active branch context card (`BRANCH INFO` / `SWITCH`), and transparent floating `Quadruple Monster Burger` (`N°04`, `NEW`) paired with an amber `HOUSE SIGNATURE` quick-add/inspect panel.
- **Single Compact Sticky Toolbar**: Category rail (`01 Burgers`, `02 Combos and Promos`, `03 Drinks`) with sliding espresso indicator + `"Search menu..."` instant filter.
- **Bucks Flavor-Coded Catalog & 50/50 Sheet**: All 18 branch items sit on saturated flavor-coded slabs (`crimson`/`gold`/`flame`/`grill`) above dark espresso spec trays with zero white boxes. Tapping a card opens the draggable customizer bottom sheet on mobile and a Bucks-style **50/50 split modal** on desktop (`720px+`), supporting variants (**Bottled Water** Small/Big), add-ins (**Hot Coffee**), removable ingredients, special requests (`<= 100` chars), and quantity (`1–20`).
- **Zero Mobile Crowding**: Floating dark `"View Cart"` bar removed completely (the bottom-nav Cart tab carries live count + peso subtotal); mobile footer renders a compact brand colophon without duplicating bottom-nav links.

### 3. Redesigned Cart Review Screen (`/cart` — `cart.html`, `cart.css`, `cart-page.js`)
- **Unclipped 4-Step Progress Stepper**: Desktop connected pill rail (`1 Menu → 2 Review Cart → 3 Checkout → 4 Track`) that adapts cleanly into a **4-column equal-width grid** on `<= 560px` mobile with zero right-edge clipping.
- **Balanced Espresso Hero (`YOUR TRAY`)**: Includes a right-side telemetry panel (`Branch`, `Items`, `Payment`) matching both empty and populated states.
- **Tray Ledger, Drink Rail & Riveted Espresso Summary**: Circular amber halo-disc rows with inline steppers (`1–20`), FLIP reflow, 5-second Undo toast, Customize drawer, `Complete your meal` chilled-drink upsell cards, and sticky riveted espresso `ORDER SUMMARY` with live server promo validation (`POST /api/public/discounts/validate`). Senior/PWD controls are completely absent. Colliding mobile fixed `"Checkout"` bar removed so the in-flow summary CTA sits cleanly above `.mb-bottom-nav`.

### 4. Dedicated Checkout Screen (`/checkout` — `checkout.html`, `checkout.css`, `checkout-page.js`)
- **Account Gate & Cart Preservation**: Guests browsing `/order` and building a `/cart` are redirected cleanly to `/login?next=/checkout` when entering Checkout; after sign-in/sign-up, `syncAccountDataAfterAuth()` reconciles any guest vs. account cart conflict via a chooser sheet and returns directly to `/checkout` with the cart intact.
- **Compact 4-Column Mobile Stepper**: Identical unclipped 4-column mobile grid (`<= 560px`).
- **Strict Fulfillment & Payment Coupling**:
  - **Delivery**: Locks payment strictly to **Cash** (`cash`); requires **Delivery Address** (`10–240` chars), optional **Landmark** (`<= 120` chars), and optional **Prepare change for** (`cashChangeFor`).
  - **Pick-up**: Locks payment strictly to **Pay at the Counter** (`pay_at_counter`), displays the branch's real pick-up address, and hides/clears delivery-only fields (also rejected server-side if submitted).
- **High-Contrast Espresso Summary & Unified Promo Display**: Every text element, item row, branch card, divider, and CTA inside `.co-summary` uses WCAG AAA cream/gold-on-espresso tokens (`11.47:1`–`15.99:1` contrast) with `@media (forced-colors: active)` preserved. Persisted promo codes are always re-validated against the server on Checkout mount, and applied promos display the promo code pill, authoritative rate + description (`formatPromoLine`), and exact negative peso deduction directly between Subtotal and Final Total (consistent across `/cart`, `/checkout`, `/order-status` receipts, and `/orders` history cards).
- **Atomic Submission**: Posts with unique `idempotencyKey` and CSRF header to `POST /api/public/orders` (or `/api/customer/orders`), updates cached customer orders, clears the cart, and routes to `/order-status?order=MB-XXXX`.

### 5. Orders & Live Status Tracking (`/orders`, `/order-status` — `orders.html`, `order-status.html`, `post-order.css`, `orders-page.js`, `order-status-page.js`)
- **SPYLT-Inspired Espresso Spotlight**: Espresso `MY ORDERS` hero with tilted yellow status ribbon, active orders displayed as dark espresso kitchen tickets with single-line `● KITCHEN TICKET` + concise timestamp (`Dec 12, 11:57 AM`) headers and `-2deg` status badges, and completed/cancelled orders as cream riveted receipts.
- **Instant Cache + Live Polling**: Authenticated customers see cached orders (`menuburger_orders_cache_v1`) immediately while `GET /api/customer/orders` revalidates in the background (preventing empty flashes on navigation/refresh). Active orders poll every `15s` automatically and pause when `document.visibilityState !== "visible"`. Manual refresh button preserved.
- **Guest Order Tracking & Claiming**: Guests can still track orders by order number + tracking code via `POST /api/public/orders/track` (and saved device tokens via `POST /api/public/orders/lookup`). Upon customer sign-in, saved guest tokens in `menuburger_order_tokens_v3` are automatically claimed into the customer's account (`POST /api/customer/orders/claim`).
- **`/order-status`**: Mode-specific progress spine (Pick-up 5 steps, Delivery 6 steps), branch address or delivery details, itemized receipt, `"Cancel Order"` available only while `status === "placed"` (restocking branch inventory), and `"Reorder"`.

### 6. Customer Account & Auth Screens (`/account`, `/login`, `/signup` — `account.html`, `login.html`, `signup.html`, `account.css`, `auth.css`, `account-page.js`, `auth-page.js`)
- **Account (`/account`)**: UND-style espresso member pass with amber brand emblem + initials badge, 3-column amber KPI strip (`Active`, `Completed`, `Total Orders`), 2-column riveted grid for `Profile & Delivery Details` (editable name, PH contact number, default delivery address/landmark, preferred branch, password reset trigger) + `Recent Orders`, and `"Sign out all devices"` (`POST /api/customer/auth/logout-all`).
- **Login & Sign-Up (`/login`, `/signup`)**: Completely separate from `/staff/login`. Supports email/password sign-in, account creation with 12-character password policy & eye-toggle visibility, email verification callbacks (`/login?verified=1`) with callback `#error=`/`error_code` detection (preventing expired links from showing a false verified banner), password recovery & reset flows, `email_change`/`magiclink` callbacks, and dynamic OAuth provider discovery (`GET /api/customer/auth/providers` rendering Google/Facebook buttons only when enabled in Supabase Auth).

### 7. Settings Screen (`/settings` — `settings.html`, `settings.css`, `settings-page.js`)
- **UND Espresso Header + Telemetry**: Displays live `Kitchen`, `Motion`, and `Session` status on the right.
- **Responsive Section Rail**: Sticky vertical mono sidebar on desktop (`01 Branch & Mode`, `02 Motion Preview`, `03 Sessions & Data`, `04 Branch Info`) collapsing cleanly into an unclipped **2×2 grid** on `<= 860px` viewports.
- **Live Controls**: Active Tunasan/Biñan branch selector (with full street addresses and dark espresso active state), default service mode (`Pick-up (Counter)` vs. `Delivery (Cash)`), motion preference (`System`, `Full`, `Reduced`) with live animated preview bar, `"Sign out all devices"`, and `"Clear device data"`.

---

## 7. Staff Operations Frontend (`/staff/login` & 7 Role Workspaces)

Staff screens live under `client/pages/staff/` and `client/scripts/staff/`, styled by `client/styles/staff.css`. None of these routes are linked from customer navigation, and all serve under the stricter `STAFF_CSP` + `Referrer-Policy: no-referrer`.

- **`login.html` / `login.js`**: Dedicated staff sign-in accepting username or email + password, showing lockout (`423`) and inactive (`403`) states, rejecting customer accounts, and routing authenticated staff to `STAFF_ROLES[roleCode].homePath`.
- **`staff-api.js` & `staff-shell.js`**: Automatically attach `X-CSRF-Token`, verify `expectedRole`, display role/branch chips, provide Change Password modal (12-char policy + 5-password history), and sign out (`POST /api/auth/logout`).
- **7 Role Workspaces**: Administrator (`/staff/admin`, 8 tabs), Branch Manager (`/staff/manager`, 6 tabs), Cashier (`/staff/cashier`, 5 tabs), Kitchen Staff (`/staff/kitchen`, 3 tabs—receives PII-minimized order tickets without `customer_mobile`, `delivery_address`, or `tracking_token`), Inventory Staff (`/staff/inventory`, 4 tabs), Procurement Officer (`/staff/procurement`, 3 tabs), and Accountant (`/staff/accountant`, 4 tabs + formula-safe CSV export).

---

## 8. Critical Regression Guardrails and Resolved Frontend Issues

Preserve every invariant below during future changes:

1. **Landing Splash-Screen Freeze (`bug.mp4` — Draco Worker & GLB Texture CSP)**: `CUSTOMER_CSP` in `server/middleware/securityHeaders.js` MUST keep `worker-src 'self' blob:`, `child-src 'self' blob:`, and `connect-src 'self' blob: data:`. `burger3d.js` keeps a 12-second `loadTimeoutId` safety guard around `gltfLoader.load("/models/burger.glb")`.
2. **Unselected Layer Alpha Transparency & Dual-Variant Shader Pre-Compilation (`#layers`)**: Never reintroduce `#f6e6c8` cream emissive tinting. Keep both startup `renderer.compile(scene, camera)` passes (transparent/`depthWrite=false` and opaque/`depthWrite=true`) and selective per-frame `shouldBeTransparent = targetOpacity < 0.995` in `burger3d.js`.
3. **3D Scroll Size Stability & Mobile Toolbar Compensation**: Preserve container-driven `getContainerSize()`, `renderer.setSize(canvasW, canvasH, false)`, guarded `onResize` + `ResizeObserver`, `toolbarOffset`, `hasInitializedState` first-frame snap, and `ScrollTrigger.config({ ignoreMobileResize: true })`.
4. **Landing `#order` Clearance, Transparent Cutout & Mobile `.hero__cta` Removal**: Preserve `orderVacate`, `#order { z-index: 5 }`, synchronous `DEFAULT_FEATURED_ITEM` rendering on transparent stage (`rgba(0,0,0,0)`), physical `matchMedia` detachment/re-attachment of `.hero__cta` on mobile portrait with listener cleanup, and `seenSession` gating on `mb-loader-active`.
5. **Canonical 1-Line Importmap & CSP SHA-256 Hash**: All 12 customer HTML pages must keep the exact single-line `<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/addons/loaders/GLTFLoader.js":"/vendor/GLTFLoader.js","three/addons/loaders/DRACOLoader.js":"/vendor/DRACOLoader.js"}}</script>` matching `'sha256-KWcuoEeR1ZrjbQShI1N6CVrBvP7PlrE72/Ld3IYV2Wo='`.
6. **Seamless `sync: true` Barba Transitions & Zero Tap Highlight**: Never reintroduce `#mb-barba-curtain` or `opacity: 0` sequential leave-before-enter fades; keep `sync: true` overlap and deferred stylesheet pruning in `router-barba.js`, and keep `-webkit-tap-highlight-color: transparent` paired with MenuBurger `:focus-visible` outlines.
7. **Account/Settings Container Alignment, Steppers & Condensed Tracking**: Keep `.acct-main, .acct-page` (`account.css`) and `.set-main, .set-page` (`settings.css`) selectors matched to `<main class="acct-main">` / `<main class="set-main">` for consistent outer margins and vertical gaps; keep 4-column mobile steppers (`.cart-journey`, `.co-journey`), 2×2 mobile `.set-rail`, cream `.branches-ledger-row__val`, single-line `.mb-rivet-head`, and relaxed `"wdth" 84–94` hero tracking.
8. **Localhost Dev Freshness & Zero-Comments Policy**: `serveStatic.js` sends `Cache-Control: no-cache` on CSS/JS/WebP when `!IS_VERCEL` so local edits appear immediately in mobile Chrome. All owned source/config/email-template files carry **0 comments** (only upstream `@license` headers remain in `client/vendor/`). Never reintroduce operating hours, Dine-in/Take-out, SC/PWD discounts, Datum Shelf, white cutout boxes, or `alert()`.
9. **Dark-Surface Contrast & Promo Summary Consistency (`checkout.css`, `cart.css`, `post-order.css`, `account.css`)**: Never apply `--slab-espresso` (`#2a1205`) to a container without overriding all inner `--cart-ink` (`#2a1205`), `--cart-ink-brand` (`#6d3400`), `--cart-ink-muted` (`#5e3c20`), and `--cart-success` (`#6d3400`) rules to `--cream` / `--brand-primary`. Keep `.po-status-badge--active` ink at `var(--cart-ink)` on `--brand-secondary` (`~6.7:1`), `.acct-hero__email` at `var(--cream)` (`15.99:1`), and keep promo code pills + authoritative rate/description + negative peso lines synchronized via `formatPromoLine()` across Cart, Checkout, Order Status, and Order History (plus live rate previews on Admin/Manager Create Promo forms).

---

## 9. Vendored Libraries, Verification Summary, and Known Hardware Boundary

### Vendored Libraries (`client/vendor/`)

| File | Library & Version | Where Loaded |
| :--- | :--- | :--- |
| `three.module.js`, `GLTFLoader.js`, `DRACOLoader.js`, `BufferGeometryUtils.js` | Three.js `r170` + Addons *(retains `@license`)* | `/` only (via importmap) |
| `gsap.min.js`, `ScrollTrigger.min.js` | GSAP `3.12.5` *(retain `@license`)* | All 12 customer routes |
| `SplitText.js` | GSAP SplitText `3.15.0` | `/` only |
| `split-type.min.js` | SplitType | All 12 customer routes |
| `lenis.min.js` | Lenis `1.1.18` | All 12 customer routes |
| `barba.umd.js` | Barba.js UMD | All 12 customer routes |

### Version 2 Verification Summary & Hardware Boundary

All five independent Version 2 verifications passed prior to release:
- **Design Critic (20 uncached screenshots across `390×844`, `768×1024`, `1280×800`)**: `PASS` (`0` Critical, `0` Major defects across landing, branches, menu, 50/50 sheet, populated cart, checkout, orders, account, settings, and tablet/desktop nav).
- **Transitions & Navigation (Chromium CDP + `4×` CPU throttle)**: `PASS` (`-webkit-tap-highlight-color: rgba(0,0,0,0)`, MenuBurger `:focus-visible` outline, `sawCurtain: false`, `sawBlankFrame: false`, `maxNavDeltaY: 0`, live Cart tab `3 · ₱507`, `0` horizontal overflow across 30 viewport×route cells, `0` non-WebGL console errors).
- **Landing Page (Chromium CDP + resize loop)**: `PASS` (CSP hash valid, cold loader hides bottom nav, `.hero__cta` physically detached on `390×844` and restored on `1280×800` & `844×390` across 6 resize cycles with working smooth scroll, transparent Quadruple Monster Burger `opacity: 1`, all 6 sections intact).
- **Functional & Static Gates**: `60/60` JS files syntax-valid (`0` failed), `COMMENT_HITS=0`, all 7 staff portals + role isolation + backup verification (`21/21`) passed.
- **Known Hardware Boundary**: Headless Chromium runs with `--disable-gpu`, so real 60fps hardware WebGL rendering on `/`, `#layers` alpha appearance, physical touch inertia, and Android Chrome address-bar show/hide behavior are verified directly on a physical phone rather than headless Chromium.
