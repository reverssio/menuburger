import { ORDER_TYPE_LABELS } from "/shared/config.js";
import { MAX_FEEDBACK_TEXT_LENGTH, validateStaffFeedbackReply } from "/shared/validation.js";
import { staffApi } from "/scripts/staff/staff-api.js";
import { formatCustomerName, formatTimestamp, showStaffModal } from "/scripts/staff/staff-shell.js";

function sEl(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "className") node.className = v;
    else if (k === "textContent") node.textContent = String(v);
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "value") node.value = String(v);
    else if (k === "disabled") node.disabled = Boolean(v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const ch of Array.isArray(children) ? children : [children]) {
    if (ch === null || ch === undefined || ch === false) continue;
    node.appendChild(typeof ch === "string" ? document.createTextNode(ch) : ch);
  }
  return node;
}

function fmtAvg(val) {
  return val === null || val === undefined ? "—" : `${Number(val).toFixed(2)} / 5`;
}

function triageChipClass(status) {
  if (status === "resolved") return "staff-chip staff-chip--success";
  if (status === "acknowledged") return "staff-chip staff-chip--gold";
  return "staff-chip staff-chip--flame";
}

function triageLabel(status) {
  if (status === "resolved") return "Resolved";
  if (status === "acknowledged") return "Acknowledged";
  return "New";
}

function openReplyModal(item, onSuccess) {
  const errEl = sEl("div", { className: "staff-alert", hidden: true });
  const textarea = sEl("textarea", {
    className: "staff-textarea",
    maxLength: MAX_FEEDBACK_TEXT_LENGTH,
    placeholder: "Write a clear, helpful reply to the customer (up to 500 characters)."
  });
  const countEl = sEl("div", {
    className: "staff-muted staff-mono",
    textContent: `0 / ${MAX_FEEDBACK_TEXT_LENGTH}`
  });
  textarea.addEventListener("input", () => {
    countEl.textContent = `${textarea.value.length} / ${MAX_FEEDBACK_TEXT_LENGTH}`;
  });

  const body = sEl("div", { style: { display: "grid", gap: "10px" } }, [
    sEl("p", {
      className: "staff-muted",
      textContent: `Order ${item.orderNumber} · Rated ${item.overallRating} / 5. One public reply can be posted per review.`
    }),
    errEl,
    textarea,
    countEl
  ]);

  let modalApi = null;
  let busy = false;
  const submitBtn = sEl("button", {
    type: "button",
    className: "staff-btn staff-btn--accent",
    textContent: "Post reply",
    onClick: async () => {
      if (busy) return;
      errEl.hidden = true;
      const check = validateStaffFeedbackReply({ replyText: textarea.value });
      if (!check.valid) {
        errEl.textContent = check.error;
        errEl.hidden = false;
        return;
      }
      busy = true;
      submitBtn.disabled = true;
      submitBtn.textContent = "Posting...";
      try {
        const res = await staffApi.replyToFeedback(item.id, check.value);
        if (modalApi) modalApi.close();
        if (typeof onSuccess === "function") onSuccess(res);
      } catch (err) {
        errEl.textContent = err?.message || "Could not post reply.";
        errEl.hidden = false;
        busy = false;
        submitBtn.disabled = false;
        submitBtn.textContent = "Post reply";
      }
    }
  });

  const cancelBtn = sEl("button", {
    type: "button",
    className: "staff-btn staff-btn--secondary",
    textContent: "Cancel",
    onClick: () => modalApi && modalApi.close()
  });

  modalApi = showStaffModal({
    title: `Reply to ${item.orderNumber}`,
    bodyNode: body,
    actions: [cancelBtn, submitBtn]
  });
}

