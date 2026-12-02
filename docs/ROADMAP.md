# Roadmap

Last reconciled December 2, 2026.

**Release status (December 2).** Rows 11–15 shipped in 8.9. The 9.0.1 GitHub release fixes the remaining date and delivery-status symptoms in #22. The Chrome Web Store serves 8.9.2; the separate 8.9.2 listing update is in Google’s review queue. The verified 9.0.1 Chrome package supersedes the local 9.0 upload candidate. [8.9 release](https://github.com/hppanpaliya/Walmart-Invoice-Exporter/releases/tag/v8.9-main) · [9.0.1 release](https://github.com/hppanpaliya/Walmart-Invoice-Exporter/releases/tag/v9.0.1-main)


## Features & Status

1. ✅ SHIPPED 6.6 — **Local order database (IndexedDB) + incremental sync** — A durable local store so orders survive across sessions, enabling "sync new orders only" instead of a full re-collect every time. Rationale: re-collecting the entire history is slow and fragile; incremental sync makes everything else on this list cheaper.

2. ✅ SHIPPED 6.7 — **Spend analytics dashboard (side panel)** — Monthly spend, tips paid, fees paid, total savings, most-repurchased items, substitution rate. All computed locally, no servers — privacy-first is a headline feature, not a constraint.

3. ✅ SHIPPED 6.8 — **Price history on repurchases** — Track the same `usItemId` purchased over time: "you paid $4.98, it was $3.98 in March". Rationale: high user value, and the data is already in the payload once a local database exists.

4. ❌ DECLINED by owner (2026-07-10; would require new alarms/downloads permissions) — **Scheduled auto-export** — Monthly Excel dropped into Downloads via `chrome.alarms`. Rationale: set-and-forget bookkeeping for regular users.

5. ⏳ OPEN (needs owner business decisions: pricing, payment provider account, store listing) — **Pro tier / monetization** — Free = quick export; Pro = deep export, dashboard, accounting formats, auto-sync. Likely via ExtensionPay or similar. Rationale: sustainable maintenance funding without ads or data collection.

6. ✅ PACKAGED since 6.12 — **Edge and Firefox ports** — The Chrome ZIP also runs in Edge; Firefox has its own ZIP. The released 9.0 packages passed saved-invoice export checks in installed Edge and Firefox. Separate store distribution and a live Firefox account check are tracked in [PORTS.md](PORTS.md).

7. ✅ SHIPPED 6.9 (Order Type column in every export) — **In-store purchases support** — The payload already exposes `isInStore` / GLASS types / `storePurchase=true` URLs. Goal: "export ALL Walmart spending incl. in-store". Rationale: completes the spending picture for many households.

8. ✅ SHIPPED 6.5 (tests/ + ci.yml, 57 tests) — **CI regression suite** — Sanitized `__NEXT_DATA__` fixture files + extractor unit tests running on every commit (GitHub Actions already exists: `release.yml`). Rationale: prevent the next silent-breakage incident like the one v6.3 fixed.

9. ✅ SHIPPED 6.11 (built-in dependency-free PDF writer) — **True PDF invoice generation per order** — Deferred from v6.4, which ships a printable HTML receipt instead. Rationale: PDF generation adds real complexity; the HTML receipt covers most needs today.

10. ✅ SHIPPED 6.10 — **QuickBooks/Xero-specific export presets** — v6.4 ships a generic accounting-friendly CSV first. Rationale: validate demand with the generic format before committing to per-tool presets.

11. ✅ SHIPPED 8.9 — **Spending by category** (issue #28) — A Categories view on the dashboard. A product's category comes from Walmart's own department when the saved invoice carries its category path, from the product name otherwise, and from the user's own choice above both.

12. ✅ SHIPPED 8.9 — **Missed items view** — Unavailable, canceled, substituted and weight-adjusted items, plus late deliveries. US invoices carry these details from extraction version 6 and Canadian invoices from version 2; the view says how many orders that covers.

13. ✅ SHIPPED 8.9 — **Per-item and per-order detail in exports** — Price each, was price, savings, comparison price, department, returnable, a fulfillment note; order status, late delivery, store, return window, items not fulfilled. Appended columns, plus a "Not Fulfilled" sheet in Excel.

14. ✅ SHIPPED 8.9 — **Collection-stopped-early notice** — The panel says when Walmart's human check or a page that did not load ended a collection before the end of the history.

15. ✅ SHIPPED 8.9 — **The same optional details for Walmart Canada** — The Canada adapter reads the same fields (extraction version 2 for Canada). Covered by Canada-specific tests. A live signed-in Canadian account check is still outstanding.

16. **Verified for the current invoice sample; ongoing catalog maintenance.** All 10 distinct department IDs in the December 2 local invoice check resolved in the shipped table. Keep the department field blank for unknown IDs and use the existing product-name fallback in the budgeting view. Add a mapping when a newly observed receipt ID can be matched to a Walmart department.

## Engineering Principles

These apply to all current and future work:

- **Never trust DOM selectors alone.** Extraction order is payload (`__NEXT_DATA__`) → network snapshots → DOM, in that order. Every extraction change must keep all fallback paths working.
- **Respect Walmart’s human check.** The existing opt-in fast collector uses the signed-in order-history flow. Stop on a challenge and let the user complete it.
- **Everything stays on-device.** No telemetry, no servers.
- **Validate identity, charged lines, and total.** A missing optional field stays blank. Explain incomplete invoices and keep them available for retry.

## 9.0 implementation plan and status

1. **Privacy fixes implemented.** Category assignments and per-line business markings follow deletion and inactivity expiry. The attachment-only comment on #38 was removed. A private removal request has been submitted to GitHub Support. The direct attachment still responded to an unauthenticated check on December 2.
2. **Implemented.** Require evidence before treating an empty order as canceled, count signed refunds once, and preserve fractional quantities in Excel.
3. **Implemented.** Add per-purchase business markings, a date-filtered expense workbook, and separate columns for budget overrides and verified product identifiers.
4. **Implemented.** Add a payment-method CSV with observed amounts and a review queue for unknown allocations. Bundle individual PDF receipts for a selected period into one ZIP.
5. **Listing update submitted for Google review.** After 8.9.2 became public, the revised description and synthetic workbook screenshot were saved to the listing. The workbook is the first screenshot in both the localized and global galleries. Automatic publication after approval is enabled.
6. **Released and verified.** The 9.0 GitHub release and CI both passed on commit `1f3d3f4`. The published packages matched the tested builds. 379 Node tests, 327 Vitest tests and 44 packaged browser tests passed. Reopened XLSX, CSV and ZIP exports, verified PDF members, and built Chrome and Firefox packages with the same permissions as 8.9.2.
