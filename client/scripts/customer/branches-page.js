import { formatPeso } from "/shared/config.js";
import { fetchBranches } from "/scripts/core/api.js";
import { getCartStore, getSelectedBranchId, setSelectedBranchId } from "/scripts/core/cart-store.js";
import { createIcon, createSpotIllustration, ensureIconSprite } from "/scripts/core/icons.js";
import {
  createSubpageLenis,
  isReducedMotion,
  revealTextWithSplitType,
  staggerCardsOnScroll
} from "/scripts/core/motion.js";
import { mountCustomerHeader, mountOfflineBanner, openConfirmSheet } from "/scripts/core/ui-shell.js";
import { initCustomerRouter, navigateTo, registerPageController } from "/scripts/core/router-barba.js";

function resolveSafeNextUrl() {
  const params = new URLSearchParams(window.location.search);
  const candidate = params.get("next");
  if (!candidate || typeof candidate !== "string") return "/order";
  const trimmed = candidate.trim();
  const doubleSlash = "/" + "/";
  if (!trimmed.startsWith("/") || trimmed.startsWith(doubleSlash) || trimmed.includes("\\")) {
    return "/order";
  }
  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (parsed.origin !== window.location.origin) return "/order";
    if (parsed.pathname.startsWith("/staff") || parsed.pathname.startsWith("/api")) return "/order";
    if (parsed.pathname === "/branches") return "/order";
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/order";
  }
}

function ensureBranchesStylesheet() {
  const existing = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some((link) => {
    try {
      return new URL(link.href, window.location.origin).pathname === "/styles/branches.css";
    } catch {
      return false;
    }
  });
  if (existing) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/styles/branches.css";
  document.head.appendChild(link);
}

function createCheckeredBand() {
  const band = document.createElement("div");
  band.className = "branch-card__band";
  band.setAttribute("aria-hidden", "true");

  const topTier = document.createElement("div");
  topTier.className = "branch-card__tier branch-card__tier--top";
  const bottomTier = document.createElement("div");
  bottomTier.className = "branch-card__tier branch-card__tier--bottom";

  for (let i = 0; i < 10; i += 1) {
    topTier.appendChild(document.createElement("span"));
    bottomTier.appendChild(document.createElement("span"));
  }

  band.appendChild(topTier);
  band.appendChild(bottomTier);
  return band;
}

function renderBranchSkeletons(gridEl) {
  gridEl.textContent = "";
  for (let i = 0; i < 2; i += 1) {
    const card = document.createElement("div");
    card.className = "branch-skeleton";
    card.setAttribute("aria-hidden", "true");

    const top = document.createElement("div");
    top.className = "branch-skeleton__top";

    const body = document.createElement("div");
    body.className = "branch-skeleton__body";

    const titleBar = document.createElement("div");
    titleBar.className = "branch-skeleton__bar branch-skeleton__bar--title";
    const lineA = document.createElement("div");
    lineA.className = "branch-skeleton__bar";
    const lineB = document.createElement("div");
    lineB.className = "branch-skeleton__bar branch-skeleton__bar--short";
    const well = document.createElement("div");
    well.className = "branch-skeleton__well";

    body.appendChild(titleBar);
    body.appendChild(lineA);
    body.appendChild(lineB);
    body.appendChild(well);

    const cta = document.createElement("div");
    cta.className = "branch-skeleton__cta";

    card.appendChild(top);
    card.appendChild(body);
    card.appendChild(cta);
    gridEl.appendChild(card);
  }
}

function renderBranchesError(gridEl, message, onRetry) {
  gridEl.textContent = "";

  const box = document.createElement("div");
  box.className = "branches-error";
  box.setAttribute("role", "alert");

  box.appendChild(createSpotIllustration("offline-error", "branches-error__art"));

  const title = document.createElement("h2");
  title.className = "branches-error__title";
  title.textContent = "Unable to load MenuBurger branches";

  const copy = document.createElement("p");
  copy.className = "branches-error__copy";
  copy.textContent = message || "Check your connection and try loading our Tunasan and Biñan branches again.";

  const retryBtn = document.createElement("button");
  retryBtn.type = "button";
  retryBtn.className = "mb-btn mb-btn--primary";
  retryBtn.appendChild(createIcon("ico-refresh", { size: 18 }));
  const retryText = document.createElement("span");
  retryText.textContent = "Try again";
  retryBtn.appendChild(retryText);
  retryBtn.addEventListener("click", onRetry);

  box.appendChild(title);
  box.appendChild(copy);
  box.appendChild(retryBtn);
  gridEl.appendChild(box);
}

