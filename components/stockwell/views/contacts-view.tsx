"use client";
import { Modal, Table } from "@/components/stockwell/ui";
import {
  balance,
  assignReturnNumbers,
  compareDatedNewestFirst,
  compareTradeNumbersNewestFirst,
  type Payment,
  availableAdvancePayments,
  contactBalance,
  isPosted,
  money,
  availableContactCredit,
  contactCreditBreakdown,
  returnNotesWithNumbers,
  type Contact,
  type Store,
  type Trade,
} from "@/lib/stockwell/model";
import { applyLedgerRowDetails, downloadLedgerExcel } from "@/lib/stockwell/ledger-export";
import { createReportData } from "@/lib/stockwell/reports";
import { FileSpreadsheet } from "lucide-react";
import type { Dispatch, JSX, SetStateAction } from "react";
import { useState } from "react";
type Props = {
  module: "Suppliers" | "Customers";
  s: Store;
  matches: (...values: unknown[]) => boolean;
  setDetailContact: Dispatch<SetStateAction<Contact | null>>;
  openDetailContact?: (contact: Contact) => void;
  setEditContact: Dispatch<SetStateAction<Contact | null>>;
  open: (name: string) => void;
  detailContact: Contact | null;
  detailTab: "history" | "ledger";
  setDetailTab: Dispatch<SetStateAction<"history" | "ledger">>;
  canAdjustCredit: boolean;
  canRecordPayment: boolean;
  canOpenLedger: boolean;
  basicHeaders: string[];
  tradeRows: (list: Trade[], supplier?: boolean) => (string | JSX.Element)[][];
  adjustCredit?: (contact: Contact) => void;
  recordPayment?: (contact: Contact, kind: "Customer" | "Supplier") => void;
  openLedger?: (kind: "Customer" | "Supplier", contactId: string) => void;
};
export function ContactsView({
  module,
  s,
  matches,
  setDetailContact,
  openDetailContact,
  setEditContact,
  open,
  detailContact,
  detailTab,
  setDetailTab,
  canAdjustCredit,
  canRecordPayment,
  canOpenLedger,
  recordPayment,
  openLedger,
  basicHeaders,
  tradeRows,
  adjustCredit,
}: Props) {
  const [exporting, setExporting] = useState(false);
  const [ledgerMode, setLedgerMode] = useState<"summary" | "detailed">("summary");
  const ledgerReport = detailContact
    ? createReportData(s, {
        query: "",
        from: "",
        to: "",
        status: "All",
        paymentMethod: "All",
        report: module === "Customers" ? "Customer ledger" : "Supplier ledger",
        reportContact: detailContact.id,
        ledgerMode,
      })
    : null;
  const detailKind = module === "Suppliers" ? "Supplier" : "Customer";
  const openBillBalance = detailContact
    ? (module === "Suppliers" ? s.purchases : s.invoices)
        .filter(t => t.contactId === detailContact.id && isPosted(t))
        .reduce((sum, trade) => sum + Math.max(balance(s, trade), 0), 0)
    : 0;
  const unappliedCredits = detailContact
    ? availableContactCredit(s, detailKind, detailContact.id)
    : 0;
  const reservedCredit = detailContact
    ? contactCreditBreakdown(s, detailKind, detailContact.id).reservedAmount
    : 0;
  const numberedReturns = detailContact ? assignReturnNumbers(s.returns) : [];
  const displayPaymentNotes = (payment: Payment) => returnNotesWithNumbers(payment, numberedReturns, true);
  async function downloadLedger() {
    if (!ledgerReport || !detailContact || exporting) return;
    setExporting(true);
    try {
      const kindLabel = module === "Customers" ? "Customer" : "Supplier";
      await downloadLedgerExcel({
        title: `${kindLabel} Ledger — ${detailContact.name} (${ledgerMode === "detailed" ? "Detailed · " : ""}PKR)`,
        sheetName: `${kindLabel} Ledger`,
        filename: `${kindLabel.toLowerCase()}-ledger-${detailContact.name}${ledgerMode === "detailed" ? "-detailed" : ""}`,
        columns: ledgerReport.columns,
        rows: applyLedgerRowDetails(ledgerReport.columns, ledgerReport.rows, ledgerReport.rowDetails),
      });
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
      <section className="card">
        <Table
          headers={[
            module === "Customers" ? "Customer / company" : "Supplier name",
            "Contact details",
            "Address",
            "Net account balance",
            "",
          ]}
          rows={(module === "Suppliers" ? s.suppliers : s.customers).slice().reverse()
            .filter((c) => matches(c.name, c.company, c.phone, c.mobile, c.email, c.address, c.ntn, c.contactPerson, c.salesTaxNumber, c.description))
            .map((c) => [
              <button className="link" onClick={() => { setDetailTab("history"); (openDetailContact || setDetailContact)(c); }}>
                {c.name}
                {c.company && <small>{c.company}</small>}
                {c.ntn && <small>NTN: {c.ntn}</small>}
                {c.salesTaxNumber && <small>Sales tax: {c.salesTaxNumber}</small>}
              </button>,
              <>
                {c.phone || "—"}
                <small>{c.mobile}</small>
                <small>{c.email}</small>
              </>,
              c.address || "—",
              money(
                contactBalance(
                  s,
                  module === "Suppliers" ? "Supplier" : "Customer",
                  c.id,
                ),
              ),
              <button
                className="link"
                onClick={() => {
                  setEditContact(c);
                  open("Contact");
                }}
              >
                Edit profile
              </button>,
            ])}
        />
      </section>
      {detailContact && (
        <Modal title={detailContact.name} eyebrow={module === "Customers" ? "CUSTOMER PROFILE" : "SUPPLIER PROFILE"} close={() => setDetailContact(null)}>
          <div className="section-head">
            <div>
              <p>
                {[detailContact.company, detailContact.contactPerson, detailContact.phone, detailContact.mobile, detailContact.email, detailContact.address, detailContact.ntn ? `NTN: ${detailContact.ntn}` : "", detailContact.salesTaxNumber ? `Sales tax: ${detailContact.salesTaxNumber}` : "", detailContact.description].filter(Boolean).join(" · ") || "No optional details provided."}
              </p>
            </div>
          </div>
          <div className="contact-detail-tabs" role="tablist" aria-label="Contact details">
            <button className={detailTab === "history" ? "primary" : "secondary-button"} onClick={() => setDetailTab("history")} role="tab" aria-selected={detailTab === "history"}>Invoices & payments</button>
            <button className={detailTab === "ledger" ? "primary" : "secondary-button"} onClick={() => setDetailTab("ledger")} role="tab" aria-selected={detailTab === "ledger"}>Business ledger</button>
          </div>
          <div className="contact-balance-summary">
            <div><small>{module === "Suppliers" ? "Payable balance · entire supplier account" : "Net account balance"}</small><strong>{money(contactBalance(s, detailKind, detailContact.id))}</strong><span>{module === "Suppliers" ? "Total amount owed after posted payments and credits" : "After settled payments and credits"}</span></div>
            <><div><small>{module === "Suppliers" ? "Open purchase balances" : "Open bill balances"}</small><strong>{money(openBillBalance)}</strong><span>{module === "Suppliers" ? "Outstanding on individual purchases" : "Outstanding on individual bills"}</span></div>
              <div><small>Available credit</small><strong>{money(unappliedCredits)}</strong><span>Credit available to apply to bills</span></div></>
          </div>
          {!!reservedCredit && <p className="contact-balance-explainer" role="note">{money(reservedCredit)} is reserved by pending refund cheques. It remains part of settled account credit until the cheque clears.</p>}
          {module === "Suppliers" && ledgerReport?.contactSummary && <p className="contact-balance-explainer" role="note">Calculation: purchases after returns {money(ledgerReport.contactSummary.business)} minus recorded payments and cheque adjustments {money(ledgerReport.contactSummary.payments)} = {money(Math.abs(ledgerReport.contactSummary.outstanding))} {ledgerReport.contactSummary.outstanding < 0 ? "credit available with the supplier" : "still payable to the supplier"}.</p>}
          <p className="contact-balance-explainer" role="note">{module === "Suppliers"
            ? "This is the total payable for the supplier’s whole account. Use this amount when recording a payment; individual purchase bills remain available below for reference."
            : "The net account balance is the overall amount due after credits. Unapplied credits reduce that total but are not assigned to a specific bill yet."}</p>
          {detailTab === "history" ? <>
            <h3>{module === "Suppliers" ? "Purchase history" : "Billing & sales history"}</h3>
            {unappliedCredits !== 0 && <p className="form-hint contact-advance-note">{module === "Suppliers"
              ? "Purchase bill balances stay bill-specific. Account-level payments, advances, and forwarded cheques reduce the payable balance above without being assigned to one bill."
              : "Bill balances are shown per bill. Unapplied credits reduce the net account balance above, but remain separate until matched to a bill."}</p>}
            <div className="contact-table-scroll">
              <Table
                headers={module === "Suppliers" ? ["Purchase", "Created at", "Date", "Prepared by", "Supplier", "Quantity", "UOM", "Rate", "Line total", "Net total", "Status", "Paid", "Bill balance", ""] : basicHeaders}
                rows={tradeRows((module === "Suppliers" ? s.purchases : s.invoices).filter(t => t.contactId === detailContact.id).slice().reverse().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || compareTradeNumbersNewestFirst(a, b)), module === "Suppliers")}
              />
            </div>
            <h3>Payment history</h3>
            <div className="contact-table-scroll">
              <Table
                headers={["Date", "Reference", "Amount", "Method", "Notes"]}
                rows={[
                  ...(module === "Suppliers" ? s.purchases : s.invoices).filter(t => isPosted(t) && t.contactId === detailContact.id && t.paid > 0).map(t => ({ date: t.date, createdAt: t.createdAt, number: t.number, row: [t.date, t.number, money(t.paid), t.method, "Paid at creation"] })),
                  ...s.payments.filter(p => p.contactId === detailContact.id).flatMap(p => p.creditApplication && p.allocations?.length
                    ? p.allocations.map(allocation => {
                        const ref = [...s.invoices, ...s.purchases].find(t => t.id === allocation.tradeId)?.number || "Credit allocation";
                        return { date: p.date, createdAt: p.createdAt, number: ref, row: [p.date, ref, money(allocation.amount), "Credit adjustment", displayPaymentNotes(p)] };
                      })
                    : p.advanceApplication
                      ? [{ date: p.date, createdAt: p.createdAt, number: p.voucherNumber || "", row: [p.date, `Advance applied · ${[...s.invoices, ...s.purchases].find(t => t.id === p.tradeId)?.number || "bill"}`, money(p.amount), "Advance applied", displayPaymentNotes(p)] }]
                      : [{ date: p.date, createdAt: p.createdAt, number: p.voucherNumber || "", row: [p.date, p.accountLevel ? "Supplier account payment" : p.advance && !p.tradeId ? `${detailKind} advance payment · ${money(availableAdvancePayments(s, detailKind, detailContact.id).find(advance => advance.payment.id === p.id)?.amount || 0)} remaining` : [...s.invoices, ...s.purchases].find(t => t.id === p.tradeId)?.number || "", money(p.amount), p.method, displayPaymentNotes(p)] }]),
                  ...(module === "Suppliers" ? (s.crossCheques || []).filter(c => c.destinationKind === "Supplier" && c.destinationId === detailContact.id).map(c => {
                    const source = s.payments.find(p => p.id === c.sourcePaymentId);
                    const chequeReference = source?.chequeNumber || source?.chequeBank || "Customer cheque";
                    return { date: c.date, createdAt: source?.createdAt, number: source?.chequeNumber || "", row: [c.date, "Forwarded customer cheque", money(c.amount), `Cheque · ${c.status}`, `${chequeReference}${c.notes ? ` · ${c.notes}` : ""}`] };
                  }) : []),
                ].reverse().sort(compareDatedNewestFirst).map(entry => entry.row)}
              />
            </div>
          </> : <>
            <div className="section-head">
              <div><h3>{module === "Customers" ? "Customer ledger" : "Supplier ledger"}</h3><p>Chronological account statement in PKR.</p></div>
              <div className="contact-ledger-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setLedgerMode(mode => mode === "summary" ? "detailed" : "summary")}
                >
                  {ledgerMode === "summary" ? "Show detailed (with items)" : "Show summary"}
                </button>
                <button className="secondary-button" disabled={!canRecordPayment} title={!canRecordPayment ? "Payments access is required to record a payment." : undefined} onClick={() => recordPayment?.(detailContact, detailKind)}>{detailKind === "Customer" ? "Record receipt" : "Record payment"}</button>
                <button className="secondary-button" disabled={!canAdjustCredit} title={!canAdjustCredit ? "Payments access is required to adjust credit." : undefined} onClick={() => adjustCredit?.(detailContact)}>Adjust credit</button>
                <button className="secondary-button" onClick={() => void downloadLedger()} disabled={exporting}><FileSpreadsheet size={16} /> {exporting ? "Preparing Excel…" : "Download Excel"}</button>
                {canOpenLedger && <button className="secondary-button" onClick={() => openLedger?.(detailKind, detailContact.id)}>Open ledger report</button>}
              </div>
            </div>
            <div className="contact-table-scroll">
              <Table
                headers={ledgerReport?.columns || []}
                rows={(ledgerReport?.rows || []).map((row, rowIndex) =>
                  row.map((value, colIndex) => {
                    const details = ledgerReport?.columns[colIndex] === "Particulars"
                      ? ledgerReport.rowDetails?.[rowIndex]
                      : undefined;
                    if (details?.length) {
                      return (
                        <div>
                          <span>{String(value)}</span>
                          <ul className="ledger-item-details">{details.map((line, i) => <li key={i}>{line}</li>)}</ul>
                        </div>
                      );
                    }
                    return value === ""
                      ? ""
                      : typeof value === "number"
                        ? value.toLocaleString("en-PK", { maximumFractionDigits: 2 })
                        : String(value);
                  }),
                )}
              />
            </div>
          </>}
        </Modal>
      )}
    </>
  );
}
