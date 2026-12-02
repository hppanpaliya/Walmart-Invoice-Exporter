/**
 * providers/walmart-ca.js — Walmart.ca (WALMART_CA) provider adapter.
 *
 * A CONFIG VARIANT of the Walmart.com adapter (providers/walmart-us.js).
 * Walmart.ca runs the SAME Orchestra/Glass platform as .com: same __NEXT_DATA__
 * shape, same GraphQL PurchaseHistoryV3 payload, same print-view DOM selectors.
 * Once the user is logged in (via the identity.walmart.com OAuth flow) the
 * session cookie carries and same-origin in-page requests just work — NO token
 * capture needed (live-verified 2026-07-18, see docs/recon-findings.md).
 *
 * Deltas vs Walmart.com (the ONLY site-specific differences):
 *  - host                www.walmart.ca (vs www.walmart.com)
 *  - orders list URL     https://www.walmart.ca/orders
 *  - API path segment    /orchestra/graphql/PurchaseHistoryV3/<hash>
 *                        (vs .com's /orchestra/cph/graphql/…) — the page's own
 *                        client issues this; we capture it passively (below).
 *  - tenant              CA_GLASS  (carried by the page's own request)
 *  - pagination          cursor-based (variables.input.cursor) — driven by the
 *                        page's own "next" button, same as .com's UI.
 *  - product link base   https://www.walmart.ca/ip/<usItemId>
 *  - locale/currency     en-CA / CAD
 *
 * Loadable in all three extension contexts and safe at load time everywhere:
 *  - service worker (background.js importScripts) — for id/flag/isOrdersListUrl,
 *  - content script (manifest content_scripts) — for the extraction engine,
 *  - side panel (script tag) — if ever needed for config lookups.
 * Nothing below touches the DOM at load; the content engine only runs when a
 * content-script method (initContent / collectOrderNumbers / scrapeOrder /
 * clickNextPage) is invoked, which only ever happens inside a page.
 *
 * Extraction technique (identical to .com, and why it "looks like a real user"):
 * the in-page bridge PASSIVELY observes the page's own fetch/XHR responses and
 * reads __NEXT_DATA__ — it does not synthesize its own API calls. So every
 * PurchaseHistoryV3 request is a genuine, correctly-headered request the
 * Walmart.ca client made itself; pagination advances by clicking the real
 * "next" button (which the client translates into the cursor request), pacing
 * naturally to the UI and covering every order type the .com adapter covers.
 */