function buildFeedbackEntryCard(item, { onMutated, setBanner }) {
  const isLow = Number(item.overallRating) <= 2 && item.triageStatus !== "resolved";
  const card = sEl("article", {
    className: `staff-fb-entry${isLow ? " staff-fb-entry--low" : ""}`
  });

  const head = sEl("div", { className: "staff-fb-entry__head" }, [
    sEl("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } }, [
      sEl("strong", { className: "staff-mono", textContent: item.orderNumber }),
      sEl("span", {
        className: Number(item.overallRating) <= 2 ? "staff-chip staff-chip--danger" : "staff-chip staff-chip--gold",
        textContent: `${item.overallRating} / 5`
      }),
      sEl("span", {
        className: "staff-chip",
        textContent: ORDER_TYPE_LABELS[item.orderType] || item.orderType
      }),
      sEl("span", {
        className: triageChipClass(item.triageStatus),
        textContent: triageLabel(item.triageStatus)
      })
    ]),
    sEl("span", {
      className: "staff-muted staff-mono",
      textContent: `${item.branchId} · ${formatTimestamp(item.submittedAt)}`
    })
  ]);
  card.appendChild(head);

  const subMeta = [];
  const custName = formatCustomerName(item.customerName || "");
  if (custName) subMeta.push(`Customer: ${custName}${item.allowPublicDisplay ? " (public display allowed)" : ""}`);
  if (item.foodQualityRating) subMeta.push(`Food ${item.foodQualityRating}/5`);
  if (item.speedRating) subMeta.push(`Speed ${item.speedRating}/5`);
  if (item.serviceRating) {
    subMeta.push(`${item.orderType === "delivery" ? "Delivery" : "Counter"} ${item.serviceRating}/5`);
  }
  if (typeof item.wouldOrderAgain === "boolean") {
    subMeta.push(item.wouldOrderAgain ? "Would order again: Yes" : "Would order again: No");
  }
  if (subMeta.length) {
    card.appendChild(sEl("p", { className: "staff-muted", textContent: subMeta.join(" · ") }));
  }

  if (item.followUpNote) {
    card.appendChild(
      sEl("div", { className: "staff-fb-note staff-fb-note--warn" }, [
        sEl("span", { className: "staff-mono", textContent: "ISSUE NOTE: " }),
        item.followUpNote
      ])
    );
  }
  if (item.comment) {
    card.appendChild(sEl("p", { className: "staff-fb-comment", textContent: item.comment }));
  }

  if (Array.isArray(item.itemSentiments) && item.itemSentiments.length > 0) {
    const pills = sEl("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } });
    for (const it of item.itemSentiments) {
      pills.appendChild(
        sEl("span", {
          className: it.sentiment === "like" ? "staff-chip staff-chip--success" : "staff-chip staff-chip--danger",
          textContent: `${it.productName}: ${it.sentiment === "like" ? "Liked" : "Needs work"}`
        })
      );
    }
    card.appendChild(pills);
  }

  if (item.publicReply?.replyText) {
    card.appendChild(
      sEl("div", { className: "staff-fb-reply" }, [
        sEl("div", {
          className: "staff-mono staff-muted",
          textContent: `Branch reply by ${item.publicReply.actorName || "Staff"} · ${formatTimestamp(item.publicReply.createdAt)}`
        }),
        sEl("p", { textContent: item.publicReply.replyText })
      ])
    );
  }

  const controls = sEl("div", { className: "staff-fb-entry__actions" });
  const statusSelect = sEl("select", {
    className: "staff-select",
    "aria-label": `Triage status for ${item.orderNumber}`,
    style: { inlineSize: "auto", minInlineSize: "155px" }
  }, [
    sEl("option", { value: "new", textContent: "New" }),
    sEl("option", { value: "acknowledged", textContent: "Acknowledged" }),
    sEl("option", { value: "resolved", textContent: "Resolved" })
  ]);
  statusSelect.value = item.triageStatus || "new";
  statusSelect.addEventListener("change", async () => {
    const next = statusSelect.value;
    statusSelect.disabled = true;
    try {
      await staffApi.updateFeedbackTriage(item.id, next);
      if (typeof setBanner === "function") setBanner(`Updated ${item.orderNumber} to ${triageLabel(next)}.`, "ok");
      if (typeof onMutated === "function") onMutated();
    } catch (err) {
      statusSelect.value = item.triageStatus || "new";
      if (typeof setBanner === "function") setBanner(err?.message || "Could not update status.", "error");
    } finally {
      statusSelect.disabled = false;
    }
  });
  controls.appendChild(statusSelect);

  if (!item.publicReply) {
    const replyBtn = sEl("button", {
      type: "button",
      className: "staff-btn staff-btn--secondary",
      textContent: "Reply to customer",
      onClick: () => {
        openReplyModal(item, () => {
          if (typeof setBanner === "function") setBanner(`Public reply posted on ${item.orderNumber}.`, "ok");
          if (typeof onMutated === "function") onMutated();
        });
      }
    });
    controls.appendChild(replyBtn);
  }

  card.appendChild(controls);
  return card;
}

