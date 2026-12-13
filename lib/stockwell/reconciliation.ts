import { financialRows, isPosted, profit, round, roundQty, stock, total, type Store } from "./model";
import { getDashboardStore } from "./record-selectors";
import { createReportData } from "./reports";
import { cashStatement, tradeAt } from "./operations";
import { bankBalanceSummary } from "./bank-vouchers";
import { validateAccounts } from "./accounts";
import { validateJournals } from "./journals";
import { validateBanks } from "./bank-vouchers";
import { auditReportTables } from "./report-audit";

export type ReconciliationIssue = { check: string; record?: string; detail: string };

/** Checks one immutable saved snapshot; never repairs or rewrites business data. */
export function reconcileWorkspace(s: Store, through: string) {
  const issues: ReconciliationIssue[] = [];
  const flag = (check: string, detail: string, record?: string) => issues.push({ check, detail, record });
  const equal = (check: string, actual: number, expected: number) => {
    if (!Number.isFinite(actual) || !Number.isFinite(expected) || Math.abs(actual - expected) > 0.009)
      flag(check, `Expected ${expected}, got ${actual}`);
  };
  // All collections are checked, including modules with no activity today.
  const counts: Record<string, number> = {};
  for (const [name, records] of Object.entries(s)) {
    if (!Array.isArray(records)) continue;
    counts[name] = records.length;
    const ids = new Set<string>(), numbers = new Set<string>();
    for (const value of records) {
      if (!value || typeof value !== "object") continue;
      const record = value as unknown as Record<string, unknown>;
      if (typeof record.id === "string") {
        if (ids.has(record.id)) flag("duplicate-id", name, record.id);
        ids.add(record.id);
      }
      if (typeof record.number === "string" && record.number) {
        if (numbers.has(record.number)) flag("duplicate-number", name, record.number);
        numbers.add(record.number);
      }
      for (const key of ["amount", "qty", "cost", "price", "paid", "discount", "tax"])
        if (key in record && (typeof record[key] !== "number" || !Number.isFinite(record[key])))
          flag("invalid-number", `${name}.${key} must be finite`, typeof record.id === "string" ? record.id : undefined);
    }
  }
  for (const [name, validate] of [["accounts", validateAccounts], ["journals", validateJournals], ["banks", validateBanks]] as const) {
    try { validate(s); } catch (error) { flag(`${name}-validation`, error instanceof Error ? error.message : "Invalid records"); }
  }
  const dashboard = getDashboardStore(s);
  equal("catalog-count", dashboard.products.length, s.products.filter(p => !p.deletedAt).length);
  for (const product of dashboard.products) {
    const expected = roundQty(s.movements.filter(m => m.productId === product.id).reduce((sum, m) => sum + m.qty, 0));
    equal("stock-quantity", stock(dashboard, product.id), expected);
    if (expected < 0) flag("negative-stock", `Stock is ${expected}`, product.id);
  }
  for (const movement of s.movements)
    if (!s.products.some(p => p.id === movement.productId)) flag("orphan-movement", "Product does not exist", movement.id);
  for (const journal of s.journals || []) {
    if (journal.status !== "posted") continue;
    const debit = journal.lines.reduce((sum, line) => sum + line.debit, 0);
    const credit = journal.lines.reduce((sum, line) => sum + line.credit, 0);
    if (!Number.isFinite(debit) || !Number.isFinite(credit) || Math.round(debit * 100) !== Math.round(credit * 100))
      flag("unbalanced-journal", `Debit ${debit}, credit ${credit}`, journal.id);
  }
  for (const transfer of s.stockTransfers || []) {
    const out = s.movements.find(m => m.id === transfer.outMovementId);
    const incoming = s.movements.find(m => m.id === transfer.inMovementId);
    if (!out || !incoming || out.productId !== transfer.productId || incoming.productId !== transfer.productId ||
        out.qty !== -transfer.qty || incoming.qty !== transfer.qty ||
        out.locationId !== transfer.fromLocationId || incoming.locationId !== transfer.toLocationId)
      flag("stock-transfer", "Transfer does not have matching source and destination movements", transfer.id);
  }
  const options = { query: "", from: "", to: through, status: "All", paymentMethod: "All", reportContact: "", owner: true };
  for (const [reportName, trades] of [["Billing report", s.invoices], ["Sales report", s.invoices], ["Purchase report", s.purchases]] as const) {
    const expected = trades.map(t => tradeAt(s, t, through)).filter(t => isPosted(t) && t.date <= through);
    const references = new Set(expected.map(t => t.number));
    const report = createReportData(s, { ...options, report: reportName });
    const billRows = report.rows.filter(row => references.has(String(row[0])));
    equal(`${reportName}-bill-count`, billRows.length, expected.length);
    equal(`${reportName}-bill-total`, round(billRows.reduce((sum, row) => sum + Number(row[6]), 0)), round(expected.reduce((sum, t) => sum + total(t), 0)));
  }
  const inventoryReport = createReportData(dashboard, { ...options, report: "Inventory report" });
  equal("inventory-report-count", inventoryReport.rows.length, dashboard.products.length);
  inventoryReport.rows.forEach((row, index) => {
    const productId = inventoryReport.productIds?.[index];
    if (productId) equal(`inventory-report-stock:${productId}`, Number(row[9]), roundQty(s.movements.filter(m => m.productId === productId && m.date <= through).reduce((sum, m) => sum + m.qty, 0)));
  });
  const expenses = s.expenses.filter(e => e.date <= through);
  const expenseTotal = round(expenses.reduce((sum, e) => sum + e.amount, 0));
  const expenseReport = createReportData(s, { ...options, report: "Expense report" });
  equal("expense-report-count", expenseReport.rows.length, expenses.length);
  equal("expense-report-total", round(expenseReport.rows.reduce((sum, row) => sum + Number(row[4]), 0)), expenseTotal);
  equal("dashboard-expenses", profit(dashboard, "", through).expenses, expenseTotal);
  const monthStart = `${through.slice(0, 7)}-01`;
  equal("dashboard-month-expenses", profit(dashboard, monthStart, through).expenses,
    round(expenses.filter(e => e.date >= monthStart).reduce((sum, e) => sum + e.amount, 0)));
  const rows = financialRows(s).filter(r => r.date <= through);
  const cash = round(rows.reduce((sum, r) => sum + r.cash, 0));
  equal("cash-ledger-statement", cashStatement(s, "", through).closing, cash);
  const banks = bankBalanceSummary(s, through);
  equal("bank-breakdown", banks.total, round(banks.balances.reduce((sum, b) => sum + b.balance, banks.unassigned)));
  const inventoryValue = round(dashboard.products.reduce((sum, p) => sum + stock(dashboard, p.id) * p.cost, 0));
  if (!Number.isFinite(inventoryValue)) flag("inventory-value", "Current stock valuation is not finite");
  const reports = auditReportTables(s, through);
  for (const issue of reports.issues) flag("report-audit", `${issue.report}: ${issue.detail}`);
  return { through, status: issues.length ? "issues" : "passed", counts, reportCounts: reports.counts,
    totals: { catalogProducts: dashboard.products.length, expenseTotal, cash, bank: banks.total, inventoryValue }, issues };
}