const WalmartCaProvider = (() => {
  "use strict";

  const SELECTORS = {
    PRINT_ITEMS: '.dn.print-items-list',
    PRINT_ITEM_NAME: '.flex.justify-between > .w_U9_0.w_sD6D.w_QcqU, .flex.justify-between > div:first-child',
    PRINT_BILL_TYPE: '.print-bill-type .w_U9_0.w_sD6D.w_QcqU, .print-bill-type > div',
    PRINT_BILL_QTY: '.print-bill-qty .w_U9_0.w_sD6D.w_QcqU, .print-bill-qty > div',
    PRINT_BILL_PRICE: '.print-bill-price .w_U9_0.w_sD6D.w_QcqU, .print-bill-price > div',
    VISIBLE_ITEMS: '[data-testid="itemtile-stack"] [data-testid="productName"] span',
    ITEM_STACK: '[data-testid="itemtile-stack"]',
    PRODUCT_LINK: 'a[link-identifier="itemClick"]',

    PRINT_BILL_GROUP: '.print-bill-group',
    PRINT_ITEM_ROW: '.dn.print-items-list > .flex.justify-between',
    PAYMENT_METHODS: '[aria-labelledby^="card-description-"]',
    ADDRESS: '.print-bill-payment-section .w_U9_0.w_sD6D.w_QcqU span, .print-bill-payment-section .w_yTSq.w_0aYG.w_MwbK, .print-bill-payment-section .flex.flex-column.mid-gray [data-sensitivity="medium"], .print-bill-payment-section .flex.flex-column.mid-gray span',
    ORDER_NUMBER_BAR: '.f-subheadline-m.dark-gray-m.print-bill-bar-id',
    ORDER_INFO_CARD: "[data-testid='orderInfoCard'] .dark-gray",
    ORDER_NUMBER_HEADING: '.print-bill-heading .dark-gray',
    PRINT_BILL_ID: '.print-bill-bar-id',
    ORDER_DATE: '.print-bill-date',
    ORDER_SUBTOTAL: '.flex.justify-between.pb3.bill-order-payment-subtotal, span[aria-label^="Subtotal after savings"]',
    ORDER_TOTAL: '.bill-order-total-payment',
    DELIVERY_CHARGES: '.print-fees-item',
    TAX_ELEMENTS: '.print-fees-item',
    TIP: '.flex.justify-between.pb2.pt3',
    FEE_LABEL: '.ld_FS',
    ORDER_CARDS: '[data-testid^="order-"], div.ld_V.mv4',
    NEXT_BUTTON: 'button[data-automation-id="next-pages-button"]:not([disabled])',
    MAIN_HEADING: 'h1, .ld_FM.ld_FQ.ld_FO',
  };

  /** The orders LIST page (an order-detail URL like /orders/123 is NOT it). */
  function isOrdersListUrl(url) {
    return /^https:\/\/www\.walmart\.ca\/orders\/?($|\?)/.test(String(url || ""));
  }

  // ==========================================================================
  // Content-context extraction engine — runs ONLY inside a Walmart.com page.
  // Moved verbatim from content.js (CONSTANTS.SELECTORS → local SELECTORS).
  // ==========================================================================

// Function to wait for an element to appear
// Timeout reduced to 10s with 200ms polling for faster response
async function waitForElement(
  selector,
  timeout = CONSTANTS.TIMING.COLLECTION_TIMEOUT,
  pollInterval = CONSTANTS.TIMING.ELEMENT_POLL_INTERVAL
) {
  const startTime = Date.now();

  while (Date.now() - startTime < timeout) {
    const element = document.querySelector(selector);
    if (element) {
      return element;
    }
    await new Promise((resolve) => setTimeout(resolve, pollInterval));
  }

  throw new Error(`Element ${selector} not found after ${timeout}ms`);
}

async function waitForAnyElement(
  selectors,
  timeout = CONSTANTS.TIMING.COLLECTION_TIMEOUT,
  pollInterval = CONSTANTS.TIMING.ELEMENT_POLL_INTERVAL
) {
  const startTime = Date.now();

  while (Date.now() - startTime < timeout) {
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (element) {
        return element;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, pollInterval));
  }

  throw new Error(`None of the selectors matched after ${timeout}ms: ${selectors.join(", ")}`);
}

const PurchaseHistoryDataSource = (() => {
  const MESSAGE_SOURCE = "WIE_PURCHASE_HISTORY_BRIDGE";
  const MESSAGE_TYPE = "PURCHASE_HISTORY_SNAPSHOT";
  const NEXT_DATA_SELECTOR = 'script#__NEXT_DATA__';
  const SNAPSHOT_MAX_AGE_MS = 30000;

  let latestSnapshot = null;
  let consumedSnapshotTimestamp = 0;
  let messageListenerAttached = false;

  const normalizeOrderNumber = (value) => String(value || "").replace(/[^\d]/g, "");

  function extractPurchaseHistoryNode(payload) {
    if (!payload || typeof payload !== "object") {
      return null;
    }

    return (
      payload.purchaseHistory ||
      payload.data?.purchaseHistory ||
      payload.props?.pageProps?.phRedesignInitialData?.data?.purchaseHistory ||
      payload.pageProps?.phRedesignInitialData?.data?.purchaseHistory ||
      payload.props?.pageProps?.initialData?.data?.purchaseHistory ||
      payload.pageProps?.initialData?.data?.purchaseHistory ||
      null
    );
  }

  /**
   * Build a lightweight order summary from a purchase-history order node.
   * Every field falls back to an empty string when missing so downstream
   * consumers can render partial data without extra guards.
   * @param {Object} order - Raw order node from the purchase-history payload
   * @param {string} normalizedOrderNumber - Digits-only order number
   * @returns {Object} Summary object for Quick Export
   */
  function buildOrderSummary(order, normalizedOrderNumber) {
    const groups = Array.isArray(order?.groups) ? order.groups : [];
    const statusTexts = [];
    const fulfillmentTypes = [];
    const items = [];

    groups.forEach((group) => {
      const statusParts = Array.isArray(group?.status?.message?.parts)
        ? group.status.message.parts
        : [];
      const statusText = cleanText(statusParts.map((part) => part?.text || "").join(" "));
      if (statusText && !statusTexts.includes(statusText)) {
        statusTexts.push(statusText);
      }

      const fulfillmentType = cleanText(group?.fulfillmentType || "");
      if (fulfillmentType && !fulfillmentTypes.includes(fulfillmentType)) {
        fulfillmentTypes.push(fulfillmentType);
      }

      const groupItems = Array.isArray(group?.items) ? group.items : [];
      groupItems.forEach((item) => {
        items.push({
          name: cleanText(item?.name || ""),
          quantity: item?.quantity ?? "",
          statusCode: item?.statusCode || "",
          thumbnailUrl: item?.imageInfo?.thumbnailUrl || "",
        });
      });
    });

    return {
      source: "payload",
      orderNumber: normalizedOrderNumber,
      // Years-old orders omit orderDate from the payload; their title
      // ("Jun 15, 2022 order") still carries the full date Walmart shows.
      orderDate: order?.orderDate || parseWalmartTitleDate(order?.title || order?.shortTitle || "") || "",
      // Full ISO timestamp per delivery group (live-verified 2026-07) —
      // the "Delivered on …" date Walmart shows. Kept as a fallback date
      // source for orders whose orderDate/title yield nothing.
      deliveredDate: groups.map((group) => group?.deliveredDate || group?.deliveryDate || "").find(Boolean) || "",
      orderType: cleanText(order?.type || ""),
      isInStore: Boolean(order?.isInStore),
      itemCount: order?.itemCount ?? "",
      orderTotal: order?.priceDetails?.orderTotal?.displayValue || "",
      subTotal: order?.priceDetails?.subTotal?.displayValue || "",
      driverTip: order?.priceDetails?.driverTip?.displayValue || "",
      status: statusTexts.join("; "),
      fulfillmentTypes: fulfillmentTypes.join(", "),
      items,
    };
  }

  function buildSnapshot(purchaseHistory, source = "unknown") {
    const orders = Array.isArray(purchaseHistory?.orders) ? purchaseHistory.orders : [];
    if (orders.length === 0) {
      return null;
    }

    const orderNumbers = [];
    const additionalFields = {};
    const orderSummaries = {};
    const seen = new Set();

    orders.forEach((order) => {
      const rawOrderNumber =
        order?.id ||
        order?.orderId ||
        order?.displayId ||
        order?.groups?.[0]?.orderId ||
        "";

      const normalizedOrderNumber = normalizeOrderNumber(rawOrderNumber);
      if (!normalizedOrderNumber || seen.has(normalizedOrderNumber)) {
        return;
      }

      seen.add(normalizedOrderNumber);
      orderNumbers.push(normalizedOrderNumber);

      const title = cleanText(
        order?.title ||
        order?.shortTitle ||
        order?.displayId ||
        order?.groups?.[0]?.status?.message?.parts?.[0]?.text ||
        ""
      );
      additionalFields[normalizedOrderNumber] = title;
      orderSummaries[normalizedOrderNumber] = buildOrderSummary(order, normalizedOrderNumber);
    });

    if (orderNumbers.length === 0) {
      return null;
    }

    const nextPageCursor = purchaseHistory?.pageInfo?.nextPageCursor || null;
    const signature = `${orderNumbers.slice(0, 3).join("|")}|${nextPageCursor || ""}`;

    return {
      orderNumbers,
      additionalFields,
      orderSummaries,
      hasNextPage: Boolean(nextPageCursor),
      nextPageCursor,
      source,
      signature,
      timestamp: Date.now(),
    };
  }

  function parseSnapshotFromNextData() {
    try {
      const script = document.querySelector(NEXT_DATA_SELECTOR);
      const text = script?.textContent;
      if (!text) {
        return null;
      }

      const parsed = JSON.parse(text);
      const purchaseHistory = extractPurchaseHistoryNode(parsed);
      return buildSnapshot(purchaseHistory, "next-data");
    } catch (error) {
      console.warn("Failed to parse __NEXT_DATA__ purchase history payload", error);
      return null;
    }
  }

  function updateLatestSnapshot(snapshot) {
    if (!snapshot) {
      return;
    }

    if (
      latestSnapshot &&
      latestSnapshot.signature === snapshot.signature &&
      snapshot.timestamp <= latestSnapshot.timestamp
    ) {
      return;
    }

    latestSnapshot = snapshot;
  }

  function getLatestSnapshotTimestamp() {
    return latestSnapshot?.timestamp || 0;
  }

  function getFreshUnconsumedNetworkSnapshot() {
    if (!latestSnapshot || latestSnapshot.source !== "network") {
      return null;
    }

    if (Date.now() - latestSnapshot.timestamp > SNAPSHOT_MAX_AGE_MS) {
      return null;
    }

    if (latestSnapshot.timestamp <= consumedSnapshotTimestamp) {
      return null;
    }

    consumedSnapshotTimestamp = latestSnapshot.timestamp;
    return latestSnapshot;
  }

  function handleBridgeMessage(event) {
    if (event.source !== window) {
      return;
    }

    const message = event.data;
    if (
      !message ||
      message.source !== MESSAGE_SOURCE ||
      message.type !== MESSAGE_TYPE ||
      !message.payload
    ) {
      return;
    }

    const purchaseHistory = extractPurchaseHistoryNode(message.payload) || message.payload;
    const snapshot = buildSnapshot(purchaseHistory, "network");
    updateLatestSnapshot(snapshot);
  }

  function attachBridgeMessageListener() {
    if (messageListenerAttached) {
      return;
    }
    window.addEventListener("message", handleBridgeMessage);
    messageListenerAttached = true;
  }

  // The old inline <script> bridge injector lived here. It is GONE on
  // purpose: walmart-mainworld.js (a "world": "MAIN" content script) now
  // installs the fetch/XHR capture bridge before any page script runs —
  // and Walmart's CSP blocks inline scripts anyway, so the injector could
  // never execute and only spammed CSP violations in the console.

  function initialize() {
    attachBridgeMessageListener();

    // Prime the snapshot cache from initial HTML payload when available.
    updateLatestSnapshot(parseSnapshotFromNextData());
  }

  function getBestSnapshot({ currentPage = 1 } = {}) {
    if (currentPage <= 1) {
      const nextDataSnapshot = parseSnapshotFromNextData();
      if (nextDataSnapshot) {
        updateLatestSnapshot(nextDataSnapshot);
        return nextDataSnapshot;
      }

      const networkSnapshot = getFreshUnconsumedNetworkSnapshot();
      if (networkSnapshot) {
        return networkSnapshot;
      }

      return null;
    }

    const networkSnapshot = getFreshUnconsumedNetworkSnapshot();
    if (networkSnapshot) {
      return networkSnapshot;
    }

    return null;
  }

  return {
    initialize,
    getBestSnapshot,
    getLatestSnapshotTimestamp,
  };
})();
/**
 * Scrapes order data from an individual order detail page.
 * Extracts product details, pricing, and order metadata from the print view.
 * @returns {Object} Order data including items, totals, and order info
 */
function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function normalizeLookupText(value) {
  return cleanText(value)
    .toLowerCase()
    .replace(/[’]/g, "'");
}

function normalizeOrderNumberValue(value) {
  return String(value || "").replace(/[^\d]/g, "");
}

function buildProductLinkLookup() {
  const lookup = new Map();
  const itemStacks = document.querySelectorAll(SELECTORS.ITEM_STACK);

  itemStacks.forEach((stack) => {
    const productName = cleanText(
      stack.querySelector('[data-testid="productName"] span')?.textContent ||
      stack.querySelector('[data-testid="productName"]')?.textContent
    );
    const productLink = stack.querySelector(SELECTORS.PRODUCT_LINK)?.href;

    if (!productName || !productLink) {
      return;
    }

    const normalizedName = normalizeLookupText(productName);
    if (!lookup.has(normalizedName)) {
      lookup.set(normalizedName, productLink);
    }
  });

  return lookup;
}

function resolveProductLink(productName, productLinkLookup) {
  const fallback = "N/A";
  if (!productName || !productLinkLookup || productLinkLookup.size === 0) {
    return fallback;
  }

  const normalizedName = normalizeLookupText(productName);
  if (productLinkLookup.has(normalizedName)) {
    return productLinkLookup.get(normalizedName);
  }

  for (const [name, href] of productLinkLookup.entries()) {
    if (name.includes(normalizedName) || normalizedName.includes(name)) {
      return href;
    }
  }

  return fallback;
}

function extractPrintItem(item) {
  const row = item.querySelector('.flex.justify-between');
  const primaryColumn = row?.querySelector(':scope > :first-child');

  const productName = cleanText(
    primaryColumn?.textContent ||
    item.querySelector(SELECTORS.PRINT_ITEM_NAME)?.textContent
  );

  const deliveryStatus = cleanText(
    item.querySelector('.print-bill-type')?.textContent ||
    item.querySelector(SELECTORS.PRINT_BILL_TYPE)?.textContent
  ) || CONSTANTS.TEXT.DELIVERY_LABEL;

  // Walmart renders "Qty 2" — extract the number so quantities compare
  // equal to the payload's numeric quantity in the item merge.
  const quantityText = cleanText(
    item.querySelector('.print-bill-qty')?.textContent ||
    item.querySelector('.print-bill-qty-mobile-view')?.textContent ||
    item.querySelector(SELECTORS.PRINT_BILL_QTY)?.textContent
  );
  const quantityMatch = quantityText.match(/(\d+(?:\.\d+)?)/);
  const quantity = quantityMatch ? quantityMatch[1] : quantityText;

  // Walmart renders "Discount price $6.30$7.72" (label + charged price +
  // struck-through original). The FIRST currency token is the charged price.
  const priceText = cleanText(
    item.querySelector('.print-bill-price')?.textContent ||
    item.querySelector(SELECTORS.PRINT_BILL_PRICE)?.textContent
  );
  const price = extractCurrencyValues(priceText)[0] || '';

  return {
    productName,
    deliveryStatus,
    quantity,
    price,
  };
}

function extractCurrencyValues(value) {
  if (!value) return [];
  const matches = String(value).match(/-?\$[\d,]+(?:\.\d{2})?/g);
  return matches ? matches.map((match) => cleanText(match)) : [];
}

function getLastCurrencyValue(value) {
  const amounts = extractCurrencyValues(value);
  return amounts[amounts.length - 1] || "";
}

function findElementByAriaLabel(fragment, root = document) {
  const searchRoot = root || document;
  const target = normalizeLookupText(fragment);
  return (
    Array.from(searchRoot.querySelectorAll('[aria-label]')).find((el) => {
      const ariaLabel = normalizeLookupText(el.getAttribute('aria-label'));
      return ariaLabel.includes(target);
    }) || null
  );
}

function parseOrderNextDataPayload() {
  try {
    const script = document.querySelector('script#__NEXT_DATA__');
    const payloadText = script?.textContent;
    if (!payloadText) {
      return null;
    }
    return JSON.parse(payloadText);
  } catch (error) {
    console.warn("Unable to parse __NEXT_DATA__ payload for order detail", error);
    return null;
  }
}

function getOrderNodeFromNextDataPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  return (
    payload?.props?.pageProps?.initialData?.data?.order ||
    payload?.pageProps?.initialData?.data?.order ||
    payload?.props?.pageProps?.order ||
    payload?.pageProps?.order ||
    payload?.order ||
    null
  );
}

