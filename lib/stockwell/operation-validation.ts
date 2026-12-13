import { chartAccounts } from "./accounts";
import { availableContactCreditSources, balance, emptyStore, isPosted, isSettledPayment, money, productHasHistory, productUnitLocked, recordPayment, recordReturn, recordTrade, returnNotesWithNumbers, saveProduct, saveContact, round, roundQty, stock, stockAt, today, total, unitAllowsDecimals, validUnitQuantity, type Payment, type Store, type Trade } from "./model";
import { deletePaidPurchase } from "./operations";
import { bankVoucherLines } from "./bank-vouchers";
import { canCorrectTrade, cashChequeSettlement, changeCheque, check, closeDay, correctTrade, linkLegacyWalkIn, expenseDateAllowed, tradeDateAllowed, previousDate, requireOpenDate, validDate, type Actor } from "./operations";
export type ValidationContext = { actor: Actor; occurredAt: string; receivedAt?: string; allowLateExpense?: boolean; developmentDeletion?: boolean; canonicalBillAliases?: Record<string, string[]> };
const clean = (value: any): any => Array.isArray(value) ? value.map(clean) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => [k, clean(value[k])])) : value;
export const same = (a: unknown, b: unknown) => JSON.stringify(clean(a)) === JSON.stringify(clean(b));
const without = (value: any, keys: string[]) => Object.fromEntries(Object.entries(value).filter(([k]) => !keys.includes(k)));
const additions = <T extends { id: string }>(before: T[], after: T[]) => after.filter(a => !before.some(b => b.id === a.id));
const collectionLabels: Record<string, string> = {
  locations: "inventory locations",
  accounts: "chart of accounts", bankVouchers: "bank vouchers", categories: "product categories",
  chequeEvents: "cheque history", corrections: "bill correction history", crossCheques: "forwarded cheques",
  customers: "customers", dailyCloses: "daily closings", expenseCategories: "expense categories",
  expenses: "expenses", financialAccounts: "banks and wallets", invoices: "sales bills", journals: "journals",
  employees: "employees", holidays: "holidays",
  movements: "stock movements", partnerNames: "partner names", partners: "partner transactions", payments: "payments",
  stockCounts: "stock counts",
  stockTransfers: "stock transfers",
  products: "products", purchases: "purchase bills", returns: "returns", suppliers: "suppliers", units: "measurement units",
};
function immutable<T extends { id: string }>(before: T[], after: T[], label: string) { for (const old of before) check(after.some(next => next.id === old.id && same(old, next)), `${label} cannot be changed or deleted.`); }
const movementKey = (m: Store["movements"][number]) => JSON.stringify(clean(without(m, ["id", "createdAt"])));
function paymentReference(s: Store, payment: Payment) {
  if (payment.voucherNumber) return ` ${payment.voucherNumber}`;
  const trades = payment.kind === "Customer" ? s.invoices : s.purchases;
  const tradeIds = new Set([payment.tradeId, ...(payment.allocations || []).map(allocation => allocation.tradeId)]);
  const numbers = trades.filter(trade => tradeIds.has(trade.id) && trade.contactId === payment.contactId).map(trade => trade.number).filter(Boolean);
  if (numbers.length) return ` for ${numbers.join(", ")}`;
  if (payment.chequeNumber) return ` for cheque ${payment.chequeNumber}`;
  const contacts = payment.kind === "Customer" ? s.customers : s.suppliers;
  const name = contacts.find(contact => contact.id === payment.contactId)?.name;
  const date = validDate(payment.date) ? payment.date : "";
  return `${name ? ` for ${name}` : ""}${date ? ` dated ${date}` : ""}`;
}
export function validateStore(s: Store, before?: Store) {
  check(!!s && s.version === 1, "These saved records use a data format this version of Stockwell cannot read. Update the app or restore a backup made by this version.");
  for (const key of Object.keys(emptyStore())) if (key !== "version" && !(key === "partnerNames" && (s as any)[key] === undefined)) check(Array.isArray((s as any)[key]), `The ${collectionLabels[key] || "saved records"} section is missing or unreadable. Restore a complete Stockwell backup or contact your administrator.`);
  check(!!s.locations?.length && s.locations.some(location => location.id === "main" && location.active) && s.locations.some(location => location.active), "Keep the Main Store and at least one inventory location active.");
  check(new Set((s.locations || []).map(location => location.name.trim().toLocaleLowerCase())).size === s.locations?.length && (s.locations || []).every(location => !!location.name.trim() && location.name.length <= 80 && typeof location.active === "boolean"), "Inventory locations need unique names and valid active status.");
  for (const [key, value] of Object.entries(s)) {
    if (!Array.isArray(value) || ["heads", "categories", "expenseCategories", "units", "partnerNames"].includes(key)) continue;
    const ids = new Set<string>();
    for (const record of value as any[]) { check(!!record && typeof record.id === "string" && !!record.id && !ids.has(record.id), `A ${collectionLabels[key] || "saved record"} entry is missing its unique record ID. Restore a complete backup or contact your administrator.`); ids.add(record.id); }
  }
  for (const key of ["heads", "categories", "expenseCategories", "units", "partnerNames"] as const) {
    const label = ({ heads: "account heads", categories: "product categories", expenseCategories: "expense categories", units: "measurement units", partnerNames: "partner names" } as const)[key];
    check((s[key] || []).every(v => typeof v === "string" && !!v.trim()), `A ${label} entry is blank or unreadable. Remove the empty entry or restore a complete backup.`);
  }
  check(new Set((s.partnerNames || []).map(name => name.trim().toLocaleLowerCase())).size === (s.partnerNames || []).length, "Two partner names are the same. Keep each partner name unique so payments can be attributed correctly.");
  let productCheck: Store = { ...emptyStore(), locations: s.locations };
  for (const product of s.products) {
    try { productCheck = saveProduct(productCheck, product); }
    catch (error) { throw new Error(`Product "${product.name || product.sku || product.id}" cannot be saved. ${error instanceof Error ? error.message : "Check its details and try again."}`); }
  }
  for (const contact of s.customers) { check(typeof contact.name === "string" && !!contact.name.trim() && typeof contact.phone === "string" && typeof contact.email === "string" && typeof contact.address === "string", `Customer "${contact.name || contact.id}" needs a name and valid contact details.`); saveContact(s, "Customer", contact); }
  for (const contact of s.suppliers) { check(typeof contact.name === "string" && !!contact.name.trim() && typeof contact.phone === "string" && typeof contact.email === "string" && typeof contact.address === "string", `Supplier "${contact.name || contact.id}" needs a name and valid contact details.`); saveContact(s, "Supplier", contact); }
  const machineIds = (s.employees || []).map(employee => employee.machineId.trim().toLocaleLowerCase()).filter(Boolean);
  check(new Set(machineIds).size === machineIds.length, "Attendance machine IDs must be unique.");
  for (const employee of s.employees || []) check(typeof employee.name === "string" && !!employee.name.trim() && typeof employee.jobTitle === "string" && typeof employee.phone === "string" && typeof employee.mobile === "string" && typeof employee.address === "string" && typeof employee.machineId === "string" && typeof employee.notes === "string" && typeof employee.active === "boolean" && Number.isFinite(employee.monthlySalary) && employee.monthlySalary >= 0 && round(employee.monthlySalary) === employee.monthlySalary && (!employee.hireDate || validDate(employee.hireDate)), `Employee ${employee.name || employee.id}: check the name, salary, and start date.`);
  const holidayDates = (s.holidays || []).map(holiday => holiday.date);
  check(new Set(holidayDates).size === holidayDates.length, "Only one holiday can be saved for each date.");
  for (const holiday of s.holidays || []) check(validDate(holiday.date) && typeof holiday.name === "string" && !!holiday.name.trim() && typeof holiday.notes === "string", `Holiday ${holiday.id}: check its name and date.`);
  const previousTrades = new Map([...(before?.invoices || []), ...(before?.purchases || [])].map(trade => [trade.id, trade]));
  const hasChanged = (trade: Trade) => !before || !previousTrades.has(trade.id) || !same(previousTrades.get(trade.id), trade);
  const changedTrades = new Set([...s.invoices, ...s.purchases].filter(hasChanged).map(trade => trade.id));
  for (const trade of [...s.invoices, ...s.purchases]) {
    const changed = changedTrades.has(trade.id);
    check(validDate(trade.date) && typeof trade.number === "string" && !!trade.number && [undefined, "draft", "posted", "void"].includes(trade.status), `Bill "${trade.number || trade.id}" needs a valid date, bill reference, and status. Check the bill details and try again.`);
    const previous = before && [...before.invoices, ...before.purchases].find(old => old.id === trade.id);
    const draftPrefix = s.invoices.some(item => item.id === trade.id) ? "SL" : "PRO";
    if (trade.status === "draft" && (!previous || previous.number !== trade.number)) check(new RegExp(`^${draftPrefix}-\\d{5}$`).test(trade.number), `Draft reference must use ${draftPrefix}- followed by five digits.`);
    if (changed) check(trade.previousNumbers === undefined || Array.isArray(trade.previousNumbers) && trade.previousNumbers.every(number => typeof number === "string" && !!number.trim() && number !== trade.number) && new Set(trade.previousNumbers).size === trade.previousNumbers.length, `Bill ${trade.number}: Check previous bill references. They must be unique and cannot match the current reference.`);
    if (changed) check(trade.notes === undefined || typeof trade.notes === "string" && trade.notes.length <= 2000, `Bill ${trade.number}: Notes must be 2,000 characters or fewer.`);
    if (changed) check(Array.isArray(trade.lines) && trade.lines.length > 0 && trade.lines.every(l => s.products.some(p => p.id === l.productId) && [l.qty, l.price, l.cost].every(Number.isFinite) && l.qty > 0 && l.price >= 0 && l.cost >= 0), `Bill ${trade.number}: Add at least one line using an existing product, with a positive quantity and non-negative rate and cost.`);
    if (changed) check(Number.isFinite(trade.discount) && trade.discount >= 0, `${trade.number}: Enter a valid, non-negative bill discount.`);
    const gross = trade.lines.reduce((sum, line) => sum + line.price * line.qty, 0);
    if (changed && trade.discount > gross) throw new Error(`${trade.number}: Bill discount (${money(trade.discount)}) exceeds the subtotal (${money(gross)}).`);
    if (changed) check(Number.isFinite(trade.tax) && trade.tax >= 0 && trade.tax <= 100, `${trade.number}: Tax must be between 0% and 100%.`);
    if (changed) check(Number.isFinite(trade.paid) && trade.paid >= 0, `${trade.number}: Enter a valid, non-negative paid amount.`);
    const billTotal = total(trade);
    if (changed) check(Number.isFinite(billTotal), `${trade.number}: Stockwell cannot calculate this bill total. Check every product quantity, rate, line discount, bill discount, and tax percentage.`);
    if (changed && billTotal < 0) throw new Error(`${trade.number}: The bill total is negative (${money(billTotal)}). Review the line and bill discounts.`);
    if (changed && trade.status !== "draft" && trade.paid > billTotal) {
      const previous = previousTrades.get(trade.id);
      // Preserve historical paid amounts when this write does not change the bill amounts.
      const keepsExistingAmounts = previous && previous.paid === trade.paid &&
        previous.discount === trade.discount && previous.tax === trade.tax &&
        same(previous.lines, trade.lines) &&
        (previous.status === trade.status || trade.status === "void");
      const contextualAmountError = previous
        ? `${trade.number}: Paid amount (${money(trade.paid)}) exceeds the bill total (${money(billTotal)}). This bill cannot be saved with those amounts. Lower its paid amount to ${money(billTotal)} or less, or correct its product lines, discount, or tax. If this is an old saved bill and you only meant to change an unrelated field, reload the purchase and save again.`
        : `${trade.number}: Paid amount (${money(trade.paid)}) exceeds the bill total (${money(billTotal)}). Lower the paid amount to ${money(billTotal)} or less, or correct the product lines, discount, or tax.`;
      check(!!keepsExistingAmounts, contextualAmountError);
    }
    if (changed) check(typeof trade.contactId === "string" && (!trade.contactId || (s.invoices.some(t => t.id === trade.id) ? s.customers : s.suppliers).some(c => c.id === trade.contactId)), `Bill ${trade.number}: Select an existing ${s.invoices.some(t => t.id === trade.id) ? "customer" : "supplier"}. Refresh the list if the contact was recently changed.`);
    if (changed) check(s.heads.includes(trade.head), `Bill ${trade.number}: Select an account head from the list. If the head was recently changed, reload the page.`);
  }
  check(new Set([...s.invoices, ...s.purchases].map(t => t.id)).size === s.invoices.length + s.purchases.length, "A sales bill and purchase bill share the same record ID. Restore a complete backup or contact your administrator.");
  check(new Set([...s.invoices, ...s.purchases].map(t => t.number)).size === s.invoices.length + s.purchases.length, "A sales bill and purchase bill use the same reference. Ask the workspace owner to correct the duplicate bill number.");
  for (const p of s.payments) {
    const reference = paymentReference(s, p);
    const trade = (p.kind === "Customer" ? s.invoices : s.purchases).find(t => t.id === p.tradeId);
    if (p.creditApplication) {
      const trades = p.kind === "Customer" ? s.invoices : s.purchases;
      const contacts = p.kind === "Customer" ? s.customers : s.suppliers;
      const allocations = p.allocations || [];
      const sources = p.creditSources || [];
      check(!p.tradeId && !p.accountLevel && !p.advance && !!p.contactId && contacts.some(contact => contact.id === p.contactId) && validDate(p.date) && p.method === "Credit adjustment" && Number.isFinite(p.amount) && p.amount > 0 && round(p.amount) === p.amount && s.heads.includes(p.head), `Credit application${reference}. Check its contact, date, amount, and account head.`);
      check(allocations.length > 0 && allocations.every(allocation => Number.isFinite(allocation.amount) && allocation.amount > 0 && round(allocation.amount) === allocation.amount) && new Set(allocations.map(allocation => allocation.tradeId)).size === allocations.length && round(allocations.reduce((sum, allocation) => sum + allocation.amount, 0)) === p.amount, `Credit application${reference}. Its invoice allocations must be unique and add up to the adjustment amount.`);
      check(sources.length > 0 && sources.every(source => Number.isFinite(source.amount) && source.amount > 0 && round(source.amount) === source.amount) && round(sources.reduce((sum, source) => sum + source.amount, 0)) === p.amount, `Credit application${reference}. Its credit sources must add up to the adjustment amount.`);
      const sourceKeys = sources.map(source => {
        const keys = [source.tradeId, source.advanceId, source.accountPaymentId, source.accountBalance ? "account-balance" : undefined].filter(Boolean);
        return keys.length === 1 ? String(keys[0]) : "";
      });
      check(sourceKeys.every(Boolean) && new Set(sourceKeys).size === sourceKeys.length, `Credit application${reference}. Each credit source must be valid and appear once.`);
      // New applications are checked against available credit in payment replay.
      // Later payments and refunds can change availability without invalidating history.
      for (const source of sources) {
        if (source.tradeId) {
          check(trades.some(invoice => invoice.id === source.tradeId && invoice.contactId === p.contactId && isPosted(invoice)), `Credit application${reference}. Its source bill must be posted and belong to this contact.`);
        }
        if (source.advanceId || source.accountPaymentId) {
          check(s.payments.some(payment => payment.kind === p.kind && payment.contactId === p.contactId && !payment.tradeId && payment.amount > 0 &&
            (source.advanceId ? payment.id === source.advanceId && payment.advance : payment.id === source.accountPaymentId && payment.accountLevel)),
          `Credit application${reference}. Its source payment must belong to this contact.`);
        }
      }
      for (const allocation of allocations) {
        check(trades.some(invoice => invoice.id === allocation.tradeId && invoice.contactId === p.contactId && isPosted(invoice)), `Credit application${reference}. Each selected invoice must be posted and belong to this contact.`);
      }
      continue;
    }
    if (p.accountLevel) {
      const contacts = p.kind === "Supplier" ? s.suppliers : s.customers;
      const walkInRefund = !p.contactId && p.kind === "Customer" && p.amount < 0 && !!p.refundSources?.length && p.refundSources.every(source => {
        const keys = [source.tradeId, source.advanceId, source.accountPaymentId, source.accountBalance ? "balance" : undefined].filter(Boolean);
        const invoice = source.tradeId ? s.invoices.find(item => item.id === source.tradeId) : undefined;
        return keys.length === 1 && !!invoice && !invoice.contactId && isPosted(invoice);
      });
      check(!p.advance && !p.tradeId && (walkInRefund || contacts.some(contact => contact.id === p.contactId)) && validDate(p.date) && Number.isFinite(p.amount) && p.amount !== 0 && round(p.amount) === p.amount && s.heads.includes(p.head), `${p.kind} account payment${reference}. Check that the contact, date, amount, and account head are valid.`);
      check(p.method === "Cash" || p.method === "Bank" || p.method === "Cheque" || !!s.financialAccounts?.some(account => account.name === p.method), `${p.kind} account payment${reference}. Choose Cash, Bank, Cheque, or an existing payment account.`);
      if (p.amount < 0 && before && !before.payments.some(old => old.id === p.id)) check(!!p.refundSources?.length, `Refund${reference}. Select one or more credit sources before saving.`);
      if (p.refundSources?.length) {
        check(p.amount < 0 && round(p.refundSources.reduce((sum, source) => sum + source.amount, 0)) === Math.abs(p.amount) && p.refundSources.every(source => Number.isFinite(source.amount) && source.amount > 0 && round(source.amount) === source.amount), `Refund${reference}. Its positive source amounts must add up to the refund amount.`);
        const keys = p.refundSources.map(source => [source.tradeId, source.advanceId, source.accountPaymentId, source.accountBalance ? "balance" : undefined].filter(Boolean));
        check(keys.every(key => key.length === 1) && new Set(keys.map(key => key[0])).size === keys.length, `Refund${reference}. Each source must be valid and appear once.`);
        const trades = p.kind === "Customer" ? s.invoices : s.purchases;
        for (const source of p.refundSources) {
          if (source.reversalOfCorrectionId) {
            const correction = (s.corrections || []).find(item => item.id === source.reversalOfCorrectionId);
            check(!!correction && correction.tradeId === source.tradeId && correction.after.status === "void" && correction.after.contactId === p.contactId && correction.kind === (p.kind === "Customer" ? "Sale" : "Purchase") && correction.settlement?.disposition === "refunded" && correction.settlement.refundPaymentId === p.id && p.reversalOfCorrectionId === correction.id && source.amount <= correction.settlement.refundAmount, `Refund${reference}. Its reversal source does not match a paid-bill correction.`);
          } else if (source.tradeId) check(trades.some(item => item.id === source.tradeId && item.contactId === p.contactId && isPosted(item)), `Refund${reference}. Its source bill must belong to this contact.`);
          if (source.advanceId) check(s.payments.some(item => item.id === source.advanceId && item.kind === p.kind && item.contactId === p.contactId && item.advance && !item.tradeId), `Refund${reference}. Its source advance must belong to this contact.`);
          if (source.accountPaymentId) check(s.payments.some(item => item.id === source.accountPaymentId && item.kind === p.kind && item.contactId === p.contactId && item.accountLevel && item.amount > 0), `Refund${reference}. Its source account credit must belong to this contact.`);
        }
        if (before && !before.payments.some(old => old.id === p.id)) {
          // Returns can create a refund in the same accepted change. Include
          // those newly recorded returns when validating source credit, while
          // keeping prior payments as the settlement baseline.
          const sourceBaseline = { ...before, invoices: s.invoices, purchases: s.purchases, returns: s.returns };
          for (const source of p.refundSources) {
            if (source.reversalOfCorrectionId) continue;
            const walkInInvoice = walkInRefund && source.tradeId ? sourceBaseline.invoices.find(item => item.id === source.tradeId && !item.contactId) : undefined;
            const available = walkInInvoice
              ? Math.max(0, -balance(sourceBaseline, walkInInvoice))
              : (availableContactCreditSources(sourceBaseline, p.kind, p.contactId).find(item => source.tradeId ? item.tradeId === source.tradeId : source.advanceId ? item.advanceId === source.advanceId : source.accountPaymentId ? item.accountPaymentId === source.accountPaymentId : !!source.accountBalance && !!item.accountBalance)?.amount || 0);
            check(source.amount <= available, `Refund${reference}. A selected source has insufficient available credit.`);
          }
        }
      }
      check(p.method !== "Cheque" || !!p.chequeNumber && !!p.chequeBank && validDate(p.chequeDate || "") && ["pending", "cleared", "bounced", "cancelled"].includes(p.chequeStatus || "pending"), `Payment${reference}. Enter a cheque number, bank, valid expected date, and current cheque status.`);
      continue;
    }
    if (p.advanceApplication) {
      const source = s.payments.find(payment => payment.id === p.sourceAdvanceId && payment.advance && !payment.tradeId && payment.kind === p.kind && payment.contactId === p.contactId);
      check(!p.advance && !p.accountLevel && !!p.tradeId && !!source && isSettledPayment(source) && !(s.crossCheques || []).some(cheque => cheque.sourcePaymentId === source!.id) && !!trade && isPosted(trade) && trade.contactId === p.contactId && p.method === "Credit adjustment" && validDate(p.date) && Number.isFinite(p.amount) && p.amount > 0 && round(p.amount) === p.amount && s.heads.includes(p.head), `Advance application${reference}. Check its source advance, linked bill, date, and amount.`);
      continue;
    }
    if (p.advance) {
      check(!p.tradeId && !!p.contactId && validDate(p.date) && Number.isFinite(p.amount) && p.amount !== 0 && round(p.amount) === p.amount && s.heads.includes(p.head), `Advance payment${reference}. Check the contact, date, amount, and account head. An advance must not be linked to a bill.`);
      if (p.reversalOfCorrectionId) {
        const correction = (s.corrections || []).find(item => item.id === p.reversalOfCorrectionId);
        check(!!correction && correction.after.status === "void" && correction.after.contactId === p.contactId && correction.kind === (p.kind === "Customer" ? "Sale" : "Purchase") && correction.settlement?.disposition !== "incorrect" && correction.settlement?.advancePaymentId === p.id && correction.settlement.retainedAmount === p.amount, `Advance${reference}. Its reversal credit does not match the paid-bill correction.`);
      }
      continue;
    }
    if (p.allocations?.length) {
      check(!p.tradeId && !p.accountLevel && validDate(p.date) && Number.isFinite(p.amount) && p.amount > 0 && round(p.amount) === p.amount && s.heads.includes(p.head) && p.allocations.every(allocation => Number.isFinite(allocation.amount) && allocation.amount > 0 && round(allocation.amount) === allocation.amount) && new Set(p.allocations.map(allocation => allocation.tradeId)).size === p.allocations.length && round(p.allocations.reduce((sum, allocation) => sum + allocation.amount, 0)) === p.amount, `Payment${reference}. Check its unique bill allocations, date, and total amount.`);
      for (const allocation of p.allocations) {
        const trade = (p.kind === "Customer" ? s.invoices : s.purchases).find(item => item.id === allocation.tradeId);
        check(!!trade && isPosted(trade) && trade.contactId === p.contactId, `Payment${reference}. Every selected bill must be posted and belong to this contact.`);
      }
      check(p.method === "Cash" || p.method === "Bank" || p.method === "Cheque" || !!s.financialAccounts?.some(account => account.name === p.method), `Payment${reference}. Choose a valid payment account.`);
      check(p.method !== "Cheque" || !!p.chequeNumber && !!p.chequeBank && validDate(p.chequeDate || "") && ["pending", "cleared", "bounced", "cancelled"].includes(p.chequeStatus || "pending"), `Payment${reference}. Enter a cheque number, bank, valid expected date, and current cheque status.`);
      continue;
    }
    check(!!trade && isPosted(trade) && trade.contactId === p.contactId && validDate(p.date) && Number.isFinite(p.amount) && p.amount !== 0 && round(p.amount) === p.amount && s.heads.includes(p.head), `Invalid payment link. Payment${reference} must link to a posted bill for the same customer or supplier. Check the bill, payment date, amount, and account head.`);
    check(p.method !== "Cheque" || !!p.chequeNumber && !!p.chequeBank && validDate(p.chequeDate || "") && ["pending", "cleared", "bounced", "cancelled"].includes(p.chequeStatus || "pending"), `Payment${reference}. Enter a cheque number, bank, valid expected date, and current cheque status.`);
  }
  for (const source of s.payments.filter(payment => payment.advance && !payment.tradeId)) {
    const applied = s.payments.filter(payment => payment.advanceApplication && payment.sourceAdvanceId === source.id && isSettledPayment(payment)).reduce((sum, payment) => sum + payment.amount, 0) + s.payments.filter(payment => payment.creditApplication && isSettledPayment(payment)).flatMap(payment => payment.creditSources || []).filter(item => item.advanceId === source.id).reduce((sum, item) => sum + item.amount, 0);
    const refunded = s.payments.filter(payment => payment.kind === source.kind && payment.contactId === source.contactId && payment.amount < 0 && (isSettledPayment(payment) || payment.method === "Cheque" && (payment.chequeStatus || "pending") === "pending")).flatMap(payment => payment.refundSources || []).filter(item => item.advanceId === source.id).reduce((sum, item) => sum + item.amount, 0);
    check(applied + refunded <= source.amount, `Advance${paymentReference(s, source)}. Applied and refunded amounts exceed its original balance.`);
  }
  const crossChequeSources = new Set<string>();
  for (const crossCheque of s.crossCheques || []) {
    const source = s.payments.find((payment) => payment.id === crossCheque.sourcePaymentId);
    check(!!source && source.kind === "Customer" && source.method === "Cheque" && source.amount > 0 && crossCheque.customerId === source.contactId && crossCheque.amount === Math.abs(source.amount) && validDate(crossCheque.date) && !!crossCheque.destinationName?.trim() && ["pending", "submitted", "cleared", "bounced", "cancelled"].includes(crossCheque.status), `Forwarded cheque ${crossCheque.id}: Check the customer cheque, amount, date, recipient, and status.`);
    check(!crossChequeSources.has(crossCheque.sourcePaymentId), "A customer cheque cannot be forwarded more than once.");
    crossChequeSources.add(crossCheque.sourcePaymentId);
    if (crossCheque.destinationKind === "Supplier") check(s.suppliers.some((supplier) => supplier.id === crossCheque.destinationId), "Forwarded cheque supplier does not exist.");
    else check(crossCheque.destinationKind === "Partner" && !!crossCheque.destinationId.trim(), "Select the partner who will receive this forwarded cheque.");
    const allocations = crossCheque.allocations || [];
    check(crossCheque.destinationKind === "Supplier" && new Set(allocations.map(allocation => allocation.tradeId)).size === allocations.length && allocations.every(allocation => Number.isFinite(allocation.amount) && allocation.amount > 0 && round(allocation.amount) === allocation.amount && s.purchases.some(trade => trade.id === allocation.tradeId && trade.contactId === crossCheque.destinationId && isPosted(trade))) && round(allocations.reduce((sum, allocation) => sum + allocation.amount, 0)) <= crossCheque.amount || allocations.length === 0, `Forwarded cheque ${crossCheque.id}: Bill allocations must be valid posted purchases for the selected supplier and fit within the cheque amount.`);
  }
  for (const e of s.expenses) check(validDate(e.date) && Number.isFinite(e.amount) && e.amount > 0 && round(e.amount) === e.amount && s.heads.includes(e.head) && s.expenseCategories.includes(e.category), `Expense ${e.id}: Check the date, positive amount, account head, and expense category.`);
  for (const p of s.partners || []) {
    check(validDate(p.date) && !!p.partner?.trim() && ["Contribution", "Withdrawal"].includes(p.kind) && Number.isFinite(p.amount) && p.amount > 0 && round(p.amount) === p.amount && !!p.method?.trim() && typeof p.notes === "string", "Partner name, amount, type, and payment method are required.");
    if (p.financialAccountId) check(!!s.financialAccounts?.some(account => account.id === p.financialAccountId && account.active !== false && account.name === p.method), "Partner movement references an unknown payment account.");
  }
  for (const r of s.returns) check(validDate(r.date) && Number.isFinite(r.qty) && r.qty > 0 && Number.isFinite(r.amount) && r.amount >= 0 && (!r.number || /^RTN-\d{5,}$/.test(r.number)) && s.products.some(p => p.id === r.productId) && s.locations!.some(location => location.id === (r.locationId || "main")) && (r.kind === "Damaged stock" || [...s.invoices, ...s.purchases].some(t => t.id === r.tradeId && isPosted(t))), `Return ${r.id}: Choose an existing product and location, and a posted bill or Damaged stock. Enter a positive quantity and non-negative amount.`);
  for (const count of s.stockCounts || []) {
    check(validDate(count.date) && ["draft", "posted"].includes(count.status) && Number.isFinite(count.createdAt) && Array.isArray(count.lines) && count.lines.length > 0 && s.locations!.some(location => location.id === (count.locationId || "main")) && new Set(count.lines.map(line => line.productId)).size === count.lines.length && count.lines.every(line => s.products.some(product => product.id === line.productId) && Number.isFinite(line.expected) && line.expected >= 0 && roundQty(line.expected) === line.expected && (line.counted === undefined || Number.isFinite(line.counted) && line.counted >= 0 && roundQty(line.counted) === line.counted)), "Stock count must contain a valid location, products, and non-negative quantities.");
    check(count.status === "posted" ? Number.isFinite(count.postedAt) && count.lines.every(line => line.counted !== undefined) : count.postedAt === undefined && count.lines.every(line => line.counted === undefined), "Stock count status must agree with its counted quantities and posting time.");
  }
  check(new Set(s.returns.map(r => r.number).filter(Boolean)).size === s.returns.filter(r => r.number).length, "Return numbers must be unique.");
  for (const m of s.movements) check(validDate(m.date) && Number.isFinite(m.qty) && s.products.some(p => p.id === m.productId) && s.locations!.some(location => location.id === (m.locationId || "main")), `Stock movement ${m.id}: Choose an existing product, location, and valid movement date and quantity.`);
  for (const transfer of s.stockTransfers || []) {
    const outgoing = s.movements.find(movement => movement.id === transfer.outMovementId);
    const incoming = s.movements.find(movement => movement.id === transfer.inMovementId);
    check(validDate(transfer.date) && Number.isFinite(transfer.createdAt) && Number.isFinite(transfer.qty) && transfer.qty > 0 && roundQty(transfer.qty) === transfer.qty && !!transfer.reason.trim() && transfer.fromLocationId !== transfer.toLocationId && transfer.outMovementId !== transfer.inMovementId && s.products.some(product => product.id === transfer.productId) && s.locations!.some(location => location.id === transfer.fromLocationId) && s.locations!.some(location => location.id === transfer.toLocationId) && !!outgoing && !!incoming && outgoing.type === "Stock transfer" && incoming.type === "Stock transfer" && outgoing.reference === transfer.id && incoming.reference === transfer.id && outgoing.productId === transfer.productId && incoming.productId === transfer.productId && (outgoing.locationId || "main") === transfer.fromLocationId && (incoming.locationId || "main") === transfer.toLocationId && outgoing.qty === -transfer.qty && incoming.qty === transfer.qty && outgoing.date === transfer.date && incoming.date === transfer.date && outgoing.reason === transfer.reason && incoming.reason === transfer.reason && outgoing.createdAt === transfer.createdAt && incoming.createdAt === transfer.createdAt, `Stock transfer ${transfer.id}: its two linked movements must move the same positive quantity between valid locations.`);
  }
  for (const c of s.corrections || []) check(validDate(c.date) && !!c.reason?.trim() && c.before.id === c.tradeId && c.after.id === c.tradeId, "Bill correction history is incomplete. Keep the original bill reference and corrected bill details together.");
  for (const e of s.chequeEvents || []) check(validDate(e.date) && !!e.reason?.trim() && s.payments.some(p => p.id === e.paymentId && p.method === "Cheque"), "Cheque history is incomplete. The action must refer to an existing cheque payment and include a date and reason.");
  s.products.forEach(p => {
    check(stock(s, p.id) >= 0, "Stock cannot be negative. Check opening stock, purchases, sales, returns, and stock adjustments before restoring this backup.");
    for (const location of s.locations!) check(stockAt(s, p.id, location.id) >= 0, `Stock for ${p.name} cannot be negative at ${location.name}. Check movements and transfers before restoring this backup.`);
  });
  for (const payment of s.payments.filter(p => p.method === "Cheque")) {
    const events = (s.chequeEvents || []).filter(e => e.paymentId === payment.id).sort((a, b) => a.date.localeCompare(b.date) || a.occurredAt.localeCompare(b.occurredAt));
    let status = events.length && events[0].status !== "cleared" && payment.clearedDate ? "cleared" : "pending";
    let lastDate = payment.date;
    for (const event of events) {
    check(event.date >= lastDate && Number.isFinite(Date.parse(event.occurredAt)) && !!event.actorId && (status === "pending" || status === "cleared" && event.status === "bounced"), `Cheque ${payment.chequeNumber || payment.id}: actions are out of order or have an invalid date. A cleared cheque can only be bounced; check the action date and latest status.`);
      if (event.status === "cleared") {
        const forwarded = (s.crossCheques || []).some(c => c.sourcePaymentId === payment.id);
        check(forwarded || event.accountId === cashChequeSettlement && !!chartAccounts(s).find(a => a.name === "Cash" && a.type === "Asset") || !!s.financialAccounts?.some(a => a.id === event.accountId), "Choose Cash in hand or an active bank or wallet account to record where the cleared cheque was deposited.");
      }
      status = event.status; lastDate = event.date;
    }
    if (events.length) check(status === payment.chequeStatus, `Cheque ${payment.chequeNumber || payment.id}: its current status does not match its action history. Review the latest clearance or bounce before saving.`);
  }
  for (const c of s.dailyCloses || []) check(validDate(c.date) && ["closed", "reopened"].includes(c.status) && [c.expected, c.counted, c.variance].every(Number.isFinite) && c.counted >= 0 && round(c.counted - c.expected) === c.variance && !!c.actorId && Number.isFinite(Date.parse(c.closedAt)), "Daily closing details do not balance. Check the date, counted cash, variance, and closing record.");
}
export function validateOperations(before: Store, after: Store, module: string, context: ValidationContext) {
  validateStore(after, before);
  const actor = context.actor, received = context.receivedAt || new Date().toISOString();
  for (const old of before.products) {
    const next = after.products.find(product => product.id === old.id);
    if (!next) {
      check(module === "Inventory" && actor.role === "owner" && context.developmentDeletion === true, "Product deletion is available only to the owner on a development server.");
      check(!productHasHistory(before, old.id), "This product has inventory or bill history and cannot be deleted. Keep it in the catalog so the history remains accurate.");
      check(!after.products.some(product => product.variantOf === old.id), "This product is used as a variant parent. Remove or reassign its variants before deleting it.");
      continue;
    }
    if (old.deletedAt) {
      check(same(old, next), "A product deleted from the development catalog cannot be edited or restored.");
      continue;
    }
    if (next.deletedAt) {
      check(module === "Inventory" && actor.role === "owner" && context.developmentDeletion === true, "Product deletion is available only to the owner on a development server.");
      check(Number.isFinite(next.deletedAt) && next.active === false && same({ ...old, active: false, deletedAt: next.deletedAt }, next), "A catalog deletion may only mark the product inactive and retain its history.");
      continue;
    }
    if (!same(old, next)) {
      const unitChanged = (old.unit || "piece").trim().toLocaleLowerCase() !== (next!.unit || "piece").trim().toLocaleLowerCase();
      check(!unitChanged || !productUnitLocked(before, old.id), "A product's base unit cannot change after a sale or return exists. Create a separate product for a different unit.");
      if (unitChanged && !unitAllowsDecimals(next!.unit)) {
        const hasFractional = before.movements.some(m => m.productId === old.id && !Number.isInteger(m.qty)) ||
          before.purchases.some(t => t.status !== "void" && t.lines.some(l => l.productId === old.id && !Number.isInteger(l.qty)));
        check(!hasFractional, "Cannot switch to a whole-number unit while fractional stock or purchase quantities exist.");
      }
    }
  }
  check((before.locations || []).every(old => after.locations?.some(next => next.id === old.id)), "Inventory locations cannot be deleted; deactivate an unused location to preserve movement history.");
  for (const old of before.locations || []) {
    const next = after.locations?.find(location => location.id === old.id);
    if (old.active && next && !next.active) {
      check(module === "Inventory", "Inventory locations can only be deactivated from Inventory.");
      check(!before.products.some(product => stockAt(before, product.id, old.id) > 0), `Location ${old.name} still has stock. Transfer or adjust the remaining quantities before deactivating it.`);
      check(!before.products.some(product => product.locationId === old.id), `Change the default location for products before deactivating ${old.name}.`);
      check(!(before.stockCounts || []).some(count => count.status === "draft" && count.locationId === old.id), `Complete or cancel draft counts at ${old.name} before deactivating it.`);
    }
  }
  const employeeRecordsChanged = !same(before.employees || [], after.employees || []) || !same(before.holidays || [], after.holidays || []);
  if (employeeRecordsChanged) check(module === "Employees" && actor.role === "owner", "Employee and holiday records are private and can only be changed by the owner in Employees.");
  check((before.employees || []).every(old => (after.employees || []).some(next => next.id === old.id)), "Employee records cannot be deleted; deactivate an employee to preserve payroll history.");
  for (const key of ["customers", "suppliers"] as const) {
    const trades = key === "customers" ? before.invoices : before.purchases;
    const payments = before.payments;
    for (const contact of after[key]) {
      const old = before[key].find(candidate => candidate.id === contact.id);
      const openingBalance = contact.openingBalance ?? 0;
      const openingDate = contact.openingBalanceDate || "";
      if (openingBalance !== 0 && !openingDate)
        check(!!old && (old.openingBalance ?? 0) === openingBalance && !old.openingBalanceDate, "Enter the opening balance date.");
      const openingChanged = (old?.openingBalance ?? 0) !== openingBalance || (old?.openingBalanceDate || "") !== openingDate;
      if (openingChanged && (openingBalance !== 0 || (old?.openingBalance ?? 0) !== 0 || !!openingDate)) {
        check(actor.role === "owner", "Only the workspace owner can set or change a contact opening balance.");
        check(!trades.some(trade => trade.contactId === contact.id) && !payments.some(payment => payment.contactId === contact.id), "Contact opening balances are locked after transactions; use a payment or correction entry.");
        if (openingBalance !== 0) requireOpenDate(before, openingDate);
      }
    }
  }
  for (const key of ["invoices", "purchases"] as const) {
    for (const trade of after[key]) {
      const old = before[key].find(candidate => candidate.id === trade.id);
      if (!old || !same(old.lines, trade.lines))
        check(trade.lines.every(line => validUnitQuantity(line.qty, line.unit || after.products.find(product => product.id === line.productId)?.unit) && line.price >= 1), "Decimal-unit quantities must be at least 0.01 with up to three decimals; count-unit quantities must be whole numbers. Rates must be at least 1.");
    }
  }
  check(Number.isFinite(Date.parse(context.occurredAt)) && Date.parse(context.occurredAt) <= Date.parse(received) + 300000, "This change has an invalid device time. Pending data is saved on this device. Check your device clock, then retry.");
  if (actor.role !== "owner") {
    for (const key of ["heads", "accounts", "financialAccounts"] as const) check(same(before[key] || [], after[key] || []), "Only the owner can create or edit account heads and payment accounts. Members may select existing heads.");
  }
  immutable(before.walkInLinks || [], after.walkInLinks || [], "Walk-in link history");
  const newLinks = additions(before.walkInLinks || [], after.walkInLinks || []);
  for (const link of newLinks) {
    check(link.actorId === actor.id && actor.role === "owner", "Only the owner can link historical walk-ins.");
    const replay = linkLegacyWalkIn({ ...before, customers: after.customers }, link.tradeId, link.customerId, link.reason, actor);
    check(same(replay.invoices.find(t => t.id === link.tradeId), after.invoices.find(t => t.id === link.tradeId)), "Historical linking cannot change bill amounts or details.");
    check(replay.payments.filter(p => p.tradeId === link.tradeId).every(p => same(p, after.payments.find(a => a.id === p.id))), "Historical linking must preserve payment identity and amounts.");
  }
  immutable(before.corrections || [], after.corrections || [], "Correction history");
  immutable(before.chequeEvents || [], after.chequeEvents || [], "Cheque history");
  for (const old of before.crossCheques || []) {
    const next = after.crossCheques?.find(item => item.id === old.id);
    check(!!next && same(without(old, ["status"]), without(next, ["status"])), "Forwarded cheque details and bill allocations cannot be changed or deleted.");
    if (next && old.status !== next.status) check(additions(before.chequeEvents || [], after.chequeEvents || []).some(event => event.paymentId === old.sourcePaymentId), "Forwarded cheque status changes must follow the source cheque history.");
  }
  for (const cheque of additions(before.crossCheques || [], after.crossCheques || [])) {
    check(module === "Payments", "Customer cheques can only be forwarded from Payments.");
    requireOpenDate(before, cheque.date);
    const sourcePayment = before.payments.find(payment => payment.id === cheque.sourcePaymentId);
    check(!!sourcePayment && sourcePayment.kind === "Customer" && sourcePayment.method === "Cheque" && sourcePayment.amount > 0 && (sourcePayment.chequeStatus || "pending") === "pending" && !(before.crossCheques || []).some(old => old.sourcePaymentId === cheque.sourcePaymentId), "Only an unforwarded pending customer cheque can be submitted to a supplier or partner.");
    for (const allocation of cheque.allocations || []) {
      const trade = before.purchases.find(item => item.id === allocation.tradeId && item.contactId === cheque.destinationId && isPosted(item));
      const pendingDirect = before.payments.filter(payment => payment.chequeStatus === "pending" && (payment.tradeId === allocation.tradeId || payment.allocations?.some(item => item.tradeId === allocation.tradeId))).reduce((sum, payment) => sum + (payment.allocations?.find(item => item.tradeId === allocation.tradeId)?.amount || (payment.tradeId === allocation.tradeId ? Math.abs(payment.amount) : 0)), 0);
      const pendingForwarded = (before.crossCheques || []).filter(item => item.destinationKind === "Supplier" && item.destinationId === cheque.destinationId && ["pending", "submitted"].includes(item.status)).reduce((sum, item) => sum + (item.allocations || []).filter(entry => entry.tradeId === allocation.tradeId).reduce((n, entry) => n + entry.amount, 0), 0);
      check(!!trade && allocation.amount <= Math.max(0, round(balance(before, trade!) - pendingDirect - pendingForwarded)), "The forwarded cheque allocation exceeds the purchase bill’s remaining balance.");
    }
  }
  immutable(before.movements, after.movements, "Stock movements");
  immutable(before.stockTransfers || [], after.stockTransfers || [], "Stock transfer history");
  for (const transfer of additions(before.stockTransfers || [], after.stockTransfers || [])) {
    check(module === "Inventory", "Stock transfers can only be recorded from Inventory.");
    requireOpenDate(before, transfer.date);
    check(before.products.some(product => product.id === transfer.productId && product.active !== false), "Choose an active product for the stock transfer.");
    check(!!before.locations?.some(location => location.id === transfer.fromLocationId && location.active) && !!before.locations?.some(location => location.id === transfer.toLocationId && location.active), "Choose active source and destination locations.");
    check(stockAt(before, transfer.productId, transfer.fromLocationId) >= transfer.qty, "The source location does not have enough stock for this transfer.");
    check(after.movements.some(movement => movement.id === transfer.outMovementId && movement.qty === -transfer.qty) && after.movements.some(movement => movement.id === transfer.inMovementId && movement.qty === transfer.qty), "A stock transfer must create both matching stock movements in the same change.");
  }
  const oldCounts = before.stockCounts || [], newCounts = after.stockCounts || [];
  check(oldCounts.every(old => newCounts.some(next => next.id === old.id)), "Stock count history cannot be deleted.");
  const countPosts = new Set<string>();
  for (const old of oldCounts) {
    const next = newCounts.find(item => item.id === old.id)!;
    if (same(old, next)) continue;
    check(module === "Inventory" && old.status === "draft" && next.status === "posted" &&
      old.id === next.id && old.date === next.date && old.createdAt === next.createdAt && old.locationId === next.locationId &&
      old.lines.length === next.lines.length && old.lines.every((line, index) =>
        line.productId === next.lines[index].productId && line.expected === next.lines[index].expected &&
        Number.isFinite(next.lines[index].counted) && next.lines[index].counted! >= 0 && roundQty(next.lines[index].counted!) === next.lines[index].counted) &&
        Number.isFinite(next.postedAt), "Stock count history is locked except when posting a complete draft.");
    requireOpenDate(before, old.date);
    for (const line of old.lines) check(stockAt(before, line.productId, old.locationId || "main") === line.expected, "Stock changed at this location after the count began. Start a new count before posting.");
    countPosts.add(old.id);
  }
  const addedCounts = additions(oldCounts, newCounts);
  for (const count of addedCounts) {
    check(module === "Inventory" && count.status === "draft", "A stock count must be started as a draft from Inventory.");
    requireOpenDate(before, count.date);
    check(!!before.locations?.some(location => location.id === (count.locationId || "main") && location.active), "Choose an active inventory location for the stock count.");
    check(new Set(count.lines.map(line => line.productId)).size === count.lines.length &&
      same(count.lines.map(line => ({ productId: line.productId, expected: line.expected })),
        before.products.filter(product => product.active !== false).map(product => ({ productId: product.id, expected: stockAt(before, product.id, count.locationId || "main") }))),
      "Stock count must snapshot every active product at its current quantity at the selected location.");
  }
  const oldReturnIds = new Set(before.returns.map(r => r.id));
  check(before.returns.every(old => {
    const next = after.returns.find(r => r.id === old.id);
    if (!next) return false;
    if (same(old, next)) return true;
    return module === "Returns & Damage" && actor.role === "owner" && !old.number && !!next.number && same({ ...old, number: undefined }, { ...next, number: undefined });
  }), "Existing return details cannot be changed; only a missing return number may be assigned.");
  check(after.returns.filter(r => oldReturnIds.has(r.id)).length === before.returns.length, "Existing returns cannot be removed.");
  for (const expense of before.expenses) {
    const next = after.expenses.find(candidate => candidate.id === expense.id);
    if (!next) {
      check(module === "Expenses" && actor.role === "owner" && context.developmentDeletion === true, "Expense deletion is available only to the owner on a development server.");
      continue;
    }
    if (!same(expense, next)) {
      check(module === "Expenses" && actor.role === "owner", "Only the owner can edit recorded expenses.");
      check(next.createdAt === expense.createdAt && next.createdBy === expense.createdBy && next.createdByName === expense.createdByName, "Expense creator and recording time cannot be changed.");
      requireOpenDate(before, expense.date);
      requireOpenDate(before, next.date);
      check(expenseDateAllowed(next.date, actor, context.occurredAt), "Expense date must be today or earlier; future dates are not allowed.");
      check(Number.isFinite(next.amount) && next.amount > 0 && round(next.amount) === next.amount && before.expenseCategories.includes(next.category) && before.heads.includes(next.head), "Check the expense amount, category, and account head.");
      check(next.method === "Cash" || (before.financialAccounts || []).some(account => account.name === next.method), "Select a valid payment account for the expense.");
    }
  }
  const expectedMovements: Store["movements"] = [];
  let expectedProducts = before.products;
  for (const correction of additions(before.corrections || [], after.corrections || [])) {
    check(actor.id === correction.actorId, "The bill correction must identify the signed-in user.");
    const old = [...before.invoices, ...before.purchases].find(t => t.id === correction.tradeId);
    check(!!old && same(old, correction.before), "Bill correction history does not match the current original bill. Reload the bill and try the correction again.");
      const replay = correctTrade(before, correction.kind, correction.after, correction.reason, actor, correction.date, correction.settlement);
    if (correction.kind === "Purchase") expectedProducts = replay.products;
    const computed = replay.corrections!.at(-1)!;
    check(same(computed.after, correction.after), "The corrected bill does not match its recalculated lines, totals, and stock changes. Review the correction and try again.");
      check(same(computed.settlement, correction.settlement), "The paid-bill reversal settlement does not match its recorded disposition and amounts.");
    expectedMovements.push(...replay.movements.slice(before.movements.length));
  }
  const replayedOpenings: Store["movements"] = [];
  if (module === "Purchases") {
    for (const product of additions(before.products, after.products)) {
      const openingMovement = additions(before.movements, after.movements).find(movement => movement.productId === product.id && movement.type === "Opening stock");
      const opening = openingMovement?.qty || 0;
      requireOpenDate(before, openingMovement?.date || today());
      const replay = saveProduct({ ...before, products: expectedProducts }, product, opening);
      expectedProducts = replay.products;
      if (openingMovement) replayedOpenings.push(...replay.movements.filter(movement => movement.productId === product.id && movement.type === "Opening stock").map(movement => ({ ...movement, date: openingMovement.date, reference: openingMovement.reference, reason: openingMovement.reason })));
    }
  }
  expectedMovements.push(...replayedOpenings);
  for (const key of ["invoices", "purchases"] as const) {
    const kind = key === "invoices" ? "Sale" : "Purchase";
    for (const old of before[key]) {
      const next = after[key].find(t => t.id === old.id);
      if (!next) {
        if (key === "purchases" && isPosted(old) && actor.role === "owner") {
          const replay = deletePaidPurchase(before, old.id, actor);
          check(same(replay.payments, after.payments) && same(replay.products, after.products), "Purchase deletion must retain linked payments as supplier advances and restore product costs.");
          expectedProducts = replay.products;
          expectedMovements.push(...replay.movements.slice(before.movements.length));
          continue;
        }
        check(old.status === "draft" && !before.payments.some(payment => payment.tradeId === old.id), "Only unpaid drafts can be deleted.");
        check(actor.role === "owner" || old.createdBy === actor.id, "Only the draft creator or workshop admin can delete this draft.");
        continue;
      }
      if (same(old, next) || newLinks.some(link => link.tradeId === old.id)) continue;
      const correction = additions(before.corrections || [], after.corrections || []).find(c => c.tradeId === old.id);
      check(same(old.previousNumbers || [], next!.previousNumbers || []) || !!context.canonicalBillAliases?.[old.id] && same(context.canonicalBillAliases[old.id], next!.previousNumbers || []) || !!correction && same(correction.after, next), "Previous bill references are part of the bill history and cannot be changed.");
      if (isPosted(old)) {
        const metadataOnly = !correction && isPosted(next!) &&
          typeof (next!.reference ?? "") === "string" && (next!.reference ?? "").length <= 120 &&
          typeof (next!.notes ?? "") === "string" && (next!.notes ?? "").length <= 2000 &&
          same({ ...old, reference: "", notes: "" }, { ...next!, reference: "", notes: "" });
        if (metadataOnly) {
          check(canCorrectTrade(old, kind, actor), "Only the workspace owner or original sales bill creator can update this bill.");
          continue;
        }
        check(!!correction && same(correction.after, next), "Posted bills are locked. Ask the workspace owner to correct this bill with a reason.");
        continue;
      }
      check(actor.role === "owner" || old.createdBy === actor.id, "Only the draft creator or workshop admin can edit this draft.");
      check(old.status === "draft" && next!.status !== "void", "This bill has been voided and is locked. Create a new bill if another transaction is needed.");
      if (next!.status === "posted") check(actor.role === "owner", "Only the workspace owner can post saved drafts.");
      if (kind !== "Purchase" || next!.status !== "draft") requireOpenDate(before, old.date);
      const draftPrefix = kind === "Sale" ? "SL" : "PRO";
      check(old.number === next!.number || old.status === "draft" && next!.status === "draft" && new RegExp(`^${draftPrefix}-\\d{5}$`).test(next!.number) || old.status === "draft" && next!.status === "posted" && /^(?:INV|PUR)-\d{5}$/.test(next!.number), "Draft bill reference cannot change except when posting.");
    }
    for (const trade of after[key].filter(t => {
      const prev = before[key].find(old => old.id === t.id);
      if (prev && same(prev, t)) return false;
      if (newLinks.some(link => link.tradeId === t.id)) return false;
      if ((after.corrections || []).some(c => c.tradeId === t.id && !before.corrections?.some(old => old.id === c.id))) return false;
      if (prev && isPosted(prev) && isPosted(t) && same({ ...prev, reference: "", notes: "" }, { ...t, reference: "", notes: "" })) return false;
      return true;
    })) {
      const existingTrade = before[key].find(old => old.id === trade.id);
      const editingDraft = existingTrade?.status === "draft" && trade.status === "draft";
      const editingPurchaseDraft = kind === "Purchase" && editingDraft;
      const postingExistingDraft = existingTrade?.status === "draft" && trade.status === "posted";
      if (!editingPurchaseDraft && !postingExistingDraft) requireOpenDate(before, trade.date);
      if (!editingDraft && !postingExistingDraft) check(tradeDateAllowed(trade.date, actor, context.occurredAt, kind), kind === "Sale" ? "Staff can create sales only for today. Ask the owner to enter a historical sale." : "Staff can create purchases only for today or the previous two calendar days. Future dates are not allowed.");
      // The event timestamp is the trusted creation time for an offline
      // change. Requiring the server's current date here rejects a sale that
      // was valid when recorded but synced after reconnecting the next day.
      if (editingDraft || postingExistingDraft) {
        check(trade.createdBy === existingTrade.createdBy && trade.createdByName === existingTrade.createdByName, "Draft creator cannot change.");
      } else check((!trade.createdBy || trade.createdBy === actor.id) && (!trade.createdByName || !actor.name || trade.createdByName === actor.name), "Bill creator must match the signed-in user.");
      if (editingDraft && !editingPurchaseDraft && trade.date !== existingTrade.date) check(tradeDateAllowed(trade.date, actor, context.occurredAt, kind), "Choose a sales draft date within your allowed date range.");
      const base = { ...before, customers: after.customers, [key]: before[key].filter(t => t.id !== trade.id) };
      const replay = recordTrade(base, kind, trade, editingPurchaseDraft);
      const computed = replay[key].find(t => t.id === trade.id)!;
      check(same(without(computed, ["createdAt", "postedAt"]), without(trade, ["createdAt", "postedAt"])), `${trade.number}: The bill does not match posting calculations. Review product lines, quantities, rates, discounts, tax, and paid amount, then save again.`);
      expectedMovements.push(...replay.movements.slice(before.movements.length));
      // Purchase posting changes only the latest unit cost, not product identity/details.
      if (kind === "Purchase" && isPosted(trade)) expectedProducts = replay.products;
      if (kind === "Purchase" && isPosted(trade)) for (const product of replay.products) {
        const next = after.products.find(p => p.id === product.id);
        check(!!next && same(product, next), "Purchase must update product cost consistently.");
      }
    }
  }
  if (module === "Billing") {
    immutable(before.customers, after.customers, "Existing customer profiles");
    for (const customer of additions(before.customers, after.customers)) {
      const trade = additions(before.invoices, after.invoices).find(t => t.contactId === customer.id) || before.invoices.find(t => newLinks.some(link => link.tradeId === t.id && link.customerId === customer.id));
      if (trade?.walkInPhone) check(!before.customers.some(c => c.phone.replace(/[^0-9+]/g, "") === trade.walkInPhone!.replace(/[^0-9+]/g, "")), "Use the existing customer matched by phone instead of creating a duplicate.");
      check(!!trade && customer.name === (trade.walkInName?.trim() || trade.walkInCompany?.trim() || `Walk-in ${trade.number}`) && customer.phone === (trade.walkInPhone?.trim() || "") && customer.address === (trade.walkInAddress?.trim() || "") && customer.company === (trade.walkInCompany?.trim() || "") && customer.email === "", "Billing can only add the walk-in customer on the new bill.");
    }
  }
  for (const event of additions(before.chequeEvents || [], after.chequeEvents || [])) {
    check(event.actorId === actor.id, "This cheque action was recorded under a different user. Reload the cheque and submit the action again while signed in to your account.");
    const replay = changeCheque(before, event.paymentId, event.status, event.date, event.accountId, event.reason, actor);
    check(same(replay.payments.find(p => p.id === event.paymentId), after.payments.find(p => p.id === event.paymentId)), "The cheque status change does not match its saved action history. Reload the cheque and try again.");
  }
  for (const p of before.payments) {
    const next = after.payments.find(a => a.id === p.id);
    check(!!next, "Payments are part of the financial history and cannot be deleted. Record a refund or cheque correction instead.");
    if (!same(p, next) && !newLinks.some(link => link.tradeId === p.tradeId)) {
      const migratedNotes = { ...p, notes: returnNotesWithNumbers(p, after.returns) };
      const returnNoteMigration = module === "Payments" && actor.role === "owner" && same(migratedNotes, next);
      check(returnNoteMigration || additions(before.chequeEvents || [], after.chequeEvents || []).some(e => e.paymentId === p.id), "Payments are locked; use the cheque lifecycle or a refund.");
    }
  }
  immutable(before.partners || [], after.partners || [], "Partner capital movements");
  for (const p of additions(before.partners || [], after.partners || [])) requireOpenDate(before, p.date);
  let paymentBase = { ...before, invoices: after.invoices, purchases: after.purchases, customers: after.customers, returns: after.returns, corrections: after.corrections || [] };
  for (const p of additions(before.payments, after.payments)) {
    if (p.accountLevel) {
      const note = p.notes || "";
      const newReturns = additions(before.returns, after.returns);
      const returnRefund = module === "Returns & Damage" && p.amount < 0 && note.startsWith("Automatic refund for return ") &&
        !!p.refundSources?.length && p.refundSources.every(source => !!source.tradeId && newReturns.some(entry => entry.tradeId === source.tradeId && (note.includes(entry.id) || !!entry.number && note.includes(entry.number))));
      const newBillCreditPayback = (module === "Billing" || module === "Purchases") && p.amount < 0 && note.startsWith("Credit paid back with ") &&
        (module === "Billing" ? p.kind === "Customer" : p.kind === "Supplier") &&
        (module === "Billing" ? additions(before.invoices, after.invoices) : additions(before.purchases, after.purchases))
          .some(trade => isPosted(trade) && trade.contactId === p.contactId && note === `Credit paid back with ${trade.number}`);
      const correction = p.reversalOfCorrectionId ? (after.corrections || []).find(item => item.id === p.reversalOfCorrectionId) : undefined;
      const correctionRefund = p.amount < 0 && (module === "Billing" || module === "Purchases") &&
        (module === "Billing" ? correction?.kind === "Sale" : correction?.kind === "Purchase") &&
        additions(before.corrections || [], after.corrections || []).some(item => item.id === p.reversalOfCorrectionId && item.settlement?.disposition === "refunded" && item.settlement.refundPaymentId === p.id);
      check(module === "Payments" || returnRefund || newBillCreditPayback || correctionRefund,
        "Account-level payments and refunds can only be recorded from Payments, as part of a return, or as part of an approved paid-bill correction.");
    }
    requireOpenDate(before, p.date);
    const replay = recordPayment(paymentBase, p);
    check(same(without(replay.payments.at(-1), ["createdAt"]), without(p, ["createdAt"])), `Payment${paymentReference(after, p)} does not match the bill's remaining balance. Reload the bill, check its unpaid amount, and enter the payment again.`);
    paymentBase = { ...paymentBase, payments: [...paymentBase.payments, p] };
  }
  for (const expense of additions(before.expenses, after.expenses)) {
    check(module === "Expenses", "Expenses can only be added from the Expenses module.");
    check((!expense.createdBy || expense.createdBy === actor.id) && (!expense.createdByName || !actor.name || expense.createdByName === actor.name), "Expense creator must match the signed-in user.");
    requireOpenDate(before, expense.date);
    check(expense.date <= today(new Date(received)), "Future expense dates are not allowed by the server.");
    check(expenseDateAllowed(expense.date, actor, context.occurredAt), "Expense date is outside your allowed creation-date window.");
    check(expense.createdAt === context.occurredAt, "Expense creation time must match its queued change.");
    if (actor.role !== "owner" && !context.allowLateExpense && expense.date < previousDate(today(new Date(received)), 2)) throw Object.assign(new Error("Late offline expense needs owner review. Export pending changes; they remain saved on this device."), { status: 403 });
  }
  let returnBase = before;
  for (const r of additions(before.returns, after.returns)) {
    requireOpenDate(before, r.date);
    const replay = recordReturn(returnBase, r);
    check(same(without(replay.returns.at(-1), ["createdAt"]), without(r, ["createdAt"])), `Return ${r.id} does not match the original bill's remaining returnable quantity or amount. Reload the bill and review previous returns.`);
    expectedMovements.push(...replay.movements.slice(returnBase.movements.length));
    returnBase = replay;
  }
  if (module === "Returns & Damage") {
    const expectedReturnProducts = new Set(additions(before.returns, after.returns)
      .filter(entry => entry.kind === "Purchase return")
      .map(entry => entry.productId));
    const invalidProductChanges = before.products.some(product => {
      const next = after.products.find(candidate => candidate.id === product.id);
      return !next || (!expectedReturnProducts.has(product.id) && !same(product, next)) ||
        expectedReturnProducts.has(product.id) && !same({ ...product, cost: next.cost }, next);
    });
    check(!invalidProductChanges, "Returns may only recalculate product cost when recording a purchase return.");
  }
  const addedMovements = additions(before.movements, after.movements);
  if (module === "Inventory") {
    const countMovements = addedMovements.filter(m => m.reference.startsWith("COUNT-"));
    const expectedCountMovements: Store["movements"] = [];
    for (const id of countPosts) {
      const count = after.stockCounts!.find(item => item.id === id)!;
      const previous = before.stockCounts!.find(item => item.id === id)!;
      for (let index = 0; index < count.lines.length; index++) {
        const line = count.lines[index], delta = round(line.counted! - previous.lines[index].expected);
        if (delta) expectedCountMovements.push({ id: "", productId: line.productId, locationId: count.locationId || "main", qty: delta, unitCost: before.products.find(product => product.id === line.productId)?.cost || 0, date: count.date, type: delta > 0 ? "Stock in" : "Stock out", reference: `COUNT-${id}`, reason: "Physical stock count" });
      }
    }
    check(same(countMovements.map(movementKey).sort(), expectedCountMovements.map(movementKey).sort()), "Stock count adjustments must match the posted count quantities exactly.");
    addedMovements.forEach(m => {
      requireOpenDate(before, m.date);
      const product = (m.type === "Opening stock" ? after.products : before.products).find(item => item.id === m.productId);
      check(["Opening stock", "Stock in", "Stock out", "Stock transfer"].includes(m.type) && !!m.reason?.trim() && (m.type !== "Opening stock" || m.qty > 0 && !before.products.some(p => p.id === m.productId)) && (!m.reference.startsWith("COUNT-") || countMovements.includes(m)) && (m.type !== "Stock transfer" || (after.stockTransfers || []).some(transfer => transfer.id === m.reference && [transfer.outMovementId, transfer.inMovementId].includes(m.id))) && (m.unitCost === undefined || Number.isFinite(m.unitCost) && m.unitCost >= 0 && round(m.unitCost) === m.unitCost && m.unitCost === (product?.cost || 0)), "Use a valid stock adjustment with a reason and the product's recorded unit cost.");
    });
  } else {
    const verifiedMovements = addedMovements;
    check(same(verifiedMovements.map(movementKey).sort(), expectedMovements.map(movementKey).sort()), "Stock movements do not match bills, returns, or corrections.");
    if (module === "Purchases") {
      const openingMovements = addedMovements.filter(movement => movement.type === "Opening stock");
      check(openingMovements.every(movement => additions(before.products, after.products).some(product => product.id === movement.productId)), "Opening stock from Purchases must belong to a newly added product.");
      const replayedOpeningMovements = expectedMovements.filter(movement => movement.type === "Opening stock");
      check(same(openingMovements.map(movementKey).sort(), replayedOpeningMovements.map(movementKey).sort()), "Opening stock must match the new product.");
    }
  }
  if (module === "Purchases") check(same(expectedProducts, after.products), "Purchase changes may update only the calculated product costs.");
  after.products.forEach(p => { check(stock(after, p.id) >= 0, "This change would make stock negative."); for (const location of after.locations || []) check(stockAt(after, p.id, location.id) >= 0, `This change would make stock negative for ${p.name} at ${location.name}.`); });
  for (const key of ["journals", "bankVouchers"] as const) for (const v of after[key] || []) {
    const old = before[key]?.find(a => a.id === v.id);
    if (!old || !same(old, v)) {
      if (module === "Closing" && key === "bankVouchers") {
        const cash = chartAccounts(after).find(a => a.name === "Cash" && a.type === "Asset" && !chartAccounts(after).some(child => child.parentId === a.id));
        const bankVoucher = v as NonNullable<Store["bankVouchers"]>[number];
        check(!old && bankVoucher.kind === "Receipt" && bankVoucher.counterAccountId === cash?.id && bankVoucher.toAccountId === "" && !bankVoucher.reversalOf, "Closing members may only record a new bank receipt from the Cash asset account.");
      }
      requireOpenDate(before, v.date);
      if (v.reversalOf) {
        check(actor.role === "owner" && !!v.notes.trim(), "Only the owner can reverse vouchers, with a reason.");
        const original = before[key]?.find(a => a.id === v.reversalOf && a.status === "posted");
        check(!!original && v.status === "posted" && v.date >= original.date && v.date <= today() && !(before[key] || []).some(a => a.reversalOf === original.id) && (after[key] || []).filter(a => a.reversalOf === original.id).length === 1, "This reversal is invalid. Check that the original voucher is posted, has not already been reversed, and the reversal date is on or after the original date.");
        const oldLines = key === "journals" ? (original as any).lines : bankVoucherLines(before, original as any);
        const newLines = key === "journals" ? (v as any).lines : bankVoucherLines(after, v as any);
        const canonicalLines = (lines: any[], store: Store, postedAt: string, reverse: boolean) => lines.map((l: any) => {
          const linked = (store.financialAccounts || []).filter(bank => bank.ledgerAccountId === l.accountId && (!bank.createdAt || bank.createdAt <= postedAt));
          return { accountId: l.accountId, financialAccountId: l.financialAccountId || (linked.length === 1 ? linked[0].id : ""), debit: reverse ? l.credit : l.debit, credit: reverse ? l.debit : l.credit };
        }).sort((a, b) => a.accountId.localeCompare(b.accountId) || a.financialAccountId.localeCompare(b.financialAccountId) || a.debit - b.debit || a.credit - b.credit);
        check(same(canonicalLines(oldLines, before, original!.postedAt!, true), canonicalLines(newLines, after, v.postedAt!, false)), "Reversal must exactly reverse the original entries.");
      }
    }
  }
  for (const old of before.dailyCloses || []) {
    const next = after.dailyCloses?.find(c => c.id === old.id);
    check(!!next, "A completed daily closing cannot be deleted. Reopen the closing with a reason to make changes.");
    if (!same(old, next)) {
      check(actor.role === "owner" && old.status === "closed" && next!.status === "reopened" && next!.reopenedBy === actor.id && !!next!.reopenReason?.trim() && Number.isFinite(Date.parse(next!.reopenedAt || "")), "Only the owner can reopen a closing, with a reason.");
      check(same(without(old, ["status"]), without(next, ["status", "reopenedAt", "reopenedBy", "reopenReason"])), "Saved closing figures cannot change.");
      check(!before.dailyCloses?.some(c => c.status === "closed" && c.date > old.date), "Reopen later closings first.");
    }
  }
  for (const close of additions(before.dailyCloses || [], after.dailyCloses || [])) {
    const replay = closeDay(before, close.date, close.counted, close.explanation, actor).dailyCloses!.at(-1)!;
    check(close.actorId === actor.id && same(without(replay, ["id", "closedAt"]), without(close, ["id", "closedAt"])), "Closing figures must match the saved transaction history.");
  }
  // Closed periods also protect opening balances that would change a saved statement.
  for (const account of chartAccounts(after)) { const old = chartAccounts(before).find(a => a.id === account.id); if (account.openingBalance !== 0 && (!old || !same(old, account))) requireOpenDate(before, account.openingDate); }
  if (before.dailyCloses?.some(c => c.status === "closed")) for (const bank of before.financialAccounts || []) {
    check(!!after.financialAccounts?.some(next => next.id === bank.id && (next.ledgerAccountId || "") === (bank.ledgerAccountId || "")), "Reopen closed periods before changing bank ledger links.");
  }
  for (const bank of additions(before.financialAccounts || [], after.financialAccounts || [])) if (bank.ledgerAccountId) {
    const ledger = chartAccounts(after).find(a => a.id === bank.ledgerAccountId);
    requireOpenDate(before, bank.openingDate || ledger?.openingDate || today());
  }
  if (before.dailyCloses?.some(c => c.status === "closed")) for (const account of chartAccounts(before)) {
    const next = chartAccounts(after).find(a => a.id === account.id);
    check(!!next && account.openingBalance === next.openingBalance && account.openingDate === next.openingDate && account.nature === next.nature && account.type === next.type, "Reopen closed periods before changing account opening balances or classification.");
  }
}
