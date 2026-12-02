# Edge & Firefox Ports

## Build and distribution

The [9.0 GitHub release](https://github.com/hppanpaliya/Walmart-Invoice-Exporter/releases/tag/v9.0-main) includes the Chrome/Edge ZIP, the Firefox ZIP and the Firefox sources ZIP. Store submission and signing are separate steps.

From the repository root, install the locked dependencies and build the packages with the same commands as the release workflow:

```sh
pnpm install --frozen-lockfile
pnpm run zip
pnpm run zip:firefox
```

WXT writes the ZIPs to `dist/`. [wxt.config.ts](../wxt.config.ts) defines both manifests and derives the Firefox background scripts from the worker imports. [The release workflow](../.github/workflows/release.yml) tests the release commit before publishing the packages.

## Edge

Edge is Chromium: the package is **byte-identical to the Chrome build**
(same MV3 service worker, `chrome.sidePanel`, permissions). Submit the zip
via the [Microsoft Partner Center / Edge Add-ons dashboard](https://partner.microsoft.com/dashboard/microsoftedge).
For local testing: `edge://extensions` → enable Developer mode → "Load
unpacked" → select `dist/edge/`.

## Firefox

WXT generates `dist/firefox-mv3/manifest.json` from the same configuration as Chrome. The Firefox manifest declares a sidebar and an event page. Its background script list starts with `firefox-shim.js`, preloads the imports from `public/background-main.js`, and ends with `background-main.js`. The shim implements the sidebar bridge and supplies the event page's no-op `importScripts`.

### Loading in Firefox

- **Temporary (dev):** `about:debugging#/runtime/this-firefox` → "Load
  Temporary Add-on…" → select `dist/firefox-mv3/manifest.json`. Removed on
  browser restart.
- **Permanent:** submit the firefox zip to
  [addons.mozilla.org](https://addons.mozilla.org/developers/) (AMO) for
  signing — Firefox will not permanently install unsigned extensions.

### Known limitations in Firefox

- **Runtime verification.** On December 2, 2026, the released 9.0 package ran in installed Firefox 148.0.2 with a temporary profile. A synthetic saved invoice produced an expense workbook, a payment-method CSV with a $40 debit from a $60 mixed-payment order, and a ZIP containing its PDF receipt. The same packaged export workflow passed in Edge 140.0.3485.81. Signed-in Walmart collection in Firefox remains unverified.
- **Sidebar UX differs from Chrome's side panel.** Firefox's sidebar is a
  global browser sidebar (left/right, shared switcher with bookmarks etc.),
  not a per-window panel tied to the extension icon. Clicking the toolbar
  button opens it via the shim; users can also open it from the sidebar
  switcher. Width and theming behave differently than Chrome's side panel.
- **Host permissions are user-controllable in Firefox MV3.** Firefox treats
  MV3 `host_permissions` as optional-by-design; Firefox 127+ prompts at
  install, but users can revoke `https://www.walmart.com/*` later, which
  silently stops the content scripts. Chrome grants them unconditionally.
- **Event page vs service worker lifetimes differ.** Firefox event pages
  suspend on idle like Chrome service workers, but timing differs; the
  in-memory `CollectionState` is already storage-backed, so this should be
  equivalent, but long multi-page collections are the area to watch.
- **AMO submission prerequisite.** The GitHub 9.0 Firefox manifest omits `browser_specific_settings.gecko.data_collection_permissions`. Mozilla requires that declaration for new store listings. Before a submission, verify the applicable declarations for the on-device library and optional local AI bridge, then validate the actual upload ZIP. [Mozilla’s built-in consent guidance](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/)
