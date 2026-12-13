import { cashChequeSettlement, chequeSettlements, requireOpenDate, validDate, type ChequeEvent, type DailyClose, type TradeCorrection, type WalkInLink } from "./operations";
import { bankVoucherLines } from "./bank-vouchers";
import type { BankVoucher } from "./bank-vouchers";
import type { JournalVoucher } from "./journals";
import { chartAccounts, type Account } from "./accounts";
export type Product = {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  category: string;
  cost: number;
  price: number;
  low: number;
  maximum?: number;
  locationThresholds?: Record<string, { low?: number; maximum?: number }>;
  color?: string;
  gsm?: number;
  packing?: string;
  store?: string;
  size?: string;
  active?: boolean;
  /** Hidden from the catalog after a development-only delete; retained for historical references. */
  deletedAt?: number;
  unit?: string;
  supplierIds?: string[];
  variantOf?: string;
  locationId?: string;
};
export type InventoryLocation = { id: string; name: string; active: boolean };
export type Contact = {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  ntn?: string;
  company?: string;
  contactPerson?: string;
  mobile?: string;
  salesTaxNumber?: string;
  description?: string;
  openingBalance?: number;
  openingBalanceDate?: string;
};
export type Employee = { id: string; name: string; jobTitle: string; phone: string; mobile: string; address: string; hireDate?: string; monthlySalary: number; machineId: string; active: boolean; notes: string };
export type Holiday = { id: string; date: string; name: string; notes: string };
export type Line = {
  productId: string;
  locationId?: string;
  unit?: string;
  productSnapshot?: { name: string; sku: string; color?: string; gsm?: number; packing?: string; size?: string };
  qty: number;
  price: number;
  cost: number;
  discount?: number;
  packageCount?: number;
  packageSize?: number;
};
export type FinancialBalanceSnapshot = { cash: number; bank: number; bankAccounts?: { id: string; name: string; balance: number }[] };
export type Trade = {
  status?: "draft" | "posted" | "void";
  postedAt?: string;
  costBefore?: Record<string, number>;
  replacementOf?: string;
  createdAt?: number;
  createdBy?: string;
  createdByName?: string;
  balanceAfter?: FinancialBalanceSnapshot;
  id: string;
  number: string;
  /** Invoice references replaced during conflict-safe sync renumbering. */
  previousNumbers?: string[];
  reference?: string;
  notes?: string;
  attachments?: Attachment[];
  date: string;
  contactId: string;
  lines: Line[];
  discount: number;
  tax: number;
  paid: number;
  method: string;
  financialAccountId?: string;
  head: string;
  walkInName?: string;
  walkInCompany?: string;
  walkInPhone?: string;
  walkInAddress?: string;
  chequeNumber?: string;
  chequeBank?: string;
  chequeDate?: string;
  /** Tax-year numbered purchase settlement voucher (CPV/BPV). */
  paymentVoucherNumber?: string;
  /** Linked journal documenting the credit side of an on-credit purchase. */
  creditJournalNumber?: string;
};
export type FinancialAccount = { createdAt?: string; id: string; name: string; type: "Bank" | "Wallet"; accountNumber?: string; ledgerAccountId?: string; openingBalance?: number; openingDate?: string; active?: boolean };
export type Movement = {
  id: string;
  createdAt?: number;
  productId: string;
  locationId?: string;
  qty: number;
  /** Unit valuation captured when the stock movement was posted. */
  unitCost?: number;
  date: string;
  type: string;
  reference: string;
  reason: string;
  supplierId?: string;
  packageCount?: number;
  packageSize?: number;
  financialAmount?: number;
  originalPurchaseDate?: string;
  financialHead?: string;
  financialContactId?: string;
};
export type StockCount = { id: string; date: string; status: "draft" | "posted"; createdAt: number; postedAt?: number; locationId?: string; lines: { productId: string; expected: number; counted?: number }[] };
export type StockTransfer = { id: string; date: string; productId: string; fromLocationId: string; toLocationId: string; qty: number; reason: string; outMovementId: string; inMovementId: string; createdAt: number };
export type PartnerEntry = {
  createdAt?: number;
  balanceAfter?: FinancialBalanceSnapshot;
  id: string;
  date: string;
  partner: string;
  kind: "Contribution" | "Withdrawal";
  amount: number;
  method: string;
  financialAccountId?: string;
  notes: string;
};
export type Payment = {
  createdAt?: number;
  balanceAfter?: FinancialBalanceSnapshot;
  id: string;
  date: string;
  kind: "Customer" | "Supplier";
  contactId: string;
  tradeId: string;
  allocations?: { tradeId: string; amount: number }[];
  advance?: boolean;
  advanceApplication?: boolean;
  creditApplication?: boolean;
  creditSources?: { tradeId?: string; advanceId?: string; accountPaymentId?: string; accountBalance?: boolean; amount: number }[];
  sourceAdvanceId?: string;
  accountLevel?: boolean;
  refundSources?: { tradeId?: string; advanceId?: string; accountPaymentId?: string; accountBalance?: boolean; reversalOfCorrectionId?: string; amount: number }[];
  reversalOfCorrectionId?: string;
  amount: number;
  method: string;
  financialAccountId?: string;
  head: string;
  notes: string;
  chequeNumber?: string;
  chequeBank?: string;
  chequeDate?: string;
  chequeStatus?: "pending" | "cleared" | "bounced" | "cancelled";
  clearedDate?: string;
  voucherNumber?: string;
};
type ContactCreditSource = { tradeId?: string; advanceId?: string; accountPaymentId?: string; accountBalance?: boolean; amount: number; reference: string };
export type CrossCheque = {
  id: string;
  sourcePaymentId: string;
  date: string;
  customerId: string;
  destinationKind: "Supplier" | "Partner";
  destinationId: string;
  destinationName: string;
  amount: number;
  allocations?: { tradeId: string; amount: number }[];
  status: "pending" | "submitted" | "cleared" | "bounced" | "cancelled";
  notes: string;
};
export type Expense = {
  number?: string;
  createdAt?: string;
  createdBy?: string;
  createdByName?: string;
  id: string;
  date: string;
  category: string;
  head: string;
  amount: number;
  method: string;
  financialAccountId?: string;
  notes: string;
  attachments?: Attachment[];
};
export type Attachment = {
  id: string;
  key: string;
  name: string;
  contentType: string;
  size: number;
  status: "pending" | "uploaded" | "failed";
  uploadedAt?: string;
};
export type ReturnRecord = {
  createdAt?: number;
  id: string;
  number?: string;
  date: string;
  kind: "Sales return" | "Purchase return" | "Damaged stock";
  tradeId: string;
  productId: string;
  locationId?: string;
  qty: number;
  amount: number;
  cost: number;
  reason: string;
  debitNoteNumber?: string;
  reversalOf?: string;
};
export function assignReturnNumbers(returns: ReturnRecord[]): ReturnRecord[] {
  const ordered = returns.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const used = new Set(ordered.map(r => Number(/^RTN-(\d+)$/.exec(r.number || "")?.[1] || 0).toString()).filter(n => n !== "0"));
  let next = Math.max(0, ...ordered.map(r => Number(/^RTN-(\d+)$/.exec(r.number || "")?.[1] || 0))) + 1;
  const numbered = new Map(ordered.map(r => {
    if (r.number) return r;
    while (used.has(String(next))) next++;
    const number = `RTN-${String(next).padStart(5, "0")}`;
    used.add(String(next++));
    return { ...r, number };
  }).map(r => [r.id, r] as const));
  return returns.map(r => numbered.get(r.id) || r);
}
export function returnNotesWithNumbers(payment: Payment, returns: ReturnRecord[], hideUnmatched = false): string {
  const prefix = "Automatic refund for return";
  if (payment.amount >= 0 || !payment.notes?.startsWith(prefix + " ")) return payment.notes;
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const kind = payment.kind === "Supplier" ? "Purchase return" : "Sales return";
  const linked = returns.filter(entry => entry.kind === kind && entry.tradeId === payment.tradeId && !!payment.tradeId);
  const references = payment.notes.slice(prefix.length).trim().split(/,\s*/);
  const claimed = new Set(linked.filter(entry => references.includes(entry.id) || (entry.number && references.includes(entry.number))).map(entry => entry.id));
  const resolved = references.map(reference => {
    if (!uuid.test(reference)) return reference;
    const exact = linked.find(entry => entry.id === reference);
    if (exact) { claimed.add(exact.id); return exact.number; }
    const matching = linked.filter(entry => entry.productId === reference && entry.date === payment.date);
    const available = matching.filter(entry => !claimed.has(entry.id)).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
    const match = available[0];
    if (match) claimed.add(match.id);
    return match?.number;
  });
  if (!hideUnmatched && resolved.some(reference => !reference)) return payment.notes;
  const numbers = [...new Set(resolved.filter(Boolean))].join(", ");
  return numbers ? `${prefix} ${numbers}` : prefix;
}
export type Store = {
  version: 1;
  /** Restrict this workspace's interface to its preserved Inventory and Expenses data. */
  inventoryExpenseOnlyMode?: boolean;
  products: Product[];
  locations?: InventoryLocation[];
  categories: string[];
  customers: Contact[];
  suppliers: Contact[];
  heads: string[];
  accounts?: Account[];
  journals?: JournalVoucher[];
  bankVouchers?: BankVoucher[];
  corrections?: TradeCorrection[];
  walkInLinks?: WalkInLink[];
  chequeEvents?: ChequeEvent[];
  dailyCloses?: DailyClose[];
  expenseCategories: string[];
  purchases: Trade[];
  invoices: Trade[];
  movements: Movement[];
  stockCounts?: StockCount[];
  stockTransfers?: StockTransfer[];
  payments: Payment[];
  expenses: Expense[];
  returns: ReturnRecord[];
  financialAccounts?: FinancialAccount[];
  units?: string[];
  partnerNames?: string[];
  partners?: PartnerEntry[];
  crossCheques?: CrossCheque[];
  employees?: Employee[];
  holidays?: Holiday[];
};
export const today = (date = new Date()) => date.toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
/** Purchase drafts use PRO references; posted purchases use PUR references. */
export const isPurchaseTrade = (trade: Pick<Trade, "number">) => /^(?:PRO|PUR)-/.test(trade.number);
export const isPosted = (t: Trade) => t.status !== "draft" && t.status !== "void";
export const compareTradeNumbersNewestFirst = (a: Trade, b: Trade) =>
  b.number.localeCompare(a.number, undefined, { numeric: true }) || b.date.localeCompare(a.date);
export const createdTimestamp = (value?: number | string) =>
  typeof value === "number" ? (Number.isFinite(value) ? value : 0) : typeof value === "string" ? Date.parse(value) || 0 : 0;
/** Sort dated entries with the newest date first, breaking ties by creation time and reference number. */
export const compareDatedNewestFirst = (
  a: { date?: string; createdAt?: number | string; number?: string },
  b: { date?: string; createdAt?: number | string; number?: string },
) =>
  (b.date || "").localeCompare(a.date || "") ||
  createdTimestamp(b.createdAt) - createdTimestamp(a.createdAt) ||
  (b.number || "").localeCompare(a.number || "", undefined, { numeric: true });
