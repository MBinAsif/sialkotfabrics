import { today } from "./model";

export type ReportPrintSummaryItem = { label: string; value: string };
export type ReportPrintRecord = { id: string; name: string; company?: string; sku?: string };
export type ReportPrintFilterInput = {
  report: string;
  expenseCategory: string;
  contactId: string;
  productId: string;
  locationId: string;
  customers: ReportPrintRecord[];
  suppliers: ReportPrintRecord[];
  products: ReportPrintRecord[];
  locations: ReportPrintRecord[];
};

const contactReports = ["Customer business report", "Customer ledger", "Supplier ledger"];
const inventoryReports = ["Stock movement report", "Stock aging report", "Product & inventory report", "Inventory report", "Damage report"];

export function reportPrintFilters(input: ReportPrintFilterInput): string[] {
  const { report, expenseCategory, contactId, productId, locationId } = input;
  const filters: string[] = [];
  if (report === "Expense report" && expenseCategory !== "All categories") filters.push(`Category: ${expenseCategory}`);
  if (contactReports.includes(report) && contactId) {
    const contacts = report === "Supplier ledger" ? input.suppliers : input.customers;
    filters.push(`${report === "Supplier ledger" ? "Supplier" : "Customer"}: ${contacts.find(contact => contact.id === contactId)?.name || "Unknown contact"}`);
  }
  if (inventoryReports.includes(report) && productId) {
    const product = input.products.find(item => item.id === productId);
    filters.push(`Product: ${product ? [product.name, product.sku].filter(Boolean).join(" · ") : "Unknown product"}`);
  }
  if (inventoryReports.includes(report) && locationId) {
    filters.push(`Location: ${input.locations.find(location => location.id === locationId)?.name || "Unknown location"}`);
  }
  return filters;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]!);
}

