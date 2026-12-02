'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { launch, ONLINE_ORDER } = require('./helpers/harness');
const root = path.join(__dirname, '..', '..');

test('scrapeOrder reads missing payments and verifies conflicting amounts against final charges', async () => {
  const { context, close } = await launch();
  try {
    const page = await context.newPage();
    await page.goto(`https://www.walmart.com/orders/${ONLINE_ORDER}`);
    await page.setContent(`<!doctype html><html><body>
      <div class="print-bill-bar-id">Order# ${ONLINE_ORDER}</div>
      <div class="print-bill-group"><div data-testid="itemtile-stack">
        <div class="print-item-title"><div data-testid="productName">Synthetic item</div></div>
        <div class="bill-item-quantity">Qty 1</div><div data-testid="line-price">$69.41</div>
      </div></div>
      <div class="print-bill-payment-section">
        <div class="bill-order-payment-info">
          <div class="flex items-center mb3"><img alt="Gift Card"><span aria-labelledby="card-description-0">Ending in 2468</span><span class="tr"></span></div>
          <div class="flex items-center mb3"><img alt="PayPal"><span aria-labelledby="card-description-1">Ending in 48QZ</span><span class="tr"></span></div>
        </div>
        <div class="bill-order-payment-spacing">
          <div class="justify-between"><span>Items</span><span>$65.00</span></div>
          <div class="justify-between"><span>Driver tip</span><span>$3.00</span></div>
          <div class="justify-between"><span>Refund</span><span>-$2.00</span></div>
          <div class="justify-between"><span>Total</span><span>$64.98</span></div>
        </div>
        <button id="charge-history" aria-label="Charge history">Charge history</button>
      </div>
      <div id="history" role="dialog" style="display:none">
        <button aria-label="Gift Card Ending in 2468">Gift Card</button>
        <button aria-label="PayPal Ending in 48QZ">PayPal</button>
        <button aria-label="close panel">Close</button>
        <section><h3>Viewing order charge history of Gift Card ending in 2468</h3><h4>Final charges</h4>
          <ul><li><h6>Order charge</h6><span>$19.07 11:26 AM</span></li>
          <li><h6>Refund</h6><span>-$2.00 11:27 AM</span></li></ul>
          <h4>Temporary holds</h4><ul><li><h6>Temporary hold</h6><span>$90.00</span></li></ul>
        </section>
        <section><h3>Viewing order charge history of PayPal Ending in 48QZ</h3><h4>Final charges</h4>
          <ul><li><h6>Order charge</h6><span>$50.34 11:26 AM</span></li>
          <li><h6>Driver tip</h6><span>$3.00 11:27 AM</span></li></ul>
          <h4>Temporary holds</h4><ul><li><h6>Temporary hold</h6><span>$100.00</span></li></ul>
        </section>
      </div>
      <script>document.querySelector('#charge-history').addEventListener('click', () => { document.querySelector('#history').style.display='block'; });
      document.querySelector('[aria-label="close panel"]').addEventListener('click', () => { document.querySelector('#history').style.display='none'; });</script>
    </body></html>`);
    for (const script of ['utils.js', 'providers/base.js', 'providers/registry.js', 'providers/walmart-us.js']) {
      await page.addScriptTag({ path: path.join(root, 'public', script) });
    }

    const scrape = () => page.evaluate(async () => {
      const provider = window.ProviderRegistry.getById('WALMART_US');
      const data = await provider.scrapeOrder({});
      return { data, drawerHidden: document.querySelector('#history').style.display === 'none' };
    });

    const result = await scrape();
    assert.equal(result.data.paymentSplit,
      'Posted charges (differ from invoice total) — Gift Card Ending in 2468: $17.07; PayPal Ending in 48QZ: $53.34');
    assert.equal(result.data.paymentSplitBasis, 'charge-history');
    assert.equal(result.data.extractionWarnings.length, 1);
    assert.match(result.data.extractionWarnings[0], /final charges/i);
    assert.equal(result.drawerHidden, true, 'scraping closes the drawer after reading it');
    // The order page still shows the gift card's original charge. The drawer
    // has its posted refund and the second tender's posted tip.
    await page.evaluate(() => {
      document.querySelector('.bill-order-payment-info .tr').textContent = '$19.07';
      document.querySelector('.bill-order-payment-spacing > :last-child > :last-child').textContent = '$70.41';
    });
    const adjusted = await scrape();
    assert.deepEqual(adjusted.data.paymentMethodDetails.map(method => method.amount), ['$17.07', '$53.34']);
    assert.deepEqual(adjusted.data.extractionWarnings, []);

    await page.evaluate(() => {
      document.querySelectorAll('.bill-order-payment-info .tr')[1].textContent = '$52.00';
    });
    const stated = await scrape();
    assert.deepEqual(stated.data.paymentMethodDetails.map(method => method.amount), ['$17.07', '$53.34']);
    assert.deepEqual(stated.data.extractionWarnings, []);

    // Some drawers label a credit "Refund" and show the amount unsigned.
    await page.evaluate(() => {
      document.querySelector('#history section li:nth-child(2) span').textContent = '$2.00';
      document.querySelectorAll('.bill-order-payment-info img')[1].alt = 'Debit';
      document.querySelectorAll('#history section h3')[1].textContent = 'Viewing order charge history of Debit Ending in 48QZ';
      document.querySelectorAll('.bill-order-payment-info .tr')[1].textContent = '';
    });
    const credit = await scrape();
    assert.deepEqual(credit.data.paymentMethodDetails.map(method => method.amount), ['$17.07', '$53.34']);
    assert.deepEqual(credit.data.extractionWarnings, []);

    // Same money, but no evidence which tender owns the refund.
    await page.evaluate(() => {
      document.querySelector('#history section h3').textContent = 'Viewing order charge history of Unknown';
      document.querySelectorAll('.bill-order-payment-info .tr')[1].textContent = '$52.00';
    });
    const ambiguous = await scrape();
    assert.deepEqual(ambiguous.data.paymentMethodDetails.map(method => method.amount), ['$19.07', '$52.00']);
    assert.match(ambiguous.data.extractionWarnings[0], /Payment split totals/);

    // Only the tip posted to the debit card. A displayed final charge is
    // still evidence even when that tender has no principal order charge.
    await page.evaluate(() => {
      document.querySelector('#history section h3').textContent = 'Viewing order charge history of Gift Card ending in 2468';
      document.querySelectorAll('.bill-order-payment-info .tr').forEach(el => { el.textContent = ''; });
      document.querySelectorAll('#history section')[1].querySelector('li').remove();
    });
    const tipOnly = await scrape();
    assert.deepEqual(tipOnly.data.paymentMethodDetails.map(method => method.amount), ['$17.07', '$3.00']);
    assert.equal(tipOnly.data.paymentSplitBasis, 'charge-history');

    await page.evaluate(() => { document.querySelectorAll('#history section')[1].remove(); });
    const absent = await scrape();
    assert.deepEqual(absent.data.paymentMethodDetails.map(method => method.amount), ['$17.07', '']);
    assert.match(absent.data.extractionWarnings[0], /per-tender amount/);

  } finally {
    await close();
  }
});

