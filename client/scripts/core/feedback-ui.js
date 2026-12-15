import { ORDER_TYPE_DELIVERY } from "/shared/config.js";
import { MAX_FEEDBACK_TEXT_LENGTH, validateCustomerFeedback } from "/shared/validation.js";
import { fetchOrderFeedback, submitOrderFeedback } from "./customer-auth.js";
import { announceFormMessage } from "./form-feedback.js";
import { createIcon } from "./icons.js";
import { isReducedMotion } from "./motion.js";
import { acquireScrollLock, registerOverlay } from "./scroll-lock.js";

const SNOOZE_KEY = "menuburger_fb_snooze_v1";
const SEEN_REPLIES_KEY = "menuburger_fb_seen_replies_v1";
const SNOOZE_MS = 48 * 60 * 60 * 1000;
const INVITE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const RATING_LABELS = {
  1: "1 of 5 — Poor",
  2: "2 of 5 — Below par",
  3: "3 of 5 — Fine",
  4: "4 of 5 — Good",
  5: "5 of 5 — Great"
};

function readStorageMap(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeStorageMap(key, map) {
  try {
    window.localStorage.setItem(key, JSON.stringify(map));
  } catch {}
}

export function isFeedbackSnoozed(orderNumber) {
  if (!orderNumber) return false;
  const map = readStorageMap(SNOOZE_KEY);
  const until = Number(map[orderNumber] || 0);
  return Number.isFinite(until) && until > Date.now();
}

export function snoozeFeedbackInvite(orderNumber) {
  if (!orderNumber) return;
  const map = readStorageMap(SNOOZE_KEY);
  map[orderNumber] = Date.now() + SNOOZE_MS;
  writeStorageMap(SNOOZE_KEY, map);
}

export function isInviteWithinWindow(completedAtIso) {
  if (!completedAtIso) return true;
  const ts = Date.parse(completedAtIso);
  if (!Number.isFinite(ts)) return true;
  return Date.now() - ts <= INVITE_MAX_AGE_MS;
}

export function markBranchReplySeen(orderNumber, replyAtIso) {
  if (!orderNumber) return;
  const map = readStorageMap(SEEN_REPLIES_KEY);
  map[orderNumber] = String(replyAtIso || Date.now());
  writeStorageMap(SEEN_REPLIES_KEY, map);
}

export function hasUnseenBranchReply(ordersList) {
  if (!Array.isArray(ordersList) || !ordersList.length) return false;
  const seen = readStorageMap(SEEN_REPLIES_KEY);
  return ordersList.some(
    (entry) => entry?.hasPublicReply && seen[entry.orderNumber] !== String(entry.publicReplyAt || "")
  );
}

function formatEditLockNote(editLockedAtIso) {
  if (!editLockedAtIso) return "You can edit this rating for 24 hours.";
  const ts = Date.parse(editLockedAtIso);
  if (!Number.isFinite(ts)) return "You can edit this rating for 24 hours.";
  const remMs = ts - Date.now();
  if (remMs <= 0) return "Editing closed after 24 hours.";
  const hrs = Math.ceil(remMs / (60 * 60 * 1000));
  return hrs <= 1 ? "You can edit this rating for about 1 more hour." : `You can edit this rating for ${hrs} more hours.`;
}

function buildRatingRail({ initialValue = 0, readOnly = false, onChange }) {
  const wrap = document.createElement("div");
  wrap.className = "fb-rating-wrap";

  const group = document.createElement("div");
  group.className = "fb-rating-rail";
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", "Overall order rating from 1 to 5");

  const readout = document.createElement("div");
  readout.className = "fb-rating-readout";
  readout.textContent = initialValue ? RATING_LABELS[initialValue] : "Tap 1 to 5 to rate your order";

  let current = initialValue || 0;
  const buttons = [];

  const updateReadout = (val, announce = true) => {
    const nextText = val ? RATING_LABELS[val] : "Tap 1 to 5 to rate your order";
    if (isReducedMotion()) {
      readout.textContent = nextText;
    } else {
      readout.classList.add("is-swapping");
      setTimeout(() => {
        readout.textContent = nextText;
        readout.classList.remove("is-swapping");
      }, 110);
    }
    if (announce && val) {
      announceFormMessage(nextText);
    }
  };

  const selectValue = (val, { focus = false, announce = true } = {}) => {
    if (readOnly) return;
    current = val;
    buttons.forEach((btn, idx) => {
      const num = idx + 1;
      const checked = num === current;
      btn.setAttribute("aria-checked", String(checked));
      btn.setAttribute("tabindex", checked || (current === 0 && num === 1) ? "0" : "-1");
      if (focus && checked) btn.focus();
    });
    updateReadout(current, announce);
    if (typeof onChange === "function") onChange(current);
  };

  for (let num = 1; num <= 5; num += 1) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fb-rating-step";
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(current === num));
    btn.setAttribute("aria-label", RATING_LABELS[num]);
    btn.setAttribute("tabindex", current === num || (current === 0 && num === 1) ? "0" : "-1");
    btn.disabled = readOnly;

    const numSpan = document.createElement("span");
    numSpan.className = "fb-rating-step__num";
    numSpan.textContent = String(num);
    btn.appendChild(numSpan);

    btn.addEventListener("click", () => selectValue(num, { focus: false, announce: true }));
    btn.addEventListener("keydown", (e) => {
      if (readOnly) return;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") {
        e.preventDefault();
        selectValue(current ? Math.min(5, current + 1) : 1, { focus: true, announce: true });
      } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
        e.preventDefault();
        selectValue(current ? Math.max(1, current - 1) : 5, { focus: true, announce: true });
      } else if (e.key === "Home") {
        e.preventDefault();
        selectValue(1, { focus: true, announce: true });
      } else if (e.key === "End") {
        e.preventDefault();
        selectValue(5, { focus: true, announce: true });
      }
    });

    buttons.push(btn);
    group.appendChild(btn);
  }

  wrap.appendChild(group);
  wrap.appendChild(readout);
  return { el: wrap, getValue: () => current, setValue: (v) => selectValue(v, { focus: false, announce: false }) };
}

