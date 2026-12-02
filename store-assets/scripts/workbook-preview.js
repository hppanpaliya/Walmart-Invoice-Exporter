'use strict';

const Excel = require('exceljs');
const { buildDemoRecords } = require('./demo-seed');
const { loadSandbox } = require('../../tests/helpers/sandbox');
const { captureDownloads, blobBuffer } = require('../../tests/helpers/capture-downloads');

// Render the published column labels and values from a reopened, synthetic export.
module.exports = async function workbookPreview(css) {
  const s = loadSandbox({ scripts: ['utils.js'] });
  const downloads = captureDownloads(s);
  const invoices = buildDemoRecords({ months: 4, now: new Date(2026, 10, 30) })
    .filter(record => record.invoice).map(record => record.invoice);
  await s.convertMultipleOrdersToXlsx(invoices, Excel);
  const book = new Excel.Workbook();
  await book.xlsx.load(blobBuffer(downloads[0].blob));
  const sheet = book.getWorksheet('Orders');
  const columns = ['Order Number', 'Order Date', 'Items', 'Subtotal', 'Tax', 'Order Total'];
  const headers = sheet.getRow(1).values;
  const rows = sheet.getRows(2, 7).map((row, index) => {
    const cells = columns.map((header, i) => {
      const value = row.getCell(headers.indexOf(header)).value;
      const display = i >= 3 && typeof value === 'number' ? '$' + value.toFixed(2) : String(value ?? '');
      return `<td>${s.escapeHtml(display)}</td>`;
    });
    return `<tr><th>${index + 2}</th>${cells.join('')}</tr>`;
  });
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}
    main{height:100%;padding:45px 58px;background:#eff5fa;color:#162b3e}
    h1{font-size:52px;letter-spacing:-2px;line-height:1.05}p{font-size:23px;margin:12px 0 28px;color:#47586d}
    article{background:white;border:1px solid #b9c9cc;border-radius:12px;overflow:hidden;box-shadow:0 8px 32px #22334420}
    header{background:#205f4a;color:white;padding:16px 24px;font-size:22px;font-weight:600}
    table{width:100%;border-collapse:collapse;font-size:21px;font-variant-numeric:tabular-nums}
    th,td{padding:11px 14px;text-align:right;border:1px solid #dbe4e5}
    thead th{background:#deece6;font-weight:650}th:first-child{width:48px;color:#647873;background:#f1f4f2}
    td:nth-child(2),td:nth-child(3),thead th:nth-child(2),thead th:nth-child(3){text-align:left}
    td:last-child{font-weight:650}footer{padding:0 30px;background:#f4f6f5;border-top:1px solid #cad5d0;display:flex}
    footer span{font-size:21px;padding:11px 25px}footer span:first-child{background:white;color:#195f43;border-bottom:4px solid #23774f;font-weight:700}
    </style></head><body><main><h1>Your Walmart orders in Excel</h1>
    <p>One row per order. Open the Items tab for individual purchases.</p>
    <article><header>Walmart_Orders.xlsx</header><table><thead><tr><th>1</th>${columns.map(h => '<th>' + h + '</th>').join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table><footer>${book.worksheets.slice(0, 2).map(sh => '<span>' + sh.name + '</span>').join('')}</footer></article>
    </main></body></html>`;
};