function extractTextFromNextData(value) {
  if (!value) {
    return '';
  }

  if (typeof value === 'string') {
    return cleanText(value);
  }

  if (Array.isArray(value)) {
    return cleanText(value.map((entry) => extractTextFromNextData(entry)).filter(Boolean).join(' '));
  }

  if (Array.isArray(value.parts)) {
    return cleanText(
      value.parts
        .map((part) => cleanText(part?.text || ''))
        .filter(Boolean)
        .join(' ')
    );
  }

  if (value.message) {
    return extractTextFromNextData(value.message);
  }

  if (value.title) {
    return extractTextFromNextData(value.title);
  }

  if (value.text) {
    return cleanText(value.text);
  }

  return '';
}

function formatOrderDateFromIsoString(value) {
  if (!value) {
    return '';
  }

  // Date-only strings ("2026-07-09") parse as UTC midnight, which renders as
  // the previous day in negative-offset timezones — treat them as local.
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  const parsedDate = dateOnlyMatch
    ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
    : new Date(value);
  if (Number.isNaN(parsedDate.getTime())) {
    return cleanText(value);
  }

  return parsedDate.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });
}

function toAbsoluteWalmartUrl(value) {
  const rawValue = cleanText(value);
  if (!rawValue) {
    return '';
  }

  try {
    return new URL(rawValue, window.location.origin).href;
  } catch (error) {
    return rawValue;
  }
}

function extractNextDataAddressDetails(orderNode) {
  const groups = Array.isArray(orderNode?.groups_2101) ? orderNode.groups_2101 : [];

  const groupWithAddress = groups.find((group) => group?.deliveryAddress?.address) || null;
  const deliveryAddress = groupWithAddress?.deliveryAddress || orderNode?.deliveryAddress || null;

  const addressNode = deliveryAddress?.address || {};
  const recipient = cleanText(
    deliveryAddress?.fullName ||
      [deliveryAddress?.firstName, deliveryAddress?.lastName].filter(Boolean).join(' ') ||
      [orderNode?.customer?.firstName, orderNode?.customer?.lastName].filter(Boolean).join(' ')
  );

  const line = cleanText(
    addressNode?.addressString ||
      [
        addressNode?.addressLineOne,
        addressNode?.addressLineTwo,
        [addressNode?.city, addressNode?.state, addressNode?.postalCode].filter(Boolean).join(' '),
      ]
        .filter(Boolean)
        .join(', ')
  );

  const address = cleanText([recipient, line].filter(Boolean).join(', ')) || line;
  return {
    recipient,
    line,
    address,
  };
}

function extractNextDataPaymentMethods(orderNode) {
  const paymentMethods = Array.isArray(orderNode?.paymentMethods) ? orderNode.paymentMethods : [];

  return paymentMethods
    .map((paymentMethod, index) => {
      const brand = cleanText(paymentMethod?.cardType || paymentMethod?.paymentType || '');
      const ending = cleanText(paymentMethod?.description || paymentMethod?.title || '');
      const displayValues = Array.isArray(paymentMethod?.displayValues)
        ? paymentMethod.displayValues
        : [];
      // Keep only amount-shaped entries ("$25.00", "-12.50") — Walmart mixes
      // descriptive strings into this array on some orders.
      const amountValues = displayValues
        .map((value) => cleanText(typeof value === 'string' ? value : value?.displayValue || ''))
        .filter((value) => /-?\$\s*\d|\d+\.\d{2}/.test(value));
      const amount = amountValues.length > 0
        ? amountValues.join(' + ')
        : cleanText(
            displayValues[0]?.displayValue ||
              (typeof displayValues[0] === 'string' ? displayValues[0] : '')
          );
      const message = extractTextFromNextData(paymentMethod?.message);

      return {
        cardId: cleanText(paymentMethod?.paymentPreferenceId || `nextdata-card-${index}`),
        brand,
        ending,
        amount,
        message,
      };
    })
    .filter((entry) => entry.brand || entry.ending || entry.amount || entry.message);
}

function extractNextDataFeeBreakdown(orderNode) {
  const fees = Array.isArray(orderNode?.priceDetails?.fees) ? orderNode.priceDetails.fees : [];

  return fees
    .map((fee) => {
      const label = cleanText(fee?.label || fee?.info?.title || '');
      const amount = cleanText(fee?.displayValue || '');
      const originalAmount = cleanText(fee?.strikeThroughValue || fee?.strikeValue || '');

      return {
        label,
        amount,
        originalAmount,
        rawText: cleanText([label, originalAmount, amount].filter(Boolean).join(' ')),
      };
    })
    .filter((entry) => entry.label || entry.amount || entry.originalAmount);
}

/**
 * Extract per-shipment metadata (marketplace sellers, fulfillment types,
 * delivered dates, tracking numbers) from the order payload's groups.
 * Payload-only data — the print-view DOM has no reliable equivalent, so
 * these fields stay blank when the payload is unavailable.
 * @param {Object} orderNode - Order node from __NEXT_DATA__
 * @returns {{sellers: string, fulfillmentTypes: string, deliveredDate: string, trackingNumbers: string}}
 */
function extractNextDataShipmentDetails(orderNode) {
  const groups = Array.isArray(orderNode?.groups_2101) && orderNode.groups_2101.length > 0
    ? orderNode.groups_2101
    : Array.isArray(orderNode?.groups)
      ? orderNode.groups
      : [];

  const sellers = [];
  const fulfillmentTypes = [];
  const deliveredDates = [];
  const trackingNumbers = [];

  const pushUnique = (list, value) => {
    const clean = cleanText(value);
    if (clean && !list.includes(clean)) {
      list.push(clean);
    }
  };

  groups.forEach((group) => {
    pushUnique(
      sellers,
      group?.seller?.sellerDisplayName || group?.seller?.displayName || group?.seller?.name || ''
    );
    pushUnique(fulfillmentTypes, group?.fulfillmentType || '');

    const deliveredRaw = group?.deliveredDate || group?.deliveryDate || '';
    // Dates arrive as ISO strings or epoch milliseconds depending on the field.
    const deliveredValue = /^\d{12,}$/.test(String(deliveredRaw)) ? Number(deliveredRaw) : deliveredRaw;
    pushUnique(deliveredDates, formatOrderDateFromIsoString(deliveredValue));

    const packages = [
      group?.shipment,
      ...(Array.isArray(group?.shipment?.multiPackageDetails) ? group.shipment.multiPackageDetails : []),
      ...(Array.isArray(group?.multiPackageDetails) ? group.multiPackageDetails : []),
    ];
    packages.forEach((pkg) => {
      pushUnique(trackingNumbers, pkg?.trackingNumber || pkg?.trackingNo || pkg?.trackingId || '');
    });
  });

  return {
    sellers: sellers.join('; '),
    fulfillmentTypes: fulfillmentTypes.join(', '),
    deliveredDate: deliveredDates.join('; '),
    trackingNumbers: trackingNumbers.join('; '),
  };
}

/**
 * Format the per-card charge split, e.g. "VISA ending in 1234: $10.00; Gift Card: $5.00".
 * Works for both payload- and DOM-sourced payment method details.
 * @param {Array} paymentMethodDetails - Entries with brand/ending/amount
 * @returns {string}
 */
function buildPaymentSplit(paymentMethodDetails) {
  const details = Array.isArray(paymentMethodDetails) ? paymentMethodDetails : [];
  return details
    .map((method) => {
      if (!method?.amount) {
        return '';
      }
      const label = [method.brand, method.ending].filter(Boolean).join(' ');
      return label ? `${label}: ${method.amount}` : method.amount;
    })
    .filter(Boolean)
    .join('; ');
}

function collectItemsFromNextDataGroups(groups, pushItem, pushUnfulfilled) {
  if (!Array.isArray(groups)) {
    return false;
  }

  // Reported to the caller so the DOM merge knows the payload is charged
  // truth (see mergeOrderItems): true when any group was read through its
  // categories tree rather than a flat legacy list.
  let usedCategories = false;

  groups.forEach((group) => {
    const groupStatus = extractTextFromNextData(group?.status?.message) || extractTextFromNextData(group?.status);

    // Charged-truth traversal. The flat group.items list is the ORDERED view:
    // it still contains UNAVAILABLE items (listed but never charged), so
    // summing it overstates what the card was charged. The categories tree is
    // what Walmart's own printed invoice renders, and its non-UNAVAILABLE
    // linePrice values sum exactly to priceDetails.subTotal (verified against
    // real invoices to the penny). Note group.subGroups[].categories is a
    // DUPLICATE copy of group.categories on multi-fulfillment orders —
    // traverse exactly one of the two, never both.
    const categories = Array.isArray(group?.categories) && group.categories.length > 0
      ? group.categories
      : (Array.isArray(group?.subGroups) ? group.subGroups : []).flatMap((subGroup) =>
          Array.isArray(subGroup?.categories) ? subGroup.categories : []
        );

    // History summaries may list category types without item arrays. Those
    // are metadata only; the rendered invoice must still supply its lines.
    if (categories.some(category => Array.isArray(category?.items))) {
      usedCategories = true;
      categories.forEach((category) => {
        const categoryType = String(category?.type || '').toUpperCase();
        // UNAVAILABLE / CANCELED lines were never charged; RETURNED lines
        // were charged (the refund is its own transaction), so they stay.
        if (categoryType === 'UNAVAILABLE' || categoryType.indexOf('CANCEL') === 0) {
          if (typeof pushUnfulfilled === 'function') {
            (Array.isArray(category?.items) ? category.items : []).forEach((item) => pushUnfulfilled(item, categoryType));
          }
          return;
        }
        const items = Array.isArray(category?.items) ? category.items : [];
        // Each category line is one charged line — real orders legitimately
        // contain identical duplicate lines (same product, same price, two
        // lines), and item ids are NOT unique across an order, so no
        // dedup key can be trusted here. The either/or traversal above is
        // single-pass, so nothing can be visited twice.
        items.forEach((item) => pushItem(item, groupStatus, { noDedup: true, categoryType }));
      });
      return;
    }

    if (Array.isArray(group?.items) && group.items.length > 0) {
      group.items.forEach((item) => pushItem(item, groupStatus));
    }
  });

  return usedCategories;
}