export async function renderStaffFeedbackTab(container, { isAdmin = false, branches = [], filterState, setBanner }) {
  const filters = filterState || {
    branchId: "",
    rating: "",
    orderType: "",
    triageStatus: "",
    dateFrom: "",
    dateTo: ""
  };

  const buildQuery = () => {
    const params = new URLSearchParams();
    if (isAdmin && filters.branchId) params.set("branchId", filters.branchId);
    if (filters.rating) params.set("rating", filters.rating);
    if (filters.orderType) params.set("orderType", filters.orderType);
    if (filters.triageStatus) params.set("triageStatus", filters.triageStatus);
    if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
    if (filters.dateTo) params.set("dateTo", filters.dateTo);
    return params.toString();
  };

  const data = await staffApi.getFeedback(buildQuery());
  const summary = data.summary || {};
  const dist = summary.distribution || { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
  const totalCount = Number(summary.totalCount) || 0;
  const aspectAvgs = summary.aspectAvgs || {};
  const needsAttention = Array.isArray(data.needsAttention) ? data.needsAttention : [];
  const itemSentiment = Array.isArray(data.itemSentiment) ? data.itemSentiment : [];
  const items = Array.isArray(data.items) ? data.items : [];
  const branchComparison = Array.isArray(data.branchComparison) ? data.branchComparison : [];

  const reload = async () => {
    const parent = container.parentNode;
    if (!parent) return;
    container.textContent = "";
    await renderStaffFeedbackTab(container, { isAdmin, branches, filterState: filters, setBanner });
  };

  const kpiRow = sEl("div", { className: "staff-kpis" }, [
    sEl("div", { className: "staff-kpi" }, [
      sEl("span", { className: "staff-kpi__label", textContent: "Average Rating" }),
      sEl("span", { className: "staff-kpi__value", textContent: fmtAvg(summary.avgRating) }),
      sEl("span", { className: "staff-muted", textContent: `${totalCount} total ${totalCount === 1 ? "review" : "reviews"}` })
    ]),
    sEl("div", { className: "staff-kpi" }, [
      sEl("span", { className: "staff-kpi__label", textContent: "Would Order Again" }),
      sEl("span", {
        className: "staff-kpi__value",
        textContent: summary.wouldOrderAgainPct === null || summary.wouldOrderAgainPct === undefined ? "—" : `${summary.wouldOrderAgainPct}%`
      }),
      sEl("span", { className: "staff-muted", textContent: "Among customers who answered" })
    ]),
    sEl("div", { className: "staff-kpi" }, [
      sEl("span", { className: "staff-kpi__label", textContent: "Needs Attention (1–2★)" }),
      sEl("span", { className: "staff-kpi__value", textContent: String(summary.needsAttentionCount || 0) }),
      sEl("span", { className: "staff-muted", textContent: "Unresolved low ratings" })
    ]),
    sEl("div", { className: "staff-kpi" }, [
      sEl("span", { className: "staff-kpi__label", textContent: "Food / Speed / Service" }),
      sEl("span", {
        className: "staff-kpi__value",
        style: { fontSize: "1.15rem" },
        textContent: `${aspectAvgs.foodQuality ?? "—"} · ${aspectAvgs.speed ?? "—"} · ${aspectAvgs.service ?? "—"}`
      }),
      sEl("span", { className: "staff-muted", textContent: "Optional aspect averages" })
    ])
  ]);
  container.appendChild(kpiRow);

  if (isAdmin && branchComparison.length > 0) {
    const compCard = sEl("section", { className: "staff-card" }, [
      sEl("h2", { className: "staff-card__title", textContent: "Branch Comparison" }),
      sEl("div", { className: "staff-fb-compare" }, branchComparison.map((b) =>
        sEl("div", { className: "staff-fb-compare__card" }, [
          sEl("div", { className: "staff-fb-compare__head" }, [
            sEl("strong", { textContent: b.branchName || b.branchId }),
            sEl("span", { className: "staff-chip staff-chip--gold", textContent: fmtAvg(b.avgRating) })
          ]),
          sEl("p", {
            className: "staff-muted",
            textContent: `${b.totalCount || 0} reviews · ${b.needsAttentionCount || 0} unresolved 1–2★`
          }),
          sEl("p", {
            className: "staff-mono staff-muted",
            textContent: `Food ${b.aspectAvgs?.foodQuality ?? "—"} · Speed ${b.aspectAvgs?.speed ?? "—"} · Service ${b.aspectAvgs?.service ?? "—"}`
          })
        ])
      ))
    ]);
    container.appendChild(compCard);
  }

  const statsGrid = sEl("div", { className: "staff-fb-split" });

  const distCard = sEl("section", { className: "staff-card" }, [
    sEl("h2", { className: "staff-card__title", textContent: "Rating Distribution" }),
    sEl("div", { className: "staff-fb-bars" }, [5, 4, 3, 2, 1].map((star) => {
      const cnt = Number(dist[String(star)] || 0);
      const pct = totalCount > 0 ? Math.round((cnt / totalCount) * 100) : 0;
      return sEl("div", { className: "staff-fb-bar-row" }, [
        sEl("span", { className: "staff-mono", textContent: `${star}★` }),
        sEl("div", { className: "staff-fb-bar-track" }, [
          sEl("div", {
            className: `staff-fb-bar-fill${star <= 2 ? " is-low" : ""}`,
            style: { inlineSize: `${pct}%` }
          })
        ]),
        sEl("span", { className: "staff-mono staff-muted", textContent: `${cnt} (${pct}%)` })
      ]);
    }))
  ]);
  statsGrid.appendChild(distCard);

  const sentCard = sEl("section", { className: "staff-card" }, [
    sEl("h2", { className: "staff-card__title", textContent: "Menu Item Sentiment" }),
    itemSentiment.length === 0
      ? sEl("p", { className: "staff-muted", textContent: "No per-item feedback recorded yet." })
      : sEl("div", { className: "staff-fb-sent-list" }, itemSentiment.slice(0, 12).map((s) =>
          sEl("div", { className: "staff-fb-sent-row" }, [
            sEl("span", { textContent: s.productName }),
            sEl("span", {
              className: "staff-mono",
              textContent: `${s.likes} liked · ${s.dislikes} needs work`
            })
          ])
        ))
  ]);
  statsGrid.appendChild(sentCard);
  container.appendChild(statsGrid);

  if (needsAttention.length > 0) {
    const attentionCard = sEl("section", { className: "staff-card staff-fb-attention" }, [
      sEl("div", { className: "staff-card__head" }, [
        sEl("div", {}, [
          sEl("h2", { className: "staff-card__title", textContent: `Needs Attention (${needsAttention.length})` }),
          sEl("p", { className: "staff-muted", textContent: "Unresolved 1★ and 2★ reviews ordered by severity." })
        ])
      ]),
      sEl("div", { className: "staff-fb-list" }, needsAttention.map((it) =>
        buildFeedbackEntryCard(it, { onMutated: reload, setBanner })
      ))
    ]);
    container.appendChild(attentionCard);
  }

  const filterBar = sEl("div", { className: "staff-fb-filters" });
  if (isAdmin) {
    const bSel = sEl("select", {
      className: "staff-select",
      "aria-label": "Filter by branch",
      onChange: () => {
        filters.branchId = bSel.value;
        reload();
      }
    }, [
      sEl("option", { value: "", textContent: "All branches" }),
      ...branches.map((b) => sEl("option", { value: b.id, textContent: b.name }))
    ]);
    bSel.value = filters.branchId || "";
    filterBar.appendChild(bSel);
  }

  const rSel = sEl("select", {
    className: "staff-select",
    "aria-label": "Filter by rating",
    onChange: () => {
      filters.rating = rSel.value;
      reload();
    }
  }, [
    sEl("option", { value: "", textContent: "All ratings" }),
    ...[5, 4, 3, 2, 1].map((n) => sEl("option", { value: String(n), textContent: `${n} stars` }))
  ]);
  rSel.value = filters.rating || "";
  filterBar.appendChild(rSel);

  const tSel = sEl("select", {
    className: "staff-select",
    "aria-label": "Filter by order type",
    onChange: () => {
      filters.orderType = tSel.value;
      reload();
    }
  }, [
    sEl("option", { value: "", textContent: "All modes" }),
    sEl("option", { value: "pickup", textContent: "Pick-up" }),
    sEl("option", { value: "delivery", textContent: "Delivery" })
  ]);
  tSel.value = filters.orderType || "";
  filterBar.appendChild(tSel);

  const sSel = sEl("select", {
    className: "staff-select",
    "aria-label": "Filter by triage status",
    onChange: () => {
      filters.triageStatus = sSel.value;
      reload();
    }
  }, [
    sEl("option", { value: "", textContent: "All statuses" }),
    sEl("option", { value: "new", textContent: "New" }),
    sEl("option", { value: "acknowledged", textContent: "Acknowledged" }),
    sEl("option", { value: "resolved", textContent: "Resolved" })
  ]);
  sSel.value = filters.triageStatus || "";
  filterBar.appendChild(sSel);

  const fromInput = sEl("input", {
    type: "date",
    className: "staff-input",
    "aria-label": "From date",
    value: filters.dateFrom || "",
    onChange: () => {
      filters.dateFrom = fromInput.value;
      reload();
    }
  });
  const toInput = sEl("input", {
    type: "date",
    className: "staff-input",
    "aria-label": "To date",
    value: filters.dateTo || "",
    onChange: () => {
      filters.dateTo = toInput.value;
      reload();
    }
  });
  filterBar.appendChild(fromInput);
  filterBar.appendChild(toInput);

  const listCard = sEl("section", { className: "staff-card" }, [
    sEl("div", { className: "staff-card__head" }, [
      sEl("div", {}, [
        sEl("h2", { className: "staff-card__title", textContent: `Customer Reviews (${data.totalFiltered ?? items.length})` }),
        sEl("p", { className: "staff-muted", textContent: "Filter reviews, update triage status, or post one public branch reply." })
      ]),
      sEl("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        textContent: "Refresh",
        onClick: reload
      })
    ]),
    filterBar,
    items.length === 0
      ? sEl("p", { className: "staff-muted", textContent: "No customer feedback matches the current filters." })
      : sEl("div", { className: "staff-fb-list" }, items.map((it) =>
          buildFeedbackEntryCard(it, { onMutated: reload, setBanner })
        ))
  ]);
  container.appendChild(listCard);
}
