# MenuBurger — Frontend Documentation

## 1. Overview and Three-Tier Frontend Architecture

MenuBurger runs as a framework-free, bundler-free web application built with vanilla HTML5, CSS3, and browser-native ES modules (`<script type="module">`). A zero-dependency Node.js server (`server/app.js` and `server/index.js`, adapted for Vercel Serverless Functions via `api/index.js`) serves every page and static asset alongside Supabase PostgreSQL and Supabase GoTrue Auth. All runtime assets are self-hosted with zero third-party network requests during normal browsing: 23 `.woff2` font subsets, 36 transparent WebP product cutouts (`client/assets/products/`), brand marks, `client/models/burger.glb`, Draco WebAssembly/JS decoders, the 20-second launch video (`client/assets/video/menuburger-launch.mp4` and poster), and all vendored animation, 3D, and routing libraries.

The frontend divides into three tiers:

1. **3D Landing Page (`/`, `client/pages/index.html`)**: Seven scroll sections (six 3D-choreographed sections plus the unpinned `#film` launch-video section) driven by Three.js `r170` (`GLTFLoader` + `DRACOLoader` Web Workers), GSAP `3.12.5` (`ScrollTrigger` + `SplitText 3.15.0`), `SplitType`, `Lenis 1.1.18`, `Barba.js`, an 800-particle 2D canvas preloader (`client/scripts/landing/loader.js`), a personalized signed-in greeting overlay (`client/scripts/landing/greeting.js`), and the `04 New on the grill` featured burger section.
2. **Customer Storefront and Account Screens (`/branches`, `/order`, `/cart`, `/checkout`, `/order-status`, `/orders`, `/account`, `/login`, `/signup`, `/settings`, `/404`)**: Eleven customer routes connected by `sync: true` Barba.js directional transitions (`client/scripts/core/router-barba.js`) with GSAP, ScrollTrigger, Lenis, and SplitType motion. They share `tokens.css`, `themes.css`, `customer.css`, and the core modules under `client/scripts/core/`. None of these eleven pages load Three.js, WebGL `burger.glb`, or `/draco/`. Every customer HTML page carries the same canonical 1-line `<script type="importmap">` so Barba soft transitions entering `/` resolve Three.js imports cleanly under Content Security Policy.
3. **Staff Operations Workspaces (`/staff/login`, `/staff/{admin,manager,cashier,kitchen,inventory,procurement,accountant}`)**: Eight lightweight operational pages sharing `tokens.css`, `themes.css`, `staff.css`, `staff-shell.js`, and `staff-api.js`. Staff pages skip 3D, GSAP, Lenis, and Barba completely, run behind a stricter Staff CSP with `Referrer-Policy: no-referrer`, require server-side role verification before HTML streams, and never appear in customer navigation.

---

## 2. Design System, Themes, Typography, and Vector Assets

### Flat Palette and Surface Hierarchy (`client/styles/tokens.css`, `client/styles/themes.css`)

MenuBurger uses a flat, zero-gradient visual system across every stylesheet, email template, and media surface. Brand colors (`--brand-primary: #ffe538`, `--brand-secondary: #f6821f`, `--brand-brown: #6d3400`) pair with warm parchment canvases, deep espresso structural panels (`--slab-espresso: #2a1205`), and solid flavor-coded product slabs so transparent burger cutouts sit directly on color without white boxes or gradient fills. Architectural vertical gridlines use flat non-scaling SVG hairline data-URIs instead of CSS linear gradients.

