import {
  balance,
  financialRows,
  paid,
  periodMatch,
  stock,
  stockAt,
  type Product,
  type Store,
  type Trade,
} from "./model";
import { chartAccounts } from "./accounts";

export type RecordFilters = {
  query: string;
  from: string;
  to: string;
  status: string;
  paymentMethod: string;
  preparerName?: (trade: Trade) => string;
};

export function matchesQuery(query: string, ...values: unknown[]) {
  return values.join(" ").toLowerCase().includes(query.trim().toLowerCase());
}

/** Dashboard summaries use saved activity, including after a data cleanup.
 * Deleted catalog entries stay in history but must not inflate current stock.
 */
export function getDashboardStore(store: Store): Store {
  return { ...store, products: store.products.filter(product => !product.deletedAt) };
}

/** Restore reporting from retained records without resurrecting deleted test stock.
 * Cash/Bank are derived zero-opening ledger heads when settlements exist but a
 * legacy cleanup removed their definitions. No source records are changed.
 */
export function getReportStore(store: Store): Store {
  const deleted = new Set(store.products.filter(p => p.deletedAt).map(p => p.id));
  const movements = store.inventoryExpenseOnlyMode
    ? store.movements.filter(m => !(m.type === "Opening stock" && m.reference === "OPENING-RESET" && deleted.has(m.productId)))
    : store.movements;
  const next = { ...store, movements, heads: [...store.heads] };
  const accounts = chartAccounts(next);
  const rows = financialRows(next);
  for (const [name, field] of [["Cash", "cash"], ["Bank", "bank"]] as const)
    if (!accounts.some(a => a.name.trim().toLowerCase() === name.toLowerCase()) && rows.some(row => row[field] !== 0)) next.heads.push(name);
  return next;
}

export function getPaymentStatus(store: Store, trade: Trade) {
  if (trade.status === "draft") return "Draft";
  if (trade.status === "void") return "Voided";
  const due = balance(store, trade);
  if (due < 0) return "Credit balance";
  if (due === 0) return "Paid";
  return paid(store, trade) > 0 ? "Partial" : "Unpaid";
}

export function filterTrades(
  store: Store,
  trades: Trade[],
  filters: RecordFilters,
  supplier = false,
) {
  const contacts = supplier ? store.suppliers : store.customers;
  return trades.filter((trade) => {
    const profile = contacts.find((item) => item.id === trade.contactId);
    const contact = profile?.name || "Walk-in customer";
    const products = trade.lines.map(
      (line) =>
        store.products.find((item) => item.id === line.productId)?.name ||
        "Unknown item",
    );
    return (
      periodMatch(trade.date, filters.from, filters.to) &&
      matchesQuery(filters.query, trade.number, ...(trade.previousNumbers || []), trade.reference, filters.preparerName?.(trade), trade.createdByName, contact, profile?.ntn, profile?.company, profile?.phone, profile?.mobile, profile?.contactPerson, profile?.salesTaxNumber, profile?.description, trade.walkInName, trade.walkInCompany, trade.walkInPhone, ...products) &&
      (filters.status === "All" ||
        getPaymentStatus(store, trade) === filters.status) &&
      (filters.paymentMethod === "All" ||
        trade.method === filters.paymentMethod)
    );
  });
}

export function filterInventory(store: Store, query: string, category: string, status: string, color = "All", gsm = "All", unit = "All", locationId = "") {
  return store.products.filter(product => {
    if (product.deletedAt) return false;
    const quantity = locationId ? stockAt(store, product.id, locationId) : stock(store, product.id);
    const threshold = locationId ? product.locationThresholds?.[locationId] : undefined;
    const low = threshold?.low ?? product.low;
    const maximum = threshold?.maximum ?? product.maximum;
    const activityMatches = status === "Inactive" ? product.active === false : status === "All" || product.active !== false;
    const categoryMatches = category === "All" || product.category === category;
    const colorMatches = color === "All" || product.color === color;
    const gsmMatches = gsm === "All" || String(product.gsm ?? "") === gsm;
    const unitMatches = unit === "All" || (product.unit || "piece") === unit;
    const statusMatches = status === "All" || status === "Inactive" ||
      (status === "Above maximum" ? maximum !== undefined && quantity > maximum :
        status === "Out of stock" ? quantity === 0 :
          status === "Low Stock" || status === "Low stock" ? quantity > 0 && quantity <= low :
            status === "In Stock" ? quantity > low && (maximum === undefined || quantity <= maximum) : quantity > low);
    return activityMatches && categoryMatches && colorMatches && gsmMatches && unitMatches && statusMatches && matchesProductQuery(query, product);
  });
}

export function searchProducts(products: Product[], query: string) {
  return products.filter(product => matchesProductQuery(query, product));
}

function normalizeProductSearchText(value: unknown) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Match all typed words while ignoring accents and punctuation differences in names and codes. */
export function matchesProductQuery(query: string, product: Product) {
  const normalizedQuery = normalizeProductSearchText(query);
  if (!normalizedQuery) return true;
  const fields = [product.name, product.sku, product.barcode, product.category, product.color,
    product.gsm != null ? `${product.gsm} GSM` : "", product.unit || "piece", product.packing,
    product.store, product.size].map(normalizeProductSearchText).filter(Boolean);
  const searchable = fields.join(" ");
  const compactQuery = normalizedQuery.replace(/\s+/g, "");
  const compactFields = fields.join("").replace(/\s+/g, "");
  return normalizedQuery.split(/\s+/).every(term => searchable.includes(term)) || compactFields.includes(compactQuery);
}
