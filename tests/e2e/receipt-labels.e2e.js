'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { launch, collectOrders, renderOrderList, clickAndCollectDownloads, INSTORE_ORDER } = require('./helpers/harness');

test('packaged CSV export keeps a long in-store ID and separates purchase headings from statuses (#22)', async () => {
  const heading = 'Jun 18, 2026 purchase';
  const statuses = [heading, 'Shopped', 'Delivered on Jun 19, 2026'];
  const order = {
    id: INSTORE_ORDER, isInStore: true, shortTitle: heading,
    priceDetails: { grandTotal: { displayValue: '$6.00' } },
    groups_2101: statuses.map((_, i) => ({
      status: { message: heading },
      categories: [{ type: 'REGULAR', items: [{ name: 'Demo line ' + i, quantity: 1, priceInfo: { linePrice: { displayValue: '$2.00' } } }] }],
    })),
  };
  const detailHtml = `<!doctype html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { initialData: { data: { order } } } } })}</script>
    <div class="print-bill-date">${heading}</div>
    ${statuses.map((status, i) => `<section data-testid="orderInfoCard"><h2>${status}</h2>
      <div class="print-bill-group"><div data-testid="itemtile-stack">
      <div class="print-item-title"><span data-testid="productName">Demo line ${i}</span></div>
      <div class="bill-item-quantity">Qty 1</div><span data-testid="line-price">$2.00</span>
      </div></div></section>`).join('')}`;
  const { panel, close } = await launch({ mockOptions: { detailHtml } });
  try {
    await renderOrderList(panel, await collectOrders(panel));
    await panel.check(`input[value="${INSTORE_ORDER}"]`);
    await panel.selectOption('#exportFormat', 'csv');
    const files = await clickAndCollectDownloads(panel, '#singleFileDownload', 2, 45000);
    const items = fs.readFileSync(files.find(file => /_Items\.csv$/.test(file.name)).path, 'utf8');
    const lines = items.trimEnd().split(/\r?\n/);
    assert.equal(lines.length, 4);
    assert.ok(lines[1].startsWith(INSTORE_ORDER + ',"Jun 18, 2026",Demo line 0,1,2,,'));
    assert.ok(lines[2].startsWith(INSTORE_ORDER + ',"Jun 18, 2026",Demo line 1,1,2,Shopped,'));
    assert.ok(lines[3].includes(',"Delivered on Jun 19, 2026",'));
    assert.doesNotMatch(items, /2026 purchase/);
  } finally {
    await close();
  }
});