export const uid = () => crypto.randomUUID();
/** Sequential voucher numbers scoped by type, for example CPV-0001. */
export function nextContactVoucherNumber(s: Store, prefix: "CPV" | "BPV" | "CRV" | "BRV" | "DN", _date?: string) {
  const numbers = [
    ...s.payments.map(p => p.voucherNumber || ""),
    ...s.purchases.map(t => t.paymentVoucherNumber || ""),
    ...s.invoices.map(t => t.paymentVoucherNumber || ""),
    ...s.returns.map(r => r.debitNoteNumber || ""),
  ];
  const date = _date || today();
  const dayMonth = date.slice(8, 10) + date.slice(5, 7);
  const year = Number(date.slice(0, 4)), month = Number(date.slice(5, 7));
  const taxYear = String(month >= 7 ? year + 1 : year).slice(-2);
  const stem = `${prefix}-${dayMonth}${taxYear}-`;
  const sequence = prefix === "DN" ? new RegExp(`^${stem}(\\d+)$`) : new RegExp(`^${prefix}-(\\d+)$`);
  const maximum = numbers.reduce((max, number) => {
    const match = sequence.exec(number);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return prefix === "DN" ? `${stem}${String(maximum + 1).padStart(3, "0")}` : `${prefix}-${String(maximum + 1).padStart(4, "0")}`;
}
export const round = (n: number) => {
  const value = Math.round((n + Number.EPSILON) * 100) / 100;
  return value === 0 ? 0 : value;
};
export const roundQty = (n: number) => {
  const value = Math.round((n + Number.EPSILON) * 1000) / 1000;
  return value === 0 ? 0 : value;
};
export const money = (n: number) =>
  new Intl.NumberFormat("en-PK", {
    style: "currency",
    currency: "PKR",
    maximumFractionDigits: 2,
  }).format(n);
export const standardUnits = ["yard", "meter", "kg", "piece", "g", "liter", "ml", "box", "pack", "dozen"];
/** Show textile units first, without changing saved values or custom-unit order. */
export function orderedUnits(units: string[] = standardUnits) {
  const order = new Map(standardUnits.map((unit, index) => [unit, index]));
  return units
    .map((unit, index) => ({ unit, index, priority: order.get(unit.trim().toLowerCase()) ?? standardUnits.length }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map(({ unit }) => unit);
}
export function availableUnits(units: string[] = [], productUnits: (string | undefined)[] = []) {
  const unique = new Map<string, string>();
  for (const unit of [...standardUnits, ...units, ...productUnits]) {
    const value = unit?.trim();
    if (value && !unique.has(value.toLocaleLowerCase())) unique.set(value.toLocaleLowerCase(), value);
  }
  return orderedUnits([...unique.values()]);
}
/** Units sold as indivisible counts must use whole quantities. */
export function unitAllowsDecimals(unit: string | undefined) {
  return !["piece", "pieces", "pcs", "pc", "box", "boxes", "pack", "packs", "dozen"].includes((unit || "piece").trim().toLocaleLowerCase());
}
export function validUnitQuantity(quantity: number, unit: string | undefined) {
  if (!Number.isFinite(quantity) || quantity < 0.01 || roundQty(quantity) !== quantity) return false;
  if (!unitAllowsDecimals(unit)) return Number.isInteger(quantity) && quantity >= 1;
  return true;
}
export const emptyStore = (): Store => ({
  version: 1,
  products: [],
  locations: [{ id: "main", name: "Main Store", active: true }],
  categories: ["General"],
  customers: [],
  suppliers: [],
  heads: [
    "Sales",
    "Purchases",
    "Expenses",
    "Cash",
    "Bank",
    "Receivables",
    "Payables",
    "Supplier payments",
    "Customer payments",
    "Discounts",
    "Returns",
    "Other income",
    "Other expenses",
    "Inventory",
    "Cost of goods sold",
    "Damaged stock",
    "Inventory adjustments",
    "Opening inventory equity",
    "Input tax asset",
    "Sales tax payable",
  ],
  expenseCategories: ["General", "Rent", "Utilities", "Transport"],
  purchases: [],
  invoices: [],
  movements: [],
  stockCounts: [],
  stockTransfers: [],
  payments: [],
  expenses: [],
  returns: [],
  financialAccounts: [],
  units: standardUnits,
  partnerNames: [],
  partners: [],
  crossCheques: [],
  employees: [],
  holidays: [],
});
export function normalizeStore(value: Store): Store {
  const defaults = emptyStore();
  const locations = value.locations?.length
    ? value.locations.some(location => location.id === "main") ? value.locations : [defaults.locations![0], ...value.locations]
    : defaults.locations!;
  const defaultLocation = locations.find(location => location.id === "main") || defaults.locations![0];
  const normalizeTradeLines = (trade: Trade): Trade => ({
    ...trade,
    lines: (trade.lines || []).map(line => ({ ...line, locationId: line.locationId || defaultLocation.id })),
  });
  // Older releases used the official purchase prefix for saved drafts. Keep
  // those unposted records, but move them into the current PRO draft sequence
  // before validation and backup export. Posted purchase references remain PUR.
  const legacyPurchaseDrafts = (value.purchases || []).filter(trade =>
    trade.status === "draft" && /^PUR-\d{5}$/.test(trade.number || ""),
  );
  const legacyDraftIds = new Set(legacyPurchaseDrafts.map(trade => trade.id));
  const usedTradeNumbers = new Set(
    [...(value.invoices || []), ...(value.purchases || [])]
      .filter(trade => !legacyDraftIds.has(trade.id))
      .map(trade => trade.number)
      .filter((number): number is string => !!number),
  );
  let nextPurchaseDraftNumber = (value.purchases || []).reduce(
    (max, trade) => Math.max(max, Number(/^PRO-(\d{5})$/.exec(trade.number || "")?.[1] || 0)),
    0,
  ) + 1;
  const normalizedPurchases = (value.purchases || []).map(trade => {
    const match = trade.status === "draft" ? /^PUR-(\d{5})$/.exec(trade.number || "") : null;
    if (!match) return trade;
    const preservedNumber = `PRO-${match[1]}`;
    let number = preservedNumber;
    while (usedTradeNumbers.has(number)) {
      if (nextPurchaseDraftNumber > 99_999) throw new Error("The purchase draft reference sequence is full.");
      number = `PRO-${String(nextPurchaseDraftNumber++).padStart(5, "0")}`;
    }
    usedTradeNumbers.add(number);
    return { ...trade, number };
  });
  const expenses = (value.expenses || []).slice();
  const numbered = new Set(expenses.map(expense => expense.number).filter((number): number is string => !!number));
  let nextExpenseNumber = Math.max(0, ...Array.from(numbered, number => Number(/^EXP-(\d+)$/.exec(number)?.[1] || 0)));
  for (const expense of expenses.slice().sort((a, b) => (a.createdAt || a.date).localeCompare(b.createdAt || b.date) || a.id.localeCompare(b.id))) {
    if (expense.number) continue;
    do { nextExpenseNumber += 1; } while (numbered.has(`EXP-${String(nextExpenseNumber).padStart(5, "0")}`));
    expense.number = `EXP-${String(nextExpenseNumber).padStart(5, "0")}`;
    numbered.add(expense.number);
  }
  return {
    ...defaults,
    ...value,
    heads: [...new Set([...(value.heads || defaults.heads), "Inventory", "Cost of goods sold", "Damaged stock", "Inventory adjustments", "Opening inventory equity", "Input tax asset", "Sales tax payable"])],
    locations,
    products: (value.products || []).map(product => ({ ...product, locationId: product.locationId || defaultLocation.id })),
    purchases: normalizedPurchases.map(normalizeTradeLines),
    invoices: (value.invoices || []).map(normalizeTradeLines),
    movements: (value.movements || []).map(movement => ({ ...movement, locationId: movement.locationId || defaultLocation.id })),
    returns: (value.returns || []).map(entry => ({ ...entry, locationId: entry.locationId || defaultLocation.id })),
    stockCounts: (value.stockCounts || []).map(count => ({ ...count, locationId: count.locationId || defaultLocation.id })),
    stockTransfers: value.stockTransfers || [],
    expenses,
    accounts: value.accounts || [],
    journals: value.journals || [],
    bankVouchers: value.bankVouchers || [],
    corrections: (value.corrections || []).map(correction => ({
      ...correction,
      before: normalizeTradeLines(correction.before),
      after: normalizeTradeLines(correction.after),
    })),
    walkInLinks: value.walkInLinks || [],
    chequeEvents: value.chequeEvents || [],
    dailyCloses: value.dailyCloses || [],
    financialAccounts: (value.financialAccounts || []).filter(
      (account) => !["jazzcash", "easypaisa", "nayapay"].includes(account.id),
    ),
    units: value.units || defaults.units,
    partnerNames: value.partnerNames || [],
    partners: value.partners || [],
    crossCheques: value.crossCheques || [],
    employees: value.employees || [],
    holidays: value.holidays || [],
  };
}
export const stock = (s: Store, id: string) =>
  roundQty(
    s.movements
      .filter((m) => m.productId === id)
      .reduce((n, m) => n + m.qty, 0),
  );
export const stockAt = (s: Store, productId: string, locationId = "main") =>
  roundQty(s.movements.filter(movement => movement.productId === productId && (movement.locationId || "main") === locationId).reduce((sum, movement) => sum + movement.qty, 0));
export function saveInventoryLocation(s: Store, input: InventoryLocation): Store {
  const name = input.name.trim();
  assert(name.length > 0 && name.length <= 80, "Enter a location name of 1 to 80 characters.");
  assert(!/[\x00-\x1f\x7f]/.test(name), "Location name must not contain control characters.");
  assert(!(s.locations || []).some(location => location.id !== input.id && location.name.trim().toLowerCase() === name.toLowerCase()), "A location with this name already exists.");
  assert(input.id === "main" || !!input.id, "Select a valid inventory location.");
  assert(typeof input.active === "boolean", "Choose whether the location is active.");
  const existing = (s.locations || []).find(location => location.id === input.id);
  if (existing?.active && !input.active) {
    assert(input.id !== "main", "Main Store must stay active as the legacy stock location.");
    assert(!s.products.some(product => stockAt(s, product.id, input.id) > 0), "This location still has stock. Transfer or adjust the remaining quantities before deactivating it.");
    assert(!s.products.some(product => product.locationId === input.id), "Change the default location for products before deactivating this location.");
    assert(!(s.stockCounts || []).some(count => count.status === "draft" && count.locationId === input.id), "Complete or cancel draft counts at this location before deactivating it.");
  }
  const next = { ...input, name };
  return { ...s, locations: existing ? (s.locations || []).map(location => location.id === input.id ? next : location) : [...(s.locations || []), next] };
}
export function startStockCount(s: Store, date = today(), locationId = "main"): Store {
  requireOpenDate(s, date);
  assert((s.locations || []).some(location => location.id === locationId && location.active), "Select an active inventory location before starting a stock count.");
  assert(s.products.some(product => product.active !== false), "Add an active product before starting a stock count.");
  const count: StockCount = {
    id: uid(), date, status: "draft", createdAt: Date.now(), locationId,
    lines: s.products.filter(product => product.active !== false).map(product => ({ productId: product.id, expected: stockAt(s, product.id, locationId) })),
  };
  return { ...s, stockCounts: [...(s.stockCounts || []), count] };
}
export function postStockCount(s: Store, countId: string, quantities: Record<string, number>): Store {
  const count = (s.stockCounts || []).find(item => item.id === countId);
  assert(!!count && count.status === "draft", "This stock count is no longer open.");
  if (!count || count.status !== "draft") throw new Error("This stock count is no longer open.");
  requireOpenDate(s, count.date);
  let next = s;
  const lines = count.lines.map(line => {
    assert(Number.isFinite(quantities[line.productId]) && quantities[line.productId] >= 0 && roundQty(quantities[line.productId]) === quantities[line.productId], "Enter a valid counted quantity for every product.");
    assert(stockAt(s, line.productId, count.locationId || "main") === line.expected, "Stock changed at this location after the count began. Start a new count before posting.");
    const counted = quantities[line.productId];
    const delta = roundQty(counted - line.expected);
    if (delta) next = { ...next, movements: [...next.movements, { id: uid(), createdAt: Date.now(), productId: line.productId, locationId: count.locationId || "main", qty: delta, unitCost: next.products.find(product => product.id === line.productId)?.cost || 0, date: count.date, type: delta > 0 ? "Stock in" : "Stock out", reference: `COUNT-${count.id}`, reason: "Physical stock count" }] };
    return { ...line, counted };
  });
  return { ...next, stockCounts: (next.stockCounts || []).map(item => item.id === countId ? { ...item, status: "posted", postedAt: Date.now(), lines } : item) };
}
export const subtotal = (t: Pick<Trade, "lines">) =>
  round(t.lines.reduce((n, l) => n + l.qty * l.price, 0));
export const lineDiscount = (t: Pick<Trade, "lines">) =>
  round(t.lines.reduce((n, l) => n + (l.discount || 0), 0));
const purchaseLineNetCost = (trade: Trade, lineIndex: number) => {
  const line = trade.lines[lineIndex];
  const netLines = trade.lines.map(item => Math.max(0, item.qty * item.price - (item.discount || 0)));
  const netSubtotal = netLines.reduce((sum, amount) => sum + amount, 0);
  const share = netSubtotal ? trade.discount * netLines[lineIndex] / netSubtotal : 0;
  return line?.qty ? Math.max(0, netLines[lineIndex] - share) / line.qty : 0;
};
export function stockMovementUnitCost(s: Store, movement: Movement): number {
  const product = s.products.find(item => item.id === movement.productId);
  const tradeList = movement.type === "Purchase" ? s.purchases : movement.type === "Sale" ? s.invoices : [];
  const currentTrade = tradeList.find(item => item.number === movement.reference);
  const trade = currentTrade ? (s.corrections || []).find(item => item.tradeId === currentTrade.id)?.before || currentTrade : undefined;
  const tradeMovements = trade ? s.movements.filter(item => item.type === movement.type && item.reference === movement.reference && item.date === movement.date && (!movement.createdAt || !item.createdAt || item.createdAt === movement.createdAt)) : [];
  const movementIndex = tradeMovements.findIndex(item => item.id === movement.id);
  const matchingMovement = (item: Movement) => item.productId === movement.productId && (item.locationId || "main") === (movement.locationId || "main") && Math.abs(item.qty) === Math.abs(movement.qty);
  const occurrence = movementIndex < 0 ? 0 : tradeMovements.slice(0, movementIndex).filter(matchingMovement).length;
  const matchingLines = trade?.lines.map((item, index) => ({ item, index })).filter(({ item }) => item.productId === movement.productId && (item.locationId || "main") === (movement.locationId || "main") && item.qty === Math.abs(movement.qty)) || [];
  const lineMatch = matchingLines[occurrence] || trade?.lines.map((item, index) => ({ item, index })).find(({ item }) => item.productId === movement.productId && (item.locationId || "main") === (movement.locationId || "main"));
  const line = lineMatch?.item;
  const returnEntry = s.returns.find(item => item.createdAt === movement.createdAt && item.productId === movement.productId && item.date === movement.date);
  if (movement.type === "Purchase" && trade && lineMatch) return purchaseLineNetCost(trade, lineMatch.index);
  if (["Sales return", "Purchase return", "Damaged stock"].includes(movement.type) && returnEntry) return returnEntry.cost;
  if (movement.unitCost !== undefined) return movement.unitCost;
  if (movement.type === "Sale" && line) return line.cost ?? product?.cost ?? 0;
  if (movement.type === "Opening stock" || !movement.type) {
    let cost = 0, quantity = 0;
    for (const current of s.purchases) {
      const original = (s.corrections || []).find(item => item.tradeId === current.id)?.before || current;
      if (!isPosted(original) || original.date > movement.date) continue;
      original.lines.forEach((purchaseLine, index) => {
        if (purchaseLine.productId !== movement.productId || (purchaseLine.locationId || "main") !== (movement.locationId || "main")) return;
        cost += purchaseLine.qty * purchaseLineNetCost(original, index);
        quantity += purchaseLine.qty;
      });
    }
    if (quantity > 0) return cost / quantity;
  }
  return product?.cost ?? 0;
}
export function inventoryValue(s: Store, productId: string, through = "", locationId = "") {
  const movementValue = s.movements.filter(movement => movement.productId === productId && (!through || movement.date <= through) && (!locationId || (movement.locationId || "main") === locationId))
    .filter(movement => movement.type !== "Bill correction" && movement.type !== "Validation" && movement.type !== "Stock transfer")
    .reduce((sum, movement) => sum + movement.qty * stockMovementUnitCost(s, movement), 0);
  const correctionValue = (s.corrections || []).filter(correction => !through || correction.date <= through).reduce((sum, correction) => {
    const lineValue = (trade: Trade, purchase: boolean) => trade.lines.filter(line => line.productId === productId && (!locationId || (line.locationId || "main") === locationId)).reduce((value, line) => {
      const index = trade.lines.indexOf(line);
      return value + line.qty * (purchase ? purchaseLineNetCost(trade, index) : line.cost);
    }, 0);
    const before = lineValue(correction.before, correction.kind === "Purchase");
    const after = isPosted(correction.after) ? lineValue(correction.after, correction.kind === "Purchase") : 0;
    return sum + (correction.kind === "Sale" ? before - after : after - before);
  }, 0);
  return round(movementValue + correctionValue);
}
export const total = (t: Pick<Trade, "lines" | "discount" | "tax">) =>
  round((subtotal(t) - lineDiscount(t) - t.discount) * (1 + t.tax / 100));
export const returned = (s: Store, id: string) =>
  round(
    s.returns.filter((r) => r.tradeId === id).reduce((n, r) => n + r.amount, 0),
  );
// Legacy cleared cheques used date as the clearance date.
export const paymentAccountId = (s: Store, method: string) =>
  ["Cash", "Bank", "Cheque"].includes(method) ? undefined : s.financialAccounts?.find(a => a.name === method && a.active !== false)?.id;
export const paymentDate = (p: Payment) => p.clearedDate || p.date;
export const isSettledPayment = (p: Payment) =>
  p.method === "Cheque" ? p.chequeStatus === "cleared" : !p.chequeStatus || p.chequeStatus === "cleared";
const isTradeCreditTransferOut = (p: Pick<Payment, "tradeId" | "amount" | "method">, tradeId: string) =>
  p.tradeId === tradeId && p.amount < 0 && p.method === "Credit adjustment";
/** Advance created by transferring or restoring return credit off a bill rather than a new receipt. */
export const isLinkedReturnCreditAdvance = (p: Pick<Payment, "advance" | "tradeId" | "method" | "notes">) =>
  !!p.advance && !p.tradeId && p.method === "Credit adjustment" && /^Return credit (?:held|restored|retained) as advance(?:\b|$)/.test(p.notes || "");
const forwardedTradeChequePaid = (s: Store, t: Trade) =>
  (s.crossCheques || [])
    .filter(cheque => cheque.destinationKind === "Supplier" && cheque.destinationId === t.contactId)
    .reduce((sum, cheque) => {
      const source = s.payments.find(payment => payment.id === cheque.sourcePaymentId);
      const allocated = (cheque.allocations || []).filter(allocation => allocation.tradeId === t.id).reduce((n, allocation) => n + allocation.amount, 0);
      const settledRatio = source ? chequeSettlements(s, source).reduce((n, entry) => n + entry.amount, 0) / Math.max(cheque.amount, 1) : 0;
      return sum + allocated * settledRatio;
    }, 0);
export const paid = (s: Store, t: Trade) =>
  !isPosted(t) ? 0 : round(
    t.paid +
      s.payments
        .filter((p) => isSettledPayment(p))
        .reduce((n, p) => n + (p.tradeId === t.id ? (isTradeCreditTransferOut(p, t.id) ? 0 : p.amount) : p.allocations?.filter(a => a.tradeId === t.id).reduce((sum, a) => sum + a.amount, 0) || 0) - (p.creditSources?.filter(source => source.tradeId === t.id).reduce((sum, source) => sum + source.amount, 0) || 0), 0) +
      forwardedTradeChequePaid(s, t),
  );
// A negative balance is a credit owed back to the customer, or due back from the supplier.
export const balance = (s: Store, t: Trade) =>
  isPosted(t) ? round(
    total(t) - returned(s, t.id) - paid(s, t)
    + s.payments.filter(payment => isSettledPayment(payment)).flatMap(payment => payment.refundSources || []).filter(source => source.tradeId === t.id).reduce((sum, source) => sum + source.amount, 0)
    + s.payments.filter(payment => isSettledPayment(payment) && isTradeCreditTransferOut(payment, t.id)).reduce((sum, payment) => sum + Math.abs(payment.amount), 0),
  ) : 0;
/** Net credit from settled advances that have not been matched to a trade. */
export const unappliedAdvanceBalance = (
  s: Store,
  kind: "Customer" | "Supplier",
  id: string,
) => round(availableAdvancePayments(s, kind, id).reduce((sum, item) => sum + item.amount, 0));
const advancePaymentsRemaining = (s: Store, kind: "Customer" | "Supplier", id: string, reservePendingRefunds: boolean) =>
  s.payments.filter((payment) => payment.kind === kind && payment.contactId === id && payment.advance && !payment.tradeId && isSettledPayment(payment) && !(s.crossCheques || []).some(cheque => cheque.sourcePaymentId === payment.id))
    .map(payment => {
      const applied = s.payments.filter(item => item.advanceApplication && item.sourceAdvanceId === payment.id && isSettledPayment(item)).reduce((sum, item) => sum + item.amount, 0) + s.payments.filter(item => item.creditApplication && isSettledPayment(item)).flatMap(item => item.creditSources || []).filter(source => source.advanceId === payment.id).reduce((sum, source) => sum + source.amount, 0);
      const refunded = s.payments.filter(item => item.kind === kind && item.contactId === id && item.amount < 0 && (isSettledPayment(item) || reservePendingRefunds && item.method === "Cheque" && (item.chequeStatus || "pending") === "pending")).flatMap(item => item.refundSources || []).filter(source => source.advanceId === payment.id).reduce((sum, source) => sum + source.amount, 0);
      return { payment, amount: round(payment.amount - applied - refunded) };
    })
    .filter(item => item.amount > 0);
/** Settled advance liability. Pending refund cheques reserve availability without changing this balance. */
export const settledAdvancePayments = (s: Store, kind: "Customer" | "Supplier", id: string) => advancePaymentsRemaining(s, kind, id, false);
/** Advances currently available for a new bill application or refund, including pending cheque reservations. */
export const remainingAdvancePayments = (s: Store, kind: "Customer" | "Supplier", id: string) => advancePaymentsRemaining(s, kind, id, true);
const unallocatedLegacyRefunds = (s: Store, kind: "Customer" | "Supplier", id: string) => round(s.payments
  .filter(payment => payment.kind === kind && payment.contactId === id && payment.accountLevel && !payment.tradeId && payment.amount < 0 && isSettledPayment(payment) && !payment.refundSources?.length)
  .reduce((sum, payment) => sum + Math.abs(payment.amount), 0));
const accountLevelApplied = (s: Store, kind: "Customer" | "Supplier", id: string, paymentId?: string) =>
  s.payments.filter(payment => payment.creditApplication && payment.kind === kind && payment.contactId === id && isSettledPayment(payment))
    .flatMap(payment => payment.creditSources || [])
    .filter(source => source.accountPaymentId && (!paymentId || source.accountPaymentId === paymentId))
    .reduce((sum, source) => sum + source.amount, 0);
const refundSourceApplied = (s: Store, kind: "Customer" | "Supplier", id: string, match: { tradeId?: string; advanceId?: string; accountPaymentId?: string; accountBalance?: boolean }, settledOnly = false) =>
  s.payments.filter(payment => payment.kind === kind && payment.contactId === id && payment.amount < 0 && (settledOnly ? isSettledPayment(payment) : isSettledPayment(payment) || payment.method === "Cheque" && (payment.chequeStatus || "pending") === "pending"))
    .flatMap(payment => payment.refundSources || [])
    .filter(source => match.tradeId ? source.tradeId === match.tradeId : match.advanceId ? source.advanceId === match.advanceId : match.accountPaymentId ? source.accountPaymentId === match.accountPaymentId : !!match.accountBalance && !!source.accountBalance)
    .reduce((sum, source) => sum + source.amount, 0);
const accountBalanceReleased = (s: Store, kind: "Customer" | "Supplier", id: string) =>
  s.payments.filter(payment => payment.creditApplication && payment.kind === kind && payment.contactId === id && isSettledPayment(payment))
    .flatMap(payment => payment.creditSources || []).filter(source => source.accountBalance)
    .reduce((sum, source) => sum + source.amount, 0);
/** Account balance before unlinked advances are netted against it. */
export const contactBaseBalance = (s: Store, kind: "Customer" | "Supplier", id: string) => {
  const trades = (kind === "Customer" ? s.invoices : s.purchases).filter(trade => trade.contactId === id).reduce((sum, trade) => sum + balance(s, trade), 0);
  const contact = s[kind === "Customer" ? "customers" : "suppliers"].find(item => item.id === id);
  const opening = contact?.openingBalanceDate && contact.openingBalanceDate > today() ? 0 : contact?.openingBalance || 0;
  const accountPayments = s.payments.filter(payment => payment.kind === kind && payment.contactId === id && payment.accountLevel && !payment.tradeId && isSettledPayment(payment)).reduce((sum, payment) => sum + payment.amount - accountLevelApplied(s, kind, id, payment.id) + (payment.refundSources || []).filter(source => source.tradeId || source.advanceId).reduce((refundSum, source) => refundSum + source.amount, 0), 0);
  const forwarded = kind === "Supplier" ? forwardedSupplierChequeBalance(s, id) : 0;
  return round(trades + opening - accountPayments - forwarded + accountBalanceReleased(s, kind, id));
};
export const availableAdvancePayments = (s: Store, kind: "Customer" | "Supplier", id: string) => {
  const advances = remainingAdvancePayments(s, kind, id);
  if (contactBaseBalance(s, kind, id) < 0) {
    return advances.filter(source => isLinkedReturnCreditAdvance(source.payment));
  }
  if (!unallocatedLegacyRefunds(s, kind, id)) return advances;
  // Historical account-level refunds have no reliable source link. Keep the original
  // rows untouched, but cap later advance use to total credit still on the account.
  let available = Math.max(0, -contactBalance(s, kind, id));
  return advances.flatMap(source => {
    const amount = round(Math.min(available, source.amount));
    available = round(available - amount);
    return amount > 0 ? [{ ...source, amount }] : [];
  });
};
/** Gross credit sources, account-level refunds, and the net amount assignable to open bills. */
export const contactCreditBreakdown = (s: Store, kind: "Customer" | "Supplier", id: string) => {
  const tradeCredits: ContactCreditSource[] = (kind === "Customer" ? s.invoices : s.purchases)
    .filter(trade => trade.contactId === id && isPosted(trade) && balance(s, trade) < 0)
    .map(trade => ({ tradeId: trade.id, amount: round(Math.max(0, -balance(s, trade) - refundSourceApplied(s, kind, id, { tradeId: trade.id }) + refundSourceApplied(s, kind, id, { tradeId: trade.id }, true))), reference: trade.number }));
  const accountCredits: ContactCreditSource[] = s.payments.filter(payment => payment.kind === kind && payment.contactId === id && payment.accountLevel && !payment.tradeId && isSettledPayment(payment) && payment.amount > 0)
    .map(payment => ({ accountPaymentId: payment.id, amount: round(payment.amount - accountLevelApplied(s, kind, id, payment.id) - refundSourceApplied(s, kind, id, { accountPaymentId: payment.id })), reference: payment.notes || "Account credit" }))
    .filter(source => source.amount > 0);
  const advanceSources = unallocatedLegacyRefunds(s, kind, id) > 0 ? remainingAdvancePayments(s, kind, id) : availableAdvancePayments(s, kind, id);
  const advanceCredits: ContactCreditSource[] = advanceSources.map(source => ({ advanceId: source.payment.id, amount: source.amount, reference: source.payment.notes || "Advance" }));
  const contact = s[kind === "Customer" ? "customers" : "suppliers"].find(item => item.id === id);
  const opening = contact?.openingBalanceDate && contact.openingBalanceDate > today() ? 0 : contact?.openingBalance || 0;
  const openingCredit = round(Math.max(0, -opening - accountBalanceReleased(s, kind, id) - refundSourceApplied(s, kind, id, { accountBalance: true })));
  const directSources: ContactCreditSource[] = [...tradeCredits, ...accountCredits, ...advanceCredits];
  const base = contactBaseBalance(s, kind, id);
  const net = contactBalance(s, kind, id);
  // Account-level refunds (negative payments) consume previously recorded account credits.
  // They are already reflected in `base`; when the supplier still has a payable balance,
  // net them against positive credits before offering the remainder for bill allocation.
  const accountRefunds = s.payments
    .filter(payment => payment.kind === kind && payment.contactId === id && payment.accountLevel && !payment.tradeId && isSettledPayment(payment) && payment.amount < 0)
    .reduce((sum, payment) => sum + Math.max(0, Math.abs(payment.amount) - (payment.refundSources || []).reduce((sourceSum, source) => sourceSum + source.amount, 0)), 0);
  const remainingDirectCredit = Math.max(0, directSources.reduce((sum, source) => sum + source.amount, 0) + openingCredit - accountRefunds);
  const pool = base < 0
    // Source balances and the net account balance already include credit allocations.
    // Deducting those allocations again would hide credit created by later returns.
    ? Math.min(remainingDirectCredit, Math.max(0, -net))
    : remainingDirectCredit;
  let remaining = pool;
  const bounded: ContactCreditSource[] = directSources.flatMap(source => {
    const amount = round(Math.min(remaining, source.amount));
    remaining = round(remaining - amount);
    return amount > 0 ? [{ ...source, amount }] : [];
  });
  const accountBalanceAvailable = round(Math.min(remaining, openingCredit));
  if (accountBalanceAvailable > 0) bounded.push({ accountBalance: true, amount: accountBalanceAvailable, reference: "Account credit balance" });
  const reservedAmount = round(s.payments
    .filter(payment => payment.kind === kind && payment.contactId === id && payment.amount < 0 && payment.method === "Cheque" && (payment.chequeStatus || "pending") === "pending")
    .flatMap(payment => payment.refundSources || [])
    .reduce((sum, source) => sum + source.amount, 0));
  return {
    sources: bounded,
    grossSources: directSources,
    grossAmount: round(directSources.reduce((sum, source) => sum + source.amount, 0)),
    accountRefunds: round(accountRefunds),
    availableAmount: round(bounded.reduce((sum, source) => sum + source.amount, 0)),
    reservedAmount,
  };
};
/** Settled credit on account that can be assigned to one or more open bills. */
/** Applied account receipts remain cash/bank funding even after allocation to a bill. */
export function returnCreditFunding(s: Store, kind: "Customer" | "Supplier", trade: Trade) {
  return round(s.payments
    .filter(payment => payment.creditApplication && payment.kind === kind && payment.contactId === trade.contactId && isSettledPayment(payment))
    .reduce((sum, payment) => {
      const allocated = (payment.allocations || []).filter(item => item.tradeId === trade.id).reduce((n, item) => n + item.amount, 0);
      const sources = payment.creditSources || [];
      const sourceTotal = sources.reduce((n, source) => n + source.amount, 0);
      const credit = sources.reduce((n, source) => {
        const receipt = source.accountPaymentId ? s.payments.find(item => item.id === source.accountPaymentId && item.kind === kind && item.contactId === trade.contactId) : undefined;
        const cashBacked = receipt && receipt.accountLevel && receipt.amount > 0 && receipt.method !== "Credit adjustment" && isSettledPayment(receipt);
        return n + (cashBacked ? 0 : source.amount);
      }, 0);
      return sum + allocated * (sourceTotal > 0 ? credit / sourceTotal : 1);
    }, 0));
}

/** Split a return credit proportionally between original cash/bank payments and restored credit across repeated returns. */
export function returnCreditSplit(s: Store, kind: "Customer" | "Supplier", trade: Trade, credit: number) {
  if (!isPosted(trade) || credit <= 0) return { total: Math.max(0, round(credit)), cash: Math.max(0, round(credit)), credit: 0 };
  const grossPaid = round(
    trade.paid +
      s.payments
        .filter(p => isSettledPayment(p))
        .reduce((n, p) => {
          if (p.tradeId === trade.id) return n + (p.amount > 0 ? p.amount : 0);
          return n + (p.allocations?.filter(a => a.tradeId === trade.id).reduce((sum, a) => sum + a.amount, 0) || 0);
        }, 0) +
      forwardedTradeChequePaid(s, trade),
  );
  const creditApplied = returnCreditFunding(s, kind, trade);
  const alreadyRefundedCash = round(
    s.payments
      .filter(p => isSettledPayment(p))
      .reduce((sum, p) => {
        const sourced = (p.refundSources || []).filter(source => source.tradeId === trade.id).reduce((n, source) => n + source.amount, 0);
        const directCashRefund = p.tradeId === trade.id && p.amount < 0 && p.method !== "Credit adjustment" ? Math.abs(p.amount) : 0;
        return sum + sourced + directCashRefund;
      }, 0),
  );
  const alreadyRestoredCredit = round(
    s.payments
      .filter(p => isSettledPayment(p) && isTradeCreditTransferOut(p, trade.id) && /^Return credit restored from /.test(p.notes || ""))
      .reduce((sum, p) => sum + Math.abs(p.amount), 0),
  );
  const remainingCredit = Math.max(0, round(creditApplied - alreadyRestoredCredit));
  const remainingPaid = Math.max(0, round(grossPaid - alreadyRefundedCash - alreadyRestoredCredit));
  const restoredCredit = remainingPaid > 0
    ? Math.min(credit, remainingCredit, round(credit * remainingCredit / remainingPaid))
    : 0;
  return { total: round(credit), cash: round(credit - restoredCredit), credit: restoredCredit };
}

export const availableContactCreditSources = (s: Store, kind: "Customer" | "Supplier", id: string) => contactCreditBreakdown(s, kind, id).sources;
export const availableContactCredit = (s: Store, kind: "Customer" | "Supplier", id: string) => round(availableContactCreditSources(s, kind, id).reduce((sum, source) => sum + source.amount, 0));
export const advanceAppliedToTrade = (s: Store, tradeId: string) => round(
  s.payments.filter(payment => payment.advanceApplication && payment.tradeId === tradeId && isSettledPayment(payment)).reduce((sum, payment) => sum + payment.amount, 0),
);
/** Cash tendered above an invoice's due that was first held as an advance. */
export const excessHeldForTrade = (s: Store, trade: Trade) => {
  if (!trade.contactId) return { received: 0, returned: 0, kept: 0, appliedToOlderBills: 0 };
  const kind = trade.number.startsWith("PUR") ? "Supplier" : "Customer";
  const reference = `Excess paid with ${trade.number}`;
  const advances = s.payments.filter(payment => payment.kind === kind && payment.contactId === trade.contactId && payment.advance && payment.notes === reference);
  const oldBillPayments = s.payments.filter(payment => payment.kind === kind && payment.contactId === trade.contactId && payment.notes === `Old bills paid with ${trade.number}` && isSettledPayment(payment));
  const appliedToOlderBills = round(oldBillPayments.reduce((sum, payment) => sum + payment.amount, 0));
  const received = round(advances.filter(isSettledPayment).reduce((sum, payment) => sum + payment.amount, 0) + appliedToOlderBills);
  const advanceIds = new Set(advances.map(payment => payment.id));
  const returned = round(s.payments.filter(payment => payment.kind === kind && payment.contactId === trade.contactId && payment.amount < 0 && isSettledPayment(payment)).reduce((sum, payment) => sum + (payment.refundSources || []).filter(source => source.advanceId && advanceIds.has(source.advanceId)).reduce((subtotal, source) => subtotal + source.amount, 0), 0));
  const advanceReceived = round(advances.filter(isSettledPayment).reduce((sum, payment) => sum + payment.amount, 0));
  return { received, returned, kept: round(Math.max(0, advanceReceived - returned)), appliedToOlderBills };
};
/** Cleared forwarded customer cheques reduce a supplier balance until allocated to a bill. */
export const forwardedSupplierChequeBalance = (s: Store, supplierId: string) => round(
  (s.crossCheques || [])
    .filter((crossCheque) => crossCheque.destinationKind === "Supplier" && crossCheque.destinationId === supplierId)
    .reduce((sum, crossCheque) => {
      const source = s.payments.find((payment) => payment.id === crossCheque.sourcePaymentId);
      const unallocated = Math.max(0, crossCheque.amount - (crossCheque.allocations || []).reduce((n, allocation) => n + allocation.amount, 0));
      return sum + (source?.method === "Cheque"
        ? chequeSettlements(s, source).reduce((settled, entry) => settled + entry.amount, 0) * (unallocated / Math.max(crossCheque.amount, 1))
        : 0);
    }, 0),
);
export const unappliedCreditBalance = (
  s: Store,
  kind: "Customer" | "Supplier",
  id: string,
) => round(
  unappliedAdvanceBalance(s, kind, id) +
    s.payments.filter(p => p.kind === kind && p.contactId === id && p.accountLevel && !p.tradeId && p.amount > 0 && isSettledPayment(p)).reduce((sum, p) => sum + p.amount - accountLevelApplied(s, kind, id, p.id), 0) +
    (kind === "Supplier" ? forwardedSupplierChequeBalance(s, id) : 0),
);
export const contactBalance = (s: Store, kind: "Customer" | "Supplier", id: string) => {
  const base = contactBaseBalance(s, kind, id);
  const advances = settledAdvancePayments(s, kind, id);
  const heldReturnCredits = advances.filter(source => isLinkedReturnCreditAdvance(source.payment)).reduce((sum, source) => sum + source.amount, 0);
  const ordinaryAdvances = advances.reduce((sum, source) => sum + source.amount, 0) - heldReturnCredits;
  return round((base < 0 ? base + ordinaryAdvances : base - ordinaryAdvances) - heldReturnCredits);
};
export const supplierPayableBalance = (s: Store, supplierId: string) => {
  const balance = contactBalance(s, "Supplier", supplierId);
  const pendingPayments = s.payments.filter(p => p.kind === "Supplier" && p.contactId === supplierId && p.method === "Cheque" && (p.chequeStatus || "pending") === "pending" && !p.clearedDate);
  const pendingOutgoing = pendingPayments.reduce((sum, p) => sum + Math.max(p.amount, 0), 0);
  const pendingRefunds = pendingPayments.reduce((sum, p) => sum + Math.max(-p.amount, 0), 0);
  const pendingForwardedCheques = (s.crossCheques || [])
    .filter(c => c.destinationKind === "Supplier" && c.destinationId === supplierId && ["pending", "submitted"].includes(c.status))
    .reduce((sum, c) => {
      const source = s.payments.find(p => p.id === c.sourcePaymentId);
      return sum + (source && source.method === "Cheque" && (source.chequeStatus || "pending") === "pending" && !source.clearedDate ? Math.abs(source.amount) : 0);
    }, 0);
  if (balance > 0) return round(Math.max(0, balance - pendingOutgoing - pendingForwardedCheques));
  if (balance < 0) return -round(Math.max(0, Math.abs(balance) - pendingRefunds));
  return 0;
};
export const periodMatch = (date: string, from: string, to: string) =>
  (!from || date >= from) && (!to || date <= to);
const assert = (ok: boolean, message: string) => {
  if (!ok) throw new Error(message);
};
const validNumber = (n: number, min = 0) => Number.isFinite(n) && n >= min;
export function saveEmployee(s: Store, input: Employee): Store {
  const employee: Employee = { ...input, name: input.name.trim(), jobTitle: input.jobTitle.trim(), phone: input.phone.trim(), mobile: input.mobile.trim(), address: input.address.trim(), machineId: input.machineId.trim(), notes: input.notes.trim() };
  assert(!!employee.name, "Enter an employee name.");
  assert(Number.isFinite(employee.monthlySalary) && employee.monthlySalary >= 0 && round(employee.monthlySalary) === employee.monthlySalary, "Enter a valid monthly salary with no more than two decimals.");
  assert(!employee.hireDate || validDate(employee.hireDate), "Enter a real calendar date for the employee start date.");
  assert(!employee.machineId || !s.employees?.some(item => item.id !== employee.id && item.machineId.toLocaleLowerCase() === employee.machineId.toLocaleLowerCase()), "Attendance machine ID must be unique.");
  const employees = s.employees || [];
  return { ...s, employees: employees.some(item => item.id === employee.id) ? employees.map(item => item.id === employee.id ? employee : item) : [...employees, employee] };
}
export function saveHoliday(s: Store, input: Holiday): Store {
  const holiday = { ...input, name: input.name.trim(), notes: input.notes.trim() };
  assert(validDate(holiday.date), "Choose a real calendar date for the holiday.");
  assert(!!holiday.name, "Enter a holiday name.");
  assert(!(s.holidays || []).some(item => item.id !== holiday.id && item.date === holiday.date), "A holiday is already saved for that date.");
  const holidays = s.holidays || [];
  return { ...s, holidays: holidays.some(item => item.id === holiday.id) ? holidays.map(item => item.id === holiday.id ? holiday : item) : [...holidays, holiday] };
}
export function deleteHoliday(s: Store, id: string): Store {
  assert((s.holidays || []).some(item => item.id === id), "Holiday not found.");
  return { ...s, holidays: (s.holidays || []).filter(item => item.id !== id) };
}
/** Preserve leading zeroes and reject ambiguous legacy product codes. */
export function findProductByCode(products: Product[], input: string): Product {
  const code = input.trim();
  if (!code) throw new Error("Scan a barcode or enter an item code first.");
  const matches = products.filter((p) =>
    (p.barcode && p.barcode.trim() === code) || p.sku.trim().toLowerCase() === code.toLowerCase(),
  );
  if (!matches.length) throw new Error(`No product matches barcode or SKU “${code}”.`);
  if (matches.length > 1) throw new Error("This code matches multiple products. Correct their barcode or SKU before scanning.");
  return matches[0];
}
export function saveContact(s: Store, kind: "Customer" | "Supplier", contact: Contact): Store {
  const key = kind === "Customer" ? "customers" : "suppliers";
  const previous = s[key].find(existing => existing.id === contact.id);
  const openingBalance = contact.openingBalance ?? 0;
  const openingBalanceDate = (contact.openingBalanceDate || "").trim();
  const c = {
    ...contact,
    name: contact.name.trim(),
    phone: (contact.phone || "").trim(),
    email: (contact.email || "").trim(),
    address: (contact.address || "").trim(),
    ntn: (contact.ntn || "").trim(),
  };
  assert(!!c.name, kind === "Customer" ? "Enter a customer or company name." : "Enter a supplier name.");
  assert(!c.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email), "Enter a valid email address or leave the email field blank.");
  assert(Number.isFinite(openingBalance) && round(openingBalance) === openingBalance, "Opening balance must use no more than two decimals.");
  assert(!openingBalanceDate || validDate(openingBalanceDate), "Enter a real calendar date for the opening balance.");
  assert(openingBalance === 0 || !!openingBalanceDate || previous?.openingBalance === openingBalance, "Enter the date when this opening balance or credit took effect.");
  return { ...s, [key]: s[key].some((x) => x.id === c.id)
    ? s[key].map((x) => x.id === c.id ? c : x) : [...s[key], c] };
}
export function productHasHistory(s: Store, productId: string) {
  return s.movements.some(movement => movement.productId === productId) ||
    [...s.invoices, ...s.purchases].some(trade => trade.lines.some(line => line.productId === productId)) ||
    s.returns.some(entry => entry.productId === productId) ||
    (s.stockTransfers || []).some(transfer => transfer.productId === productId) ||
    (s.stockCounts || []).some(count => count.lines.some(line => line.productId === productId));
}
/** Lock a product's base UOM once any non-void sale or return references it. */
export function productUnitLocked(s: Store, productId: string) {
  return s.invoices.some(trade => trade.status !== "void" && trade.lines.some(line => line.productId === productId)) ||
    s.returns.some(entry => entry.productId === productId);
}
export function saveProduct(s: Store, p: Product, opening = 0): Store {
  p = { ...p, sku: p.sku.trim(), barcode: p.barcode.trim(), unit: (p.unit || "piece").trim() };
  assert(
    !!p.name.trim() && !!p.sku.trim(),
    "Enter both a product name and SKU / item code.",
  );
  assert(!p.variantOf || (p.variantOf !== p.id && s.products.some(x => x.id === p.variantOf)), "Choose an existing different product as the variant parent, or clear the parent field.");
  const variantAncestors = new Set([p.id]);
  let parent = p.variantOf ? s.products.find(product => product.id === p.variantOf) : undefined;
  while (parent) {
    assert(!variantAncestors.has(parent.id), "Variant relationships cannot contain a cycle. Choose a different parent product.");
    variantAncestors.add(parent.id);
    parent = parent.variantOf ? s.products.find(product => product.id === parent!.variantOf) : undefined;
  }
  assert(
    !!p.deletedAt || !s.products.some(
      (x) => x.id !== p.id && !x.deletedAt && x.sku.toLowerCase() === p.sku.toLowerCase(),
    ),
    "SKU already belongs to another product. Enter a unique SKU.",
  );
  assert(
    !!p.deletedAt || !p.barcode ||
      !s.products.some((x) => x.id !== p.id && !x.deletedAt && x.barcode === p.barcode),
    "This barcode is already assigned to another product. Enter a unique barcode.",
  );
  assert(
    !!p.deletedAt || !s.products.some((x) => x.id !== p.id && !x.deletedAt &&
      ((p.barcode && x.sku.trim().toLowerCase() === p.barcode.toLowerCase()) ||
       (x.barcode && x.barcode.trim().toLowerCase() === p.sku.toLowerCase()))),
    "This barcode matches another product’s SKU. Change the barcode or the other product’s SKU.",
  );
  assert(!/[\x00-\x1f\x7f]/.test(p.barcode), "Barcode must not contain control characters.");
  assert(
    [p.cost, p.price, p.low, opening].every((n) => validNumber(n)),
    "Enter zero or a positive number for cost, selling price, low stock limit, and opening stock.",
  );
  for (const [locationId, threshold] of Object.entries(p.locationThresholds || {})) {
    assert((s.locations || []).some(location => location.id === locationId), "A stock threshold refers to a location that no longer exists.");
    assert(!!threshold && (threshold.low === undefined || validNumber(threshold.low)) && (threshold.maximum === undefined || validNumber(threshold.maximum)), "Enter zero or a positive stock threshold for each location.");
    const low = threshold.low ?? p.low;
    const maximum = threshold.maximum ?? p.maximum;
    assert(maximum === undefined || maximum >= low, "A location's maximum stock threshold must be at least its low-stock threshold.");
  }
  p.locationId = p.locationId || "main";
  assert((s.locations || []).some(location => location.id === p.locationId && location.active), "Choose an active location for this product's opening stock.");
  const existing = s.products.some((x) => x.id === p.id);
  const previous = s.products.find(x => x.id === p.id);
  const unitChanged = existing && (previous?.unit || "piece").trim().toLocaleLowerCase() !== (p.unit || "piece").toLocaleLowerCase();
  assert(!unitChanged || !productUnitLocked(s, p.id), "A product's base unit cannot change after a sale or return exists. Create a separate product for a different unit.");
  if (unitChanged && !unitAllowsDecimals(p.unit)) {
    const hasFractional = s.movements.some(m => m.productId === p.id && !Number.isInteger(m.qty)) ||
      s.purchases.some(t => t.status !== "void" && t.lines.some(l => l.productId === p.id && !Number.isInteger(l.qty)));
    assert(!hasFractional, "Cannot switch to a whole-number unit while fractional stock or purchase quantities exist.");
  }
  if (!existing && opening > 0) requireOpenDate(s, today());
  return {
    ...s,
    products: existing
      ? s.products.map((x) => (x.id === p.id ? p : x))
      : [...s.products, p],
    movements:
      !existing && opening > 0
        ? [
            ...s.movements,
            {
              id: uid(),
              createdAt: Date.now(),
              productId: p.id,
              locationId: p.locationId,
              qty: opening,
              unitCost: p.cost,
              date: today(),
              type: "Opening stock",
              reference: p.sku,
              reason: "Opening balance",
            },
          ]
        : s.movements,
  };
}
export function adjustStock(
  s: Store,
  productId: string,
  qty: number,
  reason: string,
  date: string,
  locationId = "main",
): Store {
  requireOpenDate(s, date);
  assert((s.locations || []).some(location => location.id === locationId && location.active), "Choose an active inventory location.");
  assert(
    s.products.some((p) => p.id === productId),
    "Select an existing product.",
  );
  assert(Number.isFinite(qty) && qty !== 0 && roundQty(qty) === qty, "Enter a stock increase or decrease greater than zero.");
  assert(
    stockAt(s, productId, locationId) + qty >= 0,
    "This adjustment would make stock negative at this location.",
  );
  assert(!!reason.trim(), "An adjustment reason is required.");
  return {
    ...s,
    movements: [
      ...s.movements,
      {
        id: uid(),
        createdAt: Date.now(),
        productId,
        locationId,
        qty,
        unitCost: s.products.find(product => product.id === productId)?.cost || 0,
        date,
        type: qty > 0 ? "Stock in" : "Stock out",
        reference: "Adjustment",
        reason,
      },
    ],
  };
}
export function recordStockTransfer(s: Store, input: { id?: string; date: string; productId: string; fromLocationId: string; toLocationId: string; qty: number; reason: string }): Store {
  requireOpenDate(s, input.date);
  const id = input.id || uid();
  assert(!s.stockTransfers?.some(transfer => transfer.id === id), "Transfer ID must be unique.");
  assert(s.products.some(product => product.id === input.productId && product.active !== false), "Select an active product to transfer.");
  assert(input.fromLocationId !== input.toLocationId, "Choose two different locations for the transfer.");
  assert((s.locations || []).some(location => location.id === input.fromLocationId && location.active) && (s.locations || []).some(location => location.id === input.toLocationId && location.active), "Choose active source and destination locations.");
  assert(Number.isFinite(input.qty) && input.qty > 0 && roundQty(input.qty) === input.qty, "Enter a positive transfer quantity with up to three decimal places.");
  assert(stockAt(s, input.productId, input.fromLocationId) >= input.qty, "The source location does not have enough stock for this transfer.");
  const reason = input.reason.trim();
  assert(reason.length > 0 && reason.length <= 240, "Enter a transfer reason of 1 to 240 characters.");
  const outMovementId = uid(), inMovementId = uid(), createdAt = Date.now();
  const transfer: StockTransfer = { ...input, id, reason, createdAt, outMovementId, inMovementId };
  const unitCost = s.products.find(product => product.id === input.productId)?.cost || 0;
  const movement = (movementId: string, locationId: string, qty: number): Movement => ({ id: movementId, createdAt, productId: input.productId, locationId, qty, unitCost, date: input.date, type: "Stock transfer", reference: id, reason });
  return { ...s, stockTransfers: [...(s.stockTransfers || []), transfer], movements: [...s.movements, movement(outMovementId, input.fromLocationId, -input.qty), movement(inMovementId, input.toLocationId, input.qty)] };
}
export function recordTrade(
  s: Store,
  kind: "Sale" | "Purchase",
  t: Trade,
  editingPurchaseDraft = false,
  allowHistoricalUnitMismatch = false,
): Store {
  if (editingPurchaseDraft && kind === "Purchase" && t.status === "draft") {
    assert(validDate(t.date), "Enter a valid date.");
  } else requireOpenDate(s, t.date);
  assert(![...s.invoices, ...s.purchases].some(old => old.id === t.id), "Bill ID already exists.");
  assert(t.status === "draft" || t.date <= today(), "Future bills must remain drafts until the bill date.");
  assert(t.lines.length > 0, "Add at least one product.");
  assert(
    !!t.date && !!t.head && s.heads.includes(t.head),
    "Date and account head are required.",
  );
  assert(
    t.method === "Cash" || t.method === "Bank" || t.method === "Cheque" || (s.financialAccounts || []).some((account) => account.name === t.method && account.active !== false),
    "Choose Cash, Bank, Cheque, or an active payment account from the list.",
  );
  if (t.method === "Cheque")
    assert(!!t.chequeNumber?.trim() && !!t.chequeBank?.trim() && !!t.chequeDate, "Enter the cheque number, bank, and expected clearance date.");
  assert(
    kind === "Sale"
      ? !t.contactId || s.customers.some((c) => c.id === t.contactId)
      : s.suppliers.some((c) => c.id === t.contactId),
    "Choose an existing customer for the sale or supplier for the purchase.",
  );
  assert(
    validNumber(t.discount) &&
      validNumber(t.tax) &&
      t.tax <= 100 &&
      t.discount + lineDiscount(t) <= subtotal(t),
    "Discount cannot exceed the subtotal; tax must be between 0% and 100%. Check the bill discount and tax values.",
  );
  assert(
    validNumber(t.paid) && round(t.paid) === t.paid && (t.status === "draft" || t.paid <= total(t)),
    `Paid amount must be from Rs 0.00 to ${money(total(t))}, the bill's net total.`,
  );
  assert(
    kind !== "Sale" || !!t.contactId || t.paid === total(t) || !!(t.walkInName?.trim() || t.walkInCompany?.trim() || t.walkInPhone?.trim()),
    "Enter a walk-in customer name, company, or contact number for a credit bill.",
  );
  const demand = new Map<string, { productId: string; locationId: string; quantity: number }>();
  t.lines.forEach((l) => {
    const product = s.products.find((p) => p.id === l.productId && p.active !== false);
    assert(
      !!product,
      "A selected product no longer exists.",
    );
    assert(allowHistoricalUnitMismatch || !l.unit || l.unit.trim().toLocaleLowerCase() === (product?.unit || "piece").trim().toLocaleLowerCase(), `Use ${product?.unit || "piece"} for ${product?.name || "this product"}. Product units cannot be changed on a bill line.`);
    assert(
      validUnitQuantity(l.qty, l.unit || product?.unit) && validNumber(l.price, 1) && validNumber(l.cost) && validNumber(l.discount || 0) && (l.discount || 0) <= l.qty * l.price,
      "Quantities must be at least 0.01 for decimal units and whole numbers for count units, rates at least 1, and line discounts within the line subtotal.",
    );
    const locationId = l.locationId || "main";
    assert((s.locations || []).some(location => location.id === locationId && location.active), "Choose an active inventory location for every bill line.");
    const key = `${l.productId}\u0000${locationId}`, old = demand.get(key);
    demand.set(key, { productId: l.productId, locationId, quantity: roundQty((old?.quantity || 0) + l.qty) });
  });
  const trimmedNotes = t.notes?.trim();
  const { notes: _omitNotes, ...tradeBase } = t;
  t = { ...tradeBase, ...(trimmedNotes ? { notes: trimmedNotes } : {}), lines: t.lines.map(l => { const product = s.products.find(p => p.id === l.productId)!; return { ...l, productSnapshot: l.productSnapshot || { name: product.name, sku: product.sku, color: product.color, gsm: product.gsm, packing: product.packing, size: product.size }, unit: l.unit || product.unit || "piece", locationId: l.locationId || "main", discount: l.discount || 0, cost: kind === "Sale" ? product.cost : l.price }; }) };
  if (kind === "Sale" && t.status !== "draft")
    demand.forEach(({ productId, locationId, quantity }) =>
      assert(
        quantity <= stockAt(s, productId, locationId),
        `Insufficient stock for ${s.products.find((p) => p.id === productId)?.name}: ${stockAt(s, productId, locationId)} available, ${quantity} requested.`,
      ),
    );
  assert(Number.isFinite(total(t)) && Number.isSafeInteger(Math.round(total(t) * 100)), "This bill total is too large to calculate safely. Reduce the quantities, rates, discounts, or tax and try again.");
  const list = kind === "Sale" ? s.invoices : s.purchases;
  const prefix = kind === "Sale" ? "INV" : "PUR";
  const draftPrefix = kind === "Sale" ? "SL" : "PRO";
  // Draft references use their own sequence and never consume official bill numbers.
  const officialSequence = [...s.invoices, ...s.purchases].filter(old => old.status !== "draft");
  const maxOfficialNumber = officialSequence.reduce((max, old) => Math.max(max, Number(/^(?:INV|PUR)-(\d+)$/.exec(old.number)?.[1] || 0)), 0);
  const nextOfficialNumber = () => `${prefix}-${String(maxOfficialNumber + 1).padStart(5, "0")}`;
  const maxDraftNumber = list.reduce((max, old) => Math.max(max, Number(new RegExp(`^${draftPrefix}-(\\d{5})$`).exec(old.number)?.[1] || 0)), 0);
  const nextDraftNumber = () => {
    assert(maxDraftNumber < 99999, `The ${kind === "Sale" ? "sales draft" : "purchase order"} reference sequence is full.`);
    return `${draftPrefix}-${String(maxDraftNumber + 1).padStart(5, "0")}`;
  };
  const number = t.status === "draft"
    ? new RegExp(`^${draftPrefix}-\\d{5}$`).test(t.number || "") ? t.number : nextDraftNumber()
    : t.number?.startsWith(`${prefix}-`) ? t.number : nextOfficialNumber();
  assert(!list.some(old => old.number === number), "This bill reference is already in use. Refresh the bill list and try again to get a new reference.");
  let customers = s.customers;
  if (kind === "Sale" && !t.contactId) {
    const phone = (t.walkInPhone || "").replace(/[^0-9+]/g, "");
    const matches = phone ? s.customers.filter(c => c.phone.replace(/[^0-9+]/g, "") === phone) : [];
    assert(matches.length <= 1, "This phone matches multiple customers. Select the correct customer explicitly.");
    const customer = matches[0] || { id: uid(), name: t.walkInName?.trim() || t.walkInCompany?.trim() || `Walk-in ${number}`, company: t.walkInCompany?.trim() || "", phone: t.walkInPhone?.trim() || "", address: t.walkInAddress?.trim() || "", email: "" };
    customers = matches.length ? s.customers : [...s.customers, customer];
    t = { ...t, contactId: customer.id };
  }
  const trade = {
    ...t,
    financialAccountId: paymentAccountId(s, t.method),
    createdAt: t.createdAt || Date.now(),
    number,
    paid: t.status !== "draft" && t.method === "Cheque" ? 0 : t.paid,
    status: t.status === "draft" ? "draft" as const : "posted" as const,
    postedAt: t.status === "draft" ? undefined : t.postedAt || new Date().toISOString(),
    costBefore: kind === "Purchase" && t.status !== "draft" ? Object.fromEntries(t.lines.map(l => [l.productId, s.products.find(p => p.id === l.productId)!.cost])) : undefined,
  };
  const moves: Movement[] = trade.lines.map((l, index) => ({
    id: uid(),
    createdAt: trade.createdAt,
    productId: l.productId,
    locationId: l.locationId || "main",
    qty: l.qty * (kind === "Sale" ? -1 : 1),
    unitCost: kind === "Purchase" ? purchaseLineNetCost(trade, index) : l.cost,
    date: t.date,
    type: kind,
    reference: trade.number,
    reason: "",
    supplierId: kind === "Purchase" ? trade.contactId : undefined,
    packageCount: l.packageCount,
    packageSize: l.packageSize,
  }));
  return {
    ...s,
    [kind === "Sale" ? "invoices" : "purchases"]: [...list, trade],
    customers,
    movements: trade.status === "draft" ? s.movements : [...s.movements, ...moves],
    payments: trade.status !== "draft" && t.method === "Cheque" && t.paid > 0
      ? [...s.payments, { id: uid(), createdAt: trade.createdAt, date: t.date, kind: kind === "Sale" ? "Customer" : "Supplier", contactId: t.contactId, tradeId: trade.id, amount: t.paid, method: "Cheque", head: t.head, notes: "Cheque received with bill", chequeNumber: t.chequeNumber, chequeBank: t.chequeBank, chequeDate: t.chequeDate, chequeStatus: "pending" as const }]
      : s.payments,
    products:
      kind === "Purchase" && trade.status !== "draft"
        ? s.products.map((p) => {
            const lines = t.lines.filter((l) => l.productId === p.id);
            return lines.length
              ? {
                  ...p,
                  supplierIds: Array.from(new Set([...(p.supplierIds || []), trade.contactId].filter(Boolean))),
                  cost: round(lines.reduce((n, l) => n + purchaseLineNetCost(trade, trade.lines.indexOf(l)) * l.qty, 0) / lines.reduce((n, l) => n + l.qty, 0)),
                }
              : p;
          })
        : s.products,
  };
}
export function recordPayment(s: Store, p: Payment): Store {
  const sameId = s.payments.find(payment => payment.id === p.id);
  if (sameId) {
    const fields = ["date", "kind", "contactId", "tradeId", "amount", "method", "head", "notes", "accountLevel", "advance", "advanceApplication", "creditApplication", "creditSources", "refundSources", "reversalOfCorrectionId", "sourceAdvanceId", "allocations", "chequeNumber", "chequeBank", "chequeDate"] as const;
    if (fields.every(key => JSON.stringify(sameId[key]) === JSON.stringify(p[key]))) return s;
    assert(false, "Payment exceeds the amount or details already recorded for this request ID.");
  }
  const t = (p.kind === "Customer" ? s.invoices : s.purchases).find(
    (t) => t.id === p.tradeId && t.contactId === p.contactId,
  );
  requireOpenDate(s, p.date);
  if (p.accountLevel) {
    const contactExists = p.kind === "Supplier" ? s.suppliers.some(contact => contact.id === p.contactId) : s.customers.some(contact => contact.id === p.contactId);
    const walkInRefund = !p.contactId && p.kind === "Customer" && p.amount < 0 && !!p.refundSources?.length && p.refundSources.every(source => {
      const keys = [source.tradeId, source.advanceId, source.accountPaymentId, source.accountBalance ? "balance" : undefined].filter(Boolean);
      const invoice = source.tradeId ? s.invoices.find(item => item.id === source.tradeId) : undefined;
      return keys.length === 1 && !!invoice && !invoice.contactId && isPosted(invoice);
    });
    assert(!p.advance && !p.tradeId && (walkInRefund || !!p.contactId && contactExists), `Select a ${p.kind.toLowerCase()} account for this payment.`);
    assert(Number.isFinite(p.amount) && p.amount !== 0 && round(p.amount) === p.amount, "Enter a valid account payment amount.");
    if (p.amount < 0 && p.refundSources?.length) {
      assert(round(p.refundSources.reduce((sum, source) => sum + source.amount, 0)) === Math.abs(p.amount), "Refund source allocations must equal the refund amount.");
      const keys = p.refundSources.map(source => [source.tradeId, source.advanceId, source.accountPaymentId, source.accountBalance ? "balance" : undefined].filter(Boolean));
      assert(keys.every(key => key.length === 1) && new Set(keys.map(key => key[0])).size === keys.length, "Each refund source must be selected once.");
      for (const source of p.refundSources) {
        assert(Number.isFinite(source.amount) && source.amount > 0 && round(source.amount) === source.amount, "Refund source amounts must be positive and use up to two decimals.");
        if (source.reversalOfCorrectionId) {
          const correction = (s.corrections || []).find(item => item.id === source.reversalOfCorrectionId);
          assert(!!correction && correction.tradeId === source.tradeId && correction.after.status === "void" && correction.settlement?.disposition === "refunded" && correction.settlement.refundPaymentId === p.id && p.reversalOfCorrectionId === correction.id && source.amount <= correction.settlement.refundAmount, "This reversal refund is not linked to a matching paid-bill reversal.");
          continue;
        }
        if (walkInRefund) {
          const invoice = s.invoices.find(item => item.id === source.tradeId && !item.contactId && isPosted(item));
          assert(!!invoice && source.amount <= Math.max(0, -balance(s, invoice)), "The selected walk-in invoice no longer has enough available credit to refund.");
        } else {
          const available = availableContactCreditSources(s, p.kind, p.contactId);
          const found = available.find(item => source.tradeId ? item.tradeId === source.tradeId : source.advanceId ? item.advanceId === source.advanceId : source.accountPaymentId ? item.accountPaymentId === source.accountPaymentId : !!source.accountBalance && !!item.accountBalance);
          assert(source.amount <= (found?.amount || 0), "The selected refund source no longer has enough available credit. Refresh and try again.");
        }
      }
    } else if (p.amount < 0) {
      throw new Error("Select the credit source for this refund before submitting it.");
    }
    if (p.amount < 0 && !p.refundSources?.length) throw new Error("Select the credit source for this refund before submitting it.");
    const sourcedRefund = p.amount < 0 && !!p.refundSources?.length;
    const remaining = sourcedRefund ? -Math.abs(p.amount) : p.kind === "Supplier" ? supplierPayableBalance(s, p.contactId) : contactBalance(s, "Customer", p.contactId);
    assert(
      (sourcedRefund && Math.abs(p.amount) <= Math.abs(remaining)) ||
        (remaining > 0 && p.amount > 0 && p.amount <= remaining) ||
        (remaining < 0 && p.amount < 0 && Math.abs(p.amount) <= Math.abs(remaining)),
      "Payment exceeds this contact’s remaining account balance.",
    );
    assert(s.heads.includes(p.head), "Choose an existing account head from the list.");
    assert(p.method === "Cash" || p.method === "Bank" || p.method === "Cheque" || (s.financialAccounts || []).some(a => a.name === p.method && a.active !== false), "Choose Cash, Bank, Cheque, or an active payment account from the list.");
    if (p.method === "Cheque") {
      assert(!!p.chequeNumber?.trim() && !!p.chequeBank?.trim() && !!p.chequeDate, "Enter the cheque number, bank, and expected clearance date.");
      p.chequeStatus = "pending";
    }
    return { ...s, payments: [...s.payments, { ...p, financialAccountId: paymentAccountId(s, p.method), createdAt: Date.now() }] };
  }
  if (p.creditApplication) {
    const allocations = p.allocations || [];
    assert(!p.tradeId && !p.accountLevel && !p.advance && !!p.contactId && !!allocations.length, "Select one or more bills to apply this credit to.");
    assert(p.method === "Credit adjustment", "Credit applications must use the Credit adjustment method.");
    assert(p.amount > 0 && Number.isFinite(p.amount) && round(p.amount) === p.amount, "Enter a valid credit application amount.");
    assert(s.heads.includes(p.head), "Choose an existing account head from the list.");
    assert(allocations.every(allocation => Number.isFinite(allocation.amount) && allocation.amount > 0 && round(allocation.amount) === allocation.amount), "Every bill allocation must be a positive amount with up to two decimals.");
    assert(new Set(allocations.map(allocation => allocation.tradeId)).size === allocations.length, "A bill can only appear once in the credit allocations.");
    assert(round(allocations.reduce((sum, allocation) => sum + allocation.amount, 0)) === p.amount, "The credit amount must equal the total allocated across selected bills.");
    const sources = p.creditSources || [];
    assert(round(sources.reduce((sum, source) => sum + source.amount, 0)) === p.amount, "Select available credit sources equal to the amount being applied.");
    const sourceKeys = sources.map(source => {
      const keys = [source.tradeId, source.advanceId, source.accountPaymentId, source.accountBalance ? "account-balance" : undefined].filter(Boolean);
      return keys.length === 1 ? `${source.tradeId ? "trade" : source.advanceId ? "advance" : source.accountPaymentId ? "account" : "balance"}:${keys[0]}` : "invalid";
    });
    assert(sourceKeys.every(key => key !== "invalid") && new Set(sourceKeys).size === sourceKeys.length, "Each credit source can only be used once per adjustment.");
    const availableSources = availableContactCreditSources(s, p.kind, p.contactId);
    for (const source of sources) {
      assert(Number.isFinite(source.amount) && source.amount > 0 && round(source.amount) === source.amount, "Credit source amounts must be positive and use up to two decimals.");
      const available = availableSources.find(item =>
        source.tradeId ? item.tradeId === source.tradeId :
        source.advanceId ? item.advanceId === source.advanceId :
        source.accountPaymentId ? item.accountPaymentId === source.accountPaymentId : item.accountBalance,
      );
      assert(source.amount <= (available?.amount || 0), "A selected credit source no longer has enough available credit. Refresh the bill or payment and try again.");
    }
    for (const allocation of allocations) {
      const trade = (p.kind === "Customer" ? s.invoices : s.purchases).find(item => item.id === allocation.tradeId && item.contactId === p.contactId);
      const pendingPayments = trade ? s.payments.filter(payment => payment.chequeStatus === "pending" && (payment.tradeId === trade.id || payment.allocations?.some(item => item.tradeId === trade.id))).reduce((sum, payment) => sum + (payment.allocations?.find(item => item.tradeId === trade.id)?.amount || (payment.tradeId === trade.id ? Math.abs(payment.amount) : 0)), 0) : 0;
      const pendingForwarded = trade && p.kind === "Supplier" ? (s.crossCheques || []).filter(cheque => cheque.destinationKind === "Supplier" && cheque.destinationId === trade.contactId && ["pending", "submitted"].includes(cheque.status)).reduce((sum, cheque) => sum + (cheque.allocations || []).filter(item => item.tradeId === trade.id).reduce((n, item) => n + item.amount, 0), 0) : 0;
      const due = trade ? Math.max(0, round(balance(s, trade) - pendingPayments - pendingForwarded)) : 0;
      assert(!!trade && isPosted(trade) && due > 0 && allocation.amount <= due, "Credit allocations must be within the selected posted bills’ remaining balances after pending payments.");
    }
    return { ...s, payments: [...s.payments, { ...p, financialAccountId: undefined, createdAt: Date.now() }] };
  }
  if (p.advanceApplication) {
    const source = s.payments.find(payment => payment.id === p.sourceAdvanceId && payment.advance && !payment.tradeId && payment.kind === p.kind && payment.contactId === p.contactId && isSettledPayment(payment));
    const remainingAdvance = availableAdvancePayments(s, p.kind, p.contactId).find(item => item.payment.id === p.sourceAdvanceId)?.amount || 0;
    assert(!!source && !(s.crossCheques || []).some(cheque => cheque.sourcePaymentId === source!.id), "Choose an available, settled advance for this bill.");
    assert(p.method === "Credit adjustment" && !!t && isPosted(t) && t.contactId === p.contactId, "Advance applications must be linked to a posted bill for the same contact.");
    assert(Number.isFinite(p.amount) && p.amount > 0 && round(p.amount) === p.amount && p.amount <= remainingAdvance, "The applied amount exceeds the remaining advance balance.");
    assert(p.amount <= Math.max(0, balance(s, t!)), "The applied advance exceeds this bill’s remaining balance.");
    assert(s.heads.includes(p.head), "Choose an existing account head from the list.");
    return { ...s, payments: [...s.payments, { ...p, createdAt: Date.now() }] };
  }
  if (p.advance) {
    assert(!p.tradeId && !!p.contactId, "Select a customer or supplier for the advance payment.");
    assert(isLinkedReturnCreditAdvance(p) || contactBaseBalance(s, p.kind, p.contactId) >= 0, "Settle the existing account credit before recording a new advance.");
    assert(Number.isFinite(p.amount) && p.amount >= 0.01 && round(p.amount) === p.amount, "Advance payment must be greater than zero.");
    assert(s.heads.includes(p.head), "Choose an existing account head from the list.");
    assert(p.method === "Credit adjustment" || p.method === "Cash" || p.method === "Bank" || p.method === "Cheque" || (s.financialAccounts || []).some(a => a.name === p.method && a.active !== false), "Choose a valid payment method.");
    if (p.method === "Cheque") {
      assert(!!p.chequeNumber?.trim() && !!p.chequeBank?.trim() && !!p.chequeDate, "Enter the cheque number, bank, and expected clearance date.");
      p.chequeStatus = "pending";
    }
    return { ...s, payments: [...s.payments, { ...p, financialAccountId: paymentAccountId(s, p.method), createdAt: Date.now() }] };
  }
  if (p.allocations?.length) {
    assert(!p.tradeId && !p.accountLevel && !!p.contactId, "Choose a saved contact before allocating this payment to bills.");
    assert(p.allocations.every(allocation => Number.isFinite(allocation.amount) && allocation.amount > 0 && round(allocation.amount) === allocation.amount), "Every bill allocation must be a positive amount with up to two decimals.");
    assert(new Set(p.allocations.map(allocation => allocation.tradeId)).size === p.allocations.length, "A bill can only appear once in the payment allocations.");
    assert(round(p.allocations.reduce((sum, allocation) => sum + allocation.amount, 0)) === p.amount, "The payment amount must equal the total allocated across selected bills.");
    for (const allocation of p.allocations) {
      const trade = (p.kind === "Customer" ? s.invoices : s.purchases).find(item => item.id === allocation.tradeId && item.contactId === p.contactId);
      assert(!!trade && isPosted(trade), "Select posted bills belonging to this contact.");
      const pending = s.payments.filter(payment => payment.chequeStatus === "pending" && (payment.tradeId === trade!.id || payment.allocations?.some(item => item.tradeId === trade!.id))).reduce((sum, payment) => sum + (payment.allocations?.find(item => item.tradeId === trade!.id)?.amount || (payment.tradeId === trade!.id ? Math.abs(payment.amount) : 0)), 0);
      const pendingForwarded = (s.crossCheques || []).filter(cheque => cheque.destinationKind === "Supplier" && cheque.destinationId === trade!.contactId && ["pending", "submitted"].includes(cheque.status)).reduce((sum, cheque) => sum + (cheque.allocations || []).filter(item => item.tradeId === trade!.id).reduce((n, item) => n + item.amount, 0), 0);
      assert(allocation.amount + pending + pendingForwarded <= Math.max(0, balance(s, trade!)), "An allocation exceeds a selected bill’s remaining balance after pending cheques.");
    }
    assert(s.heads.includes(p.head), "Choose an existing account head from the list.");
    assert(p.method === "Cash" || p.method === "Bank" || p.method === "Cheque" || (s.financialAccounts || []).some(account => account.name === p.method && account.active !== false), "Choose Cash, Bank, Cheque, or an active payment account from the list.");
    if (p.method === "Cheque") {
      assert(!!p.chequeNumber?.trim() && !!p.chequeBank?.trim() && !!p.chequeDate, "Enter the cheque number, bank, and expected clearance date.");
      p.chequeStatus = "pending";
    }
    return { ...s, payments: [...s.payments, { ...p, financialAccountId: paymentAccountId(s, p.method), createdAt: Date.now() }] };
  }
  assert(!!t && isPosted(t), p.kind === "Customer"
    ? "Select an unpaid customer bill belonging to this contact. To record a payment without linking it to a bill, choose Customer advance."
    : "Select an unpaid purchase belonging to this supplier.");
  assert(
    Number.isFinite(p.amount) && Math.abs(p.amount) >= 0.01 && round(p.amount) === p.amount,
    "Payment must be greater than zero.",
  );
  const due = t ? balance(s, t) : 0;
  const pendingCheques = s.payments
    .filter((payment) => payment.tradeId === p.tradeId && payment.chequeStatus === "pending")
    .reduce((sum, payment) => sum + Math.abs(payment.amount), 0);
  assert(
    (due > 0 && p.amount > 0 && p.amount + pendingCheques <= due) ||
      (due < 0 && p.amount < 0 && Math.abs(p.amount) + pendingCheques <= Math.abs(due)),
    "This payment exceeds the remaining bill balance after pending cheques. Check the amount and previous payments.",
  );
  assert(s.heads.includes(p.head), "Choose an existing account head from the list.");
  assert(
    p.method === "Credit adjustment" || p.method === "Cash" || p.method === "Bank" || p.method === "Cheque" || (s.financialAccounts || []).some((account) => account.name === p.method && account.active !== false),
    "Choose Cash, Bank, Cheque, or an active payment account from the list.",
  );
  if (p.method === "Cheque") {
    assert(!!p.chequeNumber?.trim() && !!p.chequeBank?.trim() && !!p.chequeDate, "Enter the cheque number, bank, and expected clearance date.");
    p.chequeStatus = "pending";
  }
  return { ...s, payments: [...s.payments, { ...p, financialAccountId: paymentAccountId(s, p.method), createdAt: Date.now() }] };
}
export function applyHeldCreditToTrade(s: Store, kind: "Customer" | "Supplier", trade: Trade, amount: number): Store {
  if (amount === 0) return s;
  let remaining = amount;
  const creditSources = availableContactCreditSources(s, kind, trade.contactId).filter(source => !source.advanceId).flatMap(({ reference: _reference, ...source }) => {
    const applied = round(Math.min(remaining, source.amount));
    remaining = round(remaining - applied);
    return applied > 0 ? [{ ...source, amount: applied }] : [];
  });
  assert(remaining === 0, `Available ${kind.toLowerCase()} credit changed. Refresh the bill and try again.`);
  return recordPayment(s, {
    id: uid(), date: trade.date, kind, contactId: trade.contactId, tradeId: "",
    allocations: [{ tradeId: trade.id, amount }], creditApplication: true, creditSources, amount,
    method: "Credit adjustment", head: trade.head, notes: `${kind} credit applied to ${trade.number}`,
  });
}
export function refundContactCredit(s: Store, kind: "Customer" | "Supplier", id: string, amount: number, method: string, head: string, date = today(), notes = "Credit refund", sourceKey?: string, cheque?: Pick<Payment, "chequeNumber" | "chequeBank" | "chequeDate">) {
  assert(Number.isFinite(amount) && amount > 0 && round(amount) === amount, "Enter a valid positive refund amount.");
  const candidates = availableContactCreditSources(s, kind, id).filter(source => !sourceKey || sourceKey === "multiple" || source.tradeId && sourceKey === `trade:${source.tradeId}` || source.advanceId && sourceKey === `advance:${source.advanceId}` || source.accountPaymentId && sourceKey === `account:${source.accountPaymentId}` || source.accountBalance && sourceKey === "balance");
  let remaining = amount;
  const refundSources = candidates.flatMap(({ reference: _reference, ...source }) => {
    const portion = round(Math.min(remaining, source.amount));
    remaining = round(remaining - portion);
    return portion > 0 ? [{ ...source, amount: portion }] : [];
  });
  assert(remaining === 0, `The selected ${kind.toLowerCase()} credit source no longer has enough available balance. Refresh and try again.`);
  return recordPayment(s, { id: uid(), date, kind, contactId: id, tradeId: "", accountLevel: true, amount: -amount, method, head, notes, refundSources, ...cheque });
}
export function applyAdvanceToTrade(s: Store, trade: Trade, amount: number, date = trade.date): Store {
  assert(isPosted(trade) && !!trade.contactId, "Post a bill with a saved customer or supplier before applying an advance.");
  assert(Number.isFinite(amount) && amount > 0 && round(amount) === amount && amount <= balance(s, trade), "Enter an advance amount within this bill’s remaining balance.");
  const kind = trade.number.startsWith("PUR") ? "Supplier" : "Customer";
  let next = s;
  let remaining = amount;
  for (const source of availableAdvancePayments(next, kind, trade.contactId)) {
    if (remaining <= 0) break;
    const portion = round(Math.min(remaining, source.amount));
    if (portion <= 0) continue;
    next = recordPayment(next, {
      id: uid(), date, kind, contactId: trade.contactId, tradeId: trade.id,
      advanceApplication: true, sourceAdvanceId: source.payment.id, amount: portion,
      method: "Credit adjustment", head: trade.head,
      notes: `Advance applied to ${trade.number}`,
    });
    remaining = round(remaining - portion);
  }
  assert(remaining === 0, "The available advance changed before it could be applied. Refresh the bill and try again.");
  return next;
}
export function clearCheque(s: Store, paymentId: string): Store {
  const payment = s.payments.find((p) => p.id === paymentId && p.chequeStatus === "pending");
  assert(!!payment, "This cheque is no longer pending.");
  return { ...s, payments: s.payments.map((p) => p.id === paymentId ? { ...p, chequeStatus: "cleared", clearedDate: today() } : p) };
}
export function returnStockSources(s: Store, kind: ReturnRecord["kind"], productId: string, trade?: Trade) {
  const activeIds = (s.locations || []).filter(location => location.active).map(location => location.id);
  const lines = trade && isPosted(trade) ? trade.lines.filter(line => line.productId === productId) : [];
  const locationIds = kind === "Damaged stock" ? activeIds : [...new Set(lines.map(line => line.locationId || "main"))];
  return locationIds.filter(id => activeIds.includes(id)).flatMap(locationId => {
    const onHand = stockAt(s, productId, locationId);
    if (kind === "Damaged stock") return onHand > 0 ? [{ locationId, available: onHand }] : [];
    const originalQty = lines.filter(line => (line.locationId || "main") === locationId).reduce((sum, line) => sum + line.qty, 0);
    const returnedQty = s.returns
      .filter(entry => entry.kind === kind && entry.tradeId === trade?.id && entry.productId === productId && (entry.locationId || "main") === locationId)
      .reduce((sum, entry) => sum + entry.qty, 0);
    const remaining = roundQty(originalQty - returnedQty);
    const available = kind === "Purchase return" ? Math.min(remaining, onHand) : remaining;
    return available > 0 ? [{ locationId, available }] : [];
  });
}

export function recordReturnAcrossStock(s: Store, r: ReturnRecord, trade?: Trade): Store {
  const sources = returnStockSources(s, r.kind, r.productId, trade);
  const available = roundQty(sources.reduce((sum, source) => sum + source.available, 0));
  assert(validNumber(r.qty, 0.001) && roundQty(r.qty) === r.qty, "Enter a positive quantity with up to three decimals.");
  assert(r.qty <= available, `Only ${available} units are available for this return.`);
  let next = s;
  let remaining = r.qty;
  for (const [index, source] of sources.entries()) {
    const qty = Math.min(remaining, source.available);
    next = recordReturn(next, { ...r, id: index ? uid() : r.id, locationId: source.locationId, qty });
    remaining = roundQty(remaining - qty);
    if (remaining === 0) break;
  }
  return next;
}

export function recordReturn(s: Store, r: ReturnRecord): Store {
  requireOpenDate(s, r.date);
  assert(
    validNumber(r.qty, 0.001) && roundQty(r.qty) === r.qty && !!r.reason.trim(),
    "Enter a positive return quantity and explain the reason for the return.",
  );
  const p = s.products.find((p) => p.id === r.productId);
  assert(!!p, "Select an existing product.");
  const sourceTrade = r.kind === "Sales return" ? s.invoices.find(trade => trade.id === r.tradeId) : r.kind === "Purchase return" ? s.purchases.find(trade => trade.id === r.tradeId) : undefined;
  const sourceLines = sourceTrade?.lines.filter(line => line.productId === r.productId) || [];
  const sourceLocations = [...new Set(sourceLines.map(line => line.locationId || "main"))];
  const locationId = r.kind === "Damaged stock" ? r.locationId || "main" : r.locationId || (sourceLocations.length === 1 ? sourceLocations[0] : "");
  assert(!!locationId && (s.locations || []).some(location => location.id === locationId && location.active), "Choose an active location for this stock return.");
  assert(r.kind === "Damaged stock" || sourceLocations.includes(locationId), "Return stock to the location recorded on the original bill.");
  let amount = 0,
    cost = p?.cost || 0;
  if (r.kind !== "Damaged stock") {
    const t = (r.kind === "Sales return" ? s.invoices : s.purchases).find(
      (t) => t.id === r.tradeId,
    );
    const lines = t?.lines.filter((l) => l.productId === r.productId && (l.locationId || "main") === locationId) || [];
    assert(lines.every(line => !line.unit || line.unit.trim().toLocaleLowerCase() === (p?.unit || "piece").trim().toLocaleLowerCase()), "This bill uses a different unit than the product's current base unit. Review the historical unit before recording a return.");
    const qty = lines.reduce((n, l) => n + l.qty, 0);
    const previous = s.returns
      .filter(
        (x) =>
          x.kind === r.kind &&
          x.tradeId === r.tradeId &&
          x.productId === r.productId && (x.locationId || "main") === locationId,
      )
      .reduce((n, x) => n + x.qty, 0);
    assert(
      !!t && isPosted(t) && qty > 0 && r.qty <= roundQty(qty - previous),
      `This return exceeds the remaining quantity on the original bill${t ? ` (${roundQty(qty - previous)} remaining)` : ""}. Check earlier returns and enter a smaller quantity.`,
    );
    assert(!!t && r.date >= t.date, "The return date cannot be earlier than the original transaction date. Choose the original bill date or a later date.");
    if (t)
      amount = Math.min(
        round(
          ((r.qty * lines.reduce((n, l) => n + l.qty * l.price - (l.discount || 0), 0)) / qty) *
            (subtotal(t) - lineDiscount(t) ? 1 - t.discount / (subtotal(t) - lineDiscount(t)) : 1) *
            (1 + t.tax / 100),
        ),
        Math.max(0, round(total(t) - returned(s, t.id))),
      );
    cost = round(lines.reduce((sum, line) => {
      const index = t!.lines.indexOf(line);
      return sum + line.qty * (r.kind === "Purchase return" ? purchaseLineNetCost(t!, index) : line.cost);
    }, 0) / qty);
  }
  const direction = r.kind === "Sales return" ? 1 : -1;
  assert(
    direction > 0 || r.qty <= stockAt(s, r.productId, locationId),
    "Not enough stock for this damage entry. Reduce the quantity or record incoming stock first.",
  );
  const nextReturnNumber = Math.max(0, ...s.returns.map(item => Number(/^RTN-(\d+)$/.exec(item.number || "")?.[1] || 0))) + 1;
  const entry = {
    ...r,
    locationId,
    number: r.number || `RTN-${String(nextReturnNumber).padStart(5, "0")}`,
    createdAt: Date.now(),
    tradeId: r.kind === "Damaged stock" ? "" : r.tradeId,
    amount,
    cost,
  };
  return {
    ...s,
    returns: [...s.returns, entry],
    movements: [
      ...s.movements,
      {
        id: uid(),
        createdAt: entry.createdAt,
        productId: r.productId,
        locationId,
        qty: r.qty * direction,
        unitCost: entry.cost,
        date: r.date,
        type: r.kind,
        reference: r.tradeId
          ? (r.kind === "Sales return" ? s.invoices : s.purchases).find(
              (t) => t.id === r.tradeId,
            )?.number || ""
          : "Damage",
        reason: r.reason,
      },
    ],
  };
}
export type FinancialRow = {
  debit?: number;
  credit?: number;
  date: string;
  reference: string;
  type: string;
  head: string;
  method: string;
  financialAccountId?: string;
  amount: number;
  cash: number;
  bank: number;
  contactId: string;
};
const splitSettlementAmount = (amount: number, weights: number[]) => {
  if (!weights.length) return [];
  const totalWeight = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (!totalWeight) return weights.map(() => 0);
  const cents = Math.round(Math.abs(amount) * 100);
  const shares = weights.map((weight, index) => {
    const exact = cents * Math.max(0, weight) / totalWeight;
    const whole = Math.floor(exact);
    return { index, cents: whole, fraction: exact - whole };
  });
  let remainder = cents - shares.reduce((sum, share) => sum + share.cents, 0);
  shares.slice().sort((a, b) => b.fraction - a.fraction || a.index - b.index).slice(0, remainder).forEach(share => { shares[share.index].cents += 1; });
  const sign = amount < 0 ? -1 : 1;
  return shares.map(share => round(sign * share.cents / 100));
};
export function financialRows(s: Store): FinancialRow[] {
  const entries: { row: FinancialRow; createdAt: number; entryOrder: number; lineOrder: number }[] = [];
  const rows: FinancialRow[] = [];
  let entryOrder = 0;
  let currentCreatedAt = 0;
  let lineOrder = 0;
  const beginEntry = (createdAt?: number | string) => {
    entryOrder += 1;
    currentCreatedAt = createdTimestamp(createdAt);
    lineOrder = 0;
  };
  const push = (
    date: string,
    reference: string,
    type: string,
    head: string,
    method: string,
    amount: number,
    flow: number,
    contactId = "",
    financialAccountId = "",
  ) => {
    const row: FinancialRow = {
      date,
      reference,
      type,
      head,
      method,
      amount: round(amount),
      cash: method === "Cash" ? round(flow) : 0,
      bank: method !== "Cash" && method !== "Credit adjustment" ? round(flow) : 0,
      contactId,
      financialAccountId: financialAccountId || (["Cash", "Bank", "Cheque"].includes(method) ? undefined : s.financialAccounts?.find(a => a.name === method)?.id),
    };
    rows.push(row);
    entries.push({ row, createdAt: currentCreatedAt, entryOrder, lineOrder: lineOrder++ });
  };
  const postLine = (date: string, reference: string, type: string, head: string, debit: number, credit: number, createdAt?: number | string) => {
    beginEntry(createdAt);
    push(date, reference, type, head, "Journal adjustment", round(debit - credit), 0);
    rows.at(-1)!.debit = round(debit);
    rows.at(-1)!.credit = round(credit);
  };
  const postPair = (date: string, reference: string, type: string, debitAccount: string, creditAccount: string, amount: number, createdAt?: number | string) => {
    const value = round(Math.abs(amount));
    if (!value) return;
    if (amount > 0) {
      postLine(date, reference, type, debitAccount, value, 0, createdAt);
      postLine(date, reference, type, creditAccount, 0, value, createdAt);
    } else {
      postLine(date, reference, type, debitAccount, 0, value, createdAt);
      postLine(date, reference, type, creditAccount, value, 0, createdAt);
    }
  };
  const tradeRevenue = (trade: Trade) => round(subtotal(trade) - lineDiscount(trade) - trade.discount);
  const purchaseCost = (trade: Trade) => round(trade.lines.reduce((sum, line) => sum + line.qty * line.cost - (line.discount || 0), 0) - trade.discount);
  const original = (t: Trade) => (s.corrections || []).find(c => c.tradeId === t.id)?.before || t;
  s.invoices.map(original).filter(isPosted).forEach((t) => {
    beginEntry(t.createdAt);
    push(
      t.date,
      t.number,
      "Sale",
      t.head,
      t.method,
      tradeRevenue(t),
      t.paid,
      t.contactId,
      t.financialAccountId,
    );
    rows.at(-1)!.debit = 0;
    rows.at(-1)!.credit = tradeRevenue(t);
    const tax = round(total(t) - tradeRevenue(t));
    if (tax > 0) postLine(t.date, t.number, "Sales tax", "Sales tax payable", 0, tax, t.createdAt);
  });
  s.purchases.map(original).filter(isPosted).forEach((t) => {
    beginEntry(t.createdAt);
    const linkedCredit = (s.journals || []).find(v => v.status === "posted" && v.sourcePurchaseId === t.id);
    const inventoryCost = purchaseCost(t);
    push(t.date, t.number, "Purchase", "Inventory", t.method, inventoryCost, -t.paid, t.contactId, t.financialAccountId);
    rows.at(-1)!.debit = inventoryCost;
    rows.at(-1)!.credit = 0;
    const tax = round(total(t) - inventoryCost);
    if (tax > 0) postLine(t.date, t.number, "Purchase tax", "Input tax asset", tax, 0, t.createdAt);
  });
  // Posted purchase debit notes reverse the supplier payable and purchase
  // account; the product stock movement is recorded on the ReturnRecord.
  for (const movement of s.movements) {
    if (movement.type !== "Purchase deletion reversal" || movement.financialAmount === undefined) continue;
    const head = movement.financialHead || "Purchases";
    const contactId = movement.financialContactId || "";
    // Both entries are accruals. Supplier advances carry the actual payment.
    beginEntry(movement.createdAt);
    push(movement.originalPurchaseDate || movement.date, movement.reference, "Purchase", head, "Credit adjustment", -movement.financialAmount, 0, contactId);
    beginEntry(movement.createdAt);
    push(movement.date, movement.reference, "Purchase deletion reversal", head, "Credit adjustment", movement.financialAmount, 0, contactId);
  }
  s.expenses.forEach((e) => {
    beginEntry(e.createdAt);
    push(
      e.date,
      e.notes || "Expense",
      "Expense",
      e.head,
      e.method,
      -e.amount,
      -e.amount,
      "",
      e.financialAccountId,
    );
  });
  s.payments.forEach(p => {
    beginEntry(p.createdAt);
    const contactSign = p.kind === "Customer" ? 1 : -1;
    if (p.creditApplication) {
      for (const source of p.creditSources || [])
        push(p.date, source.tradeId ? (p.kind === "Customer" ? s.invoices : s.purchases).find(trade => trade.id === source.tradeId)?.number || "" : source.accountPaymentId || "", "Credit application source", p.head, "Credit adjustment", -contactSign * source.amount, 0, p.contactId);
      for (const allocation of p.allocations || [])
        push(p.date, (p.kind === "Customer" ? s.invoices : s.purchases).find(trade => trade.id === allocation.tradeId)?.number || "", "Credit applied to invoice", p.head, "Credit adjustment", contactSign * allocation.amount, 0, p.contactId);
      return;
    }
    if (p.advanceApplication) {
      const sourceAdvance = s.payments.find(payment => payment.id === p.sourceAdvanceId);
      push(p.date, sourceAdvance?.voucherNumber || "Advance", "Advance source released", p.head, "Credit adjustment", -contactSign * p.amount, 0, p.contactId);
      push(p.date, (p.kind === "Customer" ? s.invoices : s.purchases).find(trade => trade.id === p.tradeId)?.number || "", "Advance applied to bill", p.head, "Credit adjustment", contactSign * p.amount, 0, p.contactId);
      return;
    }
    const settlements = p.method === "Cheque" ? chequeSettlements(s, p) : [{ date: p.date, amount: p.amount, accountId: p.financialAccountId, status: "paid" }];
    const forwarded = p.method === "Cheque" && (s.crossCheques || []).some(c => c.sourcePaymentId === p.id);
    const tradeList = p.kind === "Customer" ? s.invoices : s.purchases;
    const allocations = p.allocations?.length
      ? p.allocations.map(allocation => ({ reference: tradeList.find(trade => trade.id === allocation.tradeId)?.number || "", amount: allocation.amount }))
      : p.refundSources?.length
        ? p.refundSources.map(source => ({ reference: source.tradeId ? tradeList.find(trade => trade.id === source.tradeId)?.number || "" : source.advanceId ? s.payments.find(payment => payment.id === source.advanceId)?.voucherNumber || "Advance" : source.accountPaymentId ? s.payments.find(payment => payment.id === source.accountPaymentId)?.voucherNumber || "Account credit" : "Account credit balance", amount: source.amount }))
        : [{ reference: tradeList.find(trade => trade.id === p.tradeId)?.number || "", amount: p.amount }];
    settlements.forEach(entry => {
      const splitAmounts = p.allocations?.length || p.refundSources?.length
        ? splitSettlementAmount(entry.amount, allocations.map(allocation => allocation.amount))
        : allocations.map(() => entry.amount);
      allocations.forEach((allocation, allocationIndex) => {
      const allocatedAmount = splitAmounts[allocationIndex];
      push(entry.date, allocation.reference, `${p.refundSources?.length ? `${p.kind} credit refund` : `${p.kind} payment`}${entry.status === "bounced" ? " reversal" : ""}`, p.head,
        forwarded ? "Credit adjustment" : entry.accountId === cashChequeSettlement ? "Cash" : p.method === "Cheque" && entry.accountId ? s.financialAccounts?.find(a => a.id === entry.accountId)?.name || "Cheque" : p.method,
        allocatedAmount * (p.kind === "Customer" ? 1 : -1), allocatedAmount * (p.kind === "Customer" ? 1 : -1), p.contactId, entry.accountId === cashChequeSettlement ? "" : entry.accountId);
      });
    });
  });
  for (const cheque of s.crossCheques || []) {
    if (cheque.destinationKind !== "Supplier") continue;
    const source = s.payments.find(payment => payment.id === cheque.sourcePaymentId);
    if (!source) continue;
    beginEntry(source.createdAt);
    const supplier = s.suppliers.find(item => item.id === cheque.destinationId);
    const ratio = cheque.amount ? cheque.amount / Math.max(Math.abs(source.amount), 1) : 0;
    for (const settlement of chequeSettlements(s, source))
      push(settlement.date, source.chequeNumber || cheque.id, "Supplier payment", source.head || "Supplier payments", "Credit adjustment", -settlement.amount * ratio, 0, supplier?.id || cheque.destinationId);
  }
  (s.partners || []).forEach(p => {
    beginEntry(p.createdAt);
    const contribution = p.kind === "Contribution";
    const amount = contribution ? p.amount : -p.amount;
    // A capital movement is a balanced two-sided posting. The cash/bank leg
    // changes the available funds; the equity leg preserves the funding source
    // separately from income and expenses.
    push(p.date, p.partner, `Partner ${p.kind.toLowerCase()}`, p.method === "Cash" ? "Cash" : p.method, p.method, amount, amount, "", p.financialAccountId);
    rows.at(-1)!.debit = contribution ? p.amount : 0;
    rows.at(-1)!.credit = contribution ? 0 : p.amount;
    const equityHead = `${contribution ? "Partner capital" : "Partner drawings"} · ${p.partner}`;
    const equityDebit = contribution ? 0 : p.amount;
    const equityCredit = contribution ? p.amount : 0;
    push(p.date, p.partner, `Partner ${p.kind.toLowerCase()}`, equityHead, "Journal adjustment", equityDebit - equityCredit, 0);
    rows.at(-1)!.debit = equityDebit;
    rows.at(-1)!.credit = equityCredit;
  });
  (s.corrections || []).forEach(c => {
    beginEntry(c.occurredAt);
    const oldTotal = total(c.before), newTotal = isPosted(c.after) ? total(c.after) : 0;
    const separateCashSettlement = !!c.settlement && c.settlement.disposition !== "incorrect";
    const oldPaid = separateCashSettlement ? 0 : c.before.paid;
    const newPaid = isPosted(c.after) ? c.after.paid : 0;
    if (c.kind === "Sale") {
      const oldRevenue = tradeRevenue(c.before), newRevenue = isPosted(c.after) ? tradeRevenue(c.after) : 0;
      const revenueDelta = round(newRevenue - oldRevenue);
      push(c.date, c.before.number, "Bill correction", "Sales", c.after.method, revenueDelta, newPaid - oldPaid, c.after.contactId, c.after.financialAccountId);
      rows.at(-1)!.debit = Math.max(0, -revenueDelta);
      rows.at(-1)!.credit = Math.max(0, revenueDelta);
      const oldTax = round(oldTotal - oldRevenue), newTax = round(newTotal - newRevenue), taxDelta = round(newTax - oldTax);
      if (taxDelta > 0) postLine(c.date, c.before.number, "Sales tax correction", "Sales tax payable", 0, taxDelta, c.occurredAt);
      else if (taxDelta < 0) postLine(c.date, c.before.number, "Sales tax correction", "Sales tax payable", -taxDelta, 0, c.occurredAt);
      const oldCost = round(c.before.lines.reduce((sum, line) => sum + line.qty * line.cost, 0));
      const newCost = isPosted(c.after) ? round(c.after.lines.reduce((sum, line) => sum + line.qty * line.cost, 0)) : 0;
      postPair(c.date, c.before.number, "Cost of goods sold correction", "Cost of goods sold", "Inventory", round(newCost - oldCost), c.occurredAt);
    } else {
      const oldCost = purchaseCost(c.before), newCost = isPosted(c.after) ? purchaseCost(c.after) : 0;
      const costDelta = round(newCost - oldCost);
      push(c.date, c.before.number, "Bill correction", "Inventory", c.after.method, costDelta, oldPaid - newPaid, c.after.contactId, c.after.financialAccountId);
      rows.at(-1)!.debit = Math.max(0, costDelta);
      rows.at(-1)!.credit = Math.max(0, -costDelta);
      const oldTax = round(oldTotal - oldCost), newTax = round(newTotal - newCost), taxDelta = round(newTax - oldTax);
      if (taxDelta > 0) postLine(c.date, c.before.number, "Purchase tax correction", "Input tax asset", taxDelta, 0, c.occurredAt);
      else if (taxDelta < 0) postLine(c.date, c.before.number, "Purchase tax correction", "Input tax asset", 0, -taxDelta, c.occurredAt);
    }
  });
  s.returns.forEach((r) => {
    beginEntry(r.createdAt);
    const returnTrade = r.kind === "Sales return"
      ? s.invoices.find(t => t.id === r.tradeId)
      : r.kind === "Purchase return"
        ? s.purchases.find(t => t.id === r.tradeId)
        : undefined;
    push(
      r.date,
      r.kind === "Damaged stock"
        ? "Damage"
        : r.debitNoteNumber || returnTrade?.number || "",
      r.kind,
      returnTrade?.head || "Returns",
      "Credit adjustment",
      r.kind === "Sales return"
        ? -r.amount
        : r.kind === "Purchase return"
          ? r.amount
          : -r.qty * r.cost,
      0,
      returnTrade?.contactId || "",
    );
    if (r.kind === "Sales return" && returnTrade) {
      const net = round(r.amount / (1 + returnTrade.tax / 100));
      rows.at(-1)!.amount = -net;
      rows.at(-1)!.debit = net;
      rows.at(-1)!.credit = 0;
      const tax = round(r.amount - net);
      if (tax > 0) postLine(r.date, r.number || returnTrade.number, "Sales tax reversal", "Sales tax payable", tax, 0, r.createdAt);
    }
    if (r.kind === "Purchase return") {
      const inventoryCost = round(r.qty * r.cost);
      rows.at(-1)!.head = "Inventory";
      rows.at(-1)!.amount = -inventoryCost;
      rows.at(-1)!.debit = 0;
      rows.at(-1)!.credit = inventoryCost;
    }
    if (r.kind === "Damaged stock") {
      rows.at(-1)!.head = "Damaged stock";
      rows.at(-1)!.debit = round(r.qty * r.cost);
      rows.at(-1)!.credit = 0;
    }
  });
  for (const movement of s.movements) {
    if (movement.type === "Bill correction" || movement.type === "Validation" || movement.type === "Stock transfer") continue;
    if (movement.type === "Opening stock") {
      const amount = movement.qty * stockMovementUnitCost(s, movement);
      postPair(movement.date, movement.reference, "Opening stock", "Inventory", "Opening inventory equity", amount, movement.createdAt);
    } else if (movement.type === "Sale") {
      const amount = Math.abs(movement.qty) * stockMovementUnitCost(s, movement);
      postPair(movement.date, movement.reference, "Cost of goods sold", "Cost of goods sold", "Inventory", amount, movement.createdAt);
    } else if (movement.type === "Sales return") {
      const amount = movement.qty * stockMovementUnitCost(s, movement);
      postPair(movement.date, movement.reference, "Sales return cost", "Inventory", "Cost of goods sold", amount, movement.createdAt);
    } else if (movement.type === "Purchase return") {
      const amount = Math.abs(movement.qty) * stockMovementUnitCost(s, movement);
      const returnedPurchase = s.returns.find(entry => entry.kind === "Purchase return" && entry.createdAt === movement.createdAt && entry.productId === movement.productId && entry.date === movement.date);
      const tax = returnedPurchase ? round(Math.abs(returnedPurchase.amount) - amount) : 0;
      if (tax > 0) postLine(movement.date, movement.reference, "Purchase tax reversal", "Input tax asset", 0, tax, movement.createdAt);
    } else if (movement.type === "Damaged stock") {
      const amount = Math.abs(movement.qty) * stockMovementUnitCost(s, movement);
      postLine(movement.date, movement.reference, "Damaged stock cost", "Inventory", 0, amount, movement.createdAt);
    } else if (movement.type === "Stock in" || movement.type === "Stock out") {
      const amount = movement.qty * stockMovementUnitCost(s, movement);
      postPair(movement.date, movement.reference, "Inventory adjustment", "Inventory", "Inventory adjustments", amount, movement.createdAt);
    }
  }
  const postLines = (date: string, reference: string, type: string, lines: JournalVoucher["lines"], postedAt?: string, createdAt?: number) => {
    beginEntry(createdAt ?? postedAt);
    lines.forEach(line => {
      const account = s.accounts?.find(a => a.id === line.accountId);
      const legacyHead = line.accountId.startsWith("legacy:") ? line.accountId.slice("legacy:".length) : "";
      const head = account?.name || (s.heads.includes(legacyHead) ? legacyHead : "Unknown account");
      const linkedBanks = (s.financialAccounts || []).filter(a => a.ledgerAccountId === line.accountId && (!a.createdAt || !!postedAt && a.createdAt <= postedAt));
      const bank = line.financialAccountId
        ? s.financialAccounts?.find(a => a.id === line.financialAccountId)
        : linkedBanks.length === 1 ? linkedBanks[0] : undefined;
      const amount = round(line.debit - line.credit);
      push(
        date,
        reference,
        type,
        head,
        bank?.name || "Journal adjustment",
        amount,
        0,
        "",
        bank?.id,
      );
      const row = rows.at(-1)!;
      row.debit = line.debit;
      row.credit = line.credit;
      row.cash = !bank && (account?.name === "Cash" && account.type === "Asset" || !account && legacyHead === "Cash" && s.heads.includes("Cash")) ? amount : 0;
      row.bank = bank || linkedBanks.length || head === "Bank" ? amount : 0;
    });
  };
  (s.journals || []).filter(v => v.status === "posted").forEach(v => postLines(v.date, v.number, "Journal", v.lines, v.postedAt, v.createdAt));
  (s.bankVouchers || []).filter(v => v.status === "posted").forEach(v => postLines(v.date, v.number, `Bank ${v.kind.toLowerCase()}`, bankVoucherLines(s, v), v.postedAt, v.createdAt));
  return entries
    .sort((a, b) => b.row.date.localeCompare(a.row.date) || b.createdAt - a.createdAt || b.entryOrder - a.entryOrder || a.lineOrder - b.lineOrder)
    .map(entry => entry.row);
}
export function profit(s: Store, from = "", to = "") {
  const netSales = (trade: Trade) => subtotal(trade) - lineDiscount(trade) - trade.discount;
  const accountsById = new Map(chartAccounts(s).map(account => [account.id, account]));
  let otherIncome = 0, otherExpenses = 0;
  const addLedgerLines = (lines: { accountId: string; debit: number; credit: number }[]) => {
    for (const line of lines) {
      const account = accountsById.get(line.accountId);
      if (!account) continue;
      const normalBalanceChange = account.nature === "Credit" ? line.credit - line.debit : line.debit - line.credit;
      if (account.type === "Income") otherIncome += normalBalanceChange;
      if (account.type === "Expense") otherExpenses += normalBalanceChange;
    }
  };
  (s.journals || []).filter(v => v.status === "posted" && periodMatch(v.date, from, to)).forEach(v => addLedgerLines(v.lines));
  (s.bankVouchers || []).filter(v => v.status === "posted" && periodMatch(v.date, from, to)).forEach(v => addLedgerLines(bankVoucherLines(s, v)));
  const invoices = s.invoices.map(t => s.corrections?.find(c => c.tradeId === t.id)?.before || t).filter(isPosted).filter((t) => periodMatch(t.date, from, to));
  const salesCorrections = (s.corrections || []).filter(c => c.kind === "Sale" && periodMatch(c.date, from, to));
  const salesDelta = salesCorrections.reduce((n, c) => n + (isPosted(c.after) ? netSales(c.after) : 0) - netSales(c.before), 0);
  const costDelta = salesCorrections.reduce((n, c) => n + (isPosted(c.after) ? c.after.lines.reduce((x, l) => x + l.qty * l.cost, 0) : 0) - c.before.lines.reduce((x, l) => x + l.qty * l.cost, 0), 0);
  const sales = invoices.reduce((n, t) => n + netSales(t), 0);
  const cogs = invoices.reduce((n, t) => n + s.movements.filter(movement => movement.type === "Sale" && movement.reference === t.number).reduce((sum, movement) => sum + Math.abs(movement.qty) * stockMovementUnitCost(s, movement), 0), 0);
  const salesReturns = s.returns.filter(
    (r) => r.kind === "Sales return" && periodMatch(r.date, from, to),
  );
  const returnRevenue = salesReturns.reduce((n, r) => {
    const t = s.invoices.find((t) => t.id === r.tradeId);
    return n + r.amount / (1 + (t?.tax || 0) / 100);
  }, 0);
  const returnCost = salesReturns.reduce((n, r) => n + r.qty * r.cost, 0);
  const damage = s.returns
    .filter((r) => r.kind === "Damaged stock" && periodMatch(r.date, from, to))
    .reduce((n, r) => n + r.qty * r.cost, 0);
  const expenses = s.expenses
    .filter((e) => periodMatch(e.date, from, to))
    .reduce((n, e) => n + e.amount, 0);
  const inventoryAdjustments = s.movements
    .filter(movement => (movement.type === "Stock in" || movement.type === "Stock out") && periodMatch(movement.date, from, to))
    .reduce((sum, movement) => sum + movement.qty * stockMovementUnitCost(s, movement), 0);
  return {
    revenue: round(sales + salesDelta - returnRevenue),
    otherIncome: round(otherIncome),
    cogs: round(cogs + costDelta - returnCost),
    expenses: round(expenses),
    otherExpenses: round(otherExpenses - inventoryAdjustments),
    damage: round(damage),
    net: round(sales + salesDelta - returnRevenue + otherIncome - cogs - costDelta + returnCost - expenses - otherExpenses + inventoryAdjustments - damage),
  };
}
