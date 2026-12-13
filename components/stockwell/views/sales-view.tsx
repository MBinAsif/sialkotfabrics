"use client";
import { Badge, Stat, Table } from "@/components/stockwell/ui";
import { getPaymentStatus } from "@/lib/stockwell/record-selectors";
import { GlassSelect } from "@/components/stockwell/glass-select";
import {
  balance,
  money,
  paid,
  periodMatch,
  round,
  subtotal,
  today,
  total,
  type Store,
  type Trade,
} from "@/lib/stockwell/model";
import type { Dispatch, SetStateAction } from "react";
import type { InvoicePaper } from "@/lib/stockwell/invoice-pdf";
import { useRef } from "react";
import { useRecoverableState } from "../ui-state-recovery";
type Props = {
  from: string;
  to: string;
  setFrom: Dispatch<SetStateAction<string>>;
  setTo: Dispatch<SetStateAction<string>>;
  s: Store;
  invoices: Trade[];
  preparedBy: (id?: string, name?: string) => string;
  setInvoice: Dispatch<SetStateAction<Trade | null>>;
  setPaper: Dispatch<SetStateAction<InvoicePaper>>;
  openProduct?: (productId: string) => void;
  openPartyEntries?: (contactId: string) => void;
};

function LineValue({ label, values, openProduct }: { label: string; values: { product: string; productId?: string; value: string | number }[]; openProduct?: (productId: string) => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function show() {
    const popup = panel.current, button = trigger.current;
    if (!popup || !button) return;
    popup.showPopover();
    const anchor = button.getBoundingClientRect();
    const { width, height } = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))}px`;
    popup.style.top = `${anchor.bottom + height <= window.innerHeight - 8 ? anchor.bottom : Math.max(8, anchor.top - height)}px`;
  }
  return <div onMouseEnter={show} onMouseLeave={() => { if (!panel.current?.contains(document.activeElement)) panel.current?.hidePopover(); }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) panel.current?.hidePopover(); }}>
    <button ref={trigger} type="button" className="link purchase-value-trigger" onFocus={show} onClick={() => { show(); panel.current?.focus({ preventScroll: true }); }}>{label}</button>
    <div ref={panel} popover="auto" tabIndex={0} aria-label={`Sales ${label} by product`} className="purchase-values-popover"><table><thead><tr><th scope="col">Product</th><th scope="col">{label}</th></tr></thead><tbody>{values.map(({ product, productId, value }, index) => <tr key={index}><td>{productId && openProduct ? <button type="button" className="link" onClick={() => openProduct(productId)}>{product}</button> : product}</td><td>{value}</td></tr>)}</tbody></table></div>
  </div>;
}

function invoiceLineValues(trade: Trade, store: Store, openProduct?: (productId: string) => void) {
  const items = trade.lines.map(line => {
    const product = store.products.find(item => item.id === line.productId);
    const allocatedBillDiscount = subtotal(trade) ? round(trade.discount * line.qty * line.price / subtotal(trade)) : 0;
    return {
      productId: line.productId,
      product: line.productSnapshot?.name || product?.name || "Product no longer in this workspace",
      quantity: line.qty,
      unit: line.unit || product?.unit || "piece",
      gsm: (line.productSnapshot ?? product)?.gsm ?? "—",
      lineTotal: money(line.qty * line.price - (line.discount || 0) - allocatedBillDiscount),
    };
  });
  return [
    <LineValue label="Quantity" values={items.map(item => ({ product: item.product, productId: item.productId, value: item.quantity }))} openProduct={openProduct} />,
    <LineValue label="UOM" values={items.map(item => ({ product: item.product, productId: item.productId, value: item.unit }))} openProduct={openProduct} />,
    <LineValue label="GSM" values={items.map(item => ({ product: item.product, productId: item.productId, value: item.gsm }))} openProduct={openProduct} />,
    items.length === 1 ? <span>{items[0].lineTotal}</span> : <LineValue label="Line totals" values={items.map(item => ({ product: item.product, productId: item.productId, value: item.lineTotal }))} openProduct={openProduct} />,
  ];
}
export function SalesView({
  from,
  to,
  setFrom,
  setTo,
  s,
  invoices,
  preparedBy,
  setInvoice,
  setPaper,
  openProduct,
  openPartyEntries,
}: Props) {
  const [productId, setProductId] = useRecoverableState("sales.product-filter", "All");
  const selectedInvoices = productId === "All" ? invoices : invoices.filter((trade) => trade.lines.some((line) => line.productId === productId));
  const selectedLines = selectedInvoices.flatMap((trade) => trade.lines.filter((line) => productId === "All" || line.productId === productId).map((line) => ({ trade, line })));
  const quantityByUnit = new Map<string, number>();
  selectedLines.forEach(({ line }) => {
    const unit = line.unit || s.products.find(product => product.id === line.productId)?.unit || "piece";
    quantityByUnit.set(unit, (quantityByUnit.get(unit) || 0) + line.qty);
  });
  const quantitySummary = [...quantityByUnit].map(([unit, quantity]) => `${quantity.toLocaleString("en-PK")} ${unit}`).join(" · ") || "0";
  const selectedTradeIds = new Set(selectedInvoices.map(trade => trade.id));
  const selectedRevenue = round(selectedInvoices.reduce((sum, trade) => {
    const netLines = trade.lines.map(line => Math.max(0, line.qty * line.price - (line.discount || 0)));
    const netSubtotal = netLines.reduce((subtotal, value) => subtotal + value, 0);
    return sum + trade.lines.reduce((tradeSum, line, index) => {
      if (productId !== "All" && line.productId !== productId) return tradeSum;
      const billDiscount = netSubtotal ? trade.discount * netLines[index] / netSubtotal : 0;
      return tradeSum + netLines[index] - billDiscount;
    }, 0);
  }, 0) - s.returns.filter(entry => entry.kind === "Sales return" && selectedTradeIds.has(entry.tradeId) && periodMatch(entry.date, from, to) && (productId === "All" || entry.productId === productId)).reduce((sum, entry) => {
    const trade = selectedInvoices.find(item => item.id === entry.tradeId);
    return sum + entry.amount / (1 + (trade?.tax || 0) / 100);
  }, 0));
  return (
    <>
      <div className="filters">
        <GlassSelect aria-label="Filter sales by product" value={productId} onValueChange={setProductId}>
          <option value="All">All products</option>
          {s.products.map((product) => <option key={product.id} value={product.id}>{product.name}{product.gsm != null ? ` · ${product.gsm} GSM` : ""}</option>)}
        </GlassSelect>
      </div>
      <div className="period-tabs">
        {["All time", "Today", "This week", "This month"].map((label) => (
          <button
            key={label}
            className={
              (label === "All time" && !from && !to) ||
                (label === "Today" && from === today() && to === today())
                ? "selected"
                : ""
            }
            onClick={() => {
              const date = new Date(`${today()}T12:00:00Z`);
              if (label === "All time") {
                setFrom("");
                setTo("");
                return;
              }
              if (label === "This week")
                date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
              if (label === "This month") date.setUTCDate(1);
              setFrom(
                label === "Today" ? today() : date.toISOString().slice(0, 10),
              );
              setTo(today());
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="stats-grid three">
        <Stat
          label="Net sales"
          value={money(selectedRevenue)}
          detail="After discounts and returns, excluding tax"
          accent
        />
        <Stat
          label="Quantity sold"
          value={quantitySummary}
          detail="Original quantities grouped by unit"
        />
        <Stat
          label="Sales records"
          value={String(selectedInvoices.length)}
          detail="Every bill is recorded as a sale"
        />
      </div>
      <section className="card">
        <Table
          headers={[
            "Date",
            "Invoice",
            "Prepared by",
            "Customer",
            "Quantity",
            "UOM",
            "GSM",
            "Line totals",
            "Net total",
            "Status",
            "Paid",
            "Balance",
            "Ref / book no.",
          ]}
          rows={selectedInvoices.map(t => {
              const contact = s.customers.find(customer => customer.id === t.contactId);
              return [
                t.date,
                <button className="link" onClick={() => { setInvoice(t); setPaper("A4"); }}>
                  {t.number}
                  {!!t.reference?.trim() && <small>Ref: {t.reference.trim()}</small>}
                </button>,
                preparedBy(t.createdBy, t.createdByName),
                <div>{t.contactId && openPartyEntries
                  ? <button type="button" className="link" onClick={() => openPartyEntries(t.contactId!)}>{contact?.name || contact?.company || "Customer"}</button>
                  : contact?.name || contact?.company || [t.walkInName, t.walkInCompany].filter(Boolean).join(" · ") || "Walk-in customer"}</div>,
                ...invoiceLineValues(t, s, openProduct),
                money(total(t)),
                <Badge tone={t.status === "draft" ? "amber" : t.status === "void" ? "" : balance(s, t) === 0 ? "green" : "amber"}>{getPaymentStatus(s, t)}</Badge>,
                money(paid(s, t)),
                money(balance(s, t)),
                t.reference?.trim() || "—",
              ];
            })}
        />
      </section>
    </>
  );
}