/** How a charged line was fulfilled, when Walmart files it under a special category. */
const ITEM_FULFILLMENT_LABELS = { SUBSTITUTED: 'Substituted', WEIGHT_ADJUSTED: 'Weight adjusted', RETURNED: 'Returned' };

/**
 * Optional per-line details from Walmart's payload: the price of one item,
 * the comparison price (per oz, per lb), the "was" price, savings, the
 * category path, whether it can still be returned, and how it was fulfilled.
 * Best effort by design: a field Walmart does not send is left off the line,
 * and nothing here can fail the line itself.
 * @param {Object} item - one payload line
 * @param {string} [categoryType] - the charged category the line sits in
 * @returns {Object} extra fields for the exported line (possibly empty)
 */
function extractItemExtras(item, categoryType) {
  const extras = {};
  try {
    const priceInfo = item?.priceInfo || {};
    const each = cleanText(priceInfo?.itemPrice?.displayValue || '').replace(/\s*(ea|each)\.?$/i, '');
    if (each) extras.unitPrice = each;
    const comparisonPrice = cleanText(priceInfo?.unitPrice?.displayValue || '');
    if (comparisonPrice) extras.comparisonPrice = comparisonPrice;
    const wasPrice = cleanText(priceInfo?.strikethroughPrice?.displayValue || '');
    if (wasPrice) extras.wasPrice = wasPrice;
    const discounts = (Array.isArray(item?.discounts) ? item.discounts : [])
      .map((discount) => cleanText(discount?.label || ''))
      .filter(Boolean);
    if (discounts.length > 0) extras.discount = discounts.join('; ');
    const priceNotes = (Array.isArray(priceInfo?.additionalLines) ? priceInfo.additionalLines : [])
      .map((line) => [cleanText(line?.name || ''), cleanText(line?.value || '')].filter(Boolean).join(': '))
      .filter(Boolean);
    if (priceNotes.length > 0) extras.priceNotes = priceNotes.join('; ');
    const categoryPathId = cleanText(item?.productInfo?.categoryPathId || '');
    if (/^\d+(:\d+)*$/.test(categoryPathId)) extras.categoryPathId = categoryPathId;
    if (typeof item?.isReturnable === 'boolean') extras.returnable = item.isReturnable;
    const fulfillment = ITEM_FULFILLMENT_LABELS[String(categoryType || '').toUpperCase()];
    if (fulfillment) extras.fulfillment = fulfillment;
  } catch (error) {
    console.warn('[WIE] optional item details could not be read:', error && error.message);
  }
  return extras;
}

/**
 * Optional order-level details: one overall status, late delivery, the store
 * that filled the order, the return window, and the lines that were ordered
 * but never charged. Best effort, like extractItemExtras.
 * @param {Object} orderNode - the payload order
 * @param {Array} chargedItems - result of extractItemsFromNextData
 * @returns {Object} extra fields for the exported order (possibly empty)
 */
function extractOrderExtras(orderNode, chargedItems) {
  const extras = {};
  try {
    const groups = Array.isArray(orderNode?.groups_2101) && orderNode.groups_2101.length > 0
      ? orderNode.groups_2101
      : (Array.isArray(orderNode?.groups) ? orderNode.groups : []);
    const statusTypes = groups.map((group) => String(group?.status?.statusType || '').toUpperCase()).filter(Boolean);
    const canceled = statusTypes.filter((type) => type.indexOf('CANCEL') === 0).length;
    if (statusTypes.length > 0) {
      if (canceled === statusTypes.length) extras.orderStatus = 'Canceled';
      else if (canceled > 0) extras.orderStatus = 'Partly canceled';
      else {
        const words = statusTypes[0].toLowerCase().replace(/_/g, ' ');
        extras.orderStatus = words.charAt(0).toUpperCase() + words.slice(1);
      }
    }
    const delayed = groups.some((group) => group?.status?.wasDelayed === true
      && String(group?.status?.statusType || '').toUpperCase().indexOf('CANCEL') !== 0);
    if (delayed) extras.wasDelayed = true;
    const storeName = cleanText(groups.map((group) => group?.store?.name).find(Boolean) || '');
    if (storeName) extras.storeName = storeName;
    const returnWindow = cleanText(groups.map((group) => group?.returnEligibilityMessage).find(Boolean) || '');
    if (returnWindow) extras.returnWindow = returnWindow;
    if (Array.isArray(chargedItems?.unfulfilledItems) && chargedItems.unfulfilledItems.length > 0) {
      extras.unfulfilledItems = chargedItems.unfulfilledItems;
    }
  } catch (error) {
    console.warn('[WIE] optional order details could not be read:', error && error.message);
  }
  return extras;
}

/** The optional order-level fields, copied from one order object to another. */
function pickOrderExtras(order) {
  const extras = {};
  ['orderStatus', 'wasDelayed', 'storeName', 'returnWindow'].forEach((key) => {
    if (order && order[key] !== undefined && order[key] !== '') extras[key] = order[key];
  });
  if (Array.isArray(order?.unfulfilledItems) && order.unfulfilledItems.length > 0) {
    extras.unfulfilledItems = order.unfulfilledItems;
  }
  return extras;
}