export function openFeedbackSheet({
  orderNumber,
  orderType = "pickup",
  items = [],
  existingFeedback = null,
  readOnly = false,
  onSaved = null
} = {}) {
  const prevFocus = document.activeElement;
  const backdrop = document.createElement("div");
  backdrop.className = "fb-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-labelledby", "fb-sheet-title");

  const sheet = document.createElement("div");
  sheet.className = "fb-sheet";

  const head = document.createElement("div");
  head.className = "fb-sheet__head";
  const headText = document.createElement("div");
  const eyebrow = document.createElement("div");
  eyebrow.className = "fb-sheet__eyebrow";
  eyebrow.textContent = `ORDER ${orderNumber} · ${orderType === ORDER_TYPE_DELIVERY ? "DELIVERY" : "PICK-UP"}`;
  const title = document.createElement("h2");
  title.id = "fb-sheet-title";
  title.className = "fb-sheet__title";
  title.textContent = readOnly
    ? "Your order rating"
    : existingFeedback
      ? "Edit your rating"
      : "How was your order?";
  headText.appendChild(eyebrow);
  headText.appendChild(title);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "fb-sheet__close";
  closeBtn.setAttribute("aria-label", "Close feedback sheet");
  closeBtn.appendChild(createIcon("ico-close", { size: 18 }));
  head.appendChild(headText);
  head.appendChild(closeBtn);

  const body = document.createElement("div");
  body.className = "fb-sheet__body";
  const foot = document.createElement("div");
  foot.className = "fb-sheet__foot";

  sheet.appendChild(head);
  sheet.appendChild(body);
  sheet.appendChild(foot);
  backdrop.appendChild(sheet);

  let closed = false;
  let releaseLock = () => {};
  let unregisterOverlay = () => {};
  const close = ({ restoreScroll = true } = {}) => {
    if (closed) return;
    closed = true;
    unregisterOverlay();
    document.removeEventListener("keydown", onKeyDown);
    backdrop.classList.remove("is-open");
    const finalize = () => {
      backdrop.remove();
      releaseLock({ restoreScroll });
      if (prevFocus && typeof prevFocus.focus === "function") {
        try {
          prevFocus.focus();
        } catch {}
      }
    };
    if (isReducedMotion()) finalize();
    else setTimeout(finalize, 260);
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };
  document.addEventListener("keydown", onKeyDown);
  closeBtn.addEventListener("click", () => close());
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const formState = {
    overallRating: Number(existingFeedback?.overallRating) || 0,
    foodQualityRating: Number(existingFeedback?.foodQualityRating) || null,
    speedRating: Number(existingFeedback?.speedRating) || null,
    serviceRating: Number(existingFeedback?.serviceRating) || null,
    wouldOrderAgain: typeof existingFeedback?.wouldOrderAgain === "boolean" ? existingFeedback.wouldOrderAgain : null,
    comment: existingFeedback?.comment || "",
    followUpNote: existingFeedback?.followUpNote || "",
    allowPublicDisplay: Boolean(existingFeedback?.allowPublicDisplay),
    itemSentiments: new Map(
      Array.isArray(existingFeedback?.itemSentiments)
        ? existingFeedback.itemSentiments.map((it) => [Number(it.orderItemId), it.sentiment])
        : []
    )
  };

  const renderThankYou = (savedFeedback, isEdit) => {
    body.textContent = "";
    foot.textContent = "";
    title.textContent = isEdit ? "Rating updated" : "Thanks for the feedback";

    const ty = document.createElement("div");
    ty.className = "fb-thankyou";

    const stamp = document.createElement("div");
    stamp.className = "fb-thankyou__stamp";
    stamp.textContent = `${savedFeedback.overallRating} / 5 RECORDED`;

    const h3 = document.createElement("h3");
    h3.className = "fb-thankyou__title";
    h3.textContent = isEdit ? "Your updated rating is saved." : "Noted by the branch team.";

    const copy = document.createElement("p");
    copy.className = "fb-thankyou__copy";
    copy.textContent =
      savedFeedback.overallRating <= 2
        ? "Your branch manager will review this right away so we can do better on your next order."
        : "Thanks for taking a moment to tell us how the order went.";

    const meta = document.createElement("div");
    meta.className = "fb-thankyou__meta";
    meta.textContent = formatEditLockNote(savedFeedback.editLockedAt);

    ty.appendChild(stamp);
    ty.appendChild(h3);
    ty.appendChild(copy);
    ty.appendChild(meta);
    body.appendChild(ty);

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "mb-btn mb-btn--primary";
    backBtn.textContent = "Back to order";
    backBtn.addEventListener("click", () => close());
    foot.appendChild(backBtn);
    announceFormMessage(`Feedback saved with ${savedFeedback.overallRating} out of 5.`);
  };

  const renderForm = (loadedItems) => {
    body.textContent = "";
    foot.textContent = "";

    const errorBox = document.createElement("div");
    errorBox.className = "fb-error";
    errorBox.hidden = true;
    errorBox.setAttribute("role", "alert");
    body.appendChild(errorBox);

    const sec1 = document.createElement("section");
    sec1.className = "fb-section";
    const idx1 = document.createElement("div");
    idx1.className = "fb-section__idx";
    idx1.textContent = "001 / OVERALL (REQUIRED)";
    const lbl1 = document.createElement("div");
    lbl1.className = "fb-section__label";
    lbl1.textContent = "How did everything turn out?";
    sec1.appendChild(idx1);
    sec1.appendChild(lbl1);

    const followUpWrap = document.createElement("div");
    followUpWrap.className = `fb-disclosure${formState.overallRating >= 1 && formState.overallRating <= 2 ? " is-open" : ""}`;
    const followUpInner = document.createElement("div");
    followUpInner.className = "fb-disclosure__inner";
    const followUpLbl = document.createElement("label");
    followUpLbl.className = "fb-section__label";
    followUpLbl.htmlFor = "fb-followup-input";
    followUpLbl.textContent = "What went wrong? (optional)";
    const followUpInput = document.createElement("textarea");
    followUpInput.id = "fb-followup-input";
    followUpInput.className = "fb-textarea";
    followUpInput.maxLength = MAX_FEEDBACK_TEXT_LENGTH;
    followUpInput.placeholder = "Tell the branch what missed the mark so they can fix it.";
    followUpInput.value = formState.followUpNote;
    followUpInput.disabled = readOnly;
    followUpInput.addEventListener("input", () => {
      formState.followUpNote = followUpInput.value;
    });
    followUpInner.appendChild(followUpLbl);
    followUpInner.appendChild(followUpInput);
    followUpWrap.appendChild(followUpInner);

    const rail = buildRatingRail({
      initialValue: formState.overallRating,
      readOnly,
      onChange: (val) => {
        formState.overallRating = val;
        errorBox.hidden = true;
        followUpWrap.classList.toggle("is-open", val >= 1 && val <= 2);
      }
    });
    sec1.appendChild(rail.el);
    sec1.appendChild(followUpWrap);
    body.appendChild(sec1);

    const sec2 = document.createElement("section");
    sec2.className = "fb-section";
    const idx2 = document.createElement("div");
    idx2.className = "fb-section__idx";
    idx2.textContent = "002 / EXPERIENCE (OPTIONAL)";
    sec2.appendChild(idx2);

    const aspectDefs = [
      { key: "foodQualityRating", label: "Food quality" },
      { key: "speedRating", label: "Speed" },
      {
        key: "serviceRating",
        label: orderType === ORDER_TYPE_DELIVERY ? "Delivery handling" : "Counter service"
      }
    ];
    const aspectList = document.createElement("div");
    aspectList.className = "fb-aspect-list";

    for (const def of aspectDefs) {
      const row = document.createElement("div");
      row.className = "fb-aspect-row";
      const lbl = document.createElement("span");
      lbl.className = "fb-aspect-row__label";
      lbl.textContent = def.label;
      const scale = document.createElement("div");
      scale.className = "fb-mini-scale";
      scale.setAttribute("role", "group");
      scale.setAttribute("aria-label", `${def.label} rating`);

      const btns = [];
      for (let n = 1; n <= 5; n += 1) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "fb-mini-btn";
        b.textContent = String(n);
        b.disabled = readOnly;
        b.setAttribute("aria-pressed", String(formState[def.key] === n));
        b.addEventListener("click", () => {
          if (readOnly) return;
          formState[def.key] = formState[def.key] === n ? null : n;
          btns.forEach((el, idx) => {
            el.setAttribute("aria-pressed", String(formState[def.key] === idx + 1));
          });
        });
        btns.push(b);
        scale.appendChild(b);
      }
      row.appendChild(lbl);
      row.appendChild(scale);
      aspectList.appendChild(row);
    }
    sec2.appendChild(aspectList);

    const againRow = document.createElement("div");
    againRow.className = "fb-aspect-row";
    const againLbl = document.createElement("span");
    againLbl.className = "fb-aspect-row__label";
    againLbl.textContent = "Would you order this again?";
    const againSeg = document.createElement("div");
    againSeg.className = "fb-seg";
    const yesBtn = document.createElement("button");
    yesBtn.type = "button";
    yesBtn.className = "fb-seg__btn";
    yesBtn.textContent = "Yes";
    yesBtn.disabled = readOnly;
    yesBtn.setAttribute("aria-pressed", String(formState.wouldOrderAgain === true));
    const noBtn = document.createElement("button");
    noBtn.type = "button";
    noBtn.className = "fb-seg__btn";
    noBtn.textContent = "No";
    noBtn.disabled = readOnly;
    noBtn.setAttribute("aria-pressed", String(formState.wouldOrderAgain === false));
    yesBtn.addEventListener("click", () => {
      if (readOnly) return;
      formState.wouldOrderAgain = formState.wouldOrderAgain === true ? null : true;
      yesBtn.setAttribute("aria-pressed", String(formState.wouldOrderAgain === true));
      noBtn.setAttribute("aria-pressed", String(formState.wouldOrderAgain === false));
    });
    noBtn.addEventListener("click", () => {
      if (readOnly) return;
      formState.wouldOrderAgain = formState.wouldOrderAgain === false ? null : false;
      yesBtn.setAttribute("aria-pressed", String(formState.wouldOrderAgain === true));
      noBtn.setAttribute("aria-pressed", String(formState.wouldOrderAgain === false));
    });
    againSeg.appendChild(yesBtn);
    againSeg.appendChild(noBtn);
    againRow.appendChild(againLbl);
    againRow.appendChild(againSeg);
    sec2.appendChild(againRow);
    body.appendChild(sec2);

    if (Array.isArray(loadedItems) && loadedItems.length > 0) {
      const sec3 = document.createElement("section");
      sec3.className = "fb-section";
      const idx3 = document.createElement("div");
      idx3.className = "fb-section__idx";
      idx3.textContent = "003 / ITEMS (OPTIONAL)";
      sec3.appendChild(idx3);

      const list = document.createElement("div");
      list.className = "fb-item-list";

      for (const it of loadedItems) {
        const oid = Number(it.orderItemId || it.id);
        if (!Number.isSafeInteger(oid) || oid <= 0) continue;
        const row = document.createElement("div");
        row.className = "fb-item-row";
        const nm = document.createElement("span");
        nm.className = "fb-item-row__name";
        nm.textContent = `${it.quantity || 1}x ${it.productName || it.name}`;

        const btns = document.createElement("div");
        btns.className = "fb-item-row__btns";
        const likeBtn = document.createElement("button");
        likeBtn.type = "button";
        likeBtn.className = "fb-sent-btn";
        likeBtn.textContent = "Liked";
        likeBtn.disabled = readOnly;
        likeBtn.setAttribute("aria-pressed", String(formState.itemSentiments.get(oid) === "like"));

        const disBtn = document.createElement("button");
        disBtn.type = "button";
        disBtn.className = "fb-sent-btn";
        disBtn.textContent = "Needs work";
        disBtn.disabled = readOnly;
        disBtn.setAttribute("aria-pressed", String(formState.itemSentiments.get(oid) === "dislike"));

        likeBtn.addEventListener("click", () => {
          if (readOnly) return;
          if (formState.itemSentiments.get(oid) === "like") formState.itemSentiments.delete(oid);
          else formState.itemSentiments.set(oid, "like");
          likeBtn.setAttribute("aria-pressed", String(formState.itemSentiments.get(oid) === "like"));
          disBtn.setAttribute("aria-pressed", String(formState.itemSentiments.get(oid) === "dislike"));
        });
        disBtn.addEventListener("click", () => {
          if (readOnly) return;
          if (formState.itemSentiments.get(oid) === "dislike") formState.itemSentiments.delete(oid);
          else formState.itemSentiments.set(oid, "dislike");
          likeBtn.setAttribute("aria-pressed", String(formState.itemSentiments.get(oid) === "like"));
          disBtn.setAttribute("aria-pressed", String(formState.itemSentiments.get(oid) === "dislike"));
        });

        btns.appendChild(likeBtn);
        btns.appendChild(disBtn);
        row.appendChild(nm);
        row.appendChild(btns);
        list.appendChild(row);
      }
      if (list.children.length > 0) {
        sec3.appendChild(list);
        body.appendChild(sec3);
      }
    }

    const sec4 = document.createElement("section");
    sec4.className = "fb-section";
    const idx4 = document.createElement("div");
    idx4.className = "fb-section__idx";
    idx4.textContent = "004 / NOTE (OPTIONAL)";
    const lbl4 = document.createElement("label");
    lbl4.className = "fb-section__label";
    lbl4.htmlFor = "fb-comment-input";
    lbl4.textContent = "Anything else to share?";

    const textarea = document.createElement("textarea");
    textarea.id = "fb-comment-input";
    textarea.className = "fb-textarea";
    textarea.maxLength = MAX_FEEDBACK_TEXT_LENGTH;
    textarea.placeholder = "Share what stood out or what we can improve (up to 500 characters).";
    textarea.value = formState.comment;
    textarea.disabled = readOnly;

    const counterRow = document.createElement("div");
    counterRow.className = "fb-counter-row";
    const hintSpan = document.createElement("span");
    hintSpan.textContent = "Plain text only";
    const countSpan = document.createElement("span");
    countSpan.textContent = `${formState.comment.length} / ${MAX_FEEDBACK_TEXT_LENGTH}`;
    counterRow.appendChild(hintSpan);
    counterRow.appendChild(countSpan);

    textarea.addEventListener("input", () => {
      formState.comment = textarea.value;
      countSpan.textContent = `${textarea.value.length} / ${MAX_FEEDBACK_TEXT_LENGTH}`;
    });

    const consentLbl = document.createElement("label");
    consentLbl.className = "fb-consent";
    const consentCb = document.createElement("input");
    consentCb.type = "checkbox";
    consentCb.checked = formState.allowPublicDisplay;
    consentCb.disabled = readOnly;
    consentCb.addEventListener("change", () => {
      formState.allowPublicDisplay = Boolean(consentCb.checked);
    });
    const consentTxt = document.createElement("span");
    consentTxt.textContent = "Allow MenuBurger to display my first name if this review is featured.";
    consentLbl.appendChild(consentCb);
    consentLbl.appendChild(consentTxt);

    sec4.appendChild(idx4);
    sec4.appendChild(lbl4);
    sec4.appendChild(textarea);
    sec4.appendChild(counterRow);
    sec4.appendChild(consentLbl);
    body.appendChild(sec4);

    if (readOnly) {
      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "mb-btn mb-btn--primary";
      doneBtn.textContent = "Close";
      doneBtn.addEventListener("click", () => close());
      foot.appendChild(doneBtn);
      return;
    }

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "mb-btn mb-btn--secondary";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => close());

    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "mb-btn mb-btn--primary";
    submitBtn.textContent = existingFeedback ? "Save changes" : "Send rating";

    let submitting = false;
    submitBtn.addEventListener("click", async () => {
      if (submitting) return;
      errorBox.hidden = true;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        errorBox.textContent = "You are offline. Reconnect to send your rating.";
        errorBox.hidden = false;
        return;
      }

      const payload = {
        overallRating: formState.overallRating,
        foodQualityRating: formState.foodQualityRating,
        speedRating: formState.speedRating,
        serviceRating: formState.serviceRating,
        wouldOrderAgain: formState.wouldOrderAgain,
        comment: formState.comment,
        followUpNote: formState.overallRating <= 2 ? formState.followUpNote : "",
        allowPublicDisplay: formState.allowPublicDisplay,
        items: Array.from(formState.itemSentiments.entries()).map(([orderItemId, sentiment]) => ({
          orderItemId,
          sentiment
        }))
      };

      const check = validateCustomerFeedback(payload);
      if (!check.valid) {
        errorBox.textContent = check.errors[check.firstErrorField] || "Choose an overall rating from 1 to 5.";
        errorBox.hidden = false;
        body.scrollTo({ top: 0, behavior: isReducedMotion() ? "auto" : "smooth" });
        return;
      }

      submitting = true;
      submitBtn.disabled = true;
      submitBtn.textContent = "Saving...";
      try {
        const res = await submitOrderFeedback(orderNumber, payload);
        if (closed) return;
        if (!res?.ok || !res.feedback) {
          errorBox.textContent = res?.error || "Could not save your rating right now. Try again.";
          errorBox.hidden = false;
          submitting = false;
          submitBtn.disabled = false;
          submitBtn.textContent = existingFeedback ? "Save changes" : "Send rating";
          return;
        }
        if (typeof onSaved === "function") {
          try {
            onSaved(res.feedback);
          } catch {}
        }
        renderThankYou(res.feedback, Boolean(res.isEdit));
      } catch (err) {
        if (closed) return;
        const msg = err?.status === 401
          ? "Your session expired. Sign back in to submit your rating."
          : err?.offline
            ? "You appear to be offline. Reconnect and try again."
            : err?.message || "Could not save your rating right now.";
        errorBox.textContent = msg;
        errorBox.hidden = false;
        submitting = false;
        submitBtn.disabled = false;
        submitBtn.textContent = existingFeedback ? "Save changes" : "Send rating";
      }
    });

    foot.appendChild(cancelBtn);
    foot.appendChild(submitBtn);
  };

  document.body.appendChild(backdrop);
  releaseLock = acquireScrollLock({ rootEl: sheet, scrollEl: body });
  unregisterOverlay = registerOverlay(() => close({ restoreScroll: false }));
  requestAnimationFrame(() => backdrop.classList.add("is-open"));

  if (Array.isArray(items) && items.length > 0 && items.every((it) => Number(it.orderItemId || it.id) > 0)) {
    renderForm(items);
  } else {
    body.textContent = "Loading order details...";
    fetchOrderFeedback(orderNumber)
      .then((res) => {
        if (closed) return;
        if (res?.ok) {
          if (res.feedback && !existingFeedback) {
            formState.overallRating = Number(res.feedback.overallRating) || 0;
            formState.foodQualityRating = Number(res.feedback.foodQualityRating) || null;
            formState.speedRating = Number(res.feedback.speedRating) || null;
            formState.serviceRating = Number(res.feedback.serviceRating) || null;
            formState.wouldOrderAgain = typeof res.feedback.wouldOrderAgain === "boolean" ? res.feedback.wouldOrderAgain : null;
            formState.comment = res.feedback.comment || "";
            formState.followUpNote = res.feedback.followUpNote || "";
            formState.allowPublicDisplay = Boolean(res.feedback.allowPublicDisplay);
            formState.itemSentiments = new Map(
              Array.isArray(res.feedback.itemSentiments)
                ? res.feedback.itemSentiments.map((it) => [Number(it.orderItemId), it.sentiment])
                : []
            );
          }
          renderForm(Array.isArray(res.items) ? res.items : []);
        } else {
          renderForm([]);
        }
      })
      .catch(() => {
        if (!closed) renderForm([]);
      });
  }

  return { close };
}