| Token Group | Key Tokens and Values | Usage |
| :--- | :--- | :--- |
| Brand Palette | `--brand-primary: #ffe538`, `--brand-secondary: #f6821f`, `--brand-brown: #6d3400`, `--bg: #e8971c`, `--ink: #2a1205`, `--cream: #fff2dc`, `--ketchup: #b81f14` | Brand marks, landing section backgrounds, tilted ribbons, peelable `NEW` sticker |
| Customer Surfaces | `--cart-page-bg: #f6e6c8`, `--cart-sheet: #fff2dc`, `--cart-band: #ecd9b8`, `--cart-well: #f3e2c4`, `--cart-well-hover: #e8d2ad`, `--cart-well-active: #dfc59c` | Warm parchment page ground, elevated cards, inputs, and interactive wells |
| Product Slabs | `--flame-stage-bg: transparent`, `--slab-gold: #e8971c`, `--slab-flame: #f6821f`, `--slab-grill: #6d3400`, `--slab-crimson: #b81f14`, `--slab-espresso: #2a1205` | Solid color slabs behind menu cutouts and transparent featured stages |
| Ink and Feedback | `--cart-ink: #2a1205`, `--cart-ink-brand: #6d3400`, `--cart-ink-muted: #5e3c20`, `--cart-ink-inverse: #fff2dc`, `--cart-error: #b81f14`, `--cart-error-surface: #f7dfd4` | High-contrast espresso copy, primary CTAs, validation banners, and field errors |
| Landing Themes | Intro/Ingredients/Order/Film `#e8971c` (`#2a1205` ink); Layers `#f6e6c8` (`#2a1205` ink); Standard `#b81f14` (`#fff2dc` ink, `theme-dark`); Finale `#2a1205` (`#fff2dc` ink, `theme-dark`) | Crossfaded via `.backdrop__fade` and synced to `--nav-bg` on `.nav` |
| Layout and Motion | `--cart-max-width: 1200px`, `--nav-height: 64px`, `--radius-xs: 8px`..`--radius-l: 24px`, `--dur-instant: 110ms`..`--dur-cinematic: 620ms`, `--stagger-step: 42ms` | Shared sizing and motion curves; durations collapse to `1ms` when reduced motion is active |

### Three Appearance Themes and Pre-Paint Boot

All 20 HTML pages (12 customer + 8 staff) load synchronous `<script src="/scripts/core/theme-init.js"></script>` in `<head>` before any stylesheet, complying with `script-src 'self'` without inline script hashes. Before first paint, `theme-init.js` reads `menuburger_ui_prefs_v1` from `localStorage`, sets `document.documentElement.dataset.theme` (`default`, `liquid-glass`, or `dark`) and `dataset.motionPref`, and updates `<meta name="color-scheme">` and `<meta name="theme-color">` so pages never flash the wrong theme. Switching themes in `/settings` persists locally, syncs to the customer profile (`PATCH /api/customer/profile` when signed in), and propagates immediately across open customer and staff tabs via `BroadcastChannel` (`menuburger_sync_v3`) and `window.storage`.

- **Default**: MenuBurger's original warm parchment, amber, and espresso surfaces.
- **Liquid Glass (`html[data-theme="liquid-glass"]`)**: Flat translucent cream (`rgba(255, 242, 220, 0.72–0.80)`) and espresso (`rgba(42, 18, 5, 0.78–0.88)`) surfaces with crisp top specular hairlines and `backdrop-filter: blur(16px) saturate(1.22)` behind `@supports (backdrop-filter)`. Solid flavor-coded menu slabs behind burger cutouts remain opaque so food photography stays punchy. On non-landing customer and staff pages, `customer-auth.js` and `staff-shell.js` lazy-load `client/scripts/core/liquid-glass-engine.js`, a zero-dependency shared WebGL2 rim-refraction engine that stops its `requestAnimationFrame` loop whenever surfaces are idle and falls back silently to CSS when WebGL2 is unavailable. On `/`, `ensureLiquidGlassState()` skips importing the engine altogether so the 3D burger keeps the full GPU budget (`0` network fetches, `0` `.mb-glass-rim-canvas` nodes). Both `@media (prefers-reduced-transparency: reduce)` and `@media (forced-colors: active)` disable blur, hide rim canvases, and switch to opaque high-contrast surfaces.
- **Dark Mode (`html[data-theme="dark"]`)**: Deep espresso flat-top palette (`#1c0c04` canvas, `#2a1205` cards, `#381a0a` wells, `#fff2dc` cream ink, `#e6cbb0` secondary ink, `#ffe538` gold accents, `#ff7a6b` dark-surface error ink). Explicitly scoped separately from the landing page's section-level `html.theme-dark` class so Barba transitions never collide. All dark-surface interactive elements—header `CART` pill, active Settings gear, login tabs, guest read-only banners, stepper pills, category badges, branch cards, and staff portals—were verified at `>= 7.48:1` WCAG AA/AAA contrast.

### Modern Web Guidance Adoptions and Deliberate Rejections