function createSpecRow({ iconId, title, subtitle, trailingText = "" }) {
  const row = document.createElement("div");
  row.className = "branch-spec-row";

  const mode = document.createElement("div");
  mode.className = "branch-spec-row__mode";

  const iconWrap = document.createElement("span");
  iconWrap.className = "branch-spec-row__icon-wrap";
  iconWrap.appendChild(createIcon(iconId, { size: 18 }));

  const labels = document.createElement("div");
  labels.className = "branch-spec-row__labels";

  const titleEl = document.createElement("span");
  titleEl.className = "branch-spec-row__title";
  titleEl.textContent = title;

  const subEl = document.createElement("span");
  subEl.className = "branch-spec-row__sub";
  subEl.textContent = subtitle;

  labels.appendChild(titleEl);
  labels.appendChild(subEl);
  mode.appendChild(iconWrap);
  mode.appendChild(labels);
  row.appendChild(mode);

  if (trailingText) {
    const fee = document.createElement("span");
    fee.className = "branch-spec-row__fee";
    fee.textContent = trailingText;
    row.appendChild(fee);
  }

  return row;
}

function createBranchCard(branch, index, { isSelected, onChoose }) {
  const card = document.createElement("article");
  card.className = `branch-card${isSelected ? " is-selected" : ""}`;
  card.dataset.branchId = branch.id;

  const plinth = document.createElement("div");
  plinth.className = "branch-card__plinth";

  const indexGroup = document.createElement("div");
  indexGroup.className = "branch-card__index-group";

  const num = document.createElement("span");
  num.className = "branch-card__num";
  num.textContent = String(index + 1).padStart(2, "0");

  const eyebrow = document.createElement("span");
  eyebrow.className = "branch-card__eyebrow";
  eyebrow.textContent = "Kitchen Branch";

  indexGroup.appendChild(num);
  indexGroup.appendChild(eyebrow);
  plinth.appendChild(indexGroup);

  if (isSelected) {
    const status = document.createElement("span");
    status.className = "branch-card__status";
    status.appendChild(createIcon("ico-check", { size: 14 }));
    const statusLbl = document.createElement("span");
    statusLbl.textContent = "Selected";
    status.appendChild(statusLbl);
    plinth.appendChild(status);
  }

  plinth.appendChild(createCheckeredBand());
  card.appendChild(plinth);

  const body = document.createElement("div");
  body.className = "branch-card__body";

  const titleBlock = document.createElement("div");
  titleBlock.className = "branch-card__title-block";

  const title = document.createElement("h2");
  title.className = "branch-card__title";
  title.textContent = branch.name;

  const subtitle = document.createElement("p");
  subtitle.className = "branch-card__subtitle";
  subtitle.textContent = `Fresh-to-order kitchen in ${branch.shortName || branch.name}`;

  titleBlock.appendChild(title);
  titleBlock.appendChild(subtitle);
  body.appendChild(titleBlock);

  const details = document.createElement("div");
  details.className = "branch-card__details";

  const addrRow = document.createElement("div");
  addrRow.className = "branch-card__meta-row";
  addrRow.appendChild(createIcon("ico-pin", { size: 18, className: "mb-icon branch-card__meta-icon" }));
  const addrText = document.createElement("p");
  addrText.className = "branch-card__address";
  addrText.textContent = branch.address;
  addrRow.appendChild(addrText);
  details.appendChild(addrRow);

  if (branch.phone) {
    const phoneRow = document.createElement("div");
    phoneRow.className = "branch-card__meta-row";
    phoneRow.appendChild(createIcon("ico-info", { size: 18, className: "mb-icon branch-card__meta-icon branch-card__meta-icon--muted" }));
    const phoneText = document.createElement("p");
    phoneText.className = "branch-card__phone";
    phoneText.textContent = branch.phone;
    phoneRow.appendChild(phoneText);
    details.appendChild(phoneRow);
  }

  body.appendChild(details);

  const specs = document.createElement("div");
  specs.className = "branch-card__specs";

  const feeAmount = Number(branch.deliveryFeePhp) || 0;
  const feeText = `${formatPeso(feeAmount)} delivery fee`;

  specs.appendChild(
    createSpecRow({
      iconId: "ico-delivery",
      title: "Delivery",
      subtitle: "Cash",
      trailingText: feeText
    })
  );

  specs.appendChild(
    createSpecRow({
      iconId: "ico-counter",
      title: "Pick-up",
      subtitle: "Cash or Pay at the Counter"
    })
  );

  body.appendChild(specs);
  card.appendChild(body);

  const foot = document.createElement("div");
  foot.className = "branch-card__foot";

  const cta = document.createElement("button");
  cta.type = "button";
  cta.className = `mb-btn ${isSelected ? "mb-btn--accent" : "mb-btn--primary"} branch-card__cta`;
  const ctaLabel = document.createElement("span");
  ctaLabel.textContent = `Order from ${branch.shortName || branch.name}`;
  cta.appendChild(ctaLabel);
  cta.appendChild(createIcon("ico-arrow-right", { size: 18, className: "mb-icon branch-card__cta-arrow" }));
  cta.addEventListener("click", () => onChoose(branch));

  foot.appendChild(cta);
  card.appendChild(foot);

  return card;
}