test('single PayPal tender uses the invoice total instead of cumulative partial charges', async () => {
  const { context, close } = await launch();
  try {
    const page = await context.newPage();
    await page.goto(`https://www.walmart.com/orders/${ONLINE_ORDER}`);
    await page.setContent(`<!doctype html><html><body>
      <div class="print-bill-bar-id">Order# ${ONLINE_ORDER}</div>
      <div class="print-bill-group"><div data-testid="itemtile-stack">
        <div class="print-item-title"><div data-testid="productName">Synthetic item</div></div>
        <div class="bill-item-quantity">Qty 1</div><div data-testid="line-price">$71.71</div>
      </div></div>
      <div class="print-bill-payment-section">
        <div class="bill-order-payment-info">
          <div class="flex items-center mb3"><img alt="PayPal"><span aria-labelledby="card-description-0">paypal@example.test</span><span class="tr"></span></div>
        </div>
        <div class="bill-order-payment-spacing">
          <div class="justify-between"><span>Items</span><span>$71.71</span></div>
          <div class="justify-between"><span>Driver tip</span><span>$1.00</span></div>
          <div class="justify-between"><span>Refund</span><span>-$0.01</span></div>
          <div class="justify-between"><span>Total</span><span>$74.26</span></div>
        </div>
        <button id="charge-history" aria-label="Charge history">Charge history</button>
      </div>
      <div id="history" role="dialog" style="display:none">
        <button aria-label="close panel">Close</button>
        <section><h3>Viewing order charge history of PayPal</h3><h4>Final charges</h4>
          <ul><li><h6>Order charge</h6><span>$92.50 5:41 PM</span></li>
          <li><h6>Refund</h6><span>-$3.07 5:43 PM</span></li>
          <li><h6>Items Edited</h6><span>-$3.10 5:43 PM</span></li>
          <li><h6>Order charge</h6><span>$3.24 5:44 PM</span></li>
          <li><h6>Driver tip</h6><span>$1.00 7:41 PM</span></li>
          <li><h6>Refund</h6><span>-$0.01 7:41 PM</span></li></ul>
        </section>
      </div>
      <script>document.querySelector('#charge-history').addEventListener('click', () => { document.querySelector('#history').style.display='block'; });
      document.querySelector('[aria-label="close panel"]').addEventListener('click', () => { document.querySelector('#history').style.display='none'; });</script>
    </body></html>`);
    for (const script of ['utils.js', 'providers/base.js', 'providers/registry.js', 'providers/walmart-us.js']) {
      await page.addScriptTag({ path: path.join(root, 'public', script) });
    }

    const result = await page.evaluate(async () => {
      const provider = window.ProviderRegistry.getById('WALMART_US');
      const data = await provider.scrapeOrder({});
      return { data, drawerHidden: document.querySelector('#history').style.display === 'none' };
    });

    assert.equal(result.data.orderTotal, '$74.26');
    assert.equal(result.data.paymentSplit, 'PayPal paypal@example.test: $74.26');
    assert.deepEqual(result.data.extractionWarnings, []);
    assert.equal(result.drawerHidden, true);
  } finally {
    await close();
  }
});
