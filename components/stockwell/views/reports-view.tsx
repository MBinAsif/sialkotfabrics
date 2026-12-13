"use client";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { Badge, Field, Stat, Table } from "@/components/stockwell/ui";
import { csv } from "@/lib/stockwell/downloads";
import { applyLedgerRowDetails, downloadLedgerExcel, ledgerFileSlug } from "@/lib/stockwell/ledger-export";
import { money, type Store } from "@/lib/stockwell/model";
import { buildReportPrintHtml, reportPrintFilters } from "@/lib/stockwell/report-print";
import { reportNames, type ReportData } from "@/lib/stockwell/reports";
import { FileSpreadsheet, FileText } from "lucide-react";
import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
type Props = {
  owner: boolean;
  report: string;
  setReport: Dispatch<SetStateAction<string>>;
  setReportContact: Dispatch<SetStateAction<string>>;
  reportContact: string;
  reportProduct: string;
  setReportProduct: Dispatch<SetStateAction<string>>;
  ledgerMode?: "summary" | "detailed";
  setLedgerMode?: Dispatch<SetStateAction<"summary" | "detailed">>;
  from: string;
  to: string;
  s: Store;
  reportResult: ReportData;
  openPartyEntries?: (kind: "Customer" | "Supplier", contactId: string) => void;
  openProduct?: (productId: string) => void;
};
export function ReportsView({
  owner,
  report,
  setReport,
  setReportContact,
  reportContact,
  reportProduct,
  setReportProduct,
  ledgerMode = "summary",
  setLedgerMode,
  from,
  to,
  s,
  reportResult,
  openPartyEntries,
  openProduct,
}: Props) {
  const [expenseCategory, setExpenseCategory] = useState("All categories");
  const isLedgerReport = report === "Customer ledger" || report === "Supplier ledger";
  const selectedLedgerContactName = isLedgerReport && reportContact
    ? (report === "Supplier ledger" ? s.suppliers : s.customers).find(c => c.id === reportContact)?.name || ""
    : "";
  const exportFileName = selectedLedgerContactName
    ? ledgerFileSlug(`${report}-${selectedLedgerContactName}${ledgerMode === "detailed" ? "-detailed" : ""}`)
    : ledgerFileSlug(`${report}${isLedgerReport && ledgerMode === "detailed" ? "-detailed" : ""}`);
  const reportRows = report === "Expense report" && expenseCategory !== "All categories"
    ? reportResult.rows.filter(row => row[2] === expenseCategory)
    : reportResult.rows;
  const visibleReportColumns = reportResult.columns.map((column, index) => ({ column, index })).filter(({ column }) => !["Location", "Inventory location", "Store"].includes(column));
  const expenseCategoryTotals = report === "Expense report"
    ? reportRows.reduce<Record<string, number>>((totals, row) => {
        const category = String(row[2] ?? "Uncategorized");
        totals[category] = (totals[category] || 0) + (Number(row[4]) || 0);
        return totals;
      }, {})
    : {};
  const summary = (() => {
    const sum = (index: number) => reportRows.reduce((total, row) => total + (typeof row[index] === "number" ? Number(row[index]) : 0), 0);
    if (report === "Cash-sale report") return [
      { label: "Cash sales", value: String(reportRows.length) },
      { label: "Original total", value: money(sum(6)) },
      { label: "Paid", value: money(sum(8)) },
    ];
    if (["Billing report", "Sales report", "Credit-sale report", "Purchase report", "Receivables report", "Payables report"].includes(report)) return [
      { label: "Records", value: String(reportRows.length) },
      { label: "Original total", value: money(sum(6)) },
      { label: "Paid", value: money(sum(8)) },
      { label: "Balance", value: money(sum(9)) },
    ];
    if (report === "Expense report") return [{ label: "Expense entries", value: String(reportRows.length) }, { label: "Total expenses", value: money(sum(4)) }];
    if (report === "Inventory report") {
      const quantities = new Map<string, number>();
      reportRows.forEach(row => {
        const unit = String(row[10] || "piece");
        quantities.set(unit, (quantities.get(unit) || 0) + Number(row[9] || 0));
      });
      const byUnit = [...quantities].map(([unit, quantity]) => `${quantity.toLocaleString("en-PK")} ${unit}`).join(" · ") || "0";
      return [{ label: "Products", value: String(reportRows.length) }, { label: "Stock by unit", value: byUnit }, { label: "Recorded inventory value", value: money(sum(13)) }];
    }
    if (report === "Damage report") {
      const quantities = new Map<string, number>();
      reportRows.forEach(row => {
        const unit = String(row[5] || "piece");
        quantities.set(unit, (quantities.get(unit) || 0) + Number(row[4] || 0));
      });
      const damagedQuantity = [...quantities].map(([unit, quantity]) => `${quantity.toLocaleString("en-PK")} ${unit}`).join(" · ") || "0";
      return [
        { label: "Damage entries", value: String(reportRows.length) },
        { label: "Damaged quantity", value: damagedQuantity },
        { label: "Recorded damage value", value: money(sum(7)) },
      ];
    }
    if (report === "Product & inventory report") return [
      { label: "Products", value: String(reportRows.length) },
      { label: "Sold quantity by unit", value: [...reportRows.reduce<Map<string, number>>((units,row) => {
        const unit = String(row[3] || "piece");
        units.set(unit,(units.get(unit) || 0) + Number(row[9] || 0));
        return units;
      },new Map())].map(([unit,quantity]) => `${quantity.toLocaleString("en-PK")} ${unit}`).join(" · ") || "0" },
      { label: "Sales", value: money(sum(10)) },
      { label: "Gross profit", value: money(sum(12)) },
    ];
    if (["Profit & Loss Report", "Profit summary", "Income statement"].includes(report)) return reportResult.rows.map((row) => ({ label: String(row[0]), value: money(Number(row[1]) || 0) }));
    if (report === "Cash Flow / Fund Movement Report") {
      const value = (label: string, start = 1) => {
        const row = reportResult.rows.find(entry => entry[0] === label) || [];
        return row.slice(start).reduce<number>((sum, amount) => sum + (Number(amount) || 0), 0);
      };
      const closing = reportResult.rows.find(entry => entry[0] === "Closing balances") || [];
      return [
        { label: "Money received", value: money(value("Money received")) },
        { label: "Business expenses paid", value: money(value("Business expenses paid")) },
        { label: "Investor withdrawals", value: money(value("Investor withdrawals")) },
        { label: "Cash in drawer", value: money(Number(closing[1]) || 0) },
        { label: "Bank / wallet balances", value: money(value("Closing balances", 2)) },
      ];
    }
    if (report === "Cash-in-hand report" || report === "Cash-flow report") return reportResult.rows.filter((row) => ["Opening balance", "Receipts", "Payments", "Net movement", "Closing balance"].includes(String(row[0]))).map((row) => ({ label: String(row[0]), value: money(Number(row[1]) || 0) }));
    if (report === "Bank-balance report") return ["Opening", "Receipts", "Payments", "Closing"].map((label) => ({ label: `Total ${label.toLowerCase()}`, value: money(sum(reportResult.columns.indexOf(label))) }));
    if (report === "Trial balance") return [{ label: "Debit total", value: money(sum(3)) }, { label: "Credit total", value: money(sum(4)) }];
    if (report === "Balance sheet") return ["Asset", "Liability", "Equity"].map((type) => ({ label: `Total ${type.toLowerCase()}`, value: money(reportResult.rows.filter((row) => row[2] === type).reduce((total, row) => total + Number(row[3] || 0), 0)) }));
    if ((report === "Customer ledger" || report === "Supplier ledger") && reportResult.ledgerSummary) {
      const supplier = report === "Supplier ledger";
      const fmtSide = (signed: number) => signed === 0 ? "" : supplier ? (signed > 0 ? " Cr" : " Dr") : (signed > 0 ? " Dr" : " Cr");
      const opening = reportResult.ledgerSummary.opening;
      const closing = reportResult.ledgerSummary.closing;
      return [
        ...(from || opening !== 0 ? [{ label: "Opening balance", value: `${money(Math.abs(opening))}${fmtSide(opening)}` }] : []),
        { label: "Total debit", value: money(reportResult.ledgerSummary.totalDebit) },
        { label: "Total credit", value: money(reportResult.ledgerSummary.totalCredit) },
        { label: "Closing balance", value: `${money(Math.abs(closing))}${fmtSide(closing)}` },
      ];
    }
    return [{ label: "Entries", value: String(reportRows.length) }];
  })();
  function printReport() {
    const popup = window.open("", "_blank", "width=1100,height=800");
    if (!popup) {
      window.alert("Allow pop-ups to print this report.");
      return;
    }
    const filters = reportPrintFilters({
      report,
      expenseCategory,
      contactId: reportContact,
      productId: reportProduct,
      locationId: "",
      customers: s.customers,
      suppliers: s.suppliers,
      products: s.products,
      locations: s.locations || [],
    });
    const html = buildReportPrintHtml({
      report: isLedgerReport && ledgerMode === "detailed" ? `${report} (Detailed)` : report,
      from,
      to,
      filters,
      columns: visibleReportColumns.map(({ column }) => column),
      rows: reportRows.map(row => visibleReportColumns.map(({ index }) => row[index])),
      rowDetails: isLedgerReport ? reportResult.rowDetails : undefined,
      summary,
    });
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
    popup.focus();
  }
  return (
    <>
      <div className="report-toolbar">
        <div>
          <Field label="Report">
            <GlassSelect
              value={report}
              onValueChange={(e) => {
                setReport(e);
                setReportContact("");
              }}
            >
              {[...reportNames].filter(name => owner || name !== "Partner capital report").sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })).map((r) => (
                <option key={r}>{r}</option>
              ))}
            </GlassSelect>
          </Field>
          {report === "Expense report" && (
            <Field label="Expense category">
              <GlassSelect value={expenseCategory} onValueChange={setExpenseCategory}>
                <option value="All categories">All categories</option>
                {s.expenseCategories.map(item => <option key={item} value={item}>{item}</option>)}
              </GlassSelect>
            </Field>
          )}
          {["Customer business report", "Customer ledger", "Supplier ledger"].includes(report) && (
            <Field
              label={report === "Supplier ledger" ? "Supplier" : "Customer"}
            >
              <GlassSelect searchable searchPlaceholder={report === "Supplier ledger" ? "Search suppliers…" : "Search customers…"}
                value={reportContact}
                onValueChange={(e) => setReportContact(e)}
              >
                <option value="">All contacts</option>
                {(report === "Supplier ledger" ? s.suppliers : s.customers).map(
                  (c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ),
                )}
              </GlassSelect>
            </Field>
          )}
          {isLedgerReport && setLedgerMode && (
            <Field label="Ledger format">
              <GlassSelect
                aria-label="Ledger format"
                value={ledgerMode}
                onValueChange={(value) => setLedgerMode(value === "detailed" ? "detailed" : "summary")}
              >
                <option value="summary">Summary ledger</option>
                <option value="detailed">Detailed ledger (with items)</option>
              </GlassSelect>
            </Field>
          )}
        </div>
        <div className="report-actions">
          <button
            className="secondary-button"
            onClick={() => {
              const cols = visibleReportColumns.map(({ column }) => column);
              const rows = reportRows.map(row => visibleReportColumns.map(({ index }) => row[index]));
              csv(exportFileName, cols, isLedgerReport ? applyLedgerRowDetails(cols, rows, reportResult.rowDetails) : rows);
            }}
          >
            <FileText size={16} /> Download CSV
          </button>
          {isLedgerReport && (
            <button
              className="secondary-button"
              onClick={() => {
                const cols = visibleReportColumns.map(({ column }) => column);
                const rows = reportRows.map(row => visibleReportColumns.map(({ index }) => row[index]));
                const period = from || to ? ` · ${from || "Start"} to ${to || "Today"}` : "";
                const modeLabel = ledgerMode === "detailed" ? "Detailed · " : "";
                const title = `${report}${selectedLedgerContactName ? ` — ${selectedLedgerContactName}` : ""}${period} (${modeLabel}PKR)`;
                void downloadLedgerExcel({
                  title,
                  sheetName: report,
                  filename: exportFileName,
                  columns: cols,
                  rows: applyLedgerRowDetails(cols, rows, reportResult.rowDetails),
                });
              }}
            >
              <FileSpreadsheet size={16} /> Download Excel
            </button>
          )}
          <button className="secondary-button" onClick={printReport}>
            Print report
          </button>
        </div>
      </div>
      {["Stock movement report", "Stock aging report", "Product & inventory report", "Inventory report", "Damage report"].includes(report) && (
        <div className="form-grid report-product-filter">
        <Field label={report === "Damage report" ? "Filter by product" : "Product stock history"}>
          <GlassSelect aria-label="Filter report by product" value={reportProduct} onValueChange={setReportProduct}>
            <option value="">All products</option>
            {s.products.map((product) => <option key={product.id} value={product.id}>{product.name} · {product.sku}</option>)}
          </GlassSelect>
        </Field>
        </div>
      )}
      {report === "Expense report" && (
        <section className="stats-grid three" aria-label="Spending by expense category">
          {Object.entries(expenseCategoryTotals).map(([label, amount]) => <Stat key={label} label={label} value={money(amount)} detail="Spent in selected date range" />)}
          {!Object.keys(expenseCategoryTotals).length && <Stat label="Category spending" value={money(0)} detail="No expenses in this category for the selected period" />}
        </section>
      )}
      <div className={`stats-grid ${summary.length === 2 ? "two" : summary.length === 3 ? "three" : ""}`} aria-label={`${report} summary`}>
        {summary.map((item) => <Stat key={item.label} label={item.label} value={item.value} detail={["Trial balance", "Balance sheet", "Account aging report", "Inventory report", "Stock aging report"].includes(report) ? `Balances as of ${to || "today"}` : "For the selected report and date range"} />)}
      </div>
      <section className="card report-print-area">
        <div className="section-head">
          <div>
            <h2>{report}</h2>
            <p>
              {report === "Inventory report"
                ? `Stock valued at recorded purchase and movement costs as of ${to || "today"}. The start date does not affect this snapshot.`
                : report === "Damage report"
                  ? "Damaged stock recorded in Returns & Damage during the selected date range. Value uses the unit cost saved with each damage record."
                : ["Trial balance", "Balance sheet", "Account aging report", "Stock aging report"].includes(report)
                  ? "Point-in-time account balances through the end date. The start date does not affect this report."
                : report === "Product & inventory report"
                  ? "Sorted by units sold. Cost trend compares the latest purchase in the selected period with the most recent purchase cost before it. Sales margin is gross profit divided by sales."
                : report === "Daily cash sheet"
                  ? "One row per day in the selected date range, including days with no activity."
                : report === "Bank-balance report"
                  ? "Receipts includes all money added to the account. Sales receipts shows only money received from sales and customer payments. Payments shows money leaving the account."
                : report.includes("ledger")
                  ? "Chronological double-entry ledger with running Dr/Cr balance."
                  : ["Customer business report", "Billing report", "Sales report", "Purchase report", "Receivables report", "Payables report"].includes(report)
                    ? "Bills are selected by date range. Paid, return credit, balance, and status are calculated through the end date, or through today’s recorded activity when no end date is selected. Unapplied advances appear as separate credit rows in receivables and payables reports."
                    : "Figures reflect the selected date range."}{" "}
              Amounts in PKR.
            </p>
          </div>
          <Badge>{reportRows.length} rows</Badge>
        </div>
        <Table
          headers={visibleReportColumns.map(({ column }) => column)}
          rows={reportRows.map((r, rowIndex) =>
            visibleReportColumns.map(({ column, index }) => {
              const v = r[index];
              const kind = column === "Customer" ? "Customer" : column === "Supplier" ? "Supplier"
                : column === "Contact" ? reportResult.contactKinds?.[rowIndex] : undefined;
              const contactId = kind === "Customer" ? reportResult.customerIds?.[rowIndex]
                : kind === "Supplier" ? reportResult.supplierIds?.[rowIndex]
                  : reportResult.contactIds?.[rowIndex];
              const productId = reportResult.productIds?.[rowIndex];
              const details = column === "Particulars" ? reportResult.rowDetails?.[rowIndex] : undefined;
              return kind && contactId && openPartyEntries
                ? <button className="link" onClick={() => openPartyEntries(kind, contactId)}>{String(v)}</button>
                : column === "Product" && productId && openProduct
                ? <button type="button" className="link" onClick={() => openProduct(productId)}>{String(v)}</button>
                : details?.length
                ? <div>
                    <span>{String(v)}</span>
                    <ul className="ledger-item-details">{details.map((line, i) => <li key={i}>{line}</li>)}</ul>
                  </div>
                : typeof v === "number"
                ? v.toLocaleString("en-PK", {
                    maximumFractionDigits: ["Stock", "Quantity", "Quantity change", "Running balance", "Current stock", "Stock at cutoff", "Purchased quantity", "Sold quantity"].includes(column) ? 3 : 2,
                  })
                : String(v);
            }),
          )}
        />
      </section>
    </>
  );
}
