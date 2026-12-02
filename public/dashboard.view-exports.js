/** On-device exports of saved invoices in the selected Walmart account/site. */
(() => {
  'use strict';

  async function writeExpenses(records, assignments, Excel) {
    const book = new Excel.Workbook();
    const lines = book.addWorksheet('Business items');
    lines.columns = [
      ['Order Number', 'order'], ['Order Date', 'date'], ['Product Name', 'name'], ['Qty', 'qty'],
      ['Line Amount', 'amount'], ['Walmart Item ID', 'id'], ['Budget Category', 'category'], ['Fulfillment', 'fulfillment'],
    ].map(([header, key]) => ({ header, key, width: key === 'name' ? 48 : 21 }));
    const charges = book.addWorksheet('Order-level amounts');
    charges.addRow(['Order Number', 'Order Date', 'Order Total', 'Tax', 'Delivery Charges', 'Bag Fee', 'Tip',
      '3 Hours or Less Fee', 'Returned 3 Hours or Less Fee', 'Refund', 'Other Adjustments']);
    for (const record of records) {
      if (!record.businessLines?.length) continue;
      const o = record.invoice;
      const marked = new Set(record.businessLines);
      const selected = purchaseLines(o).filter(line => marked.has(line.key));
      if (!selected.length) continue;
      const date = dashboardRecordDate(record) || '';
      for (const { item } of selected) {
        lines.addRow({ order: record.orderNumber, date, name: item.productName, qty: excelNumber(item.quantity),
          amount: excelNumber(item.price), id: String(item.usItemId || ''),
          category: assignedBudgetCategory(assignments, record.provider, record.accountKey, item), fulfillment: item.fulfillment || '' });
      }
      charges.addRow([record.orderNumber, date, ...[o.orderTotal, o.tax, o.deliveryCharges, o.bagFee, o.tip,
        o.threeHoursOrLessFee, o.returnedThreeHoursOrLessFee, o.refund].map(excelNumber), formatFinancialAdjustments(o.financialAdjustments)]);
    }
    if (lines.rowCount < 2) throw new Error('Mark at least one item as Business in this date range.');
    charges.columns.forEach(col => { col.width = 23; });
    for (const sheet of [lines, charges]) polishWorksheet(sheet);
    await downloadWorkbook(book, 'Walmart_Business_Expenses.xlsx');
  }

  const scripts = new Map();
  function loadScript(file) {
    if (!scripts.has(file)) {
      scripts.set(file, new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = chrome.runtime.getURL(file);
        el.onload = resolve;
        el.onerror = () => { scripts.delete(file); reject(new Error('Could not load the export writer. Please retry.')); };
        document.head.appendChild(el);
      }));
    }
    return scripts.get(file);
  }

  let selectedOrder = '';
  let from = '';
  let until = '';
  let period = '';
  let busy = false;
  function render(ctx) {
    const root = document.getElementById('viewExports');
    if (!root || busy) return;
    if (ctx.combined) {
      root.innerHTML = '<section class="card"><h2>Exports</h2><p>Select one Walmart site to export amounts in its currency.</p></section>';
      return;
    }
    const esc = ctx.escapeHtml;
    const records = ctx.records || [];
    const dated = records.map(record => ({ record, date: dashboardRecordDate(record) || '' }));
    const periods = new Set();
    for (const { date } of dated) if (date) { periods.add(date.slice(0, 4)); periods.add(date.slice(0, 7)); }
    const inRange = dated.filter(({ date }) => (!from || date >= from) && (!until || (date && date <= until)));
    const saved = inRange.filter(({ record }) => ctx.recordIsMeasured(record)).sort((a, b) => b.date.localeCompare(a.date)).map(x => x.record);
    const record = saved.find(r => r.orderNumber === selectedOrder) || saved[0];
    selectedOrder = record?.orderNumber || '';
    const entries = purchaseLines(record?.invoice);
    const marked = new Set(record?.businessLines || []);
    const selectedCount = saved.reduce((n, r) => n + (r.businessLines?.length || 0), 0);
    const disabled = saved.length ? '' : ' disabled';
    root.innerHTML = `<section class="card"><h2>Export saved invoices</h2>
      <div class="expense-controls"><label>Period <select id="reportPeriod"><option value="">All dates or custom</option>${[...periods].sort().reverse().map(p =>
        `<option ${p === period ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
      <label>From <input id="reportFrom" type="date" value="${esc(from)}"></label>
      <label>Through <input id="reportUntil" type="date" value="${esc(until)}"></label></div>
      <p>${saved.length} saved invoices in range. ${inRange.length - saved.length} summary-only orders. Fetch missing invoices in Orders.</p>
      <div id="reportDownloads" class="expense-controls"></div></section>
      <section class="card"><h2>Business expenses</h2>
      <label>Order <select id="expenseOrder"${disabled}>${saved.map(r => `<option value="${esc(r.orderNumber)}" ${r === record ? 'selected' : ''}>${esc(dashboardRecordDate(r) || '')} · ${esc(r.orderNumber)}</option>`).join('')}</select></label>
      <p>Check business purchases. Unchecked lines are personal. The workbook lists tax and fees separately for each order.</p>
      <div class="expense-lines">${entries.map(({ item, key }, i) => `<label><input type="checkbox" data-line="${i}" ${marked.has(key) ? 'checked' : ''}> ${esc(item.productName || 'Item')} · ${esc(item.price || 'Price unavailable')}</label>`).join('')}</div>
      <button class="btn btn-primary" id="businessWorkbook" ${selectedCount ? '' : 'disabled'}>Export business items to Excel (${selectedCount})</button>
      </section><p role="status" id="reportStatus"></p>`;
    const find = id => root.querySelector('#' + id);
    find('reportPeriod').onchange = e => {
      period = e.target.value;
      from = period ? period + (period.length === 4 ? '-01-01' : '-01') : '';
      until = !period ? '' : period.length === 4 ? period + '-12-31' :
        period + '-' + new Date(Number(period.slice(0, 4)), Number(period.slice(5)), 0).getDate();
      render(ctx);
    };
    for (const id of ['reportFrom', 'reportUntil']) find(id).onchange = () => {
      from = find('reportFrom').value; until = find('reportUntil').value; period = '';
      render(ctx);
    };
    find('expenseOrder').onchange = e => { selectedOrder = e.target.value; render(ctx); };
    const run = async (fn, success, redraw = false) => {
      if (busy) return;
      busy = true;
      root.inert = true;
      try {
        await fn();
        if (redraw) { busy = false; render(ctx); }
        find('reportStatus').textContent = success;
      } catch (e) {
        busy = false; render(ctx);
        find('reportStatus').textContent = e.message || 'Could not finish. Please try again.';
      } finally { busy = false; root.inert = false; }
    };
    root.querySelectorAll('[data-line]').forEach(box => {
      box.onchange = () => run(async () => {
        record.businessLines = await OrderDb.setBusinessLine(record, entries[Number(box.dataset.line)].key, box.checked);
      }, 'Purchase choice saved.', true);
    });
    find('businessWorkbook').onclick = () => run(async () => {
      await loadScript('exceljs.bare.min.js');
      const key = CONSTANTS.STORAGE_KEYS.CATEGORY_ASSIGNMENTS;
      const stored = await ctx.storageGet([key]);
      await writeExpenses(saved, stored[key] || {}, window.ExcelJS);
    }, 'Business workbook exported.');
  }
  WIEDash.registerView('exports', { render });
})();