export function buildReportPrintHtml(input: {
  report: string;
  from: string;
  to: string;
  filters: string[];
  columns: string[];
  rows: unknown[][];
  rowDetails?: (string[] | undefined)[];
  summary: ReportPrintSummaryItem[];
}): string {
  const { report, from, to, filters, columns, rows, rowDetails, summary } = input;
  const numericColumns = new Set(["Debit", "Credit", "Balance", "In", "Out", "Unit Cost", "Value", "Amount", "Amount (PKR)", "Opening", "Closing", "Receipts", "Payments"]);
  const formatCell = (value: unknown, column: string) => {
    if (value === "" || value === null || value === undefined) return "";
    if (typeof value === "number") {
      return value.toLocaleString("en-PK", {
        minimumFractionDigits: ["In", "Out"].includes(column) ? 0 : 2,
        maximumFractionDigits: ["In", "Out"].includes(column) ? 3 : 2,
      });
    }
    return String(value);
  };
  const rowHtml = rows.map((row, rowIndex) => {
    const isTotal = row.some(cell => cell === "Totals" || cell === "TOTAL");
    const isOpening = row.some(cell => cell === "Balance b/f");
    const cls = isTotal ? ' class="totals-row"' : isOpening ? ' class="opening-row"' : "";
    const details = rowDetails?.[rowIndex];
    return `<tr${cls}>${row.map((value, idx) => {
      const col = columns[idx];
      const text = escapeHtml(formatCell(value, col));
      const detailHtml = col === "Particulars" && details?.length
        ? `<ul class="item-details">${details.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
        : "";
      return `<td${numericColumns.has(col) ? ' class="num"' : ""}>${text}${detailHtml}</td>`;
    }).join("")}</tr>`;
  }).join("");
  const isLedger = report.toLowerCase().includes("ledger");
  const hasTotalsRow = rows.some(row => row.some(cell => cell === "Totals" || cell === "Totals / Closing balance"));
  const summaryHtml = (isLedger && hasTotalsRow) ? "" : summary.map(item => `<div class="summary-item"><span>${escapeHtml(item.label)}</span><strong>${escapeHtml(item.value)}</strong></div>`).join("");
  const filterHtml = filters.length ? filters.map(escapeHtml).join(" · ") : "None";
  const filterSection = isLedger && !filters.length ? "" : `<div class="filters"><strong>${isLedger ? "Account:" : "Applied filters:"}</strong>${filterHtml}</div>`;
  const summarySection = summaryHtml ? `<section class="summary-grid" aria-label="Report summary">${summaryHtml}</section>` : "";
  const eyebrowHtml = isLedger ? "" : `<div class="eyebrow">Retail operations · Report</div>`;
  const countHtml = isLedger ? "" : `<span class="count">${rows.length} ${rows.length === 1 ? "row" : "rows"}</span>`;
  let dateHtml: string;
  if (report === "Stock report") {
    dateHtml = `<span>Current stock value as of: ${escapeHtml(today())}</span>`;
  } else if (report === "Inventory report") {
    dateHtml = `<span>Recorded stock value as of: ${escapeHtml(to || today())}</span>`;
  } else if (["Stock aging report", "Trial balance", "Balance sheet", "Account aging report"].includes(report)) {
    dateHtml = `<span>As of: ${escapeHtml(to || today())}</span>`;
  } else {
    dateHtml = `<span>From: ${escapeHtml(from || "Any date")}</span><span>To: ${escapeHtml(to || "Any date")}</span>`;
  }
  const headings = columns.map(column => `<th${numericColumns.has(column) ? ' class="num"' : ""}>${escapeHtml(column)}</th>`).join("");
  const emptyRow = `<tr><td colspan="${Math.max(1, columns.length)}">No records match this report.</td></tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(report)} · Sialkot Fabrics</title><style>
    :root{color-scheme:light;--ink:#25212d;--muted:#70697a;--line:#e5e0e9;--accent:#786b88;--soft:#f6f4f8}*{box-sizing:border-box}body{margin:0;background:#f2eff5;color:var(--ink);font:14px/1.5 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.page{max-width:1200px;margin:44px auto;padding:0 28px}.toolbar{display:flex;align-items:center;justify-content:space-between;margin-bottom:18px;color:var(--muted);font-size:12px}.brand{font-weight:700;letter-spacing:.12em;text-transform:uppercase}.print-button{border:0;border-radius:10px;padding:10px 16px;background:var(--accent);color:#fff;font:600 13px inherit;cursor:pointer;box-shadow:0 4px 12px #33284420}.sheet{background:#fff;border:1px solid var(--line);border-radius:18px;padding:30px 34px;box-shadow:0 14px 40px #33284412}.eyebrow{color:var(--accent);font-size:10px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}.heading{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;padding-bottom:22px;border-bottom:1px solid var(--line)}h1{margin:5px 0 0;font-size:26px;line-height:1.2;letter-spacing:-.035em}.count{flex:none;padding:7px 11px;border:1px solid var(--line);border-radius:999px;background:var(--soft);color:var(--muted);font-size:11px}.meta{display:flex;flex-wrap:wrap;gap:8px 18px;margin:14px 0 8px;color:var(--muted);font-size:12px}.filters{margin:0 0 14px;color:var(--muted);font-size:11px}.filters strong{color:var(--ink);margin-right:6px}.summary-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:0 0 18px}.summary-item{display:grid;gap:4px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--soft)}.summary-item span{color:var(--muted);font-size:10px}.summary-item strong{font-size:14px;font-weight:700}table{width:100%;border-collapse:collapse;font-size:12px}thead{display:table-header-group}th,td{padding:10px 11px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th.num,td.num{text-align:right;font-variant-numeric:tabular-nums}th{background:#f7f5f9;color:#514a5a;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;border-top:1px solid var(--line)}tbody tr:nth-child(even){background:#fbfafc}tbody tr.opening-row td{font-style:italic;background:#f8f6fb}tbody tr.totals-row td{font-weight:700;border-top:2px solid #514a5a;border-bottom:2px double #514a5a;background:#f7f5f9}.item-details{margin:4px 0 0;padding:0 0 0 12px;list-style:none;color:var(--muted);font-size:10px;line-height:1.4}.item-details li{margin:1px 0}tbody tr:last-child td{border-bottom:0}tr{break-inside:avoid}.footer{margin-top:18px;padding-top:12px;border-top:1px solid var(--line);color:var(--muted);font-size:10px}@media screen and (max-width:700px){.page{margin:18px auto;padding:0 12px}.sheet{padding:20px 16px;overflow-x:auto}.heading{gap:12px}h1{font-size:21px}th,td{padding:8px;font-size:10px}}@page{size:A4 landscape;margin:12mm}@media print{body{background:#fff;font-size:10px}.page{max-width:none;margin:0;padding:0}.toolbar{display:none}.sheet{border:0;border-radius:0;padding:0;box-shadow:none}.heading{padding-bottom:12px}h1{font-size:20px}.meta{margin:8px 0 4px}.filters{margin-bottom:10px}.summary-grid{gap:6px;margin-bottom:12px}.summary-item{padding:7px 9px}th,td{padding:6px 7px;font-size:9px}.item-details{font-size:8px;line-height:1.3}.footer{margin-top:10px}}
    </style></head><body><main class="page"><div class="toolbar"><span class="brand">Sialkot Fabrics · Reports</span><button class="print-button" onclick="window.print()">Print report</button></div><article class="sheet"><div class="heading"><div>${eyebrowHtml}<h1>${escapeHtml(report)}</h1></div>${countHtml}</div><div class="meta">${dateHtml}</div>${filterSection}${summarySection}<table><thead><tr>${headings}</tr></thead><tbody>${rowHtml || emptyRow}</tbody></table><div class="footer">${isLedger ? "Amounts in PKR" : "Generated from Sialkot Fabrics · Amounts in PKR where applicable"}</div></article></main></body></html>`;
}