Ten practices from Chrome's Modern Web Guidance were applied directly where they fit MenuBurger's zero-dependency architecture:
1. `:user-invalid` paired with synchronized `aria-invalid`, dynamic `aria-describedby`, and `500ms`-delayed polite live-region announcements (`client/scripts/core/form-feedback.js`).
2. Single-input 6-digit OTP verification field using `inputmode="numeric"`, `autocomplete="one-time-code"`, and visible format hints above the input.
3. Explicit `autocomplete` tokens across auth, checkout, and account forms (`name`, `email`, `tel`, `street-address`, `current-password`, `new-password`).
4. IME composition guards (`ev.isComposing` plus `compositionstart`/`compositionend`) on live name auto-capitalization so multi-keystroke input methods never lose characters.
5. Dynamic `color-scheme` and `theme-color` `<meta>` synchronization plus `color-scheme: only dark` on dark espresso cards so native scrollbars and controls match.
6. `content-visibility: auto` with `contain-intrinsic-size` on below-the-fold catalog and history cards for faster paint on mid-range mobile devices.
7. `@supports (backdrop-filter)`, `@media (prefers-reduced-transparency: reduce)`, and `@media (forced-colors: active)` guards for Liquid Glass.
8. Pre-paint external boot script (`theme-init.js`) keeping `<head>` free of inline scripts under strict CSP.
9. Explicit `width`, `height`, `srcset`, `sizes`, `decoding="async"`, and `loading="lazy"` on product cutouts, plus `preload="none"` and poster image on `#film`.
10. `>= 44px` minimum tap targets and `>= 16px` input font sizes to prevent mobile browser zoom.

Twelve practices were intentionally rejected for this stack: View Transitions API cross-document transitions (already unified under `sync: true` Barba.js without fighting two transition engines), CSS `@layer` migration across legacy minified landing rules, Speculation Rules prerendering (risks premature WebGL/session side effects on `/` and auth routes), Popover API replacement for existing scroll-locked drag sheets, anchor positioning (incomplete cross-browser support for mobile sheets), Passkeys/WebAuthn (out of scope alongside Supabase GoTrue email/password + Email OTP 2FA), Service Worker / PWA offline caching (would risk stale branch stock and prices), third-party font/analytics CDNs (violates zero external runtime requests), React/bundler tooling (MenuBurger is intentionally zero-dependency), CSS color-contrast() (experimental), scroll-driven CSS animations replacing GSAP ScrollTrigger (3D burger choreography requires WebGL uniform scrubbing), and WebGPU (Three.js r170 WebGL2 works across current Android Chrome devices).

### Self-Hosted Typography (`client/media/`)

All 23 `.woff2` font slices load locally with metric-overridden fallback `@font-face` rules:
- **Bricolage Grotesque (`--font-display`, 3 slices)**: Display headlines, tabular peso figures (`₱`), and pointer-driven variable width (`wdth: 75–100`) on the landing hero. Customer page display titles use `"wdth" 84–94` to prevent condensed glyph collisions.
- **Instrument Serif (`--font-script`, 4 slices)**: Italic editorial subheadings on `/` and customer heroes.
- **Manrope (`--font-body`, 6 slices)**: UI copy, form controls (`>= 16px`), and operational staff tables.
- **IBM Plex Mono (`--font-mono`, 10 slices)**: Navigation rails, HUD readouts, catalog indices (`N°01`–`N°18`), order numbers (`MB-XXXX`), and timestamps.

### Vector Brand Marks, Icons, and Product Cutouts

- **Icon Sprite (`client/scripts/core/icons.js`)**: `ensureIconSprite()` injects one hidden `<svg id="mb-icon-sprite">` per document containing 3 official brand marks (`icon-mb-symbol`, `icon-mb-symbol-amber`, `icon-mb-mono`), 40 24px UI icons (`ico-*`), the 4-layer tilted `NEW` sticker (`createNewStickerSvg`), and 6 layered spot illustrations (`createSpotIllustration`).
- **Product Cutouts (`client/assets/products/`)**: 36 trimmed WebP cutouts (`*-sm.webp` and `*-lg.webp`) for all 18 items, with calibration metadata in `public.menu_items.image_meta` and automatic SHA-256 content-hash query strings (`?v=<8hex>`) appended by `server/routes/public.js`.
- **Product Stages (`createProductStage` in `ui-shell.js`)**: Menu cards and the 50/50 detail sheet use deterministic solid flavor slabs (`crimson`, `gold`, `flame`, `grill`) with flat contact shadows and item codes; cart rows and drink upsells use circular warm halo discs; the landing `#order` and `/order` Z-hero stages stay transparent so `Quadruple Monster Burger` floats cleanly over the scene.

