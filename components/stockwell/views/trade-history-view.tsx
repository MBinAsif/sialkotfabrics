"use client";
import { Badge, Table } from "@/components/stockwell/ui";
import { balance, money, returned, total, type Product, type Store, type Trade } from "@/lib/stockwell/model";
import type { JSX } from "react";
import { Paperclip } from "lucide-react";
import { attachmentDownloadUrl } from "@/lib/stockwell/attachment-client";
import { useState } from "react";
import { TradeItemValues as PurchaseValues } from "@/components/stockwell/trade-item-values";
type Props = {
  module: "Purchases" | "Billing";
  invoices: Trade[];
  purchases: Trade[];
  products: Product[];
  s: Store;
  openProduct?: (productId: string) => void;
  basicHeaders: string[];
  tradeRows: (list: Trade[], supplier?: boolean) => (string | JSX.Element)[][];
};

const quantityFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 6 });


function tradeLineValues(trade: Trade, products: Map<string, Product>, onProduct?: (productId: string) => void) {
  const items = trade.lines.map(line => {
    const product = products.get(line.productId);
    return {
      productId: line.productId,
      product: line.productSnapshot?.name || product?.name || "Product no longer in this workspace",
      quantity: quantityFormat.format(line.qty),
      unit: line.unit || product?.unit || "piece",
      gsm: (line.productSnapshot ?? product)?.gsm ?? "—",
      total: money(line.qty * line.price - (line.discount || 0)),
    };
  });
  return [
    <PurchaseValues label="Quantity" values={items.map(item => ({ product: item.product, productId: item.productId, value: item.quantity }))} onProduct={onProduct} />,
    <PurchaseValues label="UOM" values={items.map(item => ({ product: item.product, productId: item.productId, value: item.unit }))} onProduct={onProduct} />,
    <PurchaseValues label="GSM" values={items.map(item => ({ product: item.product, productId: item.productId, value: item.gsm }))} onProduct={onProduct} />,
    items.length === 1
      ? <span>{items[0].total}</span>
      : <PurchaseValues label="Line totals" values={items.map(item => ({ product: item.product, productId: item.productId, value: item.total }))} onProduct={onProduct} />,
      trade.lines.length === 1
        ? <span>{money(trade.lines[0].price)}</span>
        : <PurchaseValues label="Rate" values={trade.lines.map(line => ({ product: line.productSnapshot?.name || products.get(line.productId)?.name || "Product no longer in this workspace", productId: line.productId, value: money(line.price) }))} onProduct={onProduct} />,
  ];
}

export function TradeHistoryView({
  module,
  invoices,
  purchases,
  products,
  s,
  openProduct,
  basicHeaders,
  tradeRows,
}: Props) {
  const [error, setError] = useState("");
  const productsById = new Map(products.map(product => [product.id, product]));
  const links = (attachments: any[] = []) => <div className="journal-register-actions purchase-attachments">{attachments.map(a => <button key={a.id} type="button" className="purchase-attachment-link" aria-label={`Open attachment ${a.name || "Purchase attachment"}`} onClick={async () => { try { window.open(await attachmentDownloadUrl(a.key), "_blank", "noopener,noreferrer"); } catch (e) { setError(e instanceof Error ? e.message : "The attachment could not be opened. Check your connection and try again."); } }}><Paperclip size={16} /><span>{a.name || "Unnamed attachment"}</span></button>)}</div>;
  return (
    <>
      <div className="sub-actions mt-4 mx-2">
        <span>
          {module === "Billing" ? invoices.length : purchases.length} records
        </span>
        <span className="muted">
          Posting updates stock and balances; drafts have no effect
        </span>
      </div>
      <section className={`card ${module === "Billing" ? "billing-history-card" : "purchase-history-card"}`}>
        {error && <p className="form-error" role="alert">{error}</p>}
        <Table
          headers={
            module === "Billing"
              ? [...basicHeaders.slice(0, 7), "GSM", "Line totals", "Rate", "Original total", "Returns", "Net total", "Status", "Paid", "Balance", "Ref / book no.", ""]
              : [
                  "Purchase",
                  "Created at",
                  "Date",
                  "Prepared by",
                  "Supplier",
                  "Quantity",
                  "UOM",
                  "GSM",
                  "Line totals",
                  "Original total",
                  "Returns",
                  "Net total",
                  "Status",
                  "Paid",
                  "Balance",
                  "Ref / book no.",
                  "Attachments",
                  "",
                ]
          }
          rows={
            module === "Billing"
              ? invoices.map(invoice => {
                  const row = tradeRows([invoice])[0] || [];
                  const values = tradeLineValues(invoice, productsById, openProduct);
                  const returnedTotal = returned(s, invoice.id);
                  const netTotal = total(invoice) - returnedTotal;
                  const status = returnedTotal > 0 && netTotal <= 0 ? <Badge tone="amber">Fully returned</Badge> : row[10];
                  return [...row.slice(0, 5), ...values.slice(0, 4), values[4], money(total(invoice)), money(returnedTotal), money(netTotal), status, row[11], money(balance(s, invoice)), invoice.reference?.trim() || "—", row[row.length - 1]];
                })
              : purchases.map(p => {
                  const row = tradeRows([p], true)[0] || [];
                  const [quantity, unit, gsm, lineTotals] = tradeLineValues(p, productsById, openProduct);
                  const returnedTotal = returned(s, p.id);
                  const netTotal = total(p) - returnedTotal;
                  return [
                    ...row.slice(0, 5),
                    quantity,
                    unit,
                    gsm,
                    lineTotals,
                    row[9],
                    money(returnedTotal),
                    money(netTotal),
                    <div className="trade-payment-status">{returnedTotal > 0 && netTotal <= 0 ? <Badge tone="amber">Fully returned</Badge> : row[10]}</div>,
                    row[11],
                    row[12],
                    p.reference?.trim() || "—",
                    links(p.attachments),
                    row[row.length - 1],
                  ];
                })
          }
        />
      </section>
    </>
  );
}