function updateCartNotice(noticeEl, cartState, branches) {
  if (!noticeEl) return;
  const count = cartState?.totals?.itemCount || 0;
  const activeBranchId = cartState?.branchId || null;
  if (count <= 0 || !activeBranchId) {
    noticeEl.hidden = true;
    noticeEl.textContent = "";
    return;
  }

  const matchedBranch = (branches || []).find((b) => b.id === activeBranchId);
  const branchLabel = matchedBranch ? matchedBranch.name : activeBranchId;
  const itemWord = count === 1 ? "item" : "items";

  noticeEl.textContent = "";
  noticeEl.appendChild(createIcon("ico-tray", { size: 19, className: "mb-icon branches-cart-notice__icon" }));
  const msg = document.createElement("span");
  msg.textContent = `Active cart: ${count} ${itemWord} for ${branchLabel}. Choosing a different branch clears your current cart.`;
  noticeEl.appendChild(msg);
  noticeEl.hidden = false;
}

async function mountBranchesPage(container) {
  ensureBranchesStylesheet();
  ensureIconSprite();

  let disposed = false;
  let loadedBranches = [];
  let cleanupHeader = () => {};
  let cleanupCards = () => {};

  const cartStore = getCartStore();
  const safeNextUrl = resolveSafeNextUrl();
  const headerHost = container.querySelector("#branches-header");
  const gridEl = container.querySelector("#branches-grid");
  const noticeEl = container.querySelector("#branches-cart-notice");
  const headingEl = container.querySelector("#branches-heading");

  const cleanupOffline = mountOfflineBanner();
  const lenisCtrl = createSubpageLenis();
  const cleanupSplit = revealTextWithSplitType(headingEl, { stagger: 0.032, y: 24, duration: 0.62 });

  const renderHeader = (branchesList) => {
    cleanupHeader();
    const selectedId = getSelectedBranchId();
    const activeBranch = (branchesList || []).find((b) => b.id === selectedId) || null;
    cleanupHeader = mountCustomerHeader(headerHost, {
      activeRoute: "branches",
      branch: activeBranch,
      branches: branchesList || [],
      cartStore,
      onBranchSwitched: (switched) => {
        if (!switched) return;
        setSelectedBranchId(switched.id);
        navigateTo(safeNextUrl);
      }
    });
  };

  renderHeader([]);

  const unsubCart = cartStore.subscribe((state) => {
    if (disposed) return;
    updateCartNotice(noticeEl, state, loadedBranches);
  });

  const handleChooseBranch = (branch) => {
    const cartState = cartStore.getState();
    const hasDifferentBranchItems =
      cartState.totals.itemCount > 0 && cartState.branchId && cartState.branchId !== branch.id;

    if (hasDifferentBranchItems) {
      const count = cartState.totals.itemCount;
      const itemWord = count === 1 ? "item" : "items";
      openConfirmSheet({
        title: `Switch to ${branch.name}?`,
        message: `Switching branches clears your current ${count}-${itemWord} cart because each MenuBurger branch manages its own menu and inventory.`,
        confirmLabel: `Switch to ${branch.shortName || branch.name}`,
        cancelLabel: "Keep current cart",
        danger: true,
        onConfirm: () => {
          setSelectedBranchId(branch.id);
          cartStore.switchBranch(branch.id, { clearCart: true });
          navigateTo(safeNextUrl);
        }
      });
      return;
    }

    setSelectedBranchId(branch.id);
    cartStore.switchBranch(branch.id, { clearCart: false });
    navigateTo(safeNextUrl);
  };

  const loadBranches = async (force = false) => {
    if (!gridEl || disposed) return;
    cleanupCards();
    cleanupCards = () => {};
    renderBranchSkeletons(gridEl);

    try {
      const branches = await fetchBranches({ force });
      if (disposed) return;
      loadedBranches = Array.isArray(branches) ? branches : [];

      renderHeader(loadedBranches);
      updateCartNotice(noticeEl, cartStore.getState(), loadedBranches);

      if (!loadedBranches.length) {
        renderBranchesError(
          gridEl,
          "No active MenuBurger branches were returned. Try refreshing in a moment.",
          () => loadBranches(true)
        );
        return;
      }

      const selectedId = getSelectedBranchId();
      gridEl.textContent = "";
      const cards = [];

      loadedBranches.forEach((branch, index) => {
        const card = createBranchCard(branch, index, {
          isSelected: branch.id === selectedId,
          onChoose: handleChooseBranch
        });
        gridEl.appendChild(card);
        cards.push(card);
      });

      cleanupCards = staggerCardsOnScroll(cards, { y: 26, duration: 0.56 });
    } catch (err) {
      if (disposed) return;
      renderBranchesError(gridEl, err?.message, () => loadBranches(true));
    }
  };

  loadBranches(false);

  return () => {
    disposed = true;
    unsubCart();
    cleanupCards();
    cleanupSplit();
    cleanupHeader();
    cleanupOffline();
    lenisCtrl.destroy();
  };
}