---

## 3. Navigation, Barba.js Transitions, Form Feedback, and Shared Motion

- **Zero Tap Highlight and Keyboard Focus**: Global `-webkit-tap-highlight-color: transparent` removes default mobile blue tap squares across every control while preserving high-contrast MenuBurger `:focus-visible` outlines for keyboard navigation.
- **Dual-Tier Navigation (`ui-shell.js`, `customer.css`)**: Portrait phones (`<= 767px` and `>= 501px` tall) show a fixed espresso bottom dock (`.mb-bottom-nav`, `z-index: 80`) with a sliding gold indicator across Home, Menu, Cart, Orders, and Account. When signed in and items are in the tray, the Cart tab shows the live item badge and post-promo peso total; when signed out, the cart badge stays hidden. The dock hides automatically on `/checkout`, `/login`, `/signup`, when the mobile keyboard opens, when a sheet holds a scroll lock, and during the cold landing preloader. Desktop and landscape viewports show the sticky `64px` top header (`.mb-header`) with branch switcher, center mono nav rail, Cart tile, and Settings gear.
- **Parallel `sync: true` Barba.js Routing (`router-barba.js`)**: All 12 customer routes transition with a parallel directional slide (`mb-directional-slide`, `sync: true`) based on `ROUTE_RANK`, keeping at least one container visible (`opacity >= 0.38`) at every frame to eliminate dark flashes. `beforeLeave` closes open overlays via `scroll-lock.js`, preloads target CSS and JS, and tears down the outgoing page cleanly; `after` prunes stale route stylesheets (always preserving `customer.css` and `themes.css`) and resyncs `syncLiquidGlassForContainer()`.
- **Animated Form Validation Feedback (`client/scripts/core/form-feedback.js`)**: Shared across `/login`, `/signup`, `/checkout`, `/account`, and `/settings`. Syncs `:user-invalid`, `aria-invalid`, and `aria-describedby`, announces errors in a single polite live region after a `500ms` delay, applies a ketchup-red border, alert icon, and restrained `<= 4px` horizontal micro-shake (replaced by a calm border/opacity shift under reduced motion), summarizes multi-field errors on submit, and focuses the first invalid control while preserving all typed values on server errors.
- **Live Name Capitalization (`shared/validation.js`)**: `formatCustomerName()` and `attachAutoCapitalizeNameInput()` format customer names to proper title case (preserving lowercase connectors such as `de`, `la`, `dela`, `del`, `dos`, `van`, `von`, accented characters, hyphenated parts, and `Jr.`/`Sr.`/`III`) while preserving caret position and respecting IME composition across `/signup`, `/checkout`, and `/account` (`placeholder="JAMES BOND"`).

---

## 4. Landing Page Architecture (`/`)

### Layering Stack (`client/styles/landing.css`)

| Layer | Selector | `z-index` | Purpose |
| :--- | :--- | :--- | :--- |
| Backdrop | `.backdrop` | `0` | Section theme color, `.backdrop__fade` crossfade, 12-column SVG hairline grid, subtle noise |
| Story Sections | `section` | `1` | `#hero`, `#anatomy`, `#layers`, `#spin`, `#finale` |
| 3D WebGL Canvas | `.webgl` | `3` | Fixed `100lvh` Three.js renderer for the 6-piece burger and instanced sesame seeds |
| Anatomy Callouts | `.labels` | `4` | 6 projected 2D DOM labels during `01 Ingredients` |
| Featured & Film | `#order.order`, `#film.film` | `5` | Sit above `.webgl` while `orderVacate` clears the 3D burger and seeds completely |
| Nav, Greeting & HUD | `.nav`, `.readout`, `.mb-greeting` | `10–14` | Fixed header, vertical telemetry (`N°00 Welcome`..`N°05 MenuBurger`), and signed-in greeting overlay |
| Custom Cursor | `.cursor` | `40` | Crosshair + coordinates + layer calorie pill (hidden on coarse pointers) |
| Preloader | `.loader` | `50` | `#2a1205` curtain with 800-particle 2D canvas cloud, progress counter (`000`–`100`), upward `clip-path` wipe |
| Mobile Bottom Dock | `.mb-bottom-nav` | `80` | Hidden behind `html.mb-loader-active` on cold splash; `0px` jump on same-session Barba returns |

### Seven Scroll Sections, Personalized Greeting, and Launch Video