export function buildOrderStatusFeedbackSection({
  order,
  feedbackData,
  onFeedbackUpdated
}) {
  if (!order || order.status !== "completed" || !feedbackData?.ok) return null;

  const existing = feedbackData.feedback || null;
  if (existing) {
    if (existing.publicReply?.createdAt) {
      markBranchReplySeen(order.orderNumber, existing.publicReply.createdAt);
    }

    const card = document.createElement("section");
    card.className = "fb-summary-card";
    card.setAttribute("aria-label", "Your order feedback");

    const top = document.createElement("div");
    top.className = "fb-summary-card__top";

    const scoreWrap = document.createElement("div");
    scoreWrap.className = "fb-summary-card__score";
    const num = document.createElement("span");
    num.className = "fb-summary-card__num";
    num.textContent = `${existing.overallRating} / 5`;
    const lbl = document.createElement("span");
    lbl.className = "fb-summary-card__label";
    lbl.textContent = RATING_LABELS[existing.overallRating] || "Rated";
    scoreWrap.appendChild(num);
    scoreWrap.appendChild(lbl);
    top.appendChild(scoreWrap);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = feedbackData.canEdit ? "fb-card-row__btn" : "fb-card-row__btn fb-card-row__btn--ghost";
    btn.textContent = feedbackData.canEdit ? "Edit rating" : "View rating";
    btn.addEventListener("click", () => {
      openFeedbackSheet({
        orderNumber: order.orderNumber,
        orderType: order.orderType,
        items: feedbackData.items || [],
        existingFeedback: existing,
        readOnly: !feedbackData.canEdit,
        onSaved: onFeedbackUpdated
      });
    });
    top.appendChild(btn);
    card.appendChild(top);

    if (existing.comment) {
      const note = document.createElement("p");
      note.className = "fb-summary-card__note";
      note.textContent = existing.comment;
      card.appendChild(note);
    }

    const meta = document.createElement("div");
    meta.className = "fb-summary-card__meta";
    meta.textContent = formatEditLockNote(existing.editLockedAt);
    card.appendChild(meta);

    if (existing.publicReply?.replyText) {
      const replyBox = document.createElement("div");
      replyBox.className = "fb-reply-box";
      const rHead = document.createElement("div");
      rHead.className = "fb-reply-box__head";
      rHead.textContent = `Branch reply · ${order.branchName || "MenuBurger"}`;
      const rText = document.createElement("p");
      rText.className = "fb-reply-box__text";
      rText.textContent = existing.publicReply.replyText;
      replyBox.appendChild(rHead);
      replyBox.appendChild(rText);
      card.appendChild(replyBox);
    }

    return card;
  }

  if (!feedbackData.canRate) return null;
  if (isFeedbackSnoozed(order.orderNumber) || !isInviteWithinWindow(feedbackData.completedAt)) {
    return null;
  }

  const card = document.createElement("section");
  card.className = "fb-invite";
  card.setAttribute("aria-label", "Rate your completed order");

  const head = document.createElement("div");
  head.className = "fb-invite__head";
  const textCol = document.createElement("div");
  const kicker = document.createElement("div");
  kicker.className = "fb-invite__kicker";
  kicker.textContent = "ORDER COMPLETE · QUICK RATING";
  const h2 = document.createElement("h2");
  h2.className = "fb-invite__title";
  h2.textContent = `How was your ${order.branchName || "MenuBurger"} order?`;
  const copy = document.createElement("p");
  copy.className = "fb-invite__copy";
  copy.textContent = "Tap a score from 1 to 5. Everything else is optional and goes straight to the branch team.";
  textCol.appendChild(kicker);
  textCol.appendChild(h2);
  head.appendChild(textCol);
  card.appendChild(head);
  card.appendChild(copy);

  const actions = document.createElement("div");
  actions.className = "fb-invite__actions";

  const rateBtn = document.createElement("button");
  rateBtn.type = "button";
  rateBtn.className = "fb-invite__cta";
  rateBtn.textContent = "Rate this order";
  rateBtn.addEventListener("click", () => {
    openFeedbackSheet({
      orderNumber: order.orderNumber,
      orderType: order.orderType,
      items: feedbackData.items || [],
      existingFeedback: null,
      readOnly: false,
      onSaved: onFeedbackUpdated
    });
  });

  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "fb-invite__dismiss";
  dismissBtn.textContent = "Not now";
  dismissBtn.addEventListener("click", () => {
    snoozeFeedbackInvite(order.orderNumber);
    card.remove();
  });

  actions.appendChild(rateBtn);
  actions.appendChild(dismissBtn);
  card.appendChild(actions);

  return card;
}