function extractItemsFromNextData(orderNode) {
  const items = [];
  const seen = new Set();
  // Lines Walmart lists but never charged (unavailable or canceled). Kept
  // apart from `items`, which stays the charged-lines truth for every total.
  const unfulfilled = [];
  const pushUnfulfilled = (item, categoryType) => {
    try {
      const productName = cleanText(item?.productInfo?.name || item?.name || '');
      if (!productName) return;
      const usItemId = cleanText(item?.productInfo?.usItemId || item?.usItemId || '');
      const price = cleanText(item?.priceInfo?.linePrice?.displayValue || item?.priceInfo?.itemPrice?.displayValue || '');
      unfulfilled.push({
        productName,
        quantity: item?.quantity === 0 || item?.quantity ? String(item.quantity) : '',
        reason: String(categoryType || '').toUpperCase() === 'UNAVAILABLE' ? 'Unavailable' : 'Canceled',
        ...(price ? { price } : {}),
        ...(usItemId ? { productLink: `https://www.walmart.ca/ip/${usItemId}`, usItemId } : {}),
      });
    } catch (error) {
      console.warn('[WIE] an unfulfilled line could not be read:', error && error.message);
    }
  };

  const pushItem = (item, groupStatus = '', opts = null) => {
    const productName = cleanText(item?.productInfo?.name || item?.name || '');
    const quantity = item?.quantity === 0 || item?.quantity
      ? String(item.quantity)
      : '';
    const price = cleanText(
      item?.priceInfo?.linePrice?.displayValue ||
        item?.priceInfo?.itemPrice?.displayValue ||
        item?.linePrice?.displayValue ||
        item?.price?.displayValue ||
        ''
    );

    if (!productName && !quantity && !price) {
      return;
    }

    // The categories traversal is single-pass and its duplicate lines are
    // real (see collectItemsFromNextDataGroups); only the legacy flat-list
    // fallbacks still need the name|quantity|price guard.
    if (!(opts && opts.noDedup)) {
      const key = `${normalizeLookupText(productName)}|${quantity}|${price}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
    }

    const canonicalUrl = cleanText(item?.productInfo?.canonicalUrl || item?.canonicalUrl || '');
    // Walmart dropped canonicalUrl from the order payload (live-verified
    // 2026-07); /ip/<usItemId> is the canonical product URL, so the payload
    // path stays link-complete even when the DOM backfill has nothing.
    const usItemIdForLink = cleanText(item?.productInfo?.usItemId || item?.usItemId || '');
    const productLink = canonicalUrl
      ? toAbsoluteWalmartUrl(canonicalUrl)
      : usItemIdForLink
        ? `https://www.walmart.ca/ip/${usItemIdForLink}`
        : 'N/A';
    const thumbnailUrl = cleanText(
      item?.productInfo?.imageInfo?.thumbnailUrl || item?.imageInfo?.thumbnailUrl || ''
    );

    items.push({
      productName,
      productLink,
      deliveryStatus: cleanText(groupStatus) || CONSTANTS.TEXT.DELIVERY_LABEL,
      quantity,
      price,
      thumbnailUrl,
      usItemId: cleanText(item?.productInfo?.usItemId || item?.usItemId || ''),
      ...extractItemExtras(item, opts && opts.categoryType),
    });
  };

  let usedCategories = collectItemsFromNextDataGroups(orderNode?.groups_2101, pushItem, pushUnfulfilled) === true;

  if (items.length === 0 && !usedCategories) {
    unfulfilled.length = 0;
    usedCategories = collectItemsFromNextDataGroups(orderNode?.groups, pushItem, pushUnfulfilled) === true;
  }

  if (items.length === 0 && !usedCategories && Array.isArray(orderNode?.items)) {
    orderNode.items.forEach((item) => pushItem(item, ''));
    usedCategories = false;
  }

  // Tag (non-index array property; invisible to JSON/iteration) so
  // mergeOrderItems knows these items are the charged-truth set and must
  // not be "completed" with DOM rows the traversal deliberately excluded.
  if (usedCategories) {
    items.fromChargedCategories = true;
  }
  if (unfulfilled.length > 0) {
    items.unfulfilledItems = unfulfilled;
  }

  return items;
}

/**
 * A fully canceled order has a charged-categories tree with no charged lines.
 * Mark it, so an honest "nothing was charged" is not mistaken for a failed
 * read (which would be retried forever or reported as a site change).
 * @param {Array} items - result of extractItemsFromNextData
 * @returns {{noChargedItems?: true}}
 */
function noChargedItemsFlag(items, order) {
  const groups = order.groups_2101?.length ? order.groups_2101 : order.groups;
  const explicitlyUncharged = Array.isArray(groups) && groups.length > 0 && groups.every(group => {
    if (/^CANCEL/i.test(group?.status?.statusType || '')) return true;
    const categories = group?.categories?.length ? group.categories : (Array.isArray(group?.subGroups) ? group.subGroups : []).flatMap(g => g?.categories || []);
    return Array.isArray(categories) && categories.length > 0 && categories.every(c => /^(UNAVAILABLE|CANCEL)/i.test(c?.type || ''));
  });
  return explicitlyUncharged && Array.isArray(items) && items.length === 0 && items.fromChargedCategories === true
    ? { noChargedItems: true }
    : {};
}

function mergeOrderItems(domItems, nextDataItems) {
  const scrapedItems = Array.isArray(domItems) ? domItems : [];
  const payloadItems = Array.isArray(nextDataItems) ? nextDataItems : [];

  // Key by name + quantity ONLY. Including the price made the same item
  // survive twice whenever the DOM scrape got the price wrong (e.g. $0.00),
  // which is exactly when dedup matters most.
  const itemKey = (item) => {
    const productName = normalizeLookupText(item?.productName || '');
    // 'Qty 2', ' 2 ', and 2 must all compare equal.
    const quantity = String(item?.quantity ?? '').replace(/[^\d.]/g, '');
    return `${productName}|${quantity}`;
  };

  if (payloadItems.length === 0 && !nextDataItems?.fromChargedCategories) {
    return scrapedItems;
  }

  // When the payload came from the charged-truth categories traversal it is
  // COMPLETE: a DOM row with no payload match is a row the traversal
  // deliberately excluded (an UNAVAILABLE/CANCELED line the print bill still
  // renders, with a price) or a name-variant duplicate — appending it would
  // resurrect exactly what was excluded. DOM rows then only backfill fields,
  // never add lines. Legacy flat-list payloads keep the historic append.
  const payloadIsChargedTruth = Boolean(nextDataItems && nextDataItems.fromChargedCategories);

  // The payload is the primary source (extraction order: payload → DOM).
  // MULTISET semantics: each payload line absorbs at most ONE matching DOM
  // line, so two genuinely distinct lines with the same name+quantity (e.g.
  // a shipped item plus its re-priced substitution) both survive, while a
  // single DOM garbage copy of a payload item is still discarded.
  const mergedItems = [...payloadItems];
  const remaining = new Map();
  payloadItems.forEach((item) => {
    const key = itemKey(item);
    remaining.set(key, (remaining.get(key) || 0) + 1);
  });
  const scrapedByKey = new Map();

  scrapedItems.forEach((item) => {
    const key = itemKey(item);
    const available = remaining.get(key) || 0;
    if (available > 0) {
      remaining.set(key, available - 1);
      // Remember one DOM copy per key for backfill below.
      if (!scrapedByKey.has(key)) scrapedByKey.set(key, item);
      return;
    }
    if (payloadIsChargedTruth) {
      return;
    }
    mergedItems.push(item);
  });

  // Backfill fields the payload sometimes lacks from the matched DOM copy —
  // including the price, which the payload occasionally omits.
  mergedItems.forEach((item) => {
    const match = scrapedByKey.get(itemKey(item));
    if (!match) return;
    if ((!item.productLink || item.productLink === 'N/A') && match.productLink && match.productLink !== 'N/A') {
      item.productLink = match.productLink;
    }
    if (!item.thumbnailUrl && match.thumbnailUrl) {
      item.thumbnailUrl = match.thumbnailUrl;
    }
    if (!cleanText(String(item.price || '')) && cleanText(String(match.price || ''))) {
      item.price = match.price;
    }
  });

  return mergedItems;
}

function extractOrderDataFromNextData() {
  const payload = parseOrderNextDataPayload();
  const orderNode = getOrderNodeFromNextDataPayload(payload);
  if (!orderNode) {
    return null;
  }

  const feeBreakdown = extractNextDataFeeBreakdown(orderNode);
  const paymentMethodDetails = extractNextDataPaymentMethods(orderNode);
  const paymentMethods = paymentMethodDetails
    .map((method) => [method.brand, method.ending].filter(Boolean).join(' - '))
    .filter(Boolean)
    .join('; ');
  const paymentMessages = Array.from(
    new Set(paymentMethodDetails.map((method) => method.message).filter(Boolean))
  ).join('; ');

  const priceDetails = orderNode?.priceDetails || {};
  const deliveryInstructions = cleanText(
    orderNode?.groups_2101?.find((group) => group?.deliveryInstructions)?.deliveryInstructions?.text ||
      orderNode?.deliveryInstructions?.text ||
      ''
  );

  const addressDetails = extractNextDataAddressDetails(orderNode);
  const shipmentDetails = extractNextDataShipmentDetails(orderNode);

  const chargedItems = extractItemsFromNextData(orderNode);

  return {
    orderNumber: normalizeOrderNumberValue(orderNode?.id || orderNode?.displayId),
    orderDate:
      formatOrderDateFromIsoString(orderNode?.orderDate) ||
      cleanText(orderNode?.shortTitle || orderNode?.title).replace(/order/i, '').trim(),
    orderType: cleanText(orderNode?.type || ''),
    isInStore: Boolean(orderNode?.isInStore),
    orderSubtotal: cleanText(priceDetails?.subTotal?.displayValue || ''),
    subtotalBeforeSavings: cleanText(priceDetails?.strikethroughSubTotal?.displayValue || ''),
    savings: cleanText(priceDetails?.savings?.displayValue || ''),
    orderTotal: cleanText(priceDetails?.grandTotalWithTips?.displayValue || priceDetails?.grandTotal?.displayValue || ''),
    deliveryCharges: getFeeAmount(feeBreakdown, 'delivery') || '',
    bagFee: getFeeAmount(feeBreakdown, 'bag fee') || getFeeAmount(feeBreakdown, 'bag') || '',
    tax: cleanText(priceDetails?.taxTotal?.displayValue || ''),
    tip: cleanText(priceDetails?.driverTip?.displayValue || ''),
    refund: cleanText(priceDetails?.refund?.displayValue || ''),
    donations: cleanText(priceDetails?.donations?.displayValue || ''),
    barcodeImageUrl: cleanText(orderNode?.idBarcodeImageUrl || ''),
    sellers: shipmentDetails.sellers,
    fulfillmentTypes: shipmentDetails.fulfillmentTypes,
    deliveredDate: shipmentDetails.deliveredDate,
    trackingNumbers: shipmentDetails.trackingNumbers,
    address: addressDetails.address,
    addressRecipient: addressDetails.recipient,
    addressLine: addressDetails.line,
    deliveryInstructions,
    paymentMethods,
    paymentMethodDetails,
    paymentMessages,
    items: chargedItems,
    ...noChargedItemsFlag(chargedItems, orderNode),
    ...extractOrderExtras(orderNode, chargedItems),
  };
}

function extractAddressDetailsFromOrderPage() {
  const addressContainers = Array.from(
    document.querySelectorAll('.print-bill-payment-section .flex.flex-column.mid-gray, .print-bill-payment-section [data-sensitivity="severe"]')
  );

  const parts = [];
  const seen = new Set();

  addressContainers.forEach((container) => {
    const lines = Array.from(container.querySelectorAll('[data-sensitivity="medium"], span'))
      .map((el) => cleanText(el.textContent))
      .filter(Boolean);

    lines.forEach((line) => {
      const key = line.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        parts.push(line);
      }
    });
  });

  if (parts.length > 0) {
    const recipient = parts[0] || "";
    const line = parts.slice(1).join(', ');
    const address = parts.slice(0, 2).join(', ');
    return { recipient, line, address };
  }

  const fallbackParts = Array.from(document.querySelectorAll(SELECTORS.ADDRESS))
    .map((el) => cleanText(el.textContent))
    .filter(Boolean);

  const deduped = Array.from(new Set(fallbackParts));
  return {
    recipient: deduped[0] || "",
    line: deduped.slice(1).join(', '),
    address: deduped.slice(0, 2).join(', '),
  };
}

function extractAddressFromOrderPage() {
  return extractAddressDetailsFromOrderPage().address;
}

function extractDeliveryInstructionsFromOrderPage() {
  const heading = Array.from(document.querySelectorAll('.print-bill-payment-section h2'))
    .find((node) => normalizeLookupText(node.textContent).includes('delivery instructions'));
  const toggleButton = document.querySelector('button[data-automation-id="delivery-instruction-hide-show-link"]');
  const expanded = toggleButton?.getAttribute('aria-expanded') === 'true';

  if (!heading) {
    return { instructions: '', expanded };
  }

  const section =
    heading.closest('div.ph3.pv4.pb3-m.ph0-m.pt0-m') ||
    heading.parentElement?.parentElement ||
    heading.parentElement;

  if (!section) {
    return { instructions: '', expanded };
  }

  const clone = section.cloneNode(true);
  clone.querySelectorAll('h1, h2, h3, h4, h5, h6, button').forEach((el) => el.remove());

  const instructions = cleanText(clone.textContent)
    .replace(/show delivery instructions/i, '')
    .replace(/hide delivery instructions/i, '')
    .trim();

  return { instructions, expanded };
}

function extractFeeBreakdownFromOrderPage() {
  const feeRows = Array.from(document.querySelectorAll('.print-bill-payment-section .print-fees-item'));

  return feeRows
    .map((row) => {
      const srText = cleanText(row.querySelector('.ld_FS')?.textContent || '');
      const labelText = cleanText(
        row.querySelector('.pr3 .ld_Ek.ld_Eq.ld_Eo')?.textContent ||
        row.querySelector('.pr3 .ld_Ek.ld_Eq.ld_En')?.textContent ||
        row.querySelector('.pr3 .ld_Ek.ld_Eq')?.textContent
      );

      const visibleAmounts = Array.from(
        row.querySelectorAll('.flex.justify-between.items-end span, .flex.justify-between.items-end .ld_Ek')
      )
        .map((el) => cleanText(el.textContent))
        .filter((value) => /\$/.test(value));

      const srAmounts = extractCurrencyValues(srText);
      const amount = visibleAmounts[visibleAmounts.length - 1] || srAmounts[srAmounts.length - 1] || '';
      const originalAmount = visibleAmounts.length > 1
        ? visibleAmounts[0]
        : (srAmounts.length > 1 ? srAmounts[0] : '');

      let label = labelText;
      if (!label && srText) {
        label = cleanText(srText.replace(/-?\$[\d,]+(?:\.\d{2})?/g, ' '));
      }

      return {
        label,
        amount,
        originalAmount,
        rawText: srText,
      };
    })
    .filter((fee) => fee.label || fee.amount || fee.originalAmount);
}