1. **`00 Welcome` (`#hero`)**: Unpinned `100svh` hero. Cold visits play the 2.2-second particle preloader; same-session Barba returns (`sessionStorage.menuburger_seen === "1"`) skip it cleanly. `syncHeroCta()` physically detaches `.hero__cta` on portrait mobile (`<= 767px`, `>= 501px` tall) and re-attaches it on desktop and landscape. Tablet `700–960px` tightens `.nav` spacing so `.nav__settings` never clips, and landscape `max-height: 520px` sets `.hero__script` `top: max(62px, 16vh)` to clear the `56px` fixed header.
   - **Personalized Greeting (`client/scripts/landing/greeting.js`)**: Renders nothing when signed out (`0` DOM nodes, `0` CLS). When a customer signs in (default fresh login/signup redirects to `/`), mounts a fixed espresso-and-gold editorial card after the preloader settles, displaying the customer's capitalized first name (clamped at 22 graphemes without double punctuation), first-visit vs. returning copy, and four time-of-day greetings (`Good morning`, `Good afternoon`, `Good evening`, `Late-night craving?`). Supports Escape dismissal, reduced motion, instant cached display with silent `/api/customer/auth/me` revalidation, and immediate teardown on cross-tab sign-out.
2. **`01 Ingredients` (`#anatomy`)**: Pinned (`+=200%`); burger scales down and separates vertically while 6 projected callouts track each mesh edge and the calorie counter ticks `0 → 617 kcal`.
3. **`02 Layers` (`#layers`)**: Pinned (`+=500%`); steps top-to-bottom (`01 Toasted Crown` → `06 Toasted Base`) with the focused slice opaque and spinning while unfocused slices fade to `0.18` true alpha transparency using dual pre-compiled shader variants.
4. **`03 Standard` (`#spin`)**: Pinned (`+=220%`, `#b81f14`); burger rotates `360°` between dual counter-scrolling marquees and word-illuminated copy.
5. **`04 New on the grill` (`#order`)**: Unpinned (`z-index: 5`); renders `Quadruple Monster Burger` (`₱249`) synchronously on a transparent stage with `NEW` sticker while `orderVacate` clears the 3D canvas.
6. **`04 · Reel` (`#film`)**: Unpinned (`z-index: 5`) video section placed between `#order` and `#finale`, keeping `appState.p.order = 1` so `orderVacate` holds the 3D burger off-stage until `#finale` enters. Uses `<video id="mb-launch-video" controls playsinline preload="none" poster="/assets/video/menuburger-launch-poster.jpg" width="1280" height="720">` serving the `0.96 MB`, `20.05s` `1280×720` H.264 `yuv420p` `+faststart` launch reel over HTTP `206` byte ranges. Includes a centered `>= 56px` Play button, `>= 44px` Share (Web Share API with clipboard fallback) and Download MP4 buttons, and `prefers-reduced-motion` / `saveData` status copy. Background audio in the reel uses *Happy Beats Business Moves Vol. 11* by Sascha Ende (CC BY 4.0); the video works muted.
7. **`05 MenuBurger` (`#finale`)**: Pinned (`+=160%`, `#2a1205`); burger rolls left-to-right across the ten-letter kinetic wordmark.

---

## 5. Customer Storefront, Read-Only Gating, Accounts, and 2FA Screens

- **Branch Selection (`/branches`)**: Lists **Tunasan Branch** (`Parkhomes Subdivision, 2518 Big Bend, Tunasan, Muntinlupa, 1773 Metro Manila`) and **Biñan Branch** (`119 Gonzales Street, Biñan, Laguna`) with a clear `Delivery: Cash` / `Pick-up: Pay at the Counter` summary and zero operating-hours or Dine-in/Take-out UI.
- **Sign-In-Before-Ordering Storefront (`/order`, `/cart`, `/checkout`)**:
  - **Signed-Out Read-Only Mode**: Guests can pick a branch, browse all 18 items on `/order`, search, filter categories, and open the 50/50 product detail sheet to read descriptions and options. Every mutation control (`+ Add`, quick-add, stepper, customize textarea, promo apply, upsell add, checkout CTA, and reorder) renders in an intentional locked state paired with a read-only banner linking to `/login?next=...` and `/signup?next=...`. Any leftover local guest tray in `/cart` stays visible read-only and reconciles into the account cart upon sign-in.
  - **Server-Gated `/checkout`**: Navigating to `/checkout` without an active customer session receives an HTTP `302` redirect to `/login?next=/checkout`. Once signed in, Checkout enforces strict Delivery (`Cash`, address `10–240` chars, optional landmark, optional `cashChangeFor`) vs. Pick-up (`Pay at the Counter`, delivery fields hidden and rejected server-side), re-validates persisted promos, and displays unified `formatPromoLine()` promo breakdowns.
  - **Mid-Session Expiry and Instant Unlock**: If a customer session expires mid-browse, `/order` and `/cart` switch into an expired-session banner without discarding form state; signing back in unlocks controls immediately across Barba navigation.
