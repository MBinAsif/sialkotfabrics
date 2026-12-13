"use client";

import { Badge, Stat, Table } from "@/components/stockwell/ui";
import { downloadLedgerExcel } from "@/lib/stockwell/ledger-export";
import { isPosted, money, round, roundQty, stock, stockMovementUnitCost, type Product, type Store, type Trade } from "@/lib/stockwell/model";
import { ArrowDownLeft, ArrowUpRight, FileSpreadsheet, Package, ReceiptText } from "lucide-react";

type Props = { s: Store; product: Product; openStockReport?: () => void; openInvoice?: (trade: Trade) => void; canAccessParty: (kind: "Customer" | "Supplier") => boolean; openPartyEntries?: (kind: "Customer" | "Supplier", contactId: string) => void };

export function ProductDetailView({ s, product, openStockReport, openInvoice, canAccessParty, openPartyEntries }: Props) {
  const currentStock = stock(s, product.id);
  const unit = product.unit || "piece";
  const chronologicalMovements = s.movements
    .filter((movement) => movement.productId === product.id)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
  const purchases = s.purchases.filter((trade) => isPosted(trade) && trade.lines.some((line) => line.productId === product.id)).slice().sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
  const sales = s.invoices.filter((trade) => isPosted(trade) && trade.lines.some((line) => line.productId === product.id)).slice().sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
  const tradesByNumber = new Map<string, { trade: Trade; kind: "Customer" | "Supplier" }>([
    ...s.purchases.map((trade) => [trade.number, { trade, kind: "Supplier" as const }] as const),
    ...s.invoices.map((trade) => [trade.number, { trade, kind: "Customer" as const }] as const),
  ]);
  const aboveMaximum = product.maximum !== undefined && currentStock > product.maximum;
  const invoiceLink = (trade: Trade, label: string) => openInvoice
    ? <button className="link" type="button" aria-label={`Open ${label} ${trade.number}`} onClick={() => openInvoice(trade)}><ReceiptText size={14} /> {trade.number}</button>
    : <span className="movement-type"><ReceiptText size={14} />{trade.number}</span>;
  const partyLink = (trade: Trade, kind: "Customer" | "Supplier") => {
    const contact = (kind === "Supplier" ? s.suppliers : s.customers).find(item => item.id === trade.contactId);
    const name = contact?.name || (kind === "Customer" ? trade.walkInCompany || trade.walkInName || "Walk-in customer" : "Supplier not assigned");
    return trade.contactId && canAccessParty(kind) && openPartyEntries
      ? <button type="button" className="link" onClick={() => openPartyEntries(kind, trade.contactId!)}>{name}</button>
      : name;
  };
  const productSuppliers = (product.supplierIds || []).map(id => {
    const supplier = s.suppliers.find(item => item.id === id);
    if (!supplier) return null;
    return canAccessParty("Supplier") && openPartyEntries
      ? <button key={id} type="button" className="link" onClick={() => openPartyEntries("Supplier", id)}>{supplier.name}</button>
      : <span key={id}>{supplier.name}</span>;
  }).filter(Boolean);

  let runningQty = 0;
  let totalIn = 0;
  let totalOut = 0;
  const exportRows: (string | number)[][] = [];
  const ledgerRows = chronologicalMovements.map((movement) => {
    const qtyIn = movement.qty > 0 ? roundQty(movement.qty) : 0;
    const qtyOut = movement.qty < 0 ? roundQty(Math.abs(movement.qty)) : 0;
    totalIn = roundQty(totalIn + qtyIn);
    totalOut = roundQty(totalOut + qtyOut);
    runningQty = roundQty(runningQty + movement.qty);
    const unitCost = stockMovementUnitCost(s, movement);
    const lineValue = round(Math.abs(movement.qty) * unitCost);
    const linked = movement.reference ? tradesByNumber.get(movement.reference) : undefined;
    const refCell = linked
      ? invoiceLink(linked.trade, linked.kind === "Supplier" ? "purchase order" : "sales invoice")
      : (movement.reference || "");
    const linkedPartyName = linked
      ? ((linked.kind === "Supplier" ? s.suppliers : s.customers).find(item => item.id === linked.trade.contactId)?.name
        || (linked.kind === "Customer" ? linked.trade.walkInCompany || linked.trade.walkInName || "Walk-in customer" : ""))
      : "";
    const particulars = linked
      ? <>{movement.type} — {partyLink(linked.trade, linked.kind)}</>
      : movement.reason
        ? `${movement.type} — ${movement.reason}`
        : movement.type;
    exportRows.push([
      movement.date,
      movement.reference || "",
      linked && linkedPartyName
        ? `${movement.type} — ${linkedPartyName}`
        : movement.reason
          ? `${movement.type} — ${movement.reason}`
          : movement.type,
      qtyIn || "",
      qtyOut || "",
      runningQty,
      unitCost,
      lineValue,
    ]);
    return [
      movement.date,
      refCell,
      particulars,
      qtyIn ? `${qtyIn} ${unit}` : "",
      qtyOut ? `${qtyOut} ${unit}` : "",
      `${runningQty} ${unit}`,
      money(unitCost),
      money(lineValue),
    ];
  });
  if (ledgerRows.length) {
    ledgerRows.push([
      "",
      "",
      "Totals / Closing balance",
      `${totalIn} ${unit}`,
      `${totalOut} ${unit}`,
      `${runningQty} ${unit}`,
      "",
      money(round(currentStock * product.cost)),
    ]);
    exportRows.push([
      "",
      "",
      "Totals / Closing balance",
      totalIn,
      totalOut,
      runningQty,
      "",
      round(currentStock * product.cost),
    ]);
  }

  return (
    <div className="product-detail">
      <section className="product-detail-hero">
        <div className="product-detail-title">
          <span className="product-icon"><Package size={20} /></span>
          <div><span className="eyebrow">Inventory item</span><h3>{product.name}</h3><p>{product.sku}{product.barcode ? ` · ${product.barcode}` : ""}</p></div>
        </div>
        <Badge tone={aboveMaximum || (currentStock > 0 && currentStock <= product.low) ? "amber" : currentStock === 0 ? "red" : "green"}>{aboveMaximum ? "Above maximum" : currentStock === 0 ? "Out of Stock" : currentStock <= product.low ? "Low Stock" : "In Stock"}</Badge>
      </section>

      <div className="product-detail-stats">
        <Stat label="Current stock" value={`${currentStock} ${unit}`} detail="Available now" accent />
        <Stat label="Cost price" value={money(product.cost)} detail="Current average cost" />
        <Stat label="Selling price" value={money(product.price)} detail="Current list price" />
        <Stat label="Stock value" value={money(currentStock * product.cost)} detail="At cost price" />
      </div>

      <section className="product-detail-grid">
        <div className="product-detail-panel"><div className="section-head"><div><h3>Item details</h3><p>Attributes used to identify and search this item.</p></div></div>
          <dl className="detail-list">
            <div><dt>Colour</dt><dd>{product.color || "—"}</dd></div><div><dt>GSM</dt><dd>{product.gsm ? `${product.gsm} GSM` : "—"}</dd></div>
            <div><dt>Category</dt><dd>{product.category || "—"}</dd></div><div><dt>Packing / size</dt><dd>{[product.packing, product.size].filter(Boolean).join(" · ") || "—"}</dd></div>
            <div><dt>Suppliers</dt><dd>{productSuppliers.length ? productSuppliers.map((supplier, index) => <span key={index}>{index > 0 ? ", " : ""}{supplier}</span>) : "—"}</dd></div><div><dt>Product-wide thresholds</dt><dd>Low {product.low}{product.maximum === undefined ? "" : ` · Maximum ${product.maximum}`}</dd></div>
          </dl>
        </div>
        <div className="product-detail-panel"><div className="section-head"><div><h3>Latest activity</h3><p>Most recent purchase and sale for this item.</p></div></div>
          <div className="detail-activity">
            <div><ArrowDownLeft size={16} /><span>Last purchased</span><b>{purchases[0] ? <>{purchases[0].date} · {partyLink(purchases[0], "Supplier")}</> : "No purchase recorded"}</b></div>
            <div><ArrowUpRight size={16} /><span>Last sold</span><b>{sales[0] ? <>{sales[0].date} · {partyLink(sales[0], "Customer")}</> : "No sale recorded"}</b></div>
          </div>
        </div>
      </section>

      <section className="product-ledger-section">
        <div className="product-detail-panel">
          <div className="section-head">
            <div><h3>Product ledger</h3><p>Chronological stock card with receipts, issues, running balance, and cost in PKR.</p></div>
            <div className="journal-register-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={!exportRows.length}
                onClick={() => void downloadLedgerExcel({
                  title: `Product Ledger — ${product.name} (${unit} · PKR)`,
                  sheetName: "Product Ledger",
                  filename: `product-ledger-${product.sku || product.name}`,
                  columns: ["Date", "Reference", "Particulars", "In", "Out", "Balance", "Unit Cost", "Value"],
                  rows: exportRows,
                })}
              >
                <FileSpreadsheet size={16} /> Download Excel
              </button>
              {openStockReport && <button className="secondary-button" onClick={openStockReport}>Open stock report</button>}
            </div>
          </div>
          <Table
            headers={["Date", "Reference", "Particulars", "In", "Out", "Balance", "Unit Cost", "Value"]}
            rows={ledgerRows}
            empty="No stock movements recorded for this item"
          />
        </div>
      </section>
    </div>
  );
}