function getFeeAmount(feeBreakdown, keyword) {
  const normalizedKeyword = normalizeLookupText(keyword);
  const fee = feeBreakdown.find((entry) => {
    const label = normalizeLookupText(entry.label || '');
    const rawText = normalizeLookupText(entry.rawText || '');
    return label.includes(normalizedKeyword) || rawText.includes(normalizedKeyword);
  });

  return fee?.amount || '';
}

function extractPaymentDetailsFromOrderPage() {
  const methods = [];
  const seen = new Set();

  const paymentRows = Array.from(document.querySelectorAll('.bill-order-payment-info .flex.items-center.mb3'));

  paymentRows.forEach((row) => {
    const endingElement = row.querySelector('[aria-labelledby^="card-description-"]');
    const ending = cleanText(endingElement?.textContent || '');
    const cardId = cleanText(endingElement?.getAttribute('aria-labelledby') || ending);
    if (!cardId && !ending) {
      return;
    }

    const brand = cleanText(row.querySelector('img[alt]')?.alt || '');
    const amount = cleanText(row.querySelector('.tr.flex-auto')?.textContent || '');
    const message = cleanText(row.parentElement?.querySelector('.mt3')?.textContent || '');

    const key = `${cardId}|${brand}|${ending}|${amount}|${message}`;
    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    methods.push({ cardId, brand, ending, amount, message });
  });

  if (methods.length > 0) {
    return methods;
  }

  // Legacy fallback
  const fallbackElements = document.querySelectorAll(SELECTORS.PAYMENT_METHODS);
  fallbackElements.forEach((el) => {
    const ending = cleanText(el.textContent || '');
    if (!ending) {
      return;
    }

    const cardId = cleanText(el.getAttribute('aria-labelledby') || ending);
    const brand = cleanText(el.closest('.flex.items-center')?.querySelector('img[alt]')?.alt || '');
    const key = `${cardId}|${brand}|${ending}`;
    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    methods.push({ cardId, brand, ending, amount: '', message: '' });
  });

  return methods;
}

function scrapeOrderData() {
  const orderItems = [];
  const productLinkLookup = buildProductLinkLookup();
  const nextDataOrder = extractOrderDataFromNextData();

  // Query the hidden print items list which contains reliable product data
  // This list is always present in the DOM (hidden via .dn class) and is populated on page load.
  // It provides a cleaner data structure compared to the complex interactive UI.
  const printItemsList = document.querySelectorAll(SELECTORS.PRINT_ITEMS);

  printItemsList.forEach((item) => {
    const { productName, deliveryStatus, quantity, price } = extractPrintItem(item);
    if (!productName && !quantity && !price) {
      return;
    }

    const productLink = resolveProductLink(productName, productLinkLookup);

    orderItems.push({
      productName,
      productLink,
      deliveryStatus,
      quantity,
      price,
    });
  });

  /**
   * Finds order number using fallback selectors.
   * Tries multiple locations where order number might appear.
   */
  function findOrderNumber() {
    const selectors = [
      SELECTORS.ORDER_NUMBER_BAR,
      SELECTORS.ORDER_INFO_CARD,
      SELECTORS.ORDER_NUMBER_HEADING,
      SELECTORS.PRINT_BILL_ID,
    ];

    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (element) {
        const text = element.textContent;
        const match = text.match(CONSTANTS.ORDER_NUMBER_REGEX);
        if (match) {
          const normalized = normalizeOrderNumberValue(match[1]);
          if (normalized) {
            return normalized;
          }
        }
      }
    }

    const pathMatch = window.location.pathname.match(/\/orders\/([\d-]+)/);
    if (pathMatch?.[1]) {
      const normalized = normalizeOrderNumberValue(pathMatch[1]);
      if (normalized) {
        return normalized;
      }
    }

    console.log("Order number not found with current selectors");
    return null;
  }

  // Extract order metadata
  const orderNumber = findOrderNumber() || nextDataOrder?.orderNumber || null;
  let orderDate = document.querySelector(SELECTORS.ORDER_DATE)?.innerText || '';
  orderDate = orderDate.replace("order", "").trim();
  if (!orderDate) {
    orderDate = cleanText(nextDataOrder?.orderDate || '');
  }

  // ----- Extract order totals and fee breakdown -----
  const paymentSection = document.querySelector('.print-bill-payment-section') || document;
  const subtotalAfterSavingsNode = findElementByAriaLabel('subtotal after savings', paymentSection);
  let orderSubtotal = getLastCurrencyValue(
    subtotalAfterSavingsNode?.getAttribute('aria-label') || subtotalAfterSavingsNode?.textContent
  );

  // Fallback for layouts that do not expose subtotal-after-savings aria labels.
  if (!orderSubtotal) {
    const subtotalEl = document.querySelector(SELECTORS.ORDER_SUBTOTAL);
    if (subtotalEl) {
      const spans = subtotalEl.querySelectorAll('span');
      if (spans.length > 0) {
        orderSubtotal = cleanText(spans[spans.length - 1].innerText);
      }
      if (!orderSubtotal) {
        orderSubtotal = cleanText(subtotalEl.innerText);
      }
    }
  }

  if (!orderSubtotal && nextDataOrder?.orderSubtotal) {
    orderSubtotal = cleanText(nextDataOrder.orderSubtotal);
  }

  const subtotalBeforeSavingsNode = findElementByAriaLabel('subtotal was', paymentSection);
  let subtotalBeforeSavings = getLastCurrencyValue(
    subtotalBeforeSavingsNode?.getAttribute('aria-label') || subtotalBeforeSavingsNode?.textContent
  );
  if (!subtotalBeforeSavings && nextDataOrder?.subtotalBeforeSavings) {
    subtotalBeforeSavings = cleanText(nextDataOrder.subtotalBeforeSavings);
  }

  let savings = '';
  const savingsNode = findElementByAriaLabel('savings', paymentSection);
  if (savingsNode) {
    const savingsText = savingsNode.getAttribute('aria-label') || savingsNode.textContent || '';
    const savingsAmount = getLastCurrencyValue(savingsText);
    if (savingsAmount) {
      savings = savingsAmount.startsWith('-') ? savingsAmount : `-${savingsAmount.replace(/^-/, '')}`;
    }
  }

  if (!savings) {
    const savingsBadgeText = cleanText(document.querySelector('.bill-order-payment-spacing .Tag_tag__9ThK9')?.textContent || '');
    const savingsAmount = getLastCurrencyValue(savingsBadgeText);
    if (savingsAmount) {
      savings = savingsAmount.startsWith('-') ? savingsAmount : `-${savingsAmount.replace(/^-/, '')}`;
    }
  }

  if (!savings && nextDataOrder?.savings) {
    savings = cleanText(nextDataOrder.savings);
  }

  let orderTotal = '';
  const totalEl = document.querySelector(SELECTORS.ORDER_TOTAL);
  if (totalEl) {
    const spans = totalEl.querySelectorAll('span');
    if (spans.length > 0) {
      orderTotal = cleanText(spans[spans.length - 1].innerText);
    }
    if (!orderTotal) {
      orderTotal = cleanText(totalEl.innerText);
    }
  }

  if (!orderTotal && nextDataOrder?.orderTotal) {
    orderTotal = cleanText(nextDataOrder.orderTotal);
  }

  let feeBreakdown = extractFeeBreakdownFromOrderPage();

  let deliveryCharges = getFeeAmount(feeBreakdown, 'delivery') || '$0.00';
  let bagFee = getFeeAmount(feeBreakdown, 'bag fee') || getFeeAmount(feeBreakdown, 'bag') || '$0.00';
  let tax = getFeeAmount(feeBreakdown, 'tax') || '$0.00';

  // Additional fallbacks from screen-reader labels when line-item parsing misses.
  if (!tax || tax === '$0.00') {
    const taxFromLabel = getLastCurrencyValue(
      Array.from(document.querySelectorAll(SELECTORS.FEE_LABEL))
        .map((el) => cleanText(el.textContent))
        .find((text) => normalizeLookupText(text).includes('tax'))
    );
    tax = taxFromLabel || '$0.00';
  }

  if (!bagFee || bagFee === '$0.00') {
    const bagFromLabel = getLastCurrencyValue(
      Array.from(document.querySelectorAll(SELECTORS.FEE_LABEL))
        .map((el) => cleanText(el.textContent))
        .find((text) => normalizeLookupText(text).includes('bag fee'))
    );
    bagFee = bagFromLabel || '$0.00';
  }

  if ((!deliveryCharges || deliveryCharges === '$0.00') && nextDataOrder?.deliveryCharges) {
    deliveryCharges = cleanText(nextDataOrder.deliveryCharges);
  }

  if ((!bagFee || bagFee === '$0.00') && nextDataOrder?.bagFee) {
    bagFee = cleanText(nextDataOrder.bagFee);
  }

  if ((!tax || tax === '$0.00') && nextDataOrder?.tax) {
    tax = cleanText(nextDataOrder.tax);
  }

  // Tip: look for "Driver tip" or "Tip" in a flex justify-between row
  let tip = '$0.00';
  const tipRows = document.querySelectorAll(SELECTORS.TIP + ', .print-bill-payment-section .flex.justify-between');
  for (const row of tipRows) {
    const rowText = cleanText(row.textContent || '');
    if (normalizeLookupText(rowText).includes('tip')) {
      const parsedTip = getLastCurrencyValue(rowText);
      if (parsedTip) {
        tip = parsedTip;
      }
      if (tip !== '$0.00') break;
    }
  }

  if ((!tip || tip === '$0.00') && nextDataOrder?.tip) {
    tip = cleanText(nextDataOrder.tip);
  }

  let paymentMethodDetails = extractPaymentDetailsFromOrderPage();
  if (
    (!Array.isArray(paymentMethodDetails) || paymentMethodDetails.length === 0) &&
    Array.isArray(nextDataOrder?.paymentMethodDetails)
  ) {
    paymentMethodDetails = nextDataOrder.paymentMethodDetails;
  }

  const paymentMethods = paymentMethodDetails
    .map((method) => [method.brand, method.ending].filter(Boolean).join(' - '))
    .filter(Boolean);
  let paymentMessages = Array.from(new Set(
    paymentMethodDetails.map((method) => method.message).filter(Boolean)
  ));
  if (paymentMessages.length === 0 && nextDataOrder?.paymentMessages) {
    paymentMessages = cleanText(nextDataOrder.paymentMessages)
      .split(';')
      .map((value) => cleanText(value))
      .filter(Boolean);
  }

  let addressDetails = extractAddressDetailsFromOrderPage();
  if (!addressDetails.address && (nextDataOrder?.address || nextDataOrder?.addressRecipient)) {
    addressDetails = {
      recipient: cleanText(nextDataOrder?.addressRecipient || ''),
      line: cleanText(nextDataOrder?.addressLine || nextDataOrder?.address || ''),
      address: cleanText(nextDataOrder?.address || ''),
    };
  }

  const address =
    addressDetails.address ||
    cleanText(nextDataOrder?.address || '') ||
    extractAddressFromOrderPage();

  let { instructions: deliveryInstructions, expanded: deliveryInstructionsExpanded } =
    extractDeliveryInstructionsFromOrderPage();
  if (!deliveryInstructions && nextDataOrder?.deliveryInstructions) {
    deliveryInstructions = cleanText(nextDataOrder.deliveryInstructions);
  }

  const items = mergeOrderItems(orderItems, nextDataOrder?.items || []);
  const resolvedOrderNumber = orderNumber || nextDataOrder?.orderNumber || null;
  const resolvedOrderDate = orderDate || cleanText(nextDataOrder?.orderDate || '');

  return {
    schemaVersion: CONSTANTS.ORDER_SCHEMA_VERSION,
    walmartExtractionVersion: CONSTANTS.WALMART_CA_EXTRACTION_VERSION,
    orderNumber: resolvedOrderNumber,
    orderDate: resolvedOrderDate,
    orderType: cleanText(nextDataOrder?.orderType || ''),
    isInStore: Boolean(nextDataOrder?.isInStore),
    orderSubtotal,
    subtotalBeforeSavings,
    savings,
    orderTotal,
    deliveryCharges,
    bagFee,
    tax,
    tip,
    refund: cleanText(nextDataOrder?.refund || ''),
    donations: cleanText(nextDataOrder?.donations || ''),
    barcodeImageUrl: cleanText(nextDataOrder?.barcodeImageUrl || ''),
    sellers: cleanText(nextDataOrder?.sellers || ''),
    fulfillmentTypes: cleanText(nextDataOrder?.fulfillmentTypes || ''),
    deliveredDate: cleanText(nextDataOrder?.deliveredDate || ''),
    trackingNumbers: cleanText(nextDataOrder?.trackingNumbers || ''),
    paymentSplit: buildPaymentSplit(paymentMethodDetails),
    address,
    addressRecipient: addressDetails.recipient,
    addressLine: addressDetails.line,
    deliveryInstructions,
    deliveryInstructionsExpanded,
    paymentMethods: paymentMethods.join('; ') || cleanText(nextDataOrder?.paymentMethods || ''),
    paymentMethodDetails,
    paymentMessages: paymentMessages.join('; '),
    items,
    ...(nextDataOrder?.noChargedItems === true && items.length === 0 ? { noChargedItems: true } : {}),
    ...pickOrderExtras(nextDataOrder),
  };
}