- **Orders and Live Tracking (`/orders`, `/order-status`)**: Signed-in customers see cached orders immediately while `/api/customer/orders` revalidates and polls every `15s` on active orders (pausing when hidden). Guest tracking remains available via order number + tracking code (`POST /api/public/orders/track`), and guest tokens are claimed automatically on sign-in. Pick-up uses a 5-step progress spine; Delivery uses a 6-step spine. Customers can cancel only while `status === "placed"`.
- **Login, Sign-Up, and 2FA Step (`/login`, `/signup`)**: Completely isolated from `/staff/login`. Includes live title-case name input (`placeholder="JAMES BOND"`), 12-character password checklist, input preservation on error, clear `409` duplicate-email handling (offering Sign In, Reset Password, or Resend Verification without revealing whether an email belongs to staff vs. customer), OAuth provider discovery, and a step-2 Email OTP / Recovery Code verification panel (`inputmode="numeric" autocomplete="one-time-code"`, resend cooldown, and toggle to `XXXX-XXXX` recovery codes) whenever 2FA is active on the account.
- **Account (`/account`) and Settings (`/settings`)**: `/account` renders the espresso member pass, order counts, editable profile and default delivery address (live name capitalization, synced via `PATCH /api/customer/profile`), password reset trigger (gracefully supporting OAuth-only accounts), and `"Sign out all devices"`. `/settings` offers branch selection, default service mode, **Appearance** theme picker (`Default`, `Liquid Glass`, `Dark Mode`), motion preference (`System`, `Full`, `Reduced`), **Two-Factor Authentication** toggle with email-code verification modal and one-time 8-code recovery sheet, `"Sign out all devices"`, and `"Clear device data"`.

---

## 6. Staff Operations Frontend (`/staff/login` and 7 Role Workspaces)

Staff workspaces (`client/pages/staff/*.html`, `client/scripts/staff/*.js`, `client/styles/staff.css`) inherit `theme-init.js` and `themes.css` (supporting Default, Liquid Glass, and Dark Mode) while staying free of 3D and Barba overhead:

- **`/staff/login`**: Uses `method="post"`, accepts username or email + password, surfaces `423` lockout and `403` inactive messages, rejects customer accounts, and routes staff to their role's `homePath`.
- **Locked Payment Settlement (`staff-shell.js`, `cashier.js`, `manager.js`, `admin.js`)**: The `Complete & Settle` modal renders `Amount Tendered` strictly as a read-only `<output>` element with a `Locked` badge (zero editable `<input>`, keypad, stepper, or preset buttons). Delivery orders with `cash_change_for_php >= total_php` display that requested bill and exact change due; Pick-up and exact-cash Delivery orders lock to `total_php`.
- **Placed-Only Cancellation (`cashier.js`, `manager.js`, `admin.js`)**: `"Cancel Order"` renders only when `order.status === "placed"` (matching `shared/statusFlow.js` and the database RPC).
- **Kitchen Display (`/staff/kitchen`)**: Shows only `received`, `preparing`, `ready_for_pickup`, and `ready_for_delivery` orders for the staff member's branch, renders capitalized customer names via `formatCustomerName()`, and displays zero customer phone numbers, addresses, tracking tokens, or financial totals.
- **Branch Manager (`/staff/manager`)**: Displays branch KPIs, pending large adjustment approvals, branch orders, branch menu availability/overrides (showing `"Priced by variant"` rather than a dead override input for variant items such as `Bottled Water`), branch promos with live `syncPromoPreview`, branch staff roster with live `Last Sign In` and `Locked` status, and branch audit logs.
- **Inventory Staff (`/staff/inventory`)**: Shows branch stock, low-stock alerts, adjustment submission with reason validation and rolling 24-hour cumulative approval threshold notice, PO receiving, and a 250-entry BOM transaction ledger.
- **Procurement Officer (`/staff/procurement`) and Accountant (`/staff/accountant`)**: Chain-wide supplier and PO management (`po_number` normalized cleanly after creation/status update) and read-only financial summaries with formula-safe CSV export.

