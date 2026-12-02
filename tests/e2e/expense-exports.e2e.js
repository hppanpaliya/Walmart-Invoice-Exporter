'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Excel = require('exceljs');
const fs = require('node:fs');
const JSZip = require('jszip');
const { launch, renderOrderList, clickAndCollectDownloads } = require('./helpers/harness');

test('date-scoped exports preserve business markings and separate order-level amounts', async () => {
  const { context, panel, extensionId, close } = await launch();
  try {
    await panel.evaluate(async () => {
      const invoice = {
        schemaVersion: CONSTANTS.ORDER_SCHEMA_VERSION, walmartExtractionVersion: CONSTANTS.WALMART_US_EXTRACTION_VERSION,
        orderDate: '2026-01-12', orderNumber: '42', orderTotal: '$60.00', tax: '$2.00',
        items: [{ productName: 'Demo paper', usItemId: '00091', quantity: '2.28', price: '$4.56' },
          { productName: 'Demo milk', usItemId: '8', quantity: '1', price: '$3.00' }],
        paymentMethodDetails: [{ brand: 'Visa', amount: '$40.00' }, { brand: 'Gift Card', amount: '$20.00' }],
      };
      await OrderDb.putInvoice('42', invoice);
      await OrderDb.putInvoice('43', { ...invoice, orderNumber: '43', orderDate: '2025-12-01' });
      await OrderDb.putInvoice('44', { ...invoice, orderNumber: '44', orderDate: '2026-01-11',
        paymentMethodDetails: [{ brand: 'Visa', amount: '$60.00', amountSource: 'order-total' }] });
      await chrome.storage.local.set({ wieCategoryAssignmentsV1: { 'WALMART_US::all-accounts': { 'id:00091': 'office-school' } } });
    });
    const page = await context.newPage();
    let zipRequests = 0;
    page.on('request', request => { if (/\/chunks\/jszip[^/]*\.js$/.test(request.url())) zipRequests++; });
    await page.goto(`chrome-extension://${extensionId}/dashboard.html#/exports`);
    await page.locator('[data-nav="exports"]').click();
    await page.selectOption('#reportPeriod', '2026-01');
    assert.equal(await page.locator('#expenseOrder option').count(), 2);
    await page.locator('[data-line="0"]').check();
    await page.waitForFunction(() => !document.querySelector('#businessWorkbook').disabled);
    const [download] = await clickAndCollectDownloads(page, '#businessWorkbook', 1);
    const book = new Excel.Workbook();
    await book.xlsx.readFile(download.path);
    const sheet = book.getWorksheet('Business items');
    assert.equal(sheet.rowCount, 2);
    assert.deepEqual(sheet.getRow(2).values.slice(1, 8), ['42', '2026-01-12', 'Demo paper', 2.28, 4.56, '00091', 'Office & school']);
    assert.equal(book.getWorksheet('Order-level amounts').getRow(2).getCell(4).value, 2);
    await page.selectOption('#reportTender', 'Visa');
    const [csv] = await clickAndCollectDownloads(page, '#bankReport', 1);
    const contents = fs.readFileSync(csv.path, 'utf8');
    assert.match(contents, /42,Visa,-40,\$60.00,/);
    assert.doesNotMatch(contents, /43,Visa/);
    assert.match(contents, /44,Visa,,\$60.00,Amount unavailable/);
    assert.equal(zipRequests, 0, 'the dashboard, Excel and CSV do not load the ZIP writer');
    const [archive] = await clickAndCollectDownloads(page, '#receiptArchive', 1);
    assert.equal(zipRequests, 1, 'the ZIP writer is fetched on demand');
    assert.equal(archive.name, 'Walmart_Receipts_2026-01.zip');
    const zip = await JSZip.loadAsync(fs.readFileSync(archive.path));
    assert.deepEqual(Object.keys(zip.files).sort(), ['Order_42.pdf', 'Order_44.pdf']);
    for (const name of Object.keys(zip.files)) assert.match(await zip.file(name).async('string'), /^%PDF/);
    await renderOrderList(panel, { orderNumbers: ['42'], additionalFields: {} });
    await panel.check('input[value="42"]');
    const [normal] = await clickAndCollectDownloads(panel, '#singleFileDownload', 1);
    const standard = new Excel.Workbook();
    await standard.xlsx.readFile(normal.path);
    assert.deepEqual(standard.getWorksheet('Items').getRow(2).values.slice(-2), ['00091', 'Office & school']);
    await page.reload();
    await page.locator('[data-nav="exports"]').click();
    await page.selectOption('#expenseOrder', '42');
    assert.equal(await page.locator('[data-line="0"]').isChecked(), true);
  } finally {
    await close();
  }
});