/**
 * Validates a scraped order-detail data object and returns human-readable
 * warnings for fields that came back empty — a tripwire signal that Walmart
 * may have changed their DOM or payload structure.
 * Cheap and non-throwing by design: validation must NEVER break extraction.
 * @param {object} data - Order data assembled by scrapeOrderData().
 * @returns {string[]} Warning messages (empty array when data looks healthy).
 */
function computeExtractionWarnings(data) {
  const warnings = [];

  try {
    const items = Array.isArray(data?.items) ? data.items : [];

    if (items.length === 0 && data?.noChargedItems === true) {
      // Fully canceled: Walmart charged no lines, so there is nothing to read.
    } else if (items.length === 0) {
      warnings.push("No items were extracted for this order");
    } else if (items.every((item) => !cleanText(item?.productName || ""))) {
      warnings.push("All extracted items have a blank product name");
    }

    if (!cleanText(data?.orderTotal || "")) {
      warnings.push("Order total came back empty");
    }

    if (hasImplausibleItemPrice(data, items)) {
      warnings.push("An item price exceeds the order total — price extraction looks wrong");
    }

    if (!data?.orderNumber) {
      warnings.push("Order number is missing");
    }
  } catch (error) {
    // Validation is best-effort; never let it interfere with extraction.
    console.warn("Extraction validation failed (ignored):", error);
  }

  return warnings;
}

function extractOrderNumberFromText(text) {
  if (!text) return null;

  const hashMatch = String(text).match(CONSTANTS.ORDER_NUMBER_REGEX);
  if (hashMatch?.[1]) {
    return hashMatch[1];
  }

  const looseMatch = String(text).match(/\b(\d[\d-]{9,})\b/);
  return looseMatch?.[1] || null;
}

function getOrderCardTitle(card) {
  const titleSelectors = [
    "h2",
    "h3",
    "[data-testid*='title']",
    "[class*='title']",
    "button[data-automation-id^='view-order-details-link-']",
  ];

  for (const selector of titleSelectors) {
    const element = card.querySelector(selector);
    const text = element?.textContent?.trim();
    if (text) {
      return text;
    }
  }

  return card.textContent?.trim() || "";
}

function extractOrderNumberFromButton(button, fallbackContainer = null) {
  const automationId = button?.getAttribute?.("data-automation-id") || "";
  const automationMatch = automationId.match(/view-order-details-link-([\d-]+)/);
  if (automationMatch?.[1]) {
    return automationMatch[1];
  }

  const buttonText = button?.textContent?.trim();
  const buttonFallback = extractOrderNumberFromText(buttonText);
  if (buttonFallback) {
    return buttonFallback;
  }

  if (fallbackContainer) {
    return extractOrderNumberFromText(fallbackContainer.textContent || "");
  }

  return null;
}

/**
 * Handles order number collection from order history page.
 * Waits for page elements to load, then extracts order data.
 */
async function handleCollectOrderNumbers(request = {}) {
  const currentPage = Number(request.currentPage || 1);

  try {
    // Page 1 can use server-hydrated HTML payload; later pages should rely on
    // network snapshots or updated DOM after pagination.
    const readinessSelectors = currentPage <= 1
      ? [
          'script#__NEXT_DATA__',
          SELECTORS.ORDER_CARDS,
          'button[data-automation-id^="view-order-details-link-"]',
          SELECTORS.MAIN_HEADING,
        ]
      : [
          SELECTORS.ORDER_CARDS,
          'button[data-automation-id^="view-order-details-link-"]',
          SELECTORS.MAIN_HEADING,
        ];

    await waitForAnyElement(readinessSelectors);

    // Payload snapshots are strictly richer than DOM scraping (item names,
    // subtotal, tip, correct dates) — wait for one before falling back.
    const snapshotDeadline = Date.now() + 6000;
    let sourceSnapshot = PurchaseHistoryDataSource.getBestSnapshot({ currentPage });
    while (!sourceSnapshot && Date.now() < snapshotDeadline) {
      await delay(300);
      sourceSnapshot = PurchaseHistoryDataSource.getBestSnapshot({ currentPage });
    }

    if (sourceSnapshot) {
      console.log(
        `Collected ${sourceSnapshot.orderNumbers.length} order numbers from ${sourceSnapshot.source} on page ${currentPage}. Has next page: ${sourceSnapshot.hasNextPage}`
      );
      return {
        orderNumbers: sourceSnapshot.orderNumbers,
        additionalFields: sourceSnapshot.additionalFields,
        orderSummaries: sourceSnapshot.orderSummaries || {},
        hasNextPage: sourceSnapshot.hasNextPage,
      };
    }

    const { orderNumbers, additionalFields, orderSummaries } = extractOrderNumbers();
    const hasNextPage = await checkForNextPage();

    // DOM-fallback summaries are best-effort (date/total/status from card
    // text) so Quick Export still works when the payload wasn't available.
    console.log(`Extracted ${orderNumbers.length} order numbers. Has next page: ${hasNextPage}`);
    return { orderNumbers, additionalFields, orderSummaries: orderSummaries || {}, hasNextPage };
  } catch (error) {
    console.error("Error during collection:", error);
    // Selector timeouts mean the orders list truly is not on this page
    // (empty history) — report end-of-orders. Anything else is an ERROR the
    // background must retry, never a successful empty page.
    if (
      error.message.includes("not found after") ||
      error.message.includes("None of the selectors matched")
    ) {
      console.log("No order cards found. Assuming end of orders.");
      return { orderNumbers: [], additionalFields: {}, orderSummaries: {}, hasNextPage: false, endOfOrders: true };
    }
    return { orderNumbers: [], additionalFields: {}, orderSummaries: {}, hasNextPage: false, collectionError: true };
  }
}

/**
 * Handles pagination by clicking the next page button.
 * @returns {Object} Success status of the click operation
 */