---

## 7. Critical Regression Guardrails

Preserve every invariant below during future updates:

1. **Draco Worker and GLB Texture CSP (`securityHeaders.js`)**: `CUSTOMER_CSP` must retain `worker-src 'self' blob:`, `child-src 'self' blob:`, and `connect-src 'self' blob: data:`. Keep the 12-second `loadTimeoutId` safety guard around `gltfLoader.load("/models/burger.glb")` in `burger3d.js`.
2. **Selective Alpha Transparency and Dual Shader Pre-Compilation (`#layers`)**: Keep both startup `renderer.compile(scene, camera)` passes and per-frame `shouldBeTransparent = targetOpacity < 0.995` in `burger3d.js`; never revert to cream emissive tinting.
3. **3D Scroll Stability and Mobile Toolbar Compensation**: Preserve container-driven `getContainerSize()`, `renderer.setSize(canvasW, canvasH, false)`, guarded `onResize` + `ResizeObserver`, `toolbarOffset`, `hasInitializedState`, and `ScrollTrigger.config({ ignoreMobileResize: true })`.
4. **Landing `#order` and `#film` Clearance**: Preserve `orderVacate` across both `#order` and `#film` (`z-index: 5`), synchronous `DEFAULT_FEATURED_ITEM` rendering on transparent staging, physical `matchMedia` detachment of `.hero__cta` on portrait mobile, and `seenSession` gating on `mb-loader-active`.
5. **Canonical 1-Line Importmap and Pre-Paint Boot**: All 12 customer HTML pages must keep the exact single-line `<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/addons/loaders/GLTFLoader.js":"/vendor/GLTFLoader.js","three/addons/loaders/DRACOLoader.js":"/vendor/DRACOLoader.js"}}</script>` matching `'sha256-KWcuoEeR1ZrjbQShI1N6CVrBvP7PlrE72/Ld3IYV2Wo='`. Keep `<script src="/scripts/core/theme-init.js"></script>` external with zero inline scripts in `<head>`.
6. **Theme Separation, Zero Gradients, and Zero Comments**: Never merge `data-theme="dark"` with landing section class `html.theme-dark`. Never import `liquid-glass-engine.js` on `/`. Maintain `0` CSS/SVG gradients across the project and `0` comments in all owned files (only upstream `@license` headers stay in `client/vendor/`). Never reintroduce operating hours, Dine-in/Take-out, Senior/PWD discounts, white cutout boxes, or `alert()`.
7. **Accessible Contrast on Dark and Espresso Surfaces**: Every element placed over `--slab-espresso` or inside `html[data-theme="dark"]` must maintain `>= 4.5:1` contrast (body text) and `>= 3:1` (UI controls/display text), with `@media (forced-colors: active)` preserved.

---

## 8. Vendored Libraries and Hardware Verification Boundary

| File (`client/vendor/`) | Library and Version | Where Loaded |
| :--- | :--- | :--- |
| `three.module.js`, `GLTFLoader.js`, `DRACOLoader.js`, `BufferGeometryUtils.js` | Three.js `r170` + Addons *(retains `@license`)* | `/` only (via importmap) |
| `gsap.min.js`, `ScrollTrigger.min.js` | GSAP `3.12.5` *(retain `@license`)* | All 12 customer routes |
| `SplitText.js` | GSAP SplitText `3.15.0` | `/` only |
| `split-type.min.js` | SplitType | All 12 customer routes |
| `lenis.min.js` | Lenis `1.1.18` | All 12 customer routes |
| `barba.umd.js` | Barba.js UMD | All 12 customer routes |

**Hardware Verification Boundary**: Automated browser audits run in headless Chromium with `--disable-gpu`, which verifies DOM structure, CSP, HTTP `206` video streaming, Barba transitions, theme fallbacks, contrast math, and responsive layouts (`390×844`, `844×390`, `768×1024`, `1280×800`). Real hardware WebGL2 Liquid Glass rim optics, 60fps 3D burger rendering on `/`, `#layers` alpha appearance, physical touch inertia, and Android Chrome address-bar show/hide behavior require confirmation directly on a physical phone.
