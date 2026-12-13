"use client";
import { Badge, Table, NumericInput, Modal } from "@/components/stockwell/ui";
import { money, stock, startStockCount, postStockCount, today, type Product, type Store } from "@/lib/stockwell/model";
import { filterInventory } from "@/lib/stockwell/record-selectors";
import { buildReportPrintHtml } from "@/lib/stockwell/report-print";
import { ArrowDownLeft, Package, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
type Props = {
  s: Store;
  open: (name: string) => void;
  query: string;
  category: string;
  status: string;
  color: string;
  gsm: string;
  unit: string;
  setEditProduct: Dispatch<SetStateAction<Product | null>>;
  selectProduct: (product: Product) => void;
  owner: boolean;
  developmentMode: boolean;
  commit: (next: Store, message: string) => Promise<void>;
};
export function InventoryView({
  s,
  open,
  query,
  category,
  status,
  color,
  gsm,
  unit,
  setEditProduct,
  selectProduct,
  owner,
  developmentMode,
  commit,
}: Props) {
  const [countId, setCountId] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [countError, setCountError] = useState("");
  const [countBusy, setCountBusy] = useState(false);
  const [showAllCounts, setShowAllCounts] = useState(false);
  const [deletingProducts, setDeletingProducts] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(() => new Set());
  const countActionLock = useRef(false);
  const openCount = (count: NonNullable<Store["stockCounts"]>[number]) => {
    setCountError("");
    setCountId(count.id);
    setQuantities(Object.fromEntries(count.lines.map(line => [line.productId, line.counted ?? line.expected])));
  };
  const beginCount = () => {
    if (countActionLock.current) return;
    countActionLock.current = true;
    setCountBusy(true);
    setCountError("");
    try {
      const next = startStockCount(s), created = next.stockCounts?.at(-1);
      void commit(next, "Physical stock count started.")
        .then(() => { if (created) openCount(created); })
        .catch(error => setCountError(error instanceof Error ? error.message : "The stock count could not be saved."))
        .finally(() => { countActionLock.current = false; setCountBusy(false); });
    } catch (error) {
      setCountError(error instanceof Error ? error.message : "The stock count could not be started.");
      countActionLock.current = false;
      setCountBusy(false);
    }
  };
  const sortedCounts = (s.stockCounts || []).slice().sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  const visibleCounts = showAllCounts ? sortedCounts : sortedCounts.slice(0, 5);
  const formatCountTime = (timestamp: number) => new Date(timestamp).toLocaleString("en-PK", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" });
  const postCount = (count: NonNullable<Store["stockCounts"]>[number]) => {
    if (countActionLock.current || count.status !== "draft") return;
    countActionLock.current = true;
    setCountBusy(true);
    setCountError("");
    try {
      void commit(postStockCount(s, count.id, quantities), "Physical stock count posted.")
        .then(() => setCountId(""))
        .catch(error => setCountError(error instanceof Error ? error.message : "Count could not be posted."))
        .finally(() => { countActionLock.current = false; setCountBusy(false); });
    } catch (error) {
      setCountError(error instanceof Error ? error.message : "Count could not be posted.");
      countActionLock.current = false;
      setCountBusy(false);
    }
  };
  const filteredProducts = filterInventory(s, query, category, status, color, gsm, unit);
  const selectedFilteredProducts = filteredProducts.filter(product => selectedProductIds.has(product.id));
  async function removeProducts(products: Product[]) {
    if (!developmentMode || !owner || deletingProducts || !products.length) return;
    const selectedIds = new Set(products.map(product => product.id));
    if (!confirm(`Permanently remove ${products.length} product${products.length === 1 ? "" : "s"} from the catalog? Existing sales, purchases, returns, stock, and reports will retain their historical product details. This development-only action cannot be undone.`)) return;
    setDeleteError("");
    setDeletingProducts(true);
    try {
      const deletedAt = Date.now();
      const nextProducts = s.products.map(product => selectedIds.has(product.id) ? { ...product, active: false, deletedAt } : product);
      await commit({ ...s, products: nextProducts }, `Development-only cleanup: ${products.length} product${products.length === 1 ? "" : "s"} removed from the catalog; historical references retained.`);
      setSelectedProductIds(current => new Set([...current].filter(id => !selectedIds.has(id))));
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "The selected products could not be removed.");
    } finally {
      setDeletingProducts(false);
    }
  }
  const toggleProductSelection = (id: string, checked: boolean) => setSelectedProductIds(current => {
    const next = new Set(current);
    if (checked) next.add(id); else next.delete(id);
    return next;
  });
  const quantityAt = (product: Product) => stock(s, product.id);
  const thresholdsAt = (product: Product) => ({ low: product.low, maximum: product.maximum });
  const totalStockValue = filteredProducts.reduce((total, product) => total + quantityAt(product) * product.cost, 0);
  const stockByUnit = new Map<string, number>();
  filteredProducts.forEach(product => stockByUnit.set(product.unit || "piece", (stockByUnit.get(product.unit || "piece") || 0) + quantityAt(product)));
  const totalStockUnits = [...stockByUnit].map(([unit, quantity]) => `${quantity.toLocaleString("en-PK")} ${unit}`).join(" · ") || "0";
  const filteredLowStock = filteredProducts.filter(product => quantityAt(product) > 0 && quantityAt(product) <= thresholdsAt(product).low).length;
  const summaryScope = [category !== "All" ? category : "", color !== "All" ? color : "", gsm !== "All" ? `${gsm} GSM` : "", unit !== "All" ? unit : "", status !== "All" ? status.toLowerCase() : "", query.trim() ? "search results" : ""].filter(Boolean).join(" · ");

  const printStock = () => {
    const popup = window.open("", "_blank", "width=1100,height=800");
    if (!popup) {
      window.alert("Allow pop-ups to print the stock report.");
      return;
    }
    const filters = [
      query.trim() ? `Search: ${query.trim()}` : "",
      category !== "All" ? `Category: ${category}` : "",
      color !== "All" ? `Colour: ${color}` : "",
      gsm !== "All" ? `GSM: ${gsm}` : "",
      unit !== "All" ? `Unit: ${unit}` : "",
      status !== "All" ? `Status: ${status}` : "",
    ].filter(Boolean);
    const products = filteredProducts.slice().reverse();
    const html = buildReportPrintHtml({
      report: "Stock report",
      from: "",
      to: today(),
      filters,
      columns: ["Product", "SKU", "Category", "Colour", "GSM", "Packing / Size", "Stock", "Cost price", "Selling price", "Stock value", "Status", "Suppliers", "Variant"],
      rows: products.map(product => {
        const quantity = quantityAt(product);
        const productStatus = product.active === false
          ? "Inactive"
          : thresholdsAt(product).maximum !== undefined && quantity > thresholdsAt(product).maximum!
            ? "Above maximum"
            : quantity === 0
              ? "Out of Stock"
              : quantity <= thresholdsAt(product).low
                ? "Low Stock"
                : "In Stock";
        return [
          product.name,
          [product.sku, product.barcode].filter(Boolean).join(" · ") || "—",
          product.category || "—",
          product.color || "—",
          product.gsm ?? "—",
          [product.packing, product.size].filter(Boolean).join(" · ") || "—",
          `${quantity} ${product.unit || "piece"}`,
          money(product.cost),
          money(product.price),
          money(quantity * product.cost),
          productStatus,
          (product.supplierIds || []).map(id => s.suppliers.find(supplier => supplier.id === id)?.name).filter(Boolean).join(", ") || "—",
          product.variantOf ? `Variant of ${s.products.find(parent => parent.id === product.variantOf)?.name || "unknown"}` : "Standalone",
        ];
      }),
      summary: [
        { label: "Current stock value", value: money(totalStockValue) },
        { label: "Stock by unit", value: totalStockUnits },
        { label: "Products", value: String(filteredProducts.length) },
        { label: "Low stock", value: String(filteredLowStock) },
      ],
    });
    popup.document.write(html);
    popup.document.close();
  };

  return (
    <>
      <section className="inventory-value-summary" aria-label="Inventory value">
        <div>
          <span className="eyebrow">Current stock valuation</span>
          <h2>{summaryScope ? `Value at current cost · ${summaryScope}` : "Value at current product cost"}</h2>
          <p>Current quantity multiplied by each product’s current cost. Cost edits update this estimate.</p>
        </div>
        <div className="inventory-value-amount">
          <strong>{money(totalStockValue)}</strong>
          <span>{totalStockUnits}</span>
        </div>
      </section>
      <div className="sub-actions">
        <span>
          {filteredProducts.length} products in view{" "}
          <span className="muted">/ {filteredLowStock} low stock</span>
        </span>
        <div>
          {developmentMode && owner && <>
            <button className="secondary-button" type="button" onClick={() => setSelectedProductIds(new Set(filteredProducts.map(product => product.id)))} disabled={!filteredProducts.length}>Select all {filteredProducts.length} filtered</button>
            {selectedProductIds.size > 0 && <button className="secondary-button" type="button" onClick={() => setSelectedProductIds(new Set())}>Clear selection ({selectedProductIds.size})</button>}
            <button className="secondary-button danger" type="button" disabled={deletingProducts || selectedFilteredProducts.length === 0} onClick={() => void removeProducts(selectedFilteredProducts)}><Trash2 size={15} /> Delete selected ({selectedFilteredProducts.length})</button>
          </>}
          <button className="secondary-button" onClick={printStock}>
            Print Stock
          </button>
          <button className="secondary-button" onClick={() => open("Category")}>
            Categories
          </button>
          <button className="secondary-button" onClick={beginCount} disabled={countBusy}>
            {countBusy ? "Saving count…" : "Start stock count"}
          </button>
          <button
            className="secondary-button"
            onClick={() => open("Adjustment")}
          >
            <ArrowDownLeft size={16} /> Stock adjustment
          </button>
          <button
            className="secondary-button"
            onClick={() => open("Movements")}
          >
            Movement history
          </button>
        </div>
      </div>
      {!countId && countError && <p className="form-error" role="alert">{countError}</p>}
      {!!sortedCounts.length && <section className="card inventory-stock-counts">
        <header className="inventory-stock-counts-head"><div><h2>Stock count history</h2><p>Review and continue physical counts. Times are shown to distinguish counts started on the same day.</p></div><Badge tone="neutral">{sortedCounts.filter(count => count.status === "draft").length} open</Badge></header>
        <Table headers={["Started", "Location", "Products", "Status", ""]} rows={visibleCounts.map(count => [<span className="stock-count-time">{formatCountTime(count.createdAt)}</span>, count.locationId ? s.locations?.find(location => location.id === count.locationId)?.name || "Location" : "All locations", count.lines.length, <Badge tone={count.status === "draft" ? "amber" : "green"}>{count.status === "draft" ? "In progress" : "Posted"}</Badge>, <button className="link" onClick={() => openCount(count)}>{count.status === "draft" ? "Continue count" : "Review"}</button>])}/>
        {sortedCounts.length > 5 && <button className="link inventory-count-toggle" onClick={() => setShowAllCounts(value => !value)}>{showAllCounts ? "Show recent 5" : `Show all ${sortedCounts.length} counts`}</button>}
      </section>}
      <section className="card">
        {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
        <div className="inventory-table-scroll [&_table]:w-full [&_table]:min-w-max [&_th]:whitespace-nowrap [&_td]:whitespace-nowrap [&_td_small]:block">
        <Table
          key={JSON.stringify([query, category, status, color, gsm, unit])}
          headers={[
            ...(developmentMode && owner ? [<input key="select-products" type="checkbox" aria-label="Select all filtered products" checked={filteredProducts.length > 0 && filteredProducts.every(product => selectedProductIds.has(product.id))} onChange={event => { const checked = event.target.checked; setSelectedProductIds(current => { const next = new Set(current); for (const product of filteredProducts) { if (checked) next.add(product.id); else next.delete(product.id); } return next; }); }} />] : []),
            "Product",
            "SKU / Barcode",
            "Category",
            "Colour / GSM",
            "Packing / Size",
            "Stock",
            "Cost price",
            "Selling price",
            "Max stock",
            "Status",
            "Suppliers",
            "Variant",
            "Actions",
          ]}
          rows={filteredProducts
            .slice()
            .reverse()
            .map((p) => [
              ...(developmentMode && owner ? [<input type="checkbox" aria-label={`Select product ${p.name}`} checked={selectedProductIds.has(p.id)} onChange={event => toggleProductSelection(p.id, event.target.checked)} />] : []),
              <div className="product-name">
                <span className="product-icon">
                  <Package size={18} />
                </span>
                <button className="product-name-button" onClick={() => selectProduct(p)} title={`View details for ${p.name}`}>
                  <b className="inventory-product-name">{p.name}</b>
                </button>
              </div>,
              <>
                {p.sku}
                <small>{p.barcode || "No barcode assigned"}</small>
              </>,
              p.category,
              [p.color, p.gsm ? `${p.gsm} GSM` : ""].filter(Boolean).join(" · ") || "—",
              [p.packing, p.size].filter(Boolean).join(" · ") || "—",
              <b>{quantityAt(p)} {p.unit || "piece"}</b>,
              money(p.cost),
              money(p.price),
              thresholdsAt(p).maximum ?? "—",
              <Badge tone={p.active === false || (thresholdsAt(p).maximum !== undefined && quantityAt(p) > thresholdsAt(p).maximum!) ? "amber" : quantityAt(p) === 0 ? "red" : quantityAt(p) <= thresholdsAt(p).low ? "amber" : "green"}>
                {p.active === false ? "Inactive" : thresholdsAt(p).maximum !== undefined && quantityAt(p) > thresholdsAt(p).maximum! ? "Above maximum" : quantityAt(p) === 0 ? "Out of Stock" : quantityAt(p) <= thresholdsAt(p).low ? "Low Stock" : "In Stock"}
              </Badge>,
              (p.supplierIds || []).map(id => s.suppliers.find(supplier => supplier.id === id)?.name).filter(Boolean).join(", ") || "—",
              p.variantOf ? `Variant of ${s.products.find(parent => parent.id === p.variantOf)?.name || "unknown"}` : "Standalone",
              <div className="table-row-actions">
              <button
                className="link"
                onClick={() => {
                  setEditProduct(p);
                  open("Product");
                }}
              >
                Edit
              </button>
              {developmentMode && owner && (() => {
                return <button
                  type="button"
                  className="icon-button danger"
                  disabled={deletingProducts}
                  onClick={() => void removeProducts([p])}
                  aria-label={`Delete product ${p.name}`}
                  title="Development-only permanent catalog removal; keep historical records"
                ><Trash2 size={15} /></button>;
              })()}
              </div>,
            ])}
          empty="Add your first product"
        />
        </div>
      </section>
      {countId && (() => { const count = s.stockCounts?.find(item => item.id === countId); return count && <Modal eyebrow="INVENTORY / PHYSICAL COUNT" title={count.status === "draft" ? "Continue stock count" : "Stock count details"} close={() => { setCountId(""); setCountError(""); }} className="stock-count-modal">
        <div className="stock-count-summary"><div><span>Started</span><strong>{formatCountTime(count.createdAt)}</strong></div><div><span>Location</span><strong>{count.locationId ? s.locations?.find(location => location.id === count.locationId)?.name || "Location" : "All locations"}</strong></div><div><span>Products</span><strong>{count.lines.length}</strong></div><Badge tone={count.status === "draft" ? "amber" : "green"}>{count.status === "draft" ? "In progress" : "Posted"}</Badge></div>
        {count.status === "draft" && <p className="field-help">Enter the physical quantity for each product. Variance is calculated against the expected stock shown here.</p>}
        <Table headers={["Product", "Expected", count.status === "draft" ? "Counted" : "Recorded", "Variance"]} rows={count.lines.map(line => { const product=s.products.find(item=>item.id===line.productId); const qty=quantities[line.productId] ?? line.counted ?? line.expected; return [product?.name || "Product", `${line.expected} ${product?.unit || "piece"}`, count.status === "draft" ? <NumericInput name={`count-${line.productId}`} aria-label={`Count ${product?.name || line.productId}`} min="0" step="0.001" value={qty} onChange={event=>setQuantities(current=>({...current,[line.productId]:Number(event.target.value)}))}/> : `${line.counted ?? line.expected} ${product?.unit || "piece"}`, `${(Number.isFinite(qty) ? qty-line.expected : 0).toLocaleString("en-PK")} ${product?.unit || "piece"}`]; })}/>
        {countError && <p className="form-error" role="alert">{countError}</p>}
        <div className="form-foot"><button type="button" className="secondary" onClick={() => setCountId("")}>{count.status === "draft" ? "Close for now" : "Close"}</button>{count.status === "draft" && <button type="button" className="primary" disabled={countBusy} onClick={() => postCount(count)}>{countBusy ? "Posting…" : "Post count"}</button>}</div>
      </Modal>; })()}
    </>
  );
}
