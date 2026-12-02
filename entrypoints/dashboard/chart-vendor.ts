/**
 * Chart.js vendor module for the dashboard (the first Vite-bundled code in
 * the strangler migration). The dashboard's page logic is still a classic
 * script (public/dashboard.page.js), so the interface is deliberately dumb:
 * expose the Chart constructor as window.Chart and announce readiness.
 * dashboard.page.js checks window.Chart defensively — if this module ever
 * fails to load, the CSS-bar chart fallback still renders.
 *
 * Module scripts are deferred, so this runs AFTER the classic scripts; the
 * wie-chart-ready event lets an already-painted page upgrade its chart.
 */
import Chart from 'chart.js/auto';

(window as unknown as { Chart: typeof Chart }).Chart = Chart;
window.dispatchEvent(new Event('wie-chart-ready'));

// The ZIP library is already used by ExcelJS. Fetch this chunk only for a receipt archive.
Object.assign(window, {
  async downloadReceiptZip(invoices: Array<{ orderNumber: string }>, filename: string) {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    for (const [index, invoice] of invoices.entries()) {
      const name = 'Order_' + encodeURIComponent(invoice.orderNumber) + '.pdf';
      if (zip.file(name)) throw new Error('Two receipts have the same file name. Select one account and try again.');
      zip.file(name, buildReceiptPdf(invoice));
      if (index % 25 === 24) await new Promise(resolve => setTimeout(resolve, 0));
    }
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    downloadBinaryFile(bytes, filename, 'application/zip');
  },
});

declare function buildReceiptPdf(invoice: { orderNumber: string }): Uint8Array;
declare function downloadBinaryFile(bytes: Uint8Array, filename: string, mimeType: string): void;
