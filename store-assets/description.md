# Chrome Web Store description (copy–paste)

> Publish this together with v8.9.2 — it describes the updated UI and the MCP
> feature (including the opt-in AI collection actions). The short "summary"
> field and the detailed description are below.

## Summary (132-char field)

Export your Walmart order history to Excel, CSV, or PDF — and see where the money went on a built-in spending dashboard.

## Detailed description

See your entire Walmart spending on a private dashboard — and export every order to Excel in two clicks — for tax season, expense reports, budgeting, or just knowing where the money went.

Walmart Invoice Exporter collects every order from walmart.com/orders, saves it privately on your device, and turns it into clean, ready-to-use files. The built-in Spending Dashboard shows monthly totals, complete invoices you can expand right in the table, price changes on things you rebuy, and your most-bought items — all from your own data, all on-device.

★ SPENDING DASHBOARD
• Click any order to expand its full invoice inline — items, prices, the complete money breakdown, and payment methods
• Interactive monthly chart: click a bar to scope the whole page to that month, then export just that month
• Stat cards with vs-previous deltas, plus insights: biggest order, savings rate, average items per order, busiest day, most-bought item
• Price watch: see when items you rebuy get more expensive
• Search and sort every order, grouped by month with select-the-whole-month checkboxes
• The live side panel sits right beside the dashboard — collect, fetch, and export without leaving the page

★ EXPORT ANYTHING, ANY WAY
• Excel (.xlsx) — one combined workbook or one file per order, with optional product photos
• CSV — spreadsheet-friendly, with QuickBooks and Xero bank-import presets
• JSON — for scripts, automations, and AI tools
• PDF & printable receipts — clean documents with item lists and barcodes
• Or "Save details to library (no file)" — store invoices locally and export any time, instantly

★ FAST, FLEXIBLE COLLECTION
• "Load my orders" collects your full history; "Check for new orders" tops it up in seconds
• Optional fast mode reuses your own logged-in session instead of clicking through pages — with automatic fallback to classic paging
• Collect with Walmart's own filters: order type (online, in-store, in-progress, completed, returned) and a date range
• Multiple Walmart accounts stay cleanly separated (detected by a privacy-preserving hash — never your name)

★ PRIVATE BY DESIGN
• No accounts, no servers, no tracking, no telemetry
• Your orders never leave your device — everything is processed locally
• Optional housekeeping: saved data is wiped only after 180 days of not using the extension (adjust or turn off)
• One honest "Delete all saved data" button — plus per-account delete
• Open source on GitHub for full transparency
• Optional AI access (off by default): let Claude or any MCP tool on your own computer work with your orders via the walmart-invoice-mcp helper (on npm) — search, summaries, exports. Read-only by default; a second opt-in toggle can also let AI collect orders and invoices. Local-only, token-protected, and AI can never delete your data

★ PERFECT FOR
• Tax reporting and reconciliation
• Business expense tracking
• Family budgeting and spending analysis
• Feeding your purchase history into spreadsheets or AI tools

★ GETTING STARTED
1. Open walmart.com/orders and click the extension icon
2. Click "Load my orders" (or "Check for new orders") and let it collect — the Options disclosure holds the page limit, "only new orders", order type, and date range
3. Select orders and download — or click "View dashboard" to see where the money went

★ HOW TO USE

☆ Single order: open any Walmart order page, click the extension icon (the order appears automatically), check its box, click "Single file".

☆ Batch download: on walmart.com/orders, collect your history, select the orders you want, pick a format (Excel, CSV, JSON, printable receipt, or PDF), then "Single file" (one file with every selected order), "Multiple files" (one file per order), or "Save details to library (no file)" to store them without downloading.

☆ Dashboard: click "View dashboard" for the full page. Click a bar in the monthly chart to scope everything to that month (click again to zoom out); click any order row to expand its full invoice inline. If a row's invoice hasn't been fetched yet, select it and click "Fetch data" — then export exactly what's in view.

⚠️ For bulk downloads, turn OFF "Ask where to save each file before downloading" in chrome://settings/downloads — the in-app Help & FAQ walks you through it.

☆ Need to merge multiple Excel files afterwards? https://hppanpaliya.github.io/excel-merger

★ WHAT'S NEW IN 8.9.2
• Split payments show the amounts Walmart posted. Missing amounts stay blank, and the export labels posted charges when they differ from the invoice total.
• Previously saved invoices refresh on their next export to pick up the fix.

★ ALSO IN 8.9.1
• Dashboard totals stay readable on narrow windows, and Settings and the active dashboard tab stay in view
• Wide tables scroll within their cards; the export panel fits short desktop windows

★ ALSO IN 8.9
• More detail in Excel and CSV: price each, "was" price, savings, price per unit, Walmart's department, and whether an item was substituted, weight adjusted, returned or never charged
• Order status, late deliveries, the store that filled the order and the return window
• New dashboard views: spending by category (you can change any category) and missed items (unavailable, canceled, substituted)
• If a collection stops early, the panel says how many orders were kept and what to do

★ ALSO IN 8.8
• Far fewer false "Walmart may have changed their website" alerts: canceled orders, slow‑loading pages and Walmart's "Robot or human?" check are now handled for what they are
• If Walmart pauses a run to check that you are human, finished orders are kept and "Retry failed" picks up the rest
• Alerts name the affected order and the reason, and only ask for a report when something unexpected happened
• Works with Walmart's redesigned invoice page
• Payment splits show the amount per payment method, including gift cards and PayPal
• Refunds, promo codes and express fees are kept in Excel, CSV, receipt and PDF exports
• Charged‑invoice line extraction, duplicate handling and in‑store order retry
• Full-app dashboard: expandable inline invoices, interactive monthly chart, and a new insights card
• Fast collection with "only new orders" support and automatic classic fallback
• Walmart's own order filters (type + date range) as collection options
• Multi-account support with per-account data and delete
• Optional AI access (MCP): ask Claude about your spending — search orders, spending summaries, exports, and (with a second opt-in) AI-started collection and invoice fetching. Off by default, never leaves your device
• Complete visual redesign — light and dark — across panel, settings, and dashboard

Note: This extension works only on walmart.com (and, optionally, walmart.ca).

Disclaimer: This extension is NOT created by or affiliated with Walmart Inc. Walmart Invoice Exporter is an independent tool developed by a third party. Walmart™ and all related trademarks are property of Walmart Inc. All rights reserved.

Website (guides, FAQ, privacy policy): https://github.harsh.al/Walmart-Invoice-Exporter/
Open source: https://github.com/hppanpaliya/Walmart-Invoice-Exporter