async function handleClickNextButton() {
  try {
    await waitForAnyElement([
      SELECTORS.NEXT_BUTTON,
      'button[aria-label*="Next"]',
      'button[data-automation-id*="next-pages-button"]',
    ]);

    const nextButton = findNextPageButton();
    if (!nextButton) {
      console.warn("Next page button not found or is disabled");
      return { success: false };
    }

    const previousSignature = getOrderListSignature();
    const previousUrl = window.location.href;
    const previousSnapshotTimestamp = PurchaseHistoryDataSource.getLatestSnapshotTimestamp();

    nextButton.scrollIntoView({ block: "center", inline: "center" });
    nextButton.click();

    const pageChanged = await waitForOrdersListTransition(
      previousSignature,
      previousUrl,
      previousSnapshotTimestamp
    );
    if (!pageChanged) {
      console.warn("Next page click did not trigger a visible page transition");
      return { success: false };
    }

    return { success: true };
  } catch (error) {
    console.error("Error clicking next button:", error);
    return { success: false };
  }
}

function isButtonDisabled(button) {
  if (!button) return true;
  return (
    button.disabled ||
    button.hasAttribute("disabled") ||
    button.getAttribute("aria-disabled") === "true"
  );
}

function isElementVisible(element) {
  if (!element) return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function findNextPageButton() {
  const selectors = [
    SELECTORS.NEXT_BUTTON,
    'button[data-automation-id="next-pages-button"]',
    'button[data-automation-id*="next-pages-button"]',
    'button[aria-label*="Next page"]',
    'button[aria-label*="Next"]',
  ];

  for (const selector of selectors) {
    const buttons = Array.from(document.querySelectorAll(selector));
    const candidate = buttons.find((button) => !isButtonDisabled(button) && isElementVisible(button));
    if (candidate) {
      return candidate;
    }
  }

  return null;
}

function getOrderListSignature() {
  const detailButtonIds = Array.from(
    document.querySelectorAll('button[data-automation-id^="view-order-details-link-"]')
  )
    .slice(0, 3)
    .map((button) => button.getAttribute("data-automation-id"))
    .filter(Boolean);

  if (detailButtonIds.length > 0) {
    return detailButtonIds.join("|");
  }

  const cards = Array.from(document.querySelectorAll(SELECTORS.ORDER_CARDS)).slice(0, 2);
  const fallback = cards
    .map((card) => {
      const keyNode = card.querySelector("[id^='caption-'], h2, h3");
      const text = keyNode?.textContent || card.textContent || "";
      return text.replace(/\s+/g, " ").trim().slice(0, 120);
    })
    .filter(Boolean);

  return fallback.join("|");
}

async function waitForOrdersListTransition(
  previousSignature,
  previousUrl,
  previousSnapshotTimestamp = 0,
  timeout = CONSTANTS.TIMING.COLLECTION_TIMEOUT,
  pollInterval = CONSTANTS.TIMING.ELEMENT_POLL_INTERVAL
) {
  const startTime = Date.now();

  while (Date.now() - startTime < timeout) {
    const latestSnapshotTimestamp = PurchaseHistoryDataSource.getLatestSnapshotTimestamp();
    const currentUrl = window.location.href;
    const currentSignature = getOrderListSignature();

    if (latestSnapshotTimestamp > previousSnapshotTimestamp) {
      return true;
    }

    if (currentUrl !== previousUrl) {
      return true;
    }

    if (currentSignature && previousSignature && currentSignature !== previousSignature) {
      return true;
    }

    if (currentSignature && !previousSignature) {
      return true;
    }

    await delay(pollInterval);
  }

  return false;
}

/**
 * Single-pass order extraction using efficient DOM traversal.
 * Queries order cards once, then finds child elements within each card.
 * @returns {Object} Object containing orderNumbers array and additionalFields map
 */
/**
 * Best-effort Quick Export summary scraped from an order card's visible text.
 * The payload path is far richer; this keeps Quick Export usable (date, total,
 * item count, status) even when a page had to be collected from the DOM.
 * @param {Element} card - The order card element
 * @param {string} orderNumber - Digits-only order number
 * @returns {Object} Summary object shaped like buildOrderSummary's output
 */
function buildDomOrderSummary(card, orderNumber, title = '') {
  const cardText = cleanText(card?.textContent || '');

  // Only trust a date found in the card TITLE (usually "July 1, 2026 order");
  // the card body carries delivery/arrival dates that are NOT the order date.
  const dateMatch = cleanText(title).match(/\b([A-Z][a-z]{2,8}\.? \d{1,2}, \d{4})\b/);
  const totalMatch =
    cardText.match(/(\$[\d,]+(?:\.\d{2})?)\s*total/i) ||
    cardText.match(/total[^$]{0,20}(\$[\d,]+(?:\.\d{2})?)/i);
  const itemCountMatch = cardText.match(/\b(\d+)\s+items?\b/i);

  const statusKeywords = [
    'Out for delivery', 'Delivered', 'Canceled', 'Cancelled', 'Shipped',
    'Arrives', 'Picked up', 'Ready for pickup', 'Returned', 'Refunded', 'In progress',
  ];
  const lowerText = cardText.toLowerCase();
  const status = statusKeywords.find((keyword) => lowerText.includes(keyword.toLowerCase())) || '';

  return {
    source: 'dom',
    orderNumber,
    orderDate: dateMatch ? dateMatch[1] : '',
    itemCount: itemCountMatch ? Number(itemCountMatch[1]) : '',
    orderTotal: totalMatch ? cleanText(totalMatch[1]) : '',
    subTotal: '',
    driverTip: '',
    status,
    fulfillmentTypes: '',
    orderType: '',
    isInStore: false,
    items: [],
  };
}

function extractOrderNumbers() {
  const orderNumbers = [];
  const additionalFields = {};
  const orderSummaries = {};
  const seenOrderNumbers = new Set();

  // Prefer the current card wrapper, but fall back to the order details button
  // when Walmart reshuffles the surrounding DOM structure.
  const orderCards = Array.from(document.querySelectorAll(SELECTORS.ORDER_CARDS));
  const detailButtons = Array.from(
    document.querySelectorAll('button[data-automation-id^="view-order-details-link-"]')
  );

  const cardSources = orderCards.length > 0
    ? orderCards
    : detailButtons.map((button) => button.closest('[data-testid^="order-"], article, section, li, div') || button);

  if (cardSources.length === 0) {
    console.warn("No order cards or order detail buttons found on the page");
    return { orderNumbers, additionalFields, orderSummaries };
  }

  // Single-pass traversal: query within each card to avoid redundant global queries
  cardSources.forEach((card, index) => {
    try {
      const button = card.querySelector('button[data-automation-id^="view-order-details-link-"]')
        || (card.matches?.('button[data-automation-id^="view-order-details-link-"]') ? card : null)
        || detailButtons[index]
        || null;
      const title = getOrderCardTitle(card);
      const orderNumber = extractOrderNumberFromButton(button, card);

      if (orderNumber && !seenOrderNumbers.has(orderNumber)) {
        seenOrderNumbers.add(orderNumber);
        orderNumbers.push(orderNumber);
        additionalFields[orderNumber] = title;
        orderSummaries[orderNumber] = buildDomOrderSummary(card, orderNumber, title);
      }
    } catch (e) {
      console.error(`Error processing order card ${index}:`, e);
    }
  });

  return { orderNumbers, additionalFields, orderSummaries };
}

/**
 * Checks if a next page button exists for pagination.
 * @returns {boolean} True if more pages are available
 */
async function checkForNextPage() {
  try {
    return !!findNextPageButton();
  } catch (error) {
    console.error("Error checking for next page:", error);
    return false;
  }
}

  // ==========================================================================
  // Interface methods (see providers/base.js). `ctx` is built by content.js.
  // ==========================================================================

  /**
   * Prime the page snapshot cache and install the in-page fetch/XHR bridge.
   * Must be called once on content-script load, in the page context.
   * @param {ProviderContentCtx} ctx
   */
  function initContent(ctx) {
    PurchaseHistoryDataSource.initialize();
  }

  /**
   * Collect the order numbers (and Quick Export summaries) for one list page.
   * @param {ProviderContentCtx} ctx - carries ctx.currentPage (1-based)
   * @returns {Promise<{orderNumbers:string[], additionalFields:Object,
   *   orderSummaries:Object, hasNextPage:boolean, endOfOrders?:boolean,
   *   collectionError?:boolean}>}
   */
  async function collectOrderNumbers(ctx) {
    return handleCollectOrderNumbers({ currentPage: (ctx && ctx.currentPage) || 1 });
  }

  /**
   * Scrape one order-detail page into the normalized order shape consumed by
   * the export code. Includes a best-effort `extractionWarnings` array.
   * @param {ProviderContentCtx} ctx
   * @returns {Object} normalized order
   */
  function scrapeOrder(ctx) {
    const data = scrapeOrderData();
    data.extractionWarnings = computeExtractionWarnings(data);
    return data;
  }

  /**
   * Advance the list to the next page (Walmart paginates by clicking "next").
   * @param {ProviderContentCtx} ctx
   * @returns {Promise<{success:boolean}>}
   */
  async function clickNextPage(ctx) {
    return handleClickNextButton();
  }

  return {
    id: 'WALMART_CA',
    label: 'Walmart.ca',
    flag: 'provider.walmart_ca',
    defaultEnabled: false,
    hostPermissions: ['https://www.walmart.ca/*'],
    contentMatches: ['https://www.walmart.ca/orders*'],
    ordersListUrl: 'https://www.walmart.ca/orders',
    locale: 'en-CA',
    currency: 'CAD',
    SELECTORS,
    isOrdersListUrl,
    initContent,
    collectOrderNumbers,
    scrapeOrder,
    clickNextPage,
  };
})();

// Register with the shared registry. registry.js loads before this file in
// every context (importScripts order + content_scripts order + script tags),
// so ProviderRegistry is defined; the guard is a belt-and-suspenders no-op.
if (typeof ProviderRegistry !== 'undefined' && ProviderRegistry.register) {
  ProviderRegistry.register(WalmartCaProvider);
}
