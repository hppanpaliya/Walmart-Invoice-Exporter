(() => {
  const Sidepanel = window.Sidepanel || (window.Sidepanel = {});
  const state = Sidepanel.state;

  const UI_MODES = {
    MAIN_ORDERS: "mainOrders",
    SINGLE_ORDER: "singleOrder",
    OFF_TAB: "offTab",
  };

  const UI_STATE = state.ui || { mode: UI_MODES.MAIN_ORDERS };
  UI_STATE.mode = UI_STATE.mode || UI_MODES.MAIN_ORDERS;
  UI_STATE.layouts = {
    [UI_MODES.SINGLE_ORDER]: {
      display: {
        buttonGroup: "none",
        progress: "none",
      },
      // The collect card's only remaining content (collectionOptionsGroup +
      // buttonGroup) is hidden either way in this mode, so hide the whole
      // card rather than leave an empty rounded box on screen.
      cardDisplay: "none",
      checkboxContainerDisplay: "none",
    },
    [UI_MODES.MAIN_ORDERS]: {
      display: {
        buttonGroup: "flex",
      },
      cardDisplay: "block",
      checkboxContainerDisplay: "",
    },
    [UI_MODES.OFF_TAB]: {},
  };

  state.ui = UI_STATE;

  function setInitialPlaceholder(container) {
    if (!container) return;
    if (!state.placeholders.initialOrderHtml) {
      state.placeholders.initialOrderHtml = container.innerHTML;
    }
  }

  /**
   * Switch between the panel's top-level views. (The spending dashboard is
   * no longer a panel view — it lives in its own full page, dashboard.html.)
   * Unknown names fall back to the main view (matching the old behavior).
   * @param {string} viewName - "main", "faq", or "settings"
   * @param {Function} [onMain] - Invoked after switching to the main view
   */
  function switchView(viewName, onMain) {
    const views = {
      main: document.getElementById("mainView"),
      faq: document.getElementById("faqView"),
      settings: document.getElementById("settingsView"),
    };
    const target = views[viewName] ? viewName : "main";

    Object.entries(views).forEach(([name, element]) => {
      if (!element) return;
      element.classList.toggle("active", name === target);
    });

    if (target === "main" && onMain) onMain();
  }

  function showConfirmDialog(message) {
    const confirmDialog = document.getElementById("confirmDialog");
    const confirmDialogMessage = document.getElementById("confirmDialogMessage");
    if (!confirmDialog || !confirmDialogMessage) return;
    confirmDialogMessage.textContent = message;
    confirmDialog.classList.add("active");
  }

  function hideConfirmDialog() {
    const confirmDialog = document.getElementById("confirmDialog");
    if (!confirmDialog) return;
    confirmDialog.classList.remove("active");
  }

  function applyLayout(mode) {
    const layout = UI_STATE.layouts[mode];
    if (!layout) return;
    UI_STATE.mode = mode;

    if (layout.display) {
      Object.entries(layout.display).forEach(([id, value]) => {
        setElementsDisplay([id], value);
      });
    }

    if (layout.cardDisplay !== undefined) {
      const card = document.querySelector(".card");
      if (card) card.style.display = layout.cardDisplay;
    }

    if (layout.checkboxContainerDisplay !== undefined) {
      const checkboxContainer = document.getElementsByClassName("checkbox-container")[0];
      if (checkboxContainer) checkboxContainer.style.display = layout.checkboxContainerDisplay;
    }
  }

  /**
   * The consolidated status strip (spec §5.1): off-tab / filter /
   * extraction warnings and the cache/db-stats/rating-hint notices all
   * render into this one region (between the header and the card) instead
   * of five different ad-hoc insertion points (body-first-child, inside
   * .card before buttonGroup, appended to .card).
   * @returns {HTMLElement|null}
   */
  function getStatusRegion() {
    return document.getElementById("statusRegion");
  }

  /**
   * Create-or-replace a named Banner (spec §5.5) inside the status region,
   * keyed by a stable id — mirrors how each notice already tracked its own
   * single instance via document.getElementById before this refactor.
   * Best-effort: a missing region must never break the panel.
   * @param {string} id
   * @param {Object} bannerOptions - passed through to Sidepanel.components.Banner
   * @returns {HTMLElement|null} the rendered banner, or null if the status
   *   region isn't present.
   */
  function renderStatusBanner(id, bannerOptions) {
    const region = getStatusRegion();
    if (!region) return null;
    const banner = Sidepanel.components.Banner({ ...bannerOptions, id });
    const existing = document.getElementById(id);
    if (existing) {
      existing.replaceWith(banner);
    } else {
      region.appendChild(banner);
    }
    return banner;
  }

  /**
   * Text for a collection that ended before the end of the order history.
   * The orders gathered so far are kept either way, so this says what
   * happened and what to do, not that something is broken.
   * @param {{reason: string, page: number}} interruption
   * @param {number} orderCount - orders collected before it stopped
   * @returns {string}
   */
  function collectionInterruptedMessage(interruption, orderCount) {
    const count = Number(orderCount) || 0;
    const kept = `${count} order${count === 1 ? "" : "s"} ${count === 1 ? "was" : "were"} collected and kept`;
    if (interruption && interruption.reason === "challenge") {
      return `Walmart paused collection to check that you are human — ${kept}. Open Walmart, complete the check, then load your orders again to get the rest.`;
    }
    const page = interruption && interruption.page ? ` on page ${interruption.page}` : "";
    return `Collection stopped early${page} because Walmart's order history did not load — ${kept}. Load your orders again to get the rest.`;
  }

  /** Remove a named status banner if present (no-op otherwise). */
  function clearStatusBanner(id) {
    const existing = document.getElementById(id);
    if (existing) existing.remove();
  }

  /**
   * The blocking "Return to Walmart Orders" banner is gone — the panel is
   * tab-independent now (saved orders + an enabled Collect on any tab).
   * This only remains to sweep away a banner left behind by an older
   * session's markup; nothing creates one anymore.
   */
  function clearOffTabWarning() {
    clearStatusBanner("offTabWarning");
  }

  const EXTRACTION_REASON_LABELS = {
    "No items were extracted for this order": "No products were found",
    "All extracted items have a blank product name": "Product names were blank",
    "Order total came back empty": "Order total was missing",
    "Order number is missing": "Order number was missing",
    "An item price exceeds the order total — price extraction looks wrong":
      "A product price looked incorrect",
  };

  function maskOrderNumber(orderNumber) {
    const value = String(orderNumber || "").replace(/[^\d]/g, "");
    return value ? `order ending ${value.slice(-4).padStart(4, "0")}` : "unknown order";
  }

  function friendlyExtractionReason(reason) {
    const value = String(reason || "").trim();
    if (EXTRACTION_REASON_LABELS[value]) return EXTRACTION_REASON_LABELS[value];
    if (/^Split tender across \d+ payment methods/.test(value)) {
      return "Payment methods were found, but the amount charged to each was unavailable";
    }
    return value || "Some invoice information was unavailable";
  }

  /**
   * Whether a warning points at something we can fix. Per-tender amounts
   * Walmart never published and a refresh Walmart refused are limits on
   * Walmart's side: worth telling the user, not worth a bug report.
   * @param {string} reason - raw extraction warning
   * @returns {boolean}
   */
  function isReportableExtractionReason(reason) {
    const value = String(reason || "").trim();
    return !(
      value === CONSTANTS.TEXT.CHARGE_HISTORY_DIFFERS ||
      /^Split tender across \d+ payment methods/.test(value) ||
      /^Walmart could not refresh this saved invoice/.test(value)
    );
  }

  function normalizeExtractionDiagnostics(diagnostics) {
    const seen = new Set();
    return (Array.isArray(diagnostics) ? diagnostics : []).flatMap((entry) => {
      const order = maskOrderNumber(entry?.orderNumber);
      const warnings = Array.isArray(entry?.warnings) ? entry.warnings : [];
      return warnings.flatMap((warning) => {
        const reason = friendlyExtractionReason(warning);
        const key = `${entry?.orderNumber || order}\n${reason}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ order, reason, reportable: isReportableExtractionReason(warning) }];
      });
    });
  }

  function buildExtractionReportUrl(diagnostics) {
    const details = normalizeExtractionDiagnostics(diagnostics).filter(detail => detail.reportable);
    const manifest = globalThis.chrome?.runtime?.getManifest?.() || {};
    const version = manifest.version || "unknown";
    const browser = globalThis.navigator?.userAgent || "unknown";
    const shown = details.slice(0, 20);
    const omitted = details.length - shown.length;
    const body = [
      "The extension detected incomplete or suspicious invoice data.",
      "",
      "Detected problems:",
      ...shown.map(({ order, reason }) => `- ${order}: ${reason}`),
      ...(omitted > 0 ? [`- Plus ${omitted} additional detected problem(s)`] : []),
      "",
      `Extension version: ${version}`,
      `Browser: ${browser}`,
      "",
      "What I was doing:",
      "<!-- Please describe whether you were exporting one file, multiple files, or saving new data. -->",
    ].join("\n");
    const params = new URLSearchParams({
      title: `Invoice extraction warning (${details.length} detected problem${details.length === 1 ? "" : "s"})`,
      body,
    });
    return `${CONSTANTS.URLS.GITHUB_ISSUES}?${params.toString()}`;
  }

  /**
   * Banner content for a run's extraction warnings, or null when there are
   * none. Separate from rendering so the wording rules can be tested.
   * @param {Array} diagnostics
   * @returns {{variant: string, message: string, dismissible: boolean}|null}
   */
  function buildExtractionWarningBanner(diagnostics = []) {
    const details = normalizeExtractionDiagnostics(diagnostics);
    if (details.length === 0) return null;

    const visible = details.sort((a, b) => Number(b.reportable) - Number(a.reportable)).slice(0, 5);
    const remaining = details.length - visible.length;
    const detailList = visible
      .map(({ order, reason }) => `<li><strong>${escapeHtml(order)}:</strong> ${escapeHtml(reason)}</li>`)
      .join("");
    const more = remaining > 0 ? `<li>And ${remaining} more notice${remaining === 1 ? "" : "s"}</li>` : "";
    // Ask for a report only when something unexpected happened.
    const reportable = details.some((detail) => detail.reportable);
    const guidance = reportable
      ? `Your files may still be usable. Please <a href="${escapeHtml(buildExtractionReportUrl(diagnostics))}" target="_blank" rel="noopener noreferrer">send this pre-filled report</a> so we can investigate. Order numbers are masked for privacy.`
      : `Your files are still usable. There is nothing to report.`;

    return {
      variant: reportable ? "warning" : "info",
      message:
        `<strong>${reportable ? "Some invoice information needs attention." : "A note about your invoice data."}</strong>` +
        `<ul>${detailList}${more}</ul>` +
        guidance,
      dismissible: true,
    };
  }

  function showExtractionWarning(diagnostics = []) {
    const banner = buildExtractionWarningBanner(diagnostics);
    if (banner) renderStatusBanner("extractionWarning", banner);
  }

  /**
   * Show (or clear) a notice describing the Walmart filters active on the
   * orders page. Collection paginates the user's filtered view as-is, so the
   * notice tells them only matching orders will be collected.
   * @param {string|null} url - Current orders-page URL, or null to clear
   */
  function updateFilterNotice(url) {
    const filters = url ? describeActiveFilters(url) : [];

    if (filters.length === 0) {
      clearStatusBanner("filterNotice");
      return;
    }

    renderStatusBanner("filterNotice", {
      variant: "info",
      message: `Filtered view — only matching orders will be collected (${escapeHtml(filters.join(", "))})`,
    });
  }

  /**
   * Drive the panel's two macro states (spec v7.1 §A): first-run (no
   * orders anywhere — hero card, everything else hidden) vs. returning
   * (normal collect button, list + download sections visible). Toggling a
   * single body class lets sidepanel.css hide/show every affected section
   * in one place instead of touching each element from JS. Also stamps
   * state.app.hasOrders so setCollectionButtonsState (utils.js) can pick
   * the right default "Collect orders" button label without its own DOM
   * traversal.
   * @param {boolean} hasOrders - OrderDb has ≥1 order, or a collection is
   *   in progress/has results this session.
   */
  function updateMacroState(hasOrders) {
    const has = Boolean(hasOrders);
    document.body.classList.toggle("first-run", !has);
    if (state.app) state.app.hasOrders = has;
    // Keep the collect button's label in sync with the macro state — the
    // label logic lives in setCollectionButtonsState, but not every path
    // that flips hasOrders goes through it (e.g. panel init from the DB).
    if (!state.app || !state.app.collectionInProgress) {
      setCollectionButtonsState({ running: false });
    }
  }

  function setUIEnabled(enabled) {
    const card = document.querySelector(".card");
    if (card) {
      card.style.opacity = enabled ? "1" : "0.6";
      card.classList.toggle("disabled-card", !enabled);
    }

    if (enabled) {
      // Don't force these on — defer to the current selection/running
      // state (spec §5.2: 0 selected or a run in progress must stay
      // disabled even when the tab itself is usable again).
      updateDownloadButtonsState();
    } else {
      ["singleFileDownload", "multiFileDownload", "loadToLibrary"].forEach((buttonId) => {
        const button = document.getElementById(buttonId);
        if (button) {
          button.disabled = true;
          button.style.opacity = "0.6";
          button.style.cursor = "not-allowed";
        }
      });
    }

    setCheckboxesDisabled(!enabled);
  }

  /**
   * Enable/disable the Single file / Multiple files buttons together, and
   * show/hide the "select at least one order" inline reason (spec §5.2
   * button states: 0 selected, or a download already running, both
   * disable the pair — the hint only explains the selection case, since
   * the progress area already explains the running case).
   */
  function updateDownloadButtonsState() {
    const singleButton = document.getElementById("singleFileDownload");
    const multiButton = document.getElementById("multiFileDownload");
    const saveButton = document.getElementById("loadToLibrary");
    const hint = document.getElementById("downloadDisabledReason");
    if (!singleButton && !multiButton) return;

    const running = Boolean(state.app && state.app.downloadInProgress);
    const selectedCount = getSelectedOrderNumbers().length;
    const disabled = running || selectedCount === 0;

    [singleButton, multiButton, saveButton].forEach((button) => {
      if (!button) return;
      button.disabled = disabled;
      button.style.opacity = disabled ? "0.6" : "1";
      button.style.cursor = disabled ? "not-allowed" : "pointer";
    });

    if (hint) {
      hint.hidden = running || selectedCount > 0;
    }
  }

  /**
   * @param {number} currentPage
   * @param {number} pageLimit
   * @param {boolean} inProgress
   * @param {number} [orderCount=0] - orderNumbers.length from the GET_PROGRESS
   *   response — surfaced live in the loading text (spec v7.1 §A "Loading
   *   state").
   */
  function updateProgressUI(currentPage, pageLimit, inProgress, orderCount = 0, interruption = null) {
    const progressElement = document.getElementById("progress") || createProgressElement();
    progressElement.style.display = "block";

    const placeholder = document.getElementById("collectionPlaceholder");
    if (placeholder && inProgress) {
      placeholder.style.display = "none";
    }

    if (inProgress) {
      const count = Number(orderCount) || 0;
      progressElement.innerHTML = `
        <span class="loading-spinner" style="border-color: var(--primary); border-top-color: transparent;"></span>
        Loading page ${currentPage}… · ${count} order${count === 1 ? "" : "s"} found
      `;
    } else if (interruption) {
      progressElement.textContent = `Collection stopped early on page ${interruption.page || currentPage}.`;
    } else {
      progressElement.textContent = `Collection ${pageLimit > 0 && currentPage >= pageLimit ? "reached limit" : "completed"}. Total pages: ${currentPage}`;
    }
  }

  function createProgressElement() {
    const progressElement = document.createElement("div");
    progressElement.id = "progress";
    document.body.insertBefore(progressElement, document.getElementById("orderNumbersContainer"));
    return progressElement;
  }

  /** File-extension suffix shown in each download button's label (spec §5.2: "the format is never hidden"). */
  const FORMAT_LABEL_SUFFIX = {
    [CONSTANTS.EXPORT_FORMATS.XLSX]: ".xlsx",
    [CONSTANTS.EXPORT_FORMATS.CSV]: ".csv",
    [CONSTANTS.EXPORT_FORMATS.JSON]: ".json",
    [CONSTANTS.EXPORT_FORMATS.RECEIPT]: ".html",
    [CONSTANTS.EXPORT_FORMATS.PDF]: ".pdf",
  };

  /**
   * Refresh both download buttons' labels to echo the currently-selected
   * export format, e.g. "Single file (.xlsx)" / "Multiple files (.xlsx)".
   * Called on every button (re)creation and whenever the format <select>
   * changes (sidepanel.js), so the two are never out of sync.
   */
  function updateDownloadButtonLabels() {
    const format = (state.app && state.app.exportFormat) || CONSTANTS.EXPORT_FORMATS.XLSX;
    const suffix = FORMAT_LABEL_SUFFIX[format] || "";
    const singleLabel = document.querySelector("#singleFileDownload .btn-text");
    const multiLabel = document.querySelector("#multiFileDownload .btn-text");
    if (singleLabel) singleLabel.textContent = `Single file (${suffix})`;
    if (multiLabel) multiLabel.textContent = `Multiple files (${suffix})`;
  }

  /**
   * Build (once) and return the persistent download-progress area's parts —
   * a StatusLine + ProgressBar + Cancel button (spec §5.2 "Running" state).
   * The area lives outside #orderNumbersContainer (sidepanel.html) so it
   * survives an order-list re-render mid-download; the handle is memoized
   * so repeated calls reuse the same DOM nodes instead of duplicating them.
   */
  let downloadProgressHandle = null;
  function ensureDownloadProgressArea() {
    const area = document.getElementById("downloadProgressArea");
    if (!area) return null;
    if (downloadProgressHandle && downloadProgressHandle.area === area) return downloadProgressHandle;

    area.innerHTML = "";
    const statusLine = Sidepanel.components.StatusLine("");
    const progressBar = Sidepanel.components.ProgressBar(0, 0);
    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.id = "downloadCancelButton";
    cancelButton.className = "btn btn-clear download-cancel";
    cancelButton.textContent = "Cancel";

    area.appendChild(statusLine);
    area.appendChild(progressBar);
    area.appendChild(cancelButton);

    downloadProgressHandle = { area, statusLine, progressBar, cancelButton };
    return downloadProgressHandle;
  }

  /**
   * Show the download-progress area and (re)wire Cancel to the given
   * callback — the existing app.downloadInProgress=false cancel path that
   * runDownloadQueue (sidepanel.download.js) already polls for.
   * @param {number} current
   * @param {number} total
   * @param {Object} [options]
   * @param {Function} [options.onCancel]
   * @returns {{area:HTMLElement,statusLine:HTMLElement,progressBar:HTMLElement,cancelButton:HTMLElement}|null}
   */
  function showDownloadProgress(current, total, { onCancel } = {}) {
    const handle = ensureDownloadProgressArea();
    if (!handle) return null;

    handle.area.hidden = false;
    handle.statusLine.hidden = false;
    handle.progressBar.update(current, total);
    handle.cancelButton.disabled = false;
    handle.cancelButton.textContent = "Cancel";
    handle.cancelButton.onclick = () => {
      if (onCancel) onCancel();
      handle.cancelButton.disabled = true;
      handle.cancelButton.textContent = "Cancelling…";
    };
    return handle;
  }

  /** Update the running download's status text + progress percentage. */
  function updateDownloadProgress(current, total, text) {
    if (!downloadProgressHandle) return;
    downloadProgressHandle.statusLine.textContent = text;
    downloadProgressHandle.progressBar.update(current, total);
  }

  /** Hide the download-progress area at the end of a run (success, failure, or cancel). */
  function hideDownloadProgress() {
    if (!downloadProgressHandle) return;
    downloadProgressHandle.area.hidden = true;
  }

  /**
   * In-memory view state for the receipt-style order list (spec v7.1 §B/§D)
   * — NOT persisted (default all-time on every fresh panel open). `rows`
   * holds every row model built by the last displayOrderNumbers() call;
   * changing the "Showing" filter or custom-range dates re-renders from
   * this cached array without hitting OrderDb again. `openRowEl`/
   * `openDetailEl` track the single expanded accordion row (spec §C: one
   * row open at a time) across re-renders.
   */
  const listState = {
    rows: [],
    container: null,
    filter: "all",
    customFrom: "",
    customTo: "",
    openRowEl: null,
    openDetailEl: null,
    // Order numbers the NEXT list render should select exactly (replacing
    // any existing selection), then clear. Set by applyListFilter — the
    // dashboard's "Select & download the missing N" path (v7.2).
    pendingSelection: null,
  };

  /** Filename suffix for the active "Showing" range (spec §D) — read by sidepanel.download.js's single-file export path. */
  function getActiveRangeLabelSuffix() {
    return getRangeLabelSuffix(listState.filter, new Date());
  }

  /** Mirrors OrderDataFetcher.buildOrderUrls' primary URL (sidepanel.download.js) for the row detail's "View on Walmart" action — duplicated per spec v7.1 §C rather than exporting a whole module for one URL string. */
  function buildOrderViewUrl(orderNumber) {
    const baseUrl = `${CONSTANTS.URLS.WALMART_ORDERS}/${orderNumber}`;
    return orderNumber.length >= 20 ? `${baseUrl}?storePurchase=true` : baseUrl;
  }

  /** Format a stored money value ("37", "23.7", "$4.91") in `currency` for display. Values with no digits pass through untouched — never fabricates "$0.00" for an unknown amount. */
  function formatDisplayMoney(value, currency) {
    const raw = String(value ?? "").trim();
    if (!raw || !/\d/.test(raw)) return raw;
    const amount = parseNumericValue(raw);
    const code = String(currency || "USD").toUpperCase();
    if (code === "USD") {
      return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    try {
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: code,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch (error) {
      return `${code} ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
  }

  /** Display currency for a row: its provider's, falling back to USD. */
  function rowCurrency(row) {
    const providerId = (row && row.providerId) || "WALMART_US";
    return Sidepanel.providers && Sidepanel.providers.currencyFor
      ? Sidepanel.providers.currencyFor(providerId)
      : "USD";
  }

  /** Build the "Name ×qty [price]" lines + "+ N more" for an expanded row's item list (spec §C). Values are page-derived — always escaped. */
  function itemLinesHtml(items, withPrice, currency) {
    const list = Array.isArray(items) ? items : [];
    const shown = list.slice(0, 3);
    const more = list.length - shown.length;
    let html = shown
      .map((item) => {
        const name = escapeHtml(item.name || "");
        const qty = item.quantity !== "" && item.quantity !== undefined && item.quantity !== null ? ` ×${escapeHtml(String(item.quantity))}` : "";
        const price = withPrice && item.price ? `<span class="mono">${escapeHtml(formatDisplayMoney(item.price, currency))}</span>` : "";
        return `<div class="order-detail-item"><span class="order-detail-item-name">${name}${qty}</span>${price}</div>`;
      })
      .join("");
    if (more > 0) {
      html += `<div class="order-detail-more">+ ${more} more item${more === 1 ? "" : "s"}</div>`;
    }
    return html;
  }

  /** Build ledger rows, skipping any pair whose value is empty — never fabricates a "$0.00" for an unknown amount (spec §C). */
  function ledgerRowsHtml(pairs, currency) {
    return pairs
      .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== "")
      .map(([label, value]) => `<div class="order-ledger-row"><span>${escapeHtml(label)}</span><span class="mono">${escapeHtml(formatDisplayMoney(value, currency))}</span></div>`)
      .join("");
  }

  function buildOrderNumberRow(orderNumber) {
    const row = document.createElement("div");
    row.className = "order-detail-number";
    const numberSpan = document.createElement("span");
    numberSpan.className = "mono";
    numberSpan.textContent = `#${orderNumber}`;
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "btn-link order-action-copy";
    copyButton.textContent = "Copy";
    copyButton.dataset.order = orderNumber;
    row.appendChild(numberSpan);
    row.appendChild(copyButton);
    return row;
  }

  /** Wire the copy/re-export/download/view-on-Walmart actions inside one expanded row's detail. */
  function wireDetailActions(detail) {
    const copyButton = detail.querySelector(".order-action-copy");
    if (copyButton) {
      copyButton.addEventListener("click", async (event) => {
        event.stopPropagation();
        try {
          await navigator.clipboard.writeText(copyButton.dataset.order);
          Sidepanel.components.Toast("Copied");
        } catch (error) {
          console.error("Failed to copy order number:", error);
        }
      });
    }

    const exportButton = detail.querySelector(".order-action-reexport, .order-action-download");
    if (exportButton) {
      exportButton.addEventListener("click", (event) => {
        event.stopPropagation();
        // null mode = keep the user's current mode; never changes the
        // persisted exportMode (spec §C).
        Sidepanel.download.downloadSelectedOrders(null, [exportButton.dataset.order]);
      });
    }

    const viewButton = detail.querySelector(".order-action-view");
    if (viewButton) {
      viewButton.addEventListener("click", (event) => {
        event.stopPropagation();
        // Walmart rows deep-link to the order itself (unchanged); other
        // providers have no stable per-order URL, so open their orders list.
        const providerId = viewButton.dataset.provider || "WALMART_US";
        const url =
          providerId === "WALMART_US"
            ? buildOrderViewUrl(viewButton.dataset.order)
            : (Sidepanel.providers && Sidepanel.providers.ordersListUrlFor(providerId)) ||
              buildOrderViewUrl(viewButton.dataset.order);
        chrome.tabs.create({ url });
      });
    }
  }

  /** Label + provider for a row detail's "View on …" action — "View on Walmart" verbatim for WALMART_US rows (unchanged), the provider's own label otherwise. */
  function viewActionButtonHtml(row, orderNumber) {
    const providerId = row.providerId || "WALMART_US";
    const label =
      providerId === "WALMART_US"
        ? "View on Walmart"
        : `View on ${escapeHtml(Sidepanel.providers ? Sidepanel.providers.labelFor(providerId) : providerId)}`;
    return `<button type="button" class="btn btn-clear order-action-view" data-order="${orderNumber}" data-provider="${escapeHtml(providerId)}">${label}</button>`;
  }

  /** Build one row's expanded accordion detail (spec §C): hasInvoice vs. summary-only content. */
  function buildOrderDetailElement(row) {
    const detail = document.createElement("div");
    detail.className = "order-row-detail";
    const orderNumber = escapeHtml(row.orderNumber);

    if (row.hasInvoice) {
      const items = Array.isArray(row.invoice.items) ? row.invoice.items : [];
      const itemsBox = document.createElement("div");
      itemsBox.className = "order-detail-items";
      itemsBox.innerHTML = itemLinesHtml(
        items.map((item) => ({ name: item?.productName, quantity: item?.quantity, price: item?.price })),
        true,
        rowCurrency(row)
      );
      detail.appendChild(itemsBox);

      const ledgerBox = document.createElement("div");
      ledgerBox.className = "order-detail-ledger";
      ledgerBox.innerHTML = ledgerRowsHtml([
        ["Subtotal", row.invoice.orderSubtotal],
        ["Tax", row.invoice.tax],
        ["Tip", row.invoice.tip],
        ["Total", row.invoice.orderTotal],
      ], rowCurrency(row));
      detail.appendChild(ledgerBox);
      detail.appendChild(buildOrderNumberRow(row.orderNumber));

      const actions = document.createElement("div");
      actions.className = "order-detail-actions";
      actions.innerHTML = `
        <button type="button" class="btn btn-clear order-action-reexport" data-order="${orderNumber}">Re-export</button>
        ${viewActionButtonHtml(row, orderNumber)}
      `;
      detail.appendChild(actions);
    } else {
      const itemsBox = document.createElement("div");
      itemsBox.className = "order-detail-items";
      itemsBox.innerHTML = itemLinesHtml(row.summaryItems, false);
      detail.appendChild(itemsBox);

      const summary = row.summary || {};
      const ledgerBox = document.createElement("div");
      ledgerBox.className = "order-detail-ledger";
      ledgerBox.innerHTML = ledgerRowsHtml([
        ["Subtotal", summary.subTotal],
        ["Tip", summary.driverTip],
        ["Total", summary.orderTotal],
      ], rowCurrency(row));
      detail.appendChild(ledgerBox);

      const hint = document.createElement("p");
      hint.className = "order-detail-hint";
      hint.textContent = "Download this order to get per-item prices, tax, and the full receipt.";
      detail.appendChild(hint);
      detail.appendChild(buildOrderNumberRow(row.orderNumber));

      const actions = document.createElement("div");
      actions.className = "order-detail-actions";
      actions.innerHTML = `
        <button type="button" class="btn btn-clear order-action-download" data-order="${orderNumber}">Download this order</button>
        ${viewActionButtonHtml(row, orderNumber)}
      `;
      detail.appendChild(actions);
    }

    wireDetailActions(detail);
    return detail;
  }

  /** Open `rowEl`/`detail`'s accordion, closing whichever other row was open (spec §C: one row open at a time). Honors prefers-reduced-motion via CSS alone (no JS timing here). */
  function toggleRowExpansion(rowEl, detail) {
    const isOpen = !detail.hidden;

    if (listState.openRowEl && listState.openRowEl !== rowEl) {
      listState.openRowEl.setAttribute("aria-expanded", "false");
      listState.openRowEl.classList.remove("expanded");
      if (listState.openDetailEl) listState.openDetailEl.hidden = true;
    }

    if (isOpen) {
      detail.hidden = true;
      rowEl.setAttribute("aria-expanded", "false");
      rowEl.classList.remove("expanded");
      listState.openRowEl = null;
      listState.openDetailEl = null;
    } else {
      detail.hidden = false;
      rowEl.setAttribute("aria-expanded", "true");
      rowEl.classList.add("expanded");
      listState.openRowEl = rowEl;
      listState.openDetailEl = detail;
      // The list box is its own scroll area — an expansion near its fold
      // opens mostly out of view (the action buttons were the casualty).
      detail.scrollIntoView({ block: "nearest", behavior: "auto" });
    }
  }

  /** Build one order row (checkbox + main/right/chevron) plus its (initially collapsed) detail, wired for tap-to-expand (spec §B/§C). */
  function buildOrderRowElement(row) {
    const hasData = Boolean(row.summary || row.invoice);
    const last4 = row.orderNumber.slice(-4);

    const rowEl = document.createElement("div");
    rowEl.className = "order-row" + (hasData ? "" : " order-row-fallback");
    rowEl.dataset.orderNumber = row.orderNumber;

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = row.orderNumber;
    checkbox.value = row.orderNumber;
    checkbox.className = "order-row-checkbox";
    checkbox.setAttribute("aria-label", `Select order ending ${last4}`);
    // A checkbox click must never toggle the row's expansion (spec §C).
    checkbox.addEventListener("click", (event) => event.stopPropagation());
    rowEl.appendChild(checkbox);

    const main = document.createElement("div");
    main.className = "order-row-main";
    const primary = document.createElement("div");
    primary.className = "order-row-primary";
    const fine = document.createElement("div");
    fine.className = "order-row-fine";

    if (hasData) {
      const dateShort = formatRowDateShort(row.normalizedDate);
      if (!dateShort && !row.status) {
        primary.textContent = `Order #…${last4}`;
      } else {
        // Status gets its own span so state reads by colour (delivered =
        // success green) — 2026-07 redesign.
        if (dateShort) primary.appendChild(document.createTextNode(dateShort));
        if (row.status) {
          if (dateShort) primary.appendChild(document.createTextNode(" · "));
          const statusEl = document.createElement("span");
          statusEl.className =
            "order-status" + (/delivered/i.test(row.status) ? " order-status-delivered" : "");
          statusEl.textContent = row.status;
          primary.appendChild(statusEl);
        }
      }
      const itemLabel =
        row.itemCount !== "" && row.itemCount !== null && row.itemCount !== undefined
          ? `${row.itemCount} item${Number(row.itemCount) === 1 ? "" : "s"}`
          : "";
      fine.textContent = [itemLabel, `#…${last4}`].filter(Boolean).join(" · ");
    } else {
      primary.textContent = `#…${last4}`;
      fine.textContent = "Loading details…";
      rowEl.classList.add("dimmed");
    }
    if (row.providerTag) {
      // Combined "All providers" view only: a small tag naming the row's
      // provider (styled by the injected provider-chrome styles,
      // sidepanel.components.js).
      const tag = document.createElement("span");
      tag.className = "order-provider-tag";
      tag.textContent = row.providerTag;
      fine.appendChild(tag);
    }
    main.appendChild(primary);
    main.appendChild(fine);
    rowEl.appendChild(main);

    const right = document.createElement("div");
    right.className = "order-row-right";
    const totalEl = document.createElement("div");
    totalEl.className = "order-row-total mono";
    totalEl.textContent = formatDisplayMoney(row.total, rowCurrency(row));
    right.appendChild(totalEl);
    if (row.hasInvoice) {
      right.appendChild(createCacheIndicator(row.orderNumber));
    }
    rowEl.appendChild(right);

    const wrapper = document.createElement("div");
    wrapper.className = "order-row-wrapper";
    wrapper.appendChild(rowEl);

    if (hasData) {
      const chevron = document.createElement("span");
      chevron.className = "order-row-chevron";
      chevron.innerHTML = renderIcon("CHEVRON_DOWN");
      rowEl.appendChild(chevron);

      rowEl.setAttribute("role", "button");
      rowEl.setAttribute("tabindex", "0");
      rowEl.setAttribute("aria-expanded", "false");

      const detail = buildOrderDetailElement(row);
      detail.hidden = true;
      wrapper.appendChild(detail);

      const isInteractive = (target) => target === checkbox || Boolean(target.closest && target.closest("button, a"));

      rowEl.addEventListener("click", (event) => {
        if (isInteractive(event.target)) return;
        toggleRowExpansion(rowEl, detail);
      });
      rowEl.addEventListener("keydown", (event) => {
        if (isInteractive(event.target)) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggleRowExpansion(rowEl, detail);
        }
      });
    }

    return wrapper;
  }

  /** Group already date-sorted rows under uppercase month labels (spec §B), e.g. "JULY 2026" / "NO DATE". */
  /**
   * Everything about a row that affects its rendered content. When the
   * signature is unchanged the existing DOM node is reused untouched
   * (keeping its checkbox, open state, and scroll); when it changes the
   * node is rebuilt.
   */
  function rowSignature(row) {
    return [
      row.normalizedDate, row.status, row.itemCount, row.total,
      row.hasInvoice, row.title, Boolean(row.summary || row.invoice),
      row.providerTag || "",
    ].join("|");
  }

  /** Build one row wrapper with its signature and checkbox listener attached. */
  function createRowWrapper(row) {
    const wrapper = buildOrderRowElement(row);
    wrapper.dataset.sig = rowSignature(row);
    const checkbox = wrapper.querySelector('input[type="checkbox"]');
    if (checkbox) {
      checkbox.addEventListener("change", () => {
        updateCheckboxCount(listState.container);
        updateDownloadButtonsState();
        refreshGroupSelectionStates(listState.container);
      });
    }
    return wrapper;
  }

  /**
   * The order-row checkboxes belonging to one month group — the rows that
   * follow `labelEl` (a .order-month-label) up to the next month header.
   * Labels and row wrappers are flat siblings inside .order-list, so we walk
   * forward from the header rather than nesting the DOM.
   */
  function monthGroupCheckboxes(labelEl) {
    const boxes = [];
    let node = labelEl.nextElementSibling;
    while (node && !node.classList.contains("order-month-label")) {
      if (node.classList.contains("order-row-wrapper")) {
        const cb = node.querySelector("input.order-row-checkbox");
        if (cb) boxes.push(cb);
      }
      node = node.nextElementSibling;
    }
    return boxes;
  }

  /**
   * A month-group header carrying a "select every order in this month"
   * checkbox — mirrors the global "Select all", scoped to one month. It goes
   * indeterminate when only part of the month is selected.
   */
  function buildMonthLabel(group) {
    const labelEl = document.createElement("div");
    labelEl.className = "order-month-label";

    const monthCheckbox = document.createElement("input");
    monthCheckbox.type = "checkbox";
    monthCheckbox.className = "month-select-checkbox";
    monthCheckbox.setAttribute("aria-label", `Select all orders in ${group}`);
    monthCheckbox.addEventListener("change", (event) => {
      const header = event.currentTarget.closest(".order-month-label");
      if (!header) return;
      const checked = event.currentTarget.checked;
      monthGroupCheckboxes(header).forEach((cb) => {
        cb.checked = checked;
      });
      event.currentTarget.indeterminate = false;
      updateCheckboxCount(listState.container);
      updateDownloadButtonsState();
      refreshGroupSelectionStates(listState.container);
    });

    const text = document.createElement("span");
    text.className = "order-month-label-text";
    text.textContent = group;

    labelEl.appendChild(monthCheckbox);
    labelEl.appendChild(text);
    return labelEl;
  }

  /**
   * Reflect each month header's checkbox from the live state of its rows:
   * checked when the whole month is selected, indeterminate when only some
   * of it is. Called after any selection change and after every re-render,
   * so the headers never drift from the row checkboxes.
   */
  function refreshGroupSelectionStates(container) {
    const scope = container || listState.container;
    if (!scope) return;
    scope.querySelectorAll(".order-month-label").forEach((labelEl) => {
      const monthCheckbox = labelEl.querySelector("input.month-select-checkbox");
      if (!monthCheckbox) return;
      const boxes = monthGroupCheckboxes(labelEl);
      const state = groupSelectionState(boxes.length, boxes.filter((cb) => cb.checked).length);
      monthCheckbox.checked = state.checked;
      monthCheckbox.indeterminate = state.indeterminate;
    });
  }

  function buildOrderListBox(rows) {
    const box = document.createElement("div");
    box.className = "order-list";
    reconcileOrderRows(box, rows);
    return box;
  }

  /**
   * Keyed reconciliation of the order list (v7.3 collection-time fix):
   * bring `box` to exactly the desired sequence of month labels and rows
   * WITHOUT wiping it. Existing row elements are moved, not recreated, so
   * the user's scroll position, checked boxes, and the open accordion row
   * all survive the once-a-second re-render during a live collection —
   * new orders simply appear in place.
   */
  function reconcileOrderRows(box, visibleRows) {
    const existingRows = new Map();
    Array.from(box.querySelectorAll(".order-row-wrapper")).forEach((wrapper) => {
      const key = wrapper.querySelector(".order-row")?.dataset.orderNumber;
      if (key && !existingRows.has(key)) existingRows.set(key, wrapper);
    });

    const labelPool = new Map();
    Array.from(box.querySelectorAll(".order-month-label")).forEach((el) => {
      if (!labelPool.has(el.textContent)) labelPool.set(el.textContent, []);
      labelPool.get(el.textContent).push(el);
    });

    const dropOpenTrackingIfInside = (node) => {
      if (listState.openRowEl && node.contains(listState.openRowEl)) {
        listState.openRowEl = null;
        listState.openDetailEl = null;
      }
    };

    const fragment = document.createDocumentFragment();
    let lastGroup = null;
    visibleRows.forEach((row) => {
      // Rows are date-sorted (undated sink to the end), so each row's own
      // month is the correct group; undated rows fall under "NO DATE".
      const group = monthGroupLabel(row.normalizedDate);
      if (group !== lastGroup) {
        const pool = labelPool.get(group);
        let labelEl = pool && pool.length ? pool.shift() : null;
        if (!labelEl) {
          labelEl = buildMonthLabel(group);
        }
        fragment.appendChild(labelEl);
        lastGroup = group;
      }

      let wrapper = existingRows.get(row.orderNumber);
      if (wrapper) {
        existingRows.delete(row.orderNumber);
        if (wrapper.dataset.sig !== rowSignature(row)) {
          const wasChecked = Boolean(wrapper.querySelector('input[type="checkbox"]:checked'));
          dropOpenTrackingIfInside(wrapper);
          wrapper.remove();
          wrapper = createRowWrapper(row);
          if (wasChecked) {
            const checkbox = wrapper.querySelector('input[type="checkbox"]');
            if (checkbox) checkbox.checked = true;
          }
        }
      } else {
        wrapper = createRowWrapper(row);
      }
      fragment.appendChild(wrapper);
    });

    // Whatever is still keyed here fell out of the visible set.
    existingRows.forEach((wrapper) => {
      dropOpenTrackingIfInside(wrapper);
      wrapper.remove();
    });
    labelPool.forEach((els) => els.forEach((el) => el.remove()));

    box.appendChild(fragment);
  }

  function buildFilterRow(rows) {
    const row = document.createElement("div");
    row.className = "list-filter-row";
    const label = document.createElement("label");
    label.setAttribute("for", "listRangeFilter");
    label.textContent = "Showing";

    const select = document.createElement("select");
    select.id = "listRangeFilter";
    const now = new Date();
    LIST_RANGE_OPTIONS.forEach((option) => {
      const count = option.value === "all" ? rows.length : filterOrderRowsByRange(rows, option.value, { now }).visible.length;
      const optionEl = document.createElement("option");
      optionEl.value = option.value;
      optionEl.textContent = `${option.label} (${count})`;
      if (option.value === listState.filter) optionEl.selected = true;
      select.appendChild(optionEl);
    });
    const customOption = document.createElement("option");
    customOption.value = "custom";
    customOption.textContent = "Custom range…";
    if (listState.filter === "custom") customOption.selected = true;
    select.appendChild(customOption);

    select.addEventListener("change", () => {
      listState.filter = select.value;
      renderFilteredList();
    });

    row.appendChild(label);
    row.appendChild(select);

    // Escape hatch: any non-default filter gets a one-tap way back to
    // "All time" (also clears any custom dates) without hunting through
    // the select — matters most when a dashboard tap-through landed the
    // user on a pre-filtered list.
    if (listState.filter !== "all") {
      const clearButton = document.createElement("button");
      clearButton.type = "button";
      clearButton.id = "listRangeFilterClear";
      clearButton.className = "btn-link list-filter-clear";
      clearButton.textContent = "✕ Clear";
      clearButton.setAttribute("aria-label", "Clear date filter");
      clearButton.addEventListener("click", () => {
        listState.filter = "all";
        listState.customFrom = "";
        listState.customTo = "";
        renderFilteredList();
      });
      row.appendChild(clearButton);
    }
    return row;
  }

  function buildCustomRangeRow() {
    const row = document.createElement("div");
    row.className = "list-filter-custom";

    const fromInput = document.createElement("input");
    fromInput.type = "date";
    fromInput.id = "listFilterFrom";
    fromInput.setAttribute("aria-label", "From date");
    fromInput.value = listState.customFrom || "";
    fromInput.addEventListener("change", () => {
      listState.customFrom = fromInput.value;
      renderFilteredList();
    });

    const toInput = document.createElement("input");
    toInput.type = "date";
    toInput.id = "listFilterTo";
    toInput.setAttribute("aria-label", "To date");
    toInput.value = listState.customTo || "";
    toInput.addEventListener("change", () => {
      listState.customTo = toInput.value;
      renderFilteredList();
    });

    row.appendChild(fromInput);
    row.appendChild(toInput);
    return row;
  }

  function buildHiddenUndatedNote(count) {
    const note = document.createElement("p");
    note.className = "list-filter-hidden-note";
    note.id = "listFilterHiddenNote";
    note.textContent = `${count} order${count === 1 ? "" : "s"} without a date ${count === 1 ? "is" : "are"} hidden`;
    return note;
  }

  function buildSelectRow() {
    const row = document.createElement("div");
    row.className = "list-select-row";

    const checkboxContainer = document.createElement("div");
    checkboxContainer.className = CONSTANTS.CSS_CLASSES.CHECKBOX_CONTAINER;
    const selectAll = document.createElement("input");
    selectAll.type = "checkbox";
    selectAll.id = "selectAll";
    const label = document.createElement("label");
    label.htmlFor = "selectAll";
    // Text content is filled in by updateCheckboxCount (utils.js) right
    // after this row is attached — it's the one source of truth for both
    // this label and #listCountLine.
    checkboxContainer.appendChild(selectAll);
    checkboxContainer.appendChild(label);

    const countLine = document.createElement("div");
    countLine.className = "list-count-line";
    countLine.id = "listCountLine";

    row.appendChild(checkboxContainer);
    row.appendChild(countLine);
    return row;
  }

  function buildActionRow() {
    // Two-button model (spec §5.2): an equal, matched pair — Single file
    // (one workbook with every selected order) and Multiple files (one
    // file per selected order) — plus a quieter, full-width "Save to library"
    // secondary action that fetches full invoice details into local storage
    // WITHOUT downloading a file. 2026-07 redesign: all three live in a
    // sticky bottom .action-bar that shows only while ≥1 order is selected
    // (pure CSS :has() on #orderNumbersContainer); .action-row keeps its
    // class inside the bar for the re-render guard and existing queries.
    const bar = document.createElement("div");
    bar.className = "action-bar";

    const actionRow = document.createElement("div");
    actionRow.className = "action-row";

    const singleButton = document.createElement("button");
    singleButton.id = "singleFileDownload";
    singleButton.className = "btn btn-accent-pair";
    singleButton.innerHTML = `${renderIcon("DOWNLOAD")}<span class="btn-text">Single file</span>`;
    singleButton.addEventListener("click", () => Sidepanel.download.downloadSelectedOrders(CONSTANTS.EXPORT_MODES.SINGLE));
    actionRow.appendChild(singleButton);

    const multiButton = document.createElement("button");
    multiButton.id = "multiFileDownload";
    multiButton.className = "btn btn-accent-pair";
    multiButton.innerHTML = `${renderIcon("PACKAGE")}<span class="btn-text">Multiple files</span>`;
    multiButton.addEventListener("click", () => Sidepanel.download.downloadSelectedOrders(CONSTANTS.EXPORT_MODES.MULTIPLE));
    actionRow.appendChild(multiButton);

    bar.appendChild(actionRow);

    const saveButton = document.createElement("button");
    saveButton.id = "loadToLibrary";
    saveButton.className = "btn btn-clear btn-save-library";
    saveButton.innerHTML = `${renderIcon("CACHE")}<span class="btn-text">Save details to library (no file)</span>`;
    saveButton.title =
      "Fetch full invoice details for the selected orders into local storage without downloading a file. You can export them later, instantly, from storage.";
    saveButton.addEventListener("click", () => Sidepanel.download.loadSelectedOrdersToDb());
    bar.appendChild(saveButton);

    return bar;
  }

  /**
   * Re-render #orderNumbersContainer from listState.rows for the current
   * filter, without re-reading OrderDb (spec §D). Preserves the checked
   * set for rows that stay visible by capturing it from the live DOM
   * before wiping the container — the simplest correct source of truth,
   * since real checkbox elements are the only place selection state lives.
   */
  function renderFilteredList() {
    const { rows, container } = listState;
    if (!container) return;

    const previouslyChecked = new Set(
      Array.from(container.querySelectorAll('input[type="checkbox"]:not(#selectAll):not(.month-select-checkbox):checked')).map((cb) => cb.value)
    );

    const { visible, hiddenUndatedCount } = filterOrderRowsByRange(rows, listState.filter, {
      customFrom: listState.customFrom,
      customTo: listState.customTo,
    });

    container.dataset.totalOrders = String(rows.length);

    let orderListBox = container.querySelector(".order-list");
    if (!orderListBox) {
      // ---- First build this session (coming from the placeholder) ----
      container.innerHTML = "";

      container.appendChild(buildFilterRow(rows));
      if (listState.filter === "custom") {
        container.appendChild(buildCustomRangeRow());
      }
      if (hiddenUndatedCount > 0 && listState.filter !== "all") {
        container.appendChild(buildHiddenUndatedNote(hiddenUndatedCount));
      }

      const selectRow = buildSelectRow();
      container.appendChild(selectRow);
      orderListBox = buildOrderListBox(visible);
      container.appendChild(orderListBox);

      const selectAll = selectRow.querySelector("#selectAll");
      if (selectAll) {
        selectAll.addEventListener("change", () => {
          toggleAllCheckboxes(container.querySelector(".order-list"), selectAll.checked);
          updateCheckboxCount(container);
          updateDownloadButtonsState();
          refreshGroupSelectionStates(container);
        });
      }
    } else {
      // ---- Incremental update (v7.3): never wipe the container, so the
      // scroll position, checked boxes, and open row survive the
      // once-a-second refresh during a live collection. ----

      // The filter row is tiny and stateless (its state IS listState) —
      // swap it so the per-range counts stay current.
      const oldFilterRow = container.querySelector(".list-filter-row");
      const newFilterRow = buildFilterRow(rows);
      if (oldFilterRow) oldFilterRow.replaceWith(newFilterRow);
      else container.insertBefore(newFilterRow, container.firstChild);

      // Custom-range inputs keep their element (and focus) while relevant.
      const oldCustomRow = container.querySelector(".list-filter-custom");
      if (listState.filter === "custom") {
        if (!oldCustomRow) newFilterRow.after(buildCustomRangeRow());
      } else if (oldCustomRow) {
        oldCustomRow.remove();
      }

      const oldNote = container.querySelector("#listFilterHiddenNote");
      const wantNote = hiddenUndatedCount > 0 && listState.filter !== "all";
      if (wantNote) {
        const note = oldNote || buildHiddenUndatedNote(hiddenUndatedCount);
        note.textContent = `${hiddenUndatedCount} order${hiddenUndatedCount === 1 ? "" : "s"} without a date ${hiddenUndatedCount === 1 ? "is" : "are"} hidden`;
        if (!oldNote) (container.querySelector(".list-filter-custom") || newFilterRow).after(note);
      } else if (oldNote) {
        oldNote.remove();
      }

      reconcileOrderRows(orderListBox, visible);
    }

    // The whole sticky bar (buttons + save-to-library) adds/removes as one.
    const oldActionBar = container.querySelector(".action-bar");
    if (visible.length > 0) {
      if (!oldActionBar) container.appendChild(buildActionRow());
      updateDownloadButtonLabels();
    } else if (oldActionBar) {
      oldActionBar.remove();
    }

    if (listState.pendingSelection) {
      // An exact selection (dashboard → "Select & download the missing N")
      // replaces whatever was checked before; rows filtered out of view
      // simply don't get selected.
      const wanted = new Set(listState.pendingSelection);
      container.querySelectorAll('input[type="checkbox"]:not(#selectAll):not(.month-select-checkbox)').forEach((checkbox) => {
        checkbox.checked = wanted.has(checkbox.value);
      });
      listState.pendingSelection = null;
    } else {
      previouslyChecked.forEach((orderNumber) => {
        const checkbox = container.querySelector(`input[value="${orderNumber}"]`);
        if (checkbox) checkbox.checked = true;
      });
    }

    // Row checkbox listeners are attached at element creation
    // (createRowWrapper); the select-all listener on first build above.
    updateCheckboxCount(container);
    updateDownloadButtonsState();
    refreshGroupSelectionStates(container);
  }

  /**
   * Drop every cached row model and restore the placeholder — the
   * synchronous companion to "Delete all saved data". Without this, the
   * stale listState.rows could be re-rendered by any later
   * renderFilteredList() (filter change, dashboard tap-through) and
   * resurrect orders the user just deleted.
   */
  function clearOrderList() {
    listState.rows = [];
    listState.openRowEl = null;
    listState.openDetailEl = null;
    listState.pendingSelection = null;
    const container = document.getElementById("orderNumbersContainer");
    if (container) {
      container.innerHTML = state.placeholders.initialOrderHtml || "";
      listState.container = container;
    }
    updateDownloadButtonsState();
  }

  /**
   * Point the order list at a given range (and optionally an exact
   * selection), re-rendering immediately when the list has already been
   * built this session. The dashboard's tap-through paths (v7.2: tap a
   * month bar, "Export these orders", "Select & download the missing N")
   * call this right before switching to the main view — if the list hasn't
   * rendered yet, the filter/selection stick in listState and apply on the
   * next displayOrderNumbers() render instead.
   * @param {Object} options
   * @param {string} options.filter - LIST_RANGE_OPTIONS value, or 'custom'/'all'
   * @param {string} [options.customFrom] - 'YYYY-MM-DD' when filter === 'custom'
   * @param {string} [options.customTo] - 'YYYY-MM-DD' when filter === 'custom'
   * @param {string[]} [options.selectOrders] - order numbers to select EXACTLY (replaces the current selection)
   */
  function applyListFilter({ filter, customFrom = "", customTo = "", selectOrders = null } = {}) {
    listState.filter = filter || "all";
    listState.customFrom = customFrom;
    listState.customTo = customTo;
    listState.pendingSelection = Array.isArray(selectOrders) ? selectOrders.slice() : null;
    if (listState.container && listState.rows.length > 0) {
      renderFilteredList();
    }
  }

  /**
   * Render the panel's order list (spec v7.1 §B): each orderNumber is
   * enriched from OrderDb into a receipt-style row (date · status, item
   * count, total, an expandable detail) grouped under month labels, newest
   * first. Signature unchanged from the pre-redesign version — the e2e
   * harness and every existing caller (sidepanel.actions.js) keep working
   * unmodified; all the new behavior lives inside.
   * @param {string[]} orderNumbers
   * @param {Object} [additionalFields] - orderNumber → title (from a live GET_PROGRESS overlay)
   */
  async function displayOrderNumbers(orderNumbers, additionalFields = {}) {
    const container = document.getElementById("orderNumbersContainer");
    if (!container) return;

    // The download buttons and the user's selection live INSIDE this
    // container — rebuilding it mid-download orphans the button the run
    // holds a reference to and wipes the selection (review finding; the
    // tab-switch → checkCurrentTab chain reaches here with no guard).
    // A download run owns this container; skip the rebuild until it ends.
    if (state.app && state.app.downloadInProgress) return;

    if (orderNumbers.length === 0) {
      container.innerHTML = state.placeholders.initialOrderHtml || "";
      // Clear the cached row models too — otherwise a later filter/
      // dashboard-driven renderFilteredList() resurrects orders the user
      // just deleted ("Delete all saved data" showed stale rows).
      listState.rows = [];
      listState.openRowEl = null;
      listState.openDetailEl = null;
      updateDownloadButtonsState();
      return;
    }

    // Records for the ACTIVE provider selection (sidepanel.providers): one
    // provider's partition, or every enabled provider's under the combined
    // "All providers" view. Falls back to the Walmart-only default when the
    // contract module isn't loaded (unit-test sandboxes).
    const providers = Sidepanel.providers;
    const active = (state.app && state.app.provider) || "WALMART_US";
    const scopeIds =
      providers && typeof providers.scopeIds === "function" ? await providers.scopeIds(active) : [active];
    const acct = (state.app && state.app.accountKey) || null;
    const perProvider = await Promise.all(scopeIds.map((providerId) => OrderDb.getAllOrders(providerId, acct)));
    const combined = Boolean(providers && active === providers.PROVIDER_ALL);
    const byOrderNumber = new Map();
    perProvider.flat().forEach((record) => {
      if (!byOrderNumber.has(record.orderNumber)) byOrderNumber.set(record.orderNumber, record);
    });

    const rows = orderNumbers.map((orderNumber) => {
      const record = byOrderNumber.get(orderNumber);
      const row = buildOrderRowModel(orderNumber, record, additionalFields && additionalFields[orderNumber]);
      // Which provider this row belongs to (drives the detail's "View on …"
      // action), plus — combined view only — a small per-row provider tag so
      // mixed history stays legible.
      row.providerId = (record && record.provider) || (combined ? "WALMART_US" : active);
      row.providerTag = combined && providers ? providers.labelFor(row.providerId) : "";
      return row;
    });
    // Newest first, by DATE — so the month-group headers read in order and
    // never repeat. (Sorting by order number instead assumes Walmart numbers
    // orders in date order; they don't, which made the month headers jump
    // around, e.g. FEB → MAR → FEB. Dates are captured reliably now, so any
    // rare undated order sinks cleanly to the end.)
    rows.sort((a, b) => {
      if (a.normalizedDate && b.normalizedDate) return b.normalizedDate.localeCompare(a.normalizedDate);
      if (a.normalizedDate) return -1;
      if (b.normalizedDate) return 1;
      return 0;
    });

    listState.rows = rows;
    listState.container = container;
    listState.openRowEl = null;
    listState.openDetailEl = null;
    renderFilteredList();
  }

  /**
   * Show (or add) the informational "✓ saved" chip next to one order after
   * its invoice lands in IndexedDB (spec §4.4: info-only, no delete
   * affordance — the only way to remove saved data is Settings' "Delete
   * all saved data"). Looks up the row by data-order-number since rows no
   * longer live inside a .checkbox-container (spec v7.1 §B row layout).
   */
  function updateOrderCacheStatus(orderNumber) {
    const container = document.getElementById("orderNumbersContainer");
    if (!container) return;

    const rowEl = container.querySelector(`.order-row[data-order-number="${orderNumber}"]`);
    if (!rowEl) return;

    const right = rowEl.querySelector(".order-row-right");
    if (!right) return;

    const existingIndicator = right.querySelector(CACHE_INDICATOR_SELECTOR);
    if (existingIndicator) {
      existingIndicator.style.display = "inline-flex";
      return;
    }

    right.appendChild(createCacheIndicator(orderNumber));
  }

  function setButtonLoading(button, isLoading) {
    if (!button) return;
    const btnText = button.querySelector(".btn-text");
    if (isLoading) {
      button.disabled = true;
      if (!button.querySelector(".loading-spinner")) {
        const spinner = document.createElement("span");
        spinner.className = "loading-spinner";
        button.insertBefore(spinner, btnText || button.firstChild);
      }
    } else {
      button.disabled = false;
      const spinner = button.querySelector(".loading-spinner");
      if (spinner) spinner.remove();
    }
  }

  function initFaqAccordion() {
    document.querySelectorAll(".faq-question").forEach((question) => {
      question.addEventListener("click", () => {
        const answer = question.nextElementSibling;
        const arrow = question.querySelector(".arrow");

        answer.classList.toggle("active");
        arrow.classList.toggle("active");

        document.querySelectorAll(".faq-answer").forEach((otherAnswer) => {
          if (otherAnswer !== answer && otherAnswer.classList.contains("active")) {
            otherAnswer.classList.remove("active");
            otherAnswer.previousElementSibling.querySelector(".arrow").classList.remove("active");
          }
        });
      });
    });
  }

  function initCopyLinks() {
    const toast = document.getElementById("toast");
    if (!toast) return;

    document.querySelectorAll(".copy-link").forEach((link) => {
      link.style.cursor = "pointer";
      link.addEventListener("click", async () => {
        const linkText = link.dataset.link;
        try {
          await navigator.clipboard.writeText(linkText);
          Sidepanel.components.Toast("Link copied to clipboard!");
        } catch (err) {
          console.error("Failed to copy text: ", err);
        }
      });
    });
  }

  Sidepanel.view = {
    UI_MODES,
    UI_STATE,
    setInitialPlaceholder,
    switchView,
    showConfirmDialog,
    hideConfirmDialog,
    applyLayout,
    updateMacroState,
    getActiveRangeLabelSuffix,
    applyListFilter,
    clearOrderList,
    getStatusRegion,
    renderStatusBanner,
    clearStatusBanner,
    collectionInterruptedMessage,
    clearOffTabWarning,
    buildExtractionReportUrl,
    buildExtractionWarningBanner,
    showExtractionWarning,
    updateFilterNotice,
    setUIEnabled,
    updateDownloadButtonsState,
    updateProgressUI,
    createProgressElement,
    updateDownloadButtonLabels,
    showDownloadProgress,
    updateDownloadProgress,
    hideDownloadProgress,
    displayOrderNumbers,
    updateOrderCacheStatus,
    setButtonLoading,
    initFaqAccordion,
    initCopyLinks,
  };
})();
