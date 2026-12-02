/**
 * Settings view (design spec §5.4) — Appearance, Collection, Export
 * defaults, Data on this device, About.
 *
 * Deliberately reads/writes the SAME individual chrome.storage.local keys
 * the main view already uses (exportFormat, includeThumbnails, legacyExcel,
 * incrementalCollect, pageLimit, theme) rather than a consolidated
 * `settings` object — that migration is a separate, riskier change and is
 * out of scope here. Settings is the DEFAULTS editor; the main view's own
 * Options disclosure / format controls stay the per-run overrides, reading
 * and writing the exact same keys so a change made in either place takes
 * effect in the other immediately (no reload needed).
 *
 * Rendered fresh every time the header gear is opened (sidepanel.js's
 * settingsButton handler), matching the Dashboard's render-on-open pattern
 * — always reflects the latest storage/DB state rather than a stale
 * page-load snapshot.
 */
(() => {
  const Sidepanel = window.Sidepanel || (window.Sidepanel = {});
  const state = Sidepanel.state;

  /**
   * Restored by "Reset settings to defaults" (spec §5.4) — mirrors
   * sidepanel.state.js's app defaults, plus theme/pageLimit (which live
   * only in chrome.storage.local, not in-memory app state).
   */
  const SETTINGS_DEFAULTS = {
    exportMode: CONSTANTS.EXPORT_MODES.MULTIPLE,
    exportFormat: CONSTANTS.EXPORT_FORMATS.XLSX,
    csvPreset: CONSTANTS.CSV_PRESETS.GENERIC,
    includeThumbnails: false,
    incrementalCollect: false,
    fastFetch: false,
    theme: "system",
    pageLimit: 0,
  };
  SETTINGS_DEFAULTS[CONSTANTS.STORAGE_KEYS.LEGACY_EXCEL] = false;
  CONSTANTS.TIMING_SETTINGS.forEach((spec) => {
    SETTINGS_DEFAULTS[spec.key] = spec.defaultMs;
  });
  // Inactivity retention: ON by default (wipe saved data if the extension goes
  // unused for this many days). Active users never lose data.
  SETTINGS_DEFAULTS.dataRetentionEnabled = true;
  SETTINGS_DEFAULTS.dataRetentionDays = CONSTANTS.DATA_RETENTION.defaultDays;
  // Local MCP bridge: OFF by default. The pairing token is deliberately NOT
  // part of the defaults — "Reset settings" turns the bridge off but keeps
  // the token, so re-enabling doesn't silently break an existing pairing.
  SETTINGS_DEFAULTS[CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_ENABLED] = false;
  SETTINGS_DEFAULTS[CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_PORT] = CONSTANTS.MCP_BRIDGE.DEFAULT_PORT;
  // The separate "Allow AI tools to collect data" opt-in is reset too, so
  // re-enabling the bridge later starts read-only again.
  SETTINGS_DEFAULTS[CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_ALLOW_ACTIONS] = false;

  const THEME_OPTIONS = [
    { value: "system", label: "System" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ];

  /**
   * Push a Settings-made change into the main view's own controls + the
   * in-memory app state, so it takes effect immediately without a reload
   * (spec §5.4: "changing a default reflects on the main view and
   * vice-versa"). The main view's own change handlers (sidepanel.js) already
   * do the reverse — this just closes the loop from the Settings side.
   */
  function syncMainView(key, value) {
    const app = state.app;
    switch (key) {
      case "exportFormat": {
        app.exportFormat = value;
        const select = document.getElementById("exportFormat");
        if (select) select.value = value;
        if (Sidepanel.syncExportFormatVisibility) Sidepanel.syncExportFormatVisibility();
        if (Sidepanel.view) Sidepanel.view.updateDownloadButtonLabels();
        break;
      }
      case "csvPreset": {
        app.csvPreset = value;
        const select = document.getElementById("csvPreset");
        if (select) select.value = value;
        break;
      }
      case "includeThumbnails": {
        app.includeThumbnails = value;
        const checkbox = document.getElementById("includeThumbnails");
        if (checkbox) checkbox.checked = value;
        break;
      }
      case CONSTANTS.STORAGE_KEYS.LEGACY_EXCEL: {
        app.legacyExcel = value;
        const checkbox = document.getElementById("legacyExcel");
        if (checkbox) checkbox.checked = value;
        break;
      }
      case "incrementalCollect": {
        app.incrementalCollect = value;
        const checkbox = document.getElementById("incrementalCollect");
        if (checkbox) checkbox.checked = value;
        break;
      }
      case "collectPageDelayMs":
      case "orderTimeoutMs":
      case "orderSettleMs": {
        // Advanced timings live only in app state (no main-view control).
        app[key] = value;
        break;
      }
      case "pageLimit": {
        const input = document.getElementById("pageLimit");
        if (input) input.value = value;
        break;
      }
      default:
        break;
    }
  }

  /** Write one setting key to storage and immediately reflect it on the main view. */
  function persist(key, value) {
    chrome.storage.local.set({ [key]: value });
    syncMainView(key, value);
  }

  function themeSectionHtml(current) {
    const options = THEME_OPTIONS.map(
      (opt) =>
        `<button type="button" class="segmented-option${opt.value === current ? " active" : ""}" data-theme-choice="${opt.value}">${opt.label}</button>`
    ).join("");
    return `
      <div class="settings-section">
        <h3 class="settings-section-title">Appearance</h3>
        <div class="segmented-control" id="themeControl" role="group" aria-label="Theme">${options}</div>
      </div>
    `;
  }

  function collectionSectionHtml(pageLimit, incrementalCollect, fastFetch) {
    return `
      <div class="settings-section">
        <h3 class="settings-section-title">Collection</h3>
        <div class="input-group">
          <label for="settingsPageLimit">Default pages to scan</label>
          <p class="input-hint">Leave at 0 to scan every page.</p>
          <input type="number" id="settingsPageLimit" min="0" value="${Number(pageLimit) || 0}">
        </div>
        <div class="toggle-group">
          <input type="checkbox" id="settingsIncrementalCollect" ${incrementalCollect ? "checked" : ""}>
          <label for="settingsIncrementalCollect">Only new orders by default</label>
        </div>
        <div class="toggle-group">
          <input type="checkbox" id="settingsFastFetch" ${fastFetch ? "checked" : ""}>
          <label for="settingsFastFetch" title="Faster collection: loads the first page, does ONE 'Next' to capture your browser's real request, then replays the rest of the pages instantly with those same request details — so it isn't treated as a bot. All pages keep their real order dates. Uses your logged-in session; nothing leaves this device.">Fast collection (fewer page loads)</label>
        </div>
        <p class="settings-about-note">Loads page 1, does a single "Next" to capture your browser's own request, then pulls every remaining page instantly by replaying that exact request — much faster than clicking through each page, and every page keeps its real order date. Turn off to page through one at a time.</p>
      </div>
    `;
  }

  function exportDefaultsSectionHtml({ exportFormat, csvPreset, includeThumbnails, legacyExcel }) {
    const formatOptions = [
      [CONSTANTS.EXPORT_FORMATS.XLSX, "Excel (.xlsx)"],
      [CONSTANTS.EXPORT_FORMATS.CSV, "CSV (.csv)"],
      [CONSTANTS.EXPORT_FORMATS.JSON, "JSON (.json)"],
      [CONSTANTS.EXPORT_FORMATS.RECEIPT, "Printable receipt (.html)"],
      [CONSTANTS.EXPORT_FORMATS.PDF, "PDF receipt (.pdf)"],
    ]
      .map(([value, label]) => `<option value="${value}"${value === exportFormat ? " selected" : ""}>${label}</option>`)
      .join("");

    // Same format-dependent controls as the main panel's export options
    // (sidepanel.js syncExportFormatVisibility): CSV shows its preset,
    // the two Excel-only toggles show for xlsx.
    const presetOptions = [
      [CONSTANTS.CSV_PRESETS.GENERIC, "Generic (orders + items)"],
      [CONSTANTS.CSV_PRESETS.QUICKBOOKS, "QuickBooks (3-column bank)"],
      [CONSTANTS.CSV_PRESETS.XERO, "Xero (bank statement)"],
    ]
      .map(([value, label]) => `<option value="${value}"${value === csvPreset ? " selected" : ""}>${label}</option>`)
      .join("");
    const isCsv = exportFormat === CONSTANTS.EXPORT_FORMATS.CSV;
    const isXlsx = exportFormat === CONSTANTS.EXPORT_FORMATS.XLSX;

    return `
      <div class="settings-section">
        <h3 class="settings-section-title">Export defaults</h3>
        <div class="input-group">
          <label for="settingsExportFormat">Default format</label>
          <select id="settingsExportFormat">${formatOptions}</select>
        </div>
        <div class="input-group" id="settingsCsvPresetGroup"${isCsv ? "" : ' style="display:none"'}>
          <label for="settingsCsvPreset">CSV preset</label>
          <select id="settingsCsvPreset">${presetOptions}</select>
        </div>
        <div class="toggle-group" id="settingsThumbnailsGroup"${isXlsx ? "" : ' style="display:none"'}>
          <input type="checkbox" id="settingsIncludeThumbnails" ${includeThumbnails ? "checked" : ""}>
          <label for="settingsIncludeThumbnails" title="Embeds product images in Excel exports.">Include product photos</label>
        </div>
        <div class="toggle-group toggle-group-minor" id="settingsLegacyExcelGroup"${isXlsx ? "" : ' style="display:none"'}>
          <input type="checkbox" id="settingsLegacyExcel" ${legacyExcel ? "checked" : ""}>
          <label for="settingsLegacyExcel" title="Single-sheet workbook like older versions (before the Orders/Items split).">Legacy Excel layout</label>
        </div>
      </div>
    `;
  }

  /**
   * Advanced timing controls: every wait the collection/download flows use, as
   * a seconds input with its own "Default" button. Values are stored in
   * milliseconds; the UI shows seconds. Bounds and defaults come from
   * CONSTANTS.TIMING_SETTINGS.
   */
  function advancedSectionHtml(timings, retention) {
    const rows = CONSTANTS.TIMING_SETTINGS.map((spec) => {
      const seconds = (timings[spec.key] ?? spec.defaultMs) / 1000;
      const defaultSeconds = spec.defaultMs / 1000;
      return `
        <div class="input-group">
          <label for="timing-${spec.key}" title="${escapeHtml(spec.hint)}">${escapeHtml(spec.label)} (seconds)</label>
          <div class="input-with-default">
            <input type="number" id="timing-${spec.key}" data-timing-key="${spec.key}"
              min="${spec.minMs / 1000}" max="${spec.maxMs / 1000}" step="0.1" value="${seconds}">
            <button type="button" class="btn btn-clear btn-timing-default" data-timing-default="${spec.key}"
              title="Reset to ${defaultSeconds}s">Default</button>
          </div>
        </div>`;
    }).join("");

    const rspec = CONSTANTS.DATA_RETENTION;
    const retentionRow = `
      <div class="toggle-group">
        <input type="checkbox" id="dataRetentionEnabled" ${retention.enabled ? "checked" : ""}>
        <label for="dataRetentionEnabled" title="If you don't open the extension for this many days, all saved orders are deleted from this device. As long as you keep using it, nothing is deleted. Turn off to keep data until you use 'Delete all saved data'. Nothing leaves this device.">Delete saved data if the extension goes unused</label>
      </div>
      <div class="input-group" id="dataRetentionDaysRow"${retention.enabled ? "" : " hidden"}>
        <label for="dataRetentionDays">Delete after this many days unused</label>
        <input type="number" id="dataRetentionDays" min="${rspec.minDays}" max="${rspec.maxDays}" step="1" value="${retention.days}">
      </div>`;

    return `
      <div class="settings-section">
        <h3 class="settings-section-title">Advanced</h3>
        <p class="settings-stats-line">How long the extension waits on walmart.com. The defaults suit most connections.</p>
        ${rows}
        ${retentionRow}
      </div>
    `;
  }

  function wireAdvancedControls(container) {
    CONSTANTS.TIMING_SETTINGS.forEach((spec) => {
      const input = container.querySelector(`#timing-${spec.key}`);
      if (input) {
        input.addEventListener("change", () => {
          const ms = resolveTimingSetting(spec, parseFloat(input.value) * 1000);
          input.value = ms / 1000;
          persist(spec.key, ms);
        });
      }
      const defaultButton = container.querySelector(`[data-timing-default="${spec.key}"]`);
      if (defaultButton) {
        defaultButton.addEventListener("click", () => {
          if (input) input.value = spec.defaultMs / 1000;
          persist(spec.key, spec.defaultMs);
        });
      }
    });

    // Inactivity retention: the toggle shows/hides the days row and persists.
    // No immediate wipe — the user is actively in Settings, so the inactivity
    // clock is fresh; data is only ever wiped after a genuine unused stretch.
    const retentionToggle = container.querySelector("#dataRetentionEnabled");
    const daysRow = container.querySelector("#dataRetentionDaysRow");
    const daysInput = container.querySelector("#dataRetentionDays");
    if (retentionToggle) {
      retentionToggle.addEventListener("change", () => {
        if (daysRow) daysRow.hidden = !retentionToggle.checked;
        chrome.storage.local.set({ dataRetentionEnabled: retentionToggle.checked });
      });
    }
    if (daysInput) {
      daysInput.addEventListener("change", () => {
        const rspec = CONSTANTS.DATA_RETENTION;
        const raw = Number(parseInt(daysInput.value, 10));
        const days = Number.isFinite(raw)
          ? Math.min(rspec.maxDays, Math.max(rspec.minDays, raw))
          : rspec.defaultDays;
        daysInput.value = String(days);
        chrome.storage.local.set({ dataRetentionDays: days });
      });
    }
  }

  /** "Mar 2026"-style label from an ISO/date string, or '' when unknown. */
  function accountDateLabel(iso) {
    const s = String(iso || "").slice(0, 10);
    if (!/^\d{4}-\d{2}/.test(s)) return "";
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const m = Number(s.slice(5, 7)) - 1;
    return MONTHS[m] ? `${MONTHS[m]} ${s.slice(0, 4)}` : "";
  }

  /**
   * Per-account delete rows — shown only when more than one account's data is
   * saved, so a user with several Walmart logins can wipe just one. Accounts
   * are identified WITHOUT any name (privacy): a running number, order count,
   * newest order month, and a "(current)" marker for the one in view.
   */
  function accountsHtml(accounts, currentAccountKey, maps = { labels: {}, ordinals: {} }) {
    // Same rule as the switcher (utils.accountUiVisible): the per-account
    // list exists only when ≥2 REAL accounts have data.
    if (!accountUiVisible(accounts)) return "";
    const rows = accounts
      .map((acct) => {
        const value = accountSelectionValue(acct.accountKey);
        const isCurrent = value === currentAccountKey;
        // Same names as the switcher (custom label, else "Account N", else
        // "Earlier orders" for the untagged bucket) so the two never disagree.
        const name = accountDisplayName(value, maps);
        const date = accountDateLabel(acct.newestOrderDate);
        const meta = [
          `${acct.orderCount} order${acct.orderCount === 1 ? "" : "s"}`,
          date ? `newest ${date}` : "",
          isCurrent ? "current" : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return `
          <div class="account-row">
            <span class="account-row-label">${escapeHtml(name)}<span class="account-row-meta">${escapeHtml(meta)}</span></span>
            <button type="button" class="btn btn-clear account-delete" data-account-key="${escapeHtml(acct.accountKey || "")}">Delete</button>
          </div>`;
      })
      .join("");
    return `
      <p class="settings-about-note">Saved data is kept separately per Walmart account. Delete just one:</p>
      <div class="account-list">${rows}</div>
    `;
  }

  function dataSectionHtml(stats, accounts, currentAccountKey, maps) {
    const line =
      stats.orders === 0
        ? (stats.hasCategories ? "Saved category choices remain on this device." : "No orders saved on this device yet.")
        : `${stats.orders} order${stats.orders === 1 ? "" : "s"} saved · ${stats.invoices} with full invoice`;
    return `
      <div class="settings-section">
        <h3 class="settings-section-title">Data on this device</h3>
        <p class="settings-stats-line" id="settingsStatsLine">${escapeHtml(line)}</p>
        ${accountsHtml(accounts, currentAccountKey, maps)}
        <div class="settings-actions">
          <button type="button" id="deleteAllDataButton" class="btn btn-danger" ${stats.orders === 0 && !stats.hasCategories ? "disabled" : ""}>
            ${renderIcon("TRASH")}
            <span class="btn-text">Delete all saved data</span>
          </button>
          <button type="button" id="resetSettingsButton" class="btn btn-clear">Reset settings to defaults</button>
        </div>
      </div>
    `;
  }

  /**
   * The single honest clear-data control's actual effect (spec §4.4): wipes
   * IndexedDB (OrderDb.clearAll — orders + invoices) AND
   * chrome.storage.session's live collection progress (RESET_SESSION_STATE,
   * background.js), then refreshes both Settings' own stats line and the
   * main view/dashboard so every surface lands on a true empty state.
   * Separated from the Dialog confirmation UI (confirmDeleteAllData, below)
   * so it can be exercised directly in tests without a real DOM.
   * @returns {Promise<void>}
   */
  async function deleteAllSavedData() {
    try {
      // Every provider AND every account — the honest "delete everything".
      await OrderDb.clearEverything();
    } catch (error) {
      console.error("Failed to clear the order database:", error);
      Sidepanel.components?.Toast("Could not finish deleting saved data. Please retry.");
      return;
    }
    await new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: CONSTANTS.MESSAGES.RESET_SESSION_STATE }, () => resolve());
    });

    // Synchronously drop the panel's cached row models — the async
    // checkCurrentTab below re-renders eventually, but until it lands any
    // filter/dashboard-driven re-render would resurrect the deleted rows.
    if (Sidepanel.view && Sidepanel.view.clearOrderList) Sidepanel.view.clearOrderList();

    if (Sidepanel.components) Sidepanel.components.Toast("Saved data cleared");
    renderSettings();
    if (Sidepanel.actions && Sidepanel.actions.checkCurrentTab) {
      Sidepanel.actions.checkCurrentTab();
    }
  }

  /**
   * Confirmation UI for deleteAllSavedData: a focus-trapped Dialog whose
   * confirm button echoes the exact count about to be deleted.
   */
  function confirmDeleteAllData(stats) {
    const count = stats.orders;
    Sidepanel.components.Dialog({
      title: "Delete all saved data",
      bodyHtml:
        "Removes all saved orders, invoices, and dashboard data from this device. Exports, the dashboard, and collection start over. This can't be undone.",
      confirmLabel: count ? `Delete ${count} order${count === 1 ? "" : "s"}` : "Delete saved category choices",
      confirmVariant: "danger",
      cancelLabel: "Cancel",
      onConfirm: deleteAllSavedData,
    });
  }

  /**
   * Restore every settings key (NOT stored data — see deleteAllSavedData
   * above for that) to its default, then refresh both Settings and the
   * main view's own controls so the reset is visible immediately.
   * @returns {Promise<void>}
   */
  async function resetSettingsToDefaults() {
    await new Promise((resolve) => chrome.storage.local.set(SETTINGS_DEFAULTS, resolve));

    const app = state.app;
    app.exportMode = SETTINGS_DEFAULTS.exportMode;
    app.exportFormat = SETTINGS_DEFAULTS.exportFormat;
    app.csvPreset = SETTINGS_DEFAULTS.csvPreset;
    app.includeThumbnails = SETTINGS_DEFAULTS.includeThumbnails;
    app.incrementalCollect = SETTINGS_DEFAULTS.incrementalCollect;
    app.fastFetch = SETTINGS_DEFAULTS.fastFetch;
    app.legacyExcel = SETTINGS_DEFAULTS[CONSTANTS.STORAGE_KEYS.LEGACY_EXCEL];

    if (Sidepanel.applyTheme) Sidepanel.applyTheme(SETTINGS_DEFAULTS.theme);

    const mainCsvPresetSelect = document.getElementById("csvPreset");
    if (mainCsvPresetSelect) mainCsvPresetSelect.value = app.csvPreset;

    syncMainView("exportFormat", app.exportFormat);
    syncMainView("includeThumbnails", app.includeThumbnails);
    syncMainView(CONSTANTS.STORAGE_KEYS.LEGACY_EXCEL, app.legacyExcel);
    syncMainView("incrementalCollect", app.incrementalCollect);
    syncMainView("pageLimit", SETTINGS_DEFAULTS.pageLimit);

    if (Sidepanel.components) Sidepanel.components.Toast("Settings reset to defaults");
    renderSettings();
  }

  /**
   * Delete one account's saved data (accountKey ''/null = the untagged legacy
   * bucket), then refresh Settings and the main view. If it was the account
   * currently in view, forget it so the list falls back to showing everything.
   */
  async function deleteAccountData(accountKey) {
    try {
      await OrderDb.clearAccount(accountKey || null);
    } catch (error) {
      console.error("Failed to clear the account's data:", error);
      Sidepanel.components?.Toast("Could not finish deleting saved data. Please retry.");
      return;
    }
    if (accountKey && state.app.accountKey === accountKey) {
      state.app.accountKey = null;
      chrome.storage.local.remove("currentAccountKey");
    }
    if (Sidepanel.components) Sidepanel.components.Toast("Account data deleted");
    renderSettings();
    if (Sidepanel.actions && Sidepanel.actions.checkCurrentTab) Sidepanel.actions.checkCurrentTab();
  }

  function wireDataControls(container, stats) {
    const deleteButton = container.querySelector("#deleteAllDataButton");
    if (deleteButton) {
      deleteButton.addEventListener("click", () => confirmDeleteAllData(stats));
    }

    container.querySelectorAll(".account-delete").forEach((button) => {
      button.addEventListener("click", () => {
        const accountKey = button.dataset.accountKey || "";
        const label = button.closest(".account-row")?.querySelector(".account-row-label")?.textContent || "this account";
        Sidepanel.components.Dialog({
          title: "Delete this account's data",
          bodyHtml: `Removes all saved orders and invoices for ${escapeHtml(label.split("·")[0].trim())} from this device. This can't be undone.`,
          confirmLabel: "Delete",
          confirmVariant: "danger",
          cancelLabel: "Cancel",
          onConfirm: () => deleteAccountData(accountKey),
        });
      });
    });

    const resetButton = container.querySelector("#resetSettingsButton");
    if (resetButton) {
      resetButton.addEventListener("click", () => resetSettingsToDefaults());
    }
  }

  /**
   * About section (spec §5.4): version, an on-device/no-telemetry note, and
   * the "Rate this extension" link — relocated here from the random
   * Math.random()>0.8-gated banner that used to appear near the download
   * actions (view.maybeShowRatingHint, removed). Same rating URL, but now a
   * single, always-available, non-nagging link.
   */
  function aboutSectionHtml() {
    const version =
      typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest
        ? chrome.runtime.getManifest().version
        : "";
    return `
      <div class="settings-section">
        <h3 class="settings-section-title">About</h3>
        <p class="settings-about-line">Version ${escapeHtml(version)}</p>
        <p class="settings-about-note">All data stays on this device — no telemetry, no accounts, nothing sent anywhere.</p>
        <a href="${CONSTANTS.URLS.WALMART_REVIEWS}" target="_blank" class="rating-button">
          ${renderIcon("STAR")}
          Rate on Chrome Web Store
        </a>
      </div>
    `;
  }

  /**
   * "Walmart sites" opt-in section: one toggle per additional Walmart site
   * (currently just Walmart.ca — Walmart.com is always on and not shown). Each
   * toggle reflects Flags.isEnabled(id). Turning one ON requests that site's
   * host permission from within the user-gesture click handler; on grant the
   * flag is set, on denial the toggle reverts. Turning one OFF clears the flag
   * and best-effort removes the host permission.
   * @returns {Promise<string>} section HTML ('' when there are no extra sites)
   */
  async function providersSectionHtml() {
    const adapters = (typeof ProviderRegistry !== "undefined" ? ProviderRegistry.list() : []).filter(
      (adapter) => adapter && adapter.defaultEnabled === false
    );
    if (adapters.length === 0) return "";

    const rows = await Promise.all(
      adapters.map(async (adapter) => {
        let enabled = false;
        try {
          enabled = await Flags.isEnabled(adapter.id);
        } catch (error) {
          console.warn(`Settings: could not read flag for ${adapter.id}:`, error);
        }
        return `
          <div class="toggle-group">
            <input type="checkbox" id="providerToggle_${adapter.id}" data-provider-id="${adapter.id}" ${enabled ? "checked" : ""}>
            <label for="providerToggle_${adapter.id}">${escapeHtml(adapter.label)}</label>
          </div>
        `;
      })
    );

    return `
      <div class="settings-section">
        <h3 class="settings-section-title">Walmart sites</h3>
        <p class="settings-about-note">Also collect from another Walmart site. Turning one on asks Chrome for permission to that site; everything still stays on this device.</p>
        ${rows.join("")}
      </div>
    `;
  }

  function wireProvidersControls(container) {
    container.querySelectorAll("[data-provider-id]").forEach((toggle) => {
      toggle.addEventListener("change", () => {
        const providerId = toggle.dataset.providerId;
        const adapter = typeof ProviderRegistry !== "undefined" ? ProviderRegistry.getById(providerId) : null;
        if (!adapter) return;
        const origins = adapter.hostPermissions || [];

        // A flag flip changes what Sidepanel.providers.selectable() returns —
        // refresh the header provider dropdown's options right away (the
        // chrome.storage.onChanged echo in sidepanel.js also covers changes
        // made from other contexts).
        const refreshDropdown = () => {
          if (Sidepanel.refreshProviderOptions) Sidepanel.refreshProviderOptions();
        };

        if (toggle.checked) {
          // Must run inside this user-gesture handler for the prompt to appear.
          chrome.permissions.request({ origins }, (granted) => {
            if (chrome.runtime.lastError || !granted) {
              // Denied (or errored) — revert the toggle, leave the flag off.
              toggle.checked = false;
              return;
            }
            Flags.setEnabled(providerId, true).then(refreshDropdown);
          });
        } else {
          Flags.setEnabled(providerId, false).then(() => {
            // Best-effort: revoke the host permission we no longer need.
            chrome.permissions.remove({ origins }, () => {
              void chrome.runtime.lastError;
            });
            refreshDropdown();
          });
        }
      });
    });
  }

  /** 32 hex chars — the shared secret the bridge presents to the local relay. */
  function generateMcpToken() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  /**
   * "AI access (MCP)" section: opt-in bridge that lets a LOCAL MCP server
   * (the `walmart-invoice-mcp` npm package, run by Claude Code / Claude
   * Desktop / any MCP client) read saved orders. Read-only, localhost-only,
   * off by default. The token shown here must be passed to the server
   * (`npx walmart-invoice-mcp --token <token>`) so only this pairing works.
   */
  function mcpSectionHtml(mcp) {
    const port = mcp.port || CONSTANTS.MCP_BRIDGE.DEFAULT_PORT;
    return `
      <div class="settings-section">
        <h3 class="settings-section-title">AI access (MCP)</h3>
        <p class="settings-about-note">Let an AI tool on this computer (Claude Code, Claude Desktop, or any MCP client) read your saved orders through the <code>walmart-invoice-mcp</code> helper. Read-only by default and always local-only: the extension only ever connects to 127.0.0.1, and the token below must match the one the helper runs with. Nothing is sent to the internet.</p>
        <div class="toggle-group">
          <input type="checkbox" id="settingsMcpEnabled" ${mcp.enabled ? "checked" : ""}>
          <label for="settingsMcpEnabled">Enable local MCP access</label>
        </div>
        <div id="settingsMcpDetails"${mcp.enabled ? "" : " hidden"}>
          <div class="input-group">
            <label for="settingsMcpPort">Local port</label>
            <input type="number" id="settingsMcpPort" min="${CONSTANTS.MCP_BRIDGE.MIN_PORT}" max="${CONSTANTS.MCP_BRIDGE.MAX_PORT}" value="${port}">
          </div>
          <div class="input-group">
            <label for="settingsMcpToken">Pairing token</label>
            <div class="input-with-default">
              <input type="text" id="settingsMcpToken" readonly value="${escapeHtml(mcp.token || "")}">
              <button type="button" class="btn btn-clear" id="settingsMcpCopyToken" title="Copy the token">Copy</button>
              <button type="button" class="btn btn-clear" id="settingsMcpNewToken" title="Generate a new token (the helper must be restarted with it)">New</button>
            </div>
            <p class="input-hint">Run the helper with this token, e.g. <code>npx walmart-invoice-mcp --token &lt;token&gt;</code>, or paste it into your MCP client's config.</p>
          </div>
          <div class="toggle-group">
            <input type="checkbox" id="settingsMcpAllowActions" ${mcp.allowActions ? "checked" : ""}>
            <label for="settingsMcpAllowActions">Allow AI tools to collect data</label>
          </div>
          <p class="input-hint">Off = read-only (AI can only see orders already saved). On = AI tools may also start order collection and fetch invoices, which opens a background walmart tab using your signed-in session. Data still never leaves this computer.</p>
        </div>
      </div>
    `;
  }

  function wireMcpControls(container) {
    const K = CONSTANTS.STORAGE_KEYS;
    const toggle = container.querySelector("#settingsMcpEnabled");
    const details = container.querySelector("#settingsMcpDetails");
    const portInput = container.querySelector("#settingsMcpPort");
    const tokenInput = container.querySelector("#settingsMcpToken");

    if (toggle) {
      toggle.addEventListener("change", () => {
        if (details) details.hidden = !toggle.checked;
        const updates = { [K.MCP_BRIDGE_ENABLED]: toggle.checked };
        // First enable: mint the pairing token so the bridge never dials out
        // unauthenticated (mcp-bridge.js refuses to connect without one).
        if (toggle.checked && tokenInput && !tokenInput.value) {
          tokenInput.value = generateMcpToken();
          updates[K.MCP_BRIDGE_TOKEN] = tokenInput.value;
        }
        chrome.storage.local.set(updates);
      });
    }

    if (portInput) {
      portInput.addEventListener("change", () => {
        const spec = CONSTANTS.MCP_BRIDGE;
        const raw = parseInt(portInput.value, 10);
        const port = Number.isInteger(raw)
          ? Math.min(spec.MAX_PORT, Math.max(spec.MIN_PORT, raw))
          : spec.DEFAULT_PORT;
        portInput.value = String(port);
        chrome.storage.local.set({ [K.MCP_BRIDGE_PORT]: port });
      });
    }

    const copyButton = container.querySelector("#settingsMcpCopyToken");
    if (copyButton && tokenInput) {
      copyButton.addEventListener("click", () => {
        navigator.clipboard
          .writeText(tokenInput.value)
          .then(() => Sidepanel.components && Sidepanel.components.Toast("Token copied"))
          .catch(() => {
            tokenInput.select();
            document.execCommand("copy");
          });
      });
    }

    const actionsToggle = container.querySelector("#settingsMcpAllowActions");
    if (actionsToggle) {
      actionsToggle.addEventListener("change", () => {
        chrome.storage.local.set({ [K.MCP_BRIDGE_ALLOW_ACTIONS]: actionsToggle.checked });
      });
    }

    const newButton = container.querySelector("#settingsMcpNewToken");
    if (newButton && tokenInput) {
      newButton.addEventListener("click", () => {
        tokenInput.value = generateMcpToken();
        chrome.storage.local.set({ [K.MCP_BRIDGE_TOKEN]: tokenInput.value });
        if (Sidepanel.components) Sidepanel.components.Toast("New token generated — restart the helper with it");
      });
    }
  }

  function wireThemeControl(container) {
    const control = container.querySelector("#themeControl");
    if (!control) return;
    control.querySelectorAll(".segmented-option").forEach((button) => {
      button.addEventListener("click", () => {
        const value = button.dataset.themeChoice;
        chrome.storage.local.set({ theme: value });
        Sidepanel.applyTheme(value);
        control.querySelectorAll(".segmented-option").forEach((b) => b.classList.toggle("active", b === button));
      });
    });
  }

  function wireCollectionControls(container) {
    const pageLimitInput = container.querySelector("#settingsPageLimit");
    if (pageLimitInput) {
      pageLimitInput.addEventListener("change", () => {
        const value = parseInt(pageLimitInput.value, 10) || 0;
        persist("pageLimit", value);
      });
    }

    const incrementalToggle = container.querySelector("#settingsIncrementalCollect");
    if (incrementalToggle) {
      incrementalToggle.addEventListener("change", () => {
        persist("incrementalCollect", incrementalToggle.checked);
      });
    }

    const fastFetchToggle = container.querySelector("#settingsFastFetch");
    if (fastFetchToggle) {
      fastFetchToggle.addEventListener("change", () => {
        chrome.storage.local.set({ fastFetch: fastFetchToggle.checked });
        // Mirror into app state so a collection started right after toggling
        // (no reload) picks it up synchronously.
        state.app.fastFetch = fastFetchToggle.checked;
      });
    }
  }

  function wireExportDefaultsControls(container) {
    const formatSelect = container.querySelector("#settingsExportFormat");
    // Live show/hide of the format-dependent rows, mirroring the main panel.
    const syncFormatVisibility = () => {
      const value = formatSelect ? formatSelect.value : CONSTANTS.EXPORT_FORMATS.XLSX;
      const isCsv = value === CONSTANTS.EXPORT_FORMATS.CSV;
      const isXlsx = value === CONSTANTS.EXPORT_FORMATS.XLSX;
      const presetGroup = container.querySelector("#settingsCsvPresetGroup");
      const thumbsGroup = container.querySelector("#settingsThumbnailsGroup");
      const legacyGroup = container.querySelector("#settingsLegacyExcelGroup");
      if (presetGroup) presetGroup.style.display = isCsv ? "" : "none";
      if (thumbsGroup) thumbsGroup.style.display = isXlsx ? "" : "none";
      if (legacyGroup) legacyGroup.style.display = isXlsx ? "" : "none";
    };
    if (formatSelect) {
      formatSelect.addEventListener("change", () => {
        persist("exportFormat", formatSelect.value);
        syncFormatVisibility();
      });
    }

    const presetSelect = container.querySelector("#settingsCsvPreset");
    if (presetSelect) {
      presetSelect.addEventListener("change", () => {
        persist("csvPreset", presetSelect.value);
      });
    }

    const thumbnailsToggle = container.querySelector("#settingsIncludeThumbnails");
    if (thumbnailsToggle) {
      thumbnailsToggle.addEventListener("change", () => {
        persist("includeThumbnails", thumbnailsToggle.checked);
      });
    }

    const legacyToggle = container.querySelector("#settingsLegacyExcel");
    if (legacyToggle) {
      legacyToggle.addEventListener("change", () => {
        persist(CONSTANTS.STORAGE_KEYS.LEGACY_EXCEL, legacyToggle.checked);
      });
    }
  }

  /**
   * Render the Settings view content from current storage state. Called
   * every time the header gear is opened — never cached, so every control
   * (including the "Data on this device" stats line) always reflects the
   * latest state rather than a page-load snapshot.
   */
  async function renderSettings() {
    const container = document.getElementById("settingsContent");
    if (!container) return;

    const keys = [
      "theme",
      "pageLimit",
      "incrementalCollect",
      "fastFetch",
      "exportFormat",
      "csvPreset",
      "includeThumbnails",
      CONSTANTS.STORAGE_KEYS.LEGACY_EXCEL,
      ...CONSTANTS.TIMING_SETTINGS.map((spec) => spec.key),
      CONSTANTS.STORAGE_KEYS.CATEGORY_ASSIGNMENTS,
      "dataRetentionEnabled",
      "dataRetentionDays",
      CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_ENABLED,
      CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_PORT,
      CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_TOKEN,
      CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_ALLOW_ACTIONS,
    ];
    const stored = await new Promise((resolve) => chrome.storage.local.get(keys, resolve));

    const theme = stored.theme || "system";
    const pageLimit = Number.isFinite(stored.pageLimit) ? stored.pageLimit : 0;
    const incrementalCollect = Boolean(stored.incrementalCollect);
    const fastFetch = Boolean(stored.fastFetch);
    const exportFormat = stored.exportFormat || CONSTANTS.EXPORT_FORMATS.XLSX;
    const csvPreset = stored.csvPreset || CONSTANTS.CSV_PRESETS.GENERIC;
    const includeThumbnails = Boolean(stored.includeThumbnails);
    const legacyExcel = Boolean(stored[CONSTANTS.STORAGE_KEYS.LEGACY_EXCEL]);
    const timings = {};
    CONSTANTS.TIMING_SETTINGS.forEach((spec) => {
      timings[spec.key] = resolveTimingSetting(spec, stored[spec.key]);
    });
    const mcp = {
      enabled: Boolean(stored[CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_ENABLED]),
      port: Number(stored[CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_PORT]) || CONSTANTS.MCP_BRIDGE.DEFAULT_PORT,
      token: String(stored[CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_TOKEN] || ""),
      allowActions: Boolean(stored[CONSTANTS.STORAGE_KEYS.MCP_BRIDGE_ALLOW_ACTIONS]),
    };
    const rspec = CONSTANTS.DATA_RETENTION;
    const retentionDaysRaw = Number(stored.dataRetentionDays);
    const retention = {
      // ON by default — only an explicit stored false unchecks it.
      enabled: stored.dataRetentionEnabled !== false,
      days: Number.isFinite(retentionDaysRaw)
        ? Math.min(rspec.maxDays, Math.max(rspec.minDays, Math.round(retentionDaysRaw)))
        : rspec.defaultDays,
    };

    // Account summaries drive both the "N orders saved" line (summed across
    // every account + provider) and the per-account delete list.
    let accounts = [];
    try {
      accounts = await OrderDb.getAccountSummaries();
    } catch (error) {
      console.warn("Settings: order database unavailable for account summaries:", error);
    }
    const stats = accounts.reduce(
      (acc, a) => ({ orders: acc.orders + a.orderCount, invoices: acc.invoices + a.invoiceCount }),
      { orders: 0, invoices: 0 }
    );
    stats.hasCategories = Object.keys(stored[CONSTANTS.STORAGE_KEYS.CATEGORY_ASSIGNMENTS] || {}).length > 0;
    const currentAccountKey = (state.app && state.app.accountKey) || null;
    // Friendly names/ordinals for the per-account list — shared with the switcher.
    const accountMaps = await new Promise((resolve) => {
      chrome.storage.local.get(
        [CONSTANTS.STORAGE_KEYS.ACCOUNT_LABELS, CONSTANTS.STORAGE_KEYS.ACCOUNT_ORDINALS],
        (res) => {
          resolve({
            labels: (res && res[CONSTANTS.STORAGE_KEYS.ACCOUNT_LABELS]) || {},
            ordinals: (res && res[CONSTANTS.STORAGE_KEYS.ACCOUNT_ORDINALS]) || {},
          });
        }
      );
    });

    const providersHtml = await providersSectionHtml();

    container.innerHTML = [
      themeSectionHtml(theme),
      collectionSectionHtml(pageLimit, incrementalCollect, fastFetch),
      exportDefaultsSectionHtml({ exportFormat, csvPreset, includeThumbnails, legacyExcel }),
      providersHtml,
      mcpSectionHtml(mcp),
      advancedSectionHtml(timings, retention),
      dataSectionHtml(stats, accounts, currentAccountKey, accountMaps),
      aboutSectionHtml(),
    ].join("");

    wireThemeControl(container);
    wireCollectionControls(container);
    wireExportDefaultsControls(container);
    wireProvidersControls(container);
    wireMcpControls(container);
    wireAdvancedControls(container);
    wireDataControls(container, stats);
  }

  Sidepanel.settings = {
    renderSettings,
    SETTINGS_DEFAULTS,
    deleteAllSavedData,
    resetSettingsToDefaults,
  };
})();
