"use client";
import { GlassSelect } from "@/components/stockwell/glass-select";
import type { InvoicePaper } from "@/lib/stockwell/invoice-pdf";
import {
  balance,
  advanceAppliedToTrade,
  excessHeldForTrade,
  isPosted,
  isPurchaseTrade,
  lineDiscount,
  paid,
  returned,
  round,
  subtotal,
  total,
  type Store,
  type Trade,
} from "@/lib/stockwell/model";
import { Boxes, Download, Printer, X } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
type Props = {
  setInvoice: Dispatch<SetStateAction<Trade | null>>;
  paper: InvoicePaper;
  setPaper: Dispatch<SetStateAction<InvoicePaper>>;
  pdfBusy: boolean;
  saveInvoicePdf: () => Promise<void>;
  pdfError: string;
  invoice: Trade;
  canIssueInvoice: boolean;
  cName: (id: string, supplier?: boolean) => string;
  s: Store;
  paymentStatus: (
    t: Trade
  ) => "Credit balance" | "Paid" | "Partial" | "Unpaid" | "Draft" | "Voided";
  pName: (id: string) => string;
  openProduct?: (productId: string) => void;
  preparedBy: string;
};
export function InvoicePreview({
  setInvoice,
  paper,
  setPaper,
  pdfBusy,
  saveInvoicePdf,
  pdfError,
  invoice,
  canIssueInvoice,
  cName,
  s,
  paymentStatus,
  pName,
  openProduct,
  preparedBy,
}: Props) {
  const isPurchase = isPurchaseTrade(invoice);
  return (
    <div className="invoice-overlay">
      <div className="invoice-controls">
        <button className="secondary-button" onClick={() => setInvoice(null)}>
          <X size={16} />
          Close
        </button>
        <div>
          <GlassSelect
            aria-label="Printer paper size"
            value={paper}
            onValueChange={(e) => setPaper(e as InvoicePaper)}
          >
            <option value="A4">Standard printer · A4</option>
            <option value="80mm">Receipt printer · 80 mm</option>
            <option value="58mm">Receipt printer · 58 mm</option>
            <option value="56mm">Receipt printer · 56 mm</option>
          </GlassSelect>
          <button
            className="secondary-button"
            disabled={pdfBusy || !isPosted(invoice) || !canIssueInvoice}
            onClick={saveInvoicePdf}
          >
            <Download size={17} />
            {pdfBusy ? "Preparing PDF…" : "Download PDF"}
          </button>
          <button
            className="primary"
            disabled={!isPosted(invoice) || !canIssueInvoice}
            onClick={() => { if (canIssueInvoice && isPosted(invoice)) window.print(); }}
          >
            <Printer size={17} />
            Print / Save PDF
          </button>
        </div>
      </div>
      {invoice.lines.some(line => !line.productSnapshot) && <div className="pdf-error" role="note">Current catalog details (legacy document): this bill predates saved product identity snapshots.</div>}
      {pdfError && (
        <div className="pdf-error" role="alert">
          {pdfError}
        </div>
      )}
      {!canIssueInvoice && <div className="pdf-error" role="alert">This bill has not been confirmed. Sync the saved bill before viewing, printing, or downloading its invoice.</div>}
      <style>{`@media print { @page { size: ${paper === "A4" ? "A4" : paper + " 297mm"}; margin: 0; } }`}</style>
      {canIssueInvoice && <article
        className={`print-sheet ${paper === "A4" ? "a4" : "receipt"}`}
        style={paper === "A4" ? {} : { width: paper }}
      >
        <div className="invoice-brand">
          <span className="brand-mark">
            <Boxes size={24} />
          </span>
          <h2>
            Sialkot Fabrics<span>.</span>
          </h2>
        </div>
        <div className="invoice-title">
          <h1>
            {invoice.status === "draft"
              ? "Draft · "
              : invoice.status === "void"
                ? "Voided · "
                : ""}
            {isPurchase ? "Purchase record" : "Invoice"}
          </h1>
          <div>
            <b>{invoice.number}</b>
            <span>{invoice.date}</span>
            {invoice.reference?.trim() && (
              <span>Ref / book no.: {invoice.reference.trim()}</span>
            )}
          </div>
        </div>
        {!!invoice.previousNumbers?.length && (
          <p className="field-help" role="note">
            Corrected reference: {invoice.previousNumbers.join(", ")} was already in use when this record synced. This copy uses {invoice.number}. If an earlier copy was issued, provide this corrected copy with it.
          </p>
        )}
        <div className="invoice-customer">
          <div>
            <small>
              {isPurchase ? "SUPPLIER" : "BILL TO"}
            </small>
            <b>
              {invoice.contactId
                ? cName(invoice.contactId, isPurchase)
                : invoice.walkInName ||
                  invoice.walkInCompany ||
                  "Walk-in customer"}
            </b>
            {!invoice.contactId && (
              <p>
                {[
                  invoice.walkInName,
                  invoice.walkInCompany,
                  invoice.walkInPhone,
                ]
                  .filter(Boolean)
                  .map((v) => (
                    <span key={v}>{v}</span>
                  ))}
              </p>
            )}
            {(isPurchase ? s.suppliers : s.customers)
              .filter((c) => c.id === invoice.contactId)
              .map((c) => (
                <p key={c.id}>
                  {[c.address, c.phone, c.email, c.ntn ? `NTN: ${c.ntn}` : ""]
                    .filter(Boolean)
                    .map((v, i) => (
                      <span key={i}>{v}</span>
                    ))}
                </p>
              ))}
          </div>
          <div>
            <small>PAYMENT</small>
            <b>{paymentStatus(invoice)}</b>
            <span>{invoice.method}</span>
          </div>
        </div>
        <table className="invoice-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>Colour</th>
              <th>Qty</th>
              <th>UOM</th>
              <th>Rolls</th>
              <th>Price</th>
              <th>Line total</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((l, i) => (
              <tr key={i}>
                <td>
                  {openProduct ? <button type="button" className="link" onClick={() => openProduct(l.productId)}>{l.productSnapshot?.name || pName(l.productId)}</button> : l.productSnapshot?.name || pName(l.productId)}
                  <small>
                    {l.productSnapshot?.sku || s.products.find((p) => p.id === l.productId)?.sku}
                  </small>
                </td>
                <td>{(l.productSnapshot ?? s.products.find((p) => p.id === l.productId))?.color || "—"}</td>
                <td>{l.qty}</td>
                <td>
                  {l.unit ||
                    s.products.find((p) => p.id === l.productId)?.unit ||
                    "piece"}
                </td>
                <td>{l.packageCount ?? "—"}</td>
                <td>{l.price.toFixed(2)}</td>
                <td>{round(l.qty * l.price - (l.discount || 0)).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="invoice-totals">
          {[
            ["Subtotal after line discounts", round(subtotal(invoice) - lineDiscount(invoice))],
            ["Bill discount", -invoice.discount],
            [
              `Tax (${invoice.tax}%)`,
              round(
                ((subtotal(invoice) - lineDiscount(invoice) - invoice.discount) *
                  invoice.tax) /
                  100
              ),
            ],
            ["Total (PKR)", total(invoice)],
            ["Return credit", -returned(s, invoice.id)],
            ["Paid at issue", invoice.paid],
            ...(excessHeldForTrade(s, invoice).received > 0 ? [["Total received at issue", round(invoice.paid + excessHeldForTrade(s, invoice).received)] as [string, number]] : []),
            ...(excessHeldForTrade(s, invoice).returned > 0 ? [["Excess returned", excessHeldForTrade(s, invoice).returned] as [string, number]] : []),
            ...(excessHeldForTrade(s, invoice).kept > 0 ? [["Excess kept as advance", excessHeldForTrade(s, invoice).kept] as [string, number]] : []),
            ...(excessHeldForTrade(s, invoice).appliedToOlderBills > 0 ? [["Excess applied to older invoices", excessHeldForTrade(s, invoice).appliedToOlderBills] as [string, number]] : []),
            ...(advanceAppliedToTrade(s, invoice.id) > 0 ? [["Advance applied", advanceAppliedToTrade(s, invoice.id)] as [string, number]] : []),
            ...(paid(s, invoice) - invoice.paid - advanceAppliedToTrade(s, invoice.id) > 0 ? [["Other payments", round(paid(s, invoice) - invoice.paid - advanceAppliedToTrade(s, invoice.id))] as [string, number]] : []),
            ["Total paid", paid(s, invoice)],
            ["Balance / credit", balance(s, invoice)],
          ].map(([label, value]) => (
            <div
              key={label}
              className={label === "Total (PKR)" ? "invoice-grand" : ""}
            >
              <span>{label}</span>
              <b>{Number(value).toFixed(2)}</b>
            </div>
          ))}
        </div>
        {invoice.notes?.trim() && (
          <div className="invoice-notes">
            <small>NOTES</small>
            <p>{invoice.notes.trim()}</p>
          </div>
        )}
        <div className="invoice-thanks">
          Thank you for your business.
          <small>Prepared by: {preparedBy}</small>
          <small>Generated with Sialkot Fabrics</small>
        </div>
      </article>}
    </div>
  );
}