async function mountNotFoundPage(container) {
  ensureBranchesStylesheet();
  ensureIconSprite();

  let disposed = false;
  let cleanupHeader = () => {};
  let artTween = null;

  const cartStore = getCartStore();
  const headerHost = container.querySelector("#not-found-header");
  const artSlot = container.querySelector("#not-found-art-slot");
  const headingEl = container.querySelector("#not-found-heading");
  const menuLink = container.querySelector("#not-found-menu-link");
  const homeLink = container.querySelector("#not-found-home-link");

  const cleanupOffline = mountOfflineBanner();
  const lenisCtrl = createSubpageLenis();

  if (artSlot) {
    artSlot.textContent = "";
    artSlot.appendChild(createSpotIllustration("not-found", "not-found-art__svg"));
  }

  if (menuLink && !menuLink.querySelector("svg")) {
    menuLink.prepend(createIcon("ico-flame", { size: 18 }));
  }

  if (homeLink && !homeLink.querySelector("svg")) {
    homeLink.prepend(createIcon("ico-arrow-back", { size: 18 }));
  }

  const cleanupSplit = revealTextWithSplitType(headingEl, { stagger: 0.03, y: 20, duration: 0.58 });

  if (artSlot && !isReducedMotion() && window.gsap) {
    artTween = window.gsap.fromTo(
      artSlot,
      { y: 18, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.54, ease: "expo.out", clearProps: "transform" }
    );
  }

  const renderHeader = (branchesList) => {
    cleanupHeader();
    const selectedId = getSelectedBranchId();
    const activeBranch = (branchesList || []).find((b) => b.id === selectedId) || null;
    cleanupHeader = mountCustomerHeader(headerHost, {
      activeRoute: "",
      branch: activeBranch,
      branches: branchesList || [],
      cartStore,
      onBranchSwitched: (switched) => {
        if (!switched) return;
        setSelectedBranchId(switched.id);
        navigateTo("/order");
      }
    });
  };

  renderHeader([]);

  fetchBranches()
    .then((branches) => {
      if (disposed) return;
      renderHeader(Array.isArray(branches) ? branches : []);
    })
    .catch(() => {});

  return () => {
    disposed = true;
    if (artTween) {
      try {
        artTween.kill();
      } catch {}
    }
    cleanupSplit();
    cleanupHeader();
    cleanupOffline();
    lenisCtrl.destroy();
  };
}

registerPageController("branches", { mount: mountBranchesPage });
registerPageController("not-found", { mount: mountNotFoundPage });
initCustomerRouter();
