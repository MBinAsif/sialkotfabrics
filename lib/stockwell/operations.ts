import { applyAdvanceToTrade, availableAdvancePayments, balance, financialRows, isPosted, isSettledPayment, nextContactVoucherNumber, recordPayment, recordTrade, round, roundQty, stockAt, today, total, uid, type Expense, type FinancialBalanceSnapshot, type Payment, type Store, type Trade } from "./model";
import { chartAccounts } from "./accounts";
import { bankBalanceSummary, bankStatement, saveBankVoucher } from "./bank-vouchers";
import { saveJournal } from "./journals";
export type Actor = { id: string; name?: string; role: "owner" | "member" };
export function canViewTrade(trade: Trade, actor?: Actor) {
  return trade.status !== "draft" || !!actor && (actor.role === "owner" || trade.createdBy === actor.id);
}

export function canCorrectTrade(trade: Trade, kind: "Sale" | "Purchase", actor: Actor) {
  return isPosted(trade) && (actor.role === "owner" || kind === "Sale" && trade.createdBy === actor.id);
}

export type TradeReversalSettlement = {
  disposition: "incorrect" | "retained-credit" | "refunded";
  originalPaid: number;
  refundAmount: number;
  retainedAmount: number;
  date?: string;
  method?: string;
  financialAccountId?: string;
  refundPaymentId?: string;
  advancePaymentId?: string;
};
export type TradeReversalChoice = {
  disposition: TradeReversalSettlement["disposition"];
  refundAmount?: number;
  date?: string;
  method?: string;
  financialAccountId?: string;
  refundPaymentId?: string;
  advancePaymentId?: string;
  originalPaid?: number;
  retainedAmount?: number;
};
export type TradeCorrection = { id: string; tradeId: string; kind: "Sale" | "Purchase"; date: string; reason: string; actorId: string; occurredAt: string; before: Trade; after: Trade; settlement?: TradeReversalSettlement };
export type ChequeEvent = { id: string; paymentId: string; date: string; status: "cleared" | "bounced" | "cancelled"; accountId: string; reason: string; actorId: string; occurredAt: string };
export const cashChequeSettlement = "cash";
export type DailyClose = { actorName?: string; summary?: { sales: number; purchases: number; expenses: number; openingCash: number; cashReceipts: number; cashPayments: number; bankClosing: number; bankBalances: { id: string; name: string; closing: number }[] }; id: string; date: string; status: "closed" | "reopened"; expected: number; counted: number; variance: number; explanation: string; actorId: string; closedAt: string; reopenedAt?: string; reopenedBy?: string; reopenReason?: string };
export const check = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };
export function validDate(date: string) { return typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date; }
export function previousDate(date: string, days = 1) { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); }
export function requireOpenDate(s: Store, date: string) { check(validDate(date), "Enter a valid date."); check(!(s.dailyCloses || []).some(c => c.status === "closed" && date <= c.date), "This date is closed. The owner must reopen the affected closing first."); }
export function expenseDateAllowed(date: string, actor: Actor, occurredAt = new Date().toISOString()) {
  const businessDate = today(new Date(occurredAt));
  return validDate(date) && date <= businessDate && (actor.role === "owner" || date >= previousDate(businessDate, 2));
}
export function saveExpense(s: Store, expense: Expense, actor: Actor, occurredAt = new Date().toISOString()): Store {
  check(expenseDateAllowed(expense.date, actor, occurredAt), "Expense date must be today or within the previous two calendar days; only the owner may backdate further. Future dates are not allowed.");
  requireOpenDate(s, expense.date);
  check(Number.isFinite(expense.amount) && expense.amount > 0 && round(expense.amount) === expense.amount, "Enter a positive expense amount with at most two decimals.");
  check(s.expenseCategories.includes(expense.category), "Choose an expense category from the list. If the category is missing, add it first.");
  check(s.heads.includes(expense.head), "Choose an existing account head for this expense.");
  const old = s.expenses.find(e => e.id === expense.id);
  check(expense.method === "Cash" || (s.financialAccounts || []).some(a => a.name === expense.method && (a.active !== false || old?.method === expense.method)), "Select an active payment account.");
  if (old) {
    check(actor.role === "owner", "Only the owner can correct an expense.");
    requireOpenDate(s, old.date);
    requireOpenDate(s, expense.date);
    return { ...s, expenses: s.expenses.map(e => e.id === expense.id ? { ...old, ...expense, createdAt: old.createdAt, createdBy: old.createdBy, createdByName: old.createdByName, attachments: old.attachments } : e) };
  }
  const nextNumber = Math.max(0, ...s.expenses.map(item => Number(/^EXP-(\d+)$/.exec(item.number || "")?.[1] || 0))) + 1;
  return { ...s, expenses: [...s.expenses, { ...expense, number: `EXP-${String(nextNumber).padStart(5, "0")}`, createdAt: occurredAt, createdBy: actor.id, createdByName: actor.name || "" }] };
}
export function postTrade(s: Store, kind: "Sale" | "Purchase", id: string, applyAdvance = false): Store {
  const key = kind === "Sale" ? "invoices" : "purchases", trade = s[key].find(t => t.id === id);
  check(!!trade && trade.status === "draft", "This bill is not a draft and cannot be posted again. Refresh the list to see its current status.");
  requireOpenDate(s, trade!.date);
  const billTotal = total(trade!);
  const advance = applyAdvance && trade!.contactId
    ? round(Math.min(Math.max(0, billTotal - trade!.paid), availableAdvancePayments(s, kind === "Sale" ? "Customer" : "Supplier", trade!.contactId).reduce((sum, item) => sum + item.amount, 0)))
    : 0;
  const billPaid = Math.min(trade!.paid, billTotal);
  const excess = round(Math.max(0, trade!.paid - billTotal));
  const postedLines = trade!.lines.map(line => {
    const product = s.products.find(item => item.id === line.productId)!;
    return { ...line, productSnapshot: { name: product.name, sku: product.sku, color: product.color, gsm: product.gsm, packing: product.packing, size: product.size } };
  });
  let posted = recordTrade({ ...s, [key]: s[key].filter(t => t.id !== id) }, kind, { ...trade!, lines: postedLines, paid: billPaid, number: "", status: "posted", postedAt: new Date().toISOString() });
  const saved = (kind === "Sale" ? posted.invoices : posted.purchases).find(item => item.id === id)!;
  if (advance > 0) {
    const balanceBeforeAdvance = balance(posted, saved);
    posted = applyAdvanceToTrade(posted, saved, Math.min(advance, balanceBeforeAdvance), saved.date);
  }
  if (!excess) return posted;
  return recordPayment(posted, {
    id: uid(), date: saved.date, kind: kind === "Sale" ? "Customer" : "Supplier",
    contactId: saved.contactId, tradeId: "", advance: true, amount: excess,
    method: saved.method, financialAccountId: saved.financialAccountId, head: saved.head,
    notes: `Excess paid with ${saved.number}`,
    chequeNumber: saved.chequeNumber, chequeBank: saved.chequeBank, chequeDate: saved.chequeDate,
  });
}
export function tradeDateAllowed(date: string, actor: Actor, occurredAt = new Date().toISOString(), kind: "Sale" | "Purchase" = "Sale") {
  const businessDate = today(new Date(occurredAt));
  return validDate(date) && date <= businessDate && (actor.role === "owner" || (kind === "Sale" ? date === businessDate : date >= previousDate(businessDate, 2)));
}
export function updatePostedTradeMetadata(
  s: Store,
  kind: "Sale" | "Purchase",
  tradeId: string,
  metadata: { reference?: string; notes?: string },
  actor: Actor,
): Store {
  const key = kind === "Sale" ? "invoices" : "purchases";
  const old = s[key].find(t => t.id === tradeId);
  check(!!old && isPosted(old), "Choose a posted bill to update.");
  check(canCorrectTrade(old!, kind, actor), "Only the workspace owner or original sales bill creator can update this bill.");
  const reference = (metadata.reference || "").trim();
  const notes = (metadata.notes || "").trim();
  check(reference.length <= 120, "Reference / book no. must be 120 characters or fewer.");
  check(notes.length <= 2000, "Notes must be 2,000 characters or fewer.");
  const { notes: _oldNotes, ...base } = old!;
  const updated: Trade = { ...base, reference, ...(notes ? { notes } : {}) };
  return { ...s, [key]: s[key].map(t => t.id === tradeId ? updated : t) };
}
export function correctTrade(s: Store, kind: "Sale" | "Purchase", replacement: Trade, reason: string, actor: Actor, date = today(), reversalChoice?: TradeReversalChoice): Store {
  check(!!reason.trim(), "Explain why this posted bill is being corrected before saving.");
  const key = kind === "Sale" ? "invoices" : "purchases", old = s[key].find(t => t.id === replacement.id);
  check(!!old && isPosted(old), "Choose a posted bill to correct.");
  check(canCorrectTrade(old!, kind, actor), "Only the workspace owner or original sales bill creator can correct this bill.");
  if (replacement.status === "void") check(actor.role === "owner", "Only the workspace owner can reverse or unpost bills.");
  check(!s.payments.some(p => p.tradeId === old!.id || p.allocations?.some(allocation => allocation.tradeId === old!.id)) && !(s.crossCheques || []).some(cheque => cheque.allocations?.some(allocation => allocation.tradeId === old!.id)) && !s.returns.some(r => r.tradeId === old!.id), "Bills with linked payments, forwarded cheques, or returns are locked. Use linked returns/refunds or separate adjustment vouchers instead of rewriting them.");
  for (const line of replacement.lines) {
    const product = s.products.find(item => item.id === line.productId);
    const lineFields = ["productId", "locationId", "unit", "qty", "price", "cost", "discount", "packageCount", "packageSize"] as const;
    const matchesExistingLine = old!.lines.some(previous => lineFields.every(field => previous[field] === line[field]));
    check(!!product && (matchesExistingLine || !line.unit || line.unit.trim().toLocaleLowerCase() === (product.unit || "piece").trim().toLocaleLowerCase()), `Use ${product?.unit || "piece"} for ${product?.name || "this product"} on corrected bill lines. Existing historical lines remain unchanged.`);
  }
  requireOpenDate(s, old!.date); requireOpenDate(s, date);
  check(date >= old!.date && date <= today(), "Correction date must be on or after the bill date and no later than today.");
  check(["id", "number", "date", "contactId", "method", "financialAccountId", "createdAt", "createdBy", "createdByName", "postedAt", "replacementOf"].every(k => (old as any)[k] === (replacement as any)[k]), "Bill identity, date, customer/supplier, and payment account cannot change after posting.");
  check(replacement.status === "void" || replacement.status === "posted" || !replacement.status, "This bill correction has an unsupported status. Choose Save correction, Reverse bill, or Unpost to replacement draft.");
  let settlement: TradeReversalSettlement | undefined;
  if (replacement.status === "void" && round(old!.paid) > 0) {
    check(!!reversalChoice, "Choose whether the original payment was incorrect, retained as party credit, or actually refunded.");
    const originalPaid = round(old!.paid);
    const refundAmount = reversalChoice!.disposition === "refunded" ? round(reversalChoice!.refundAmount ?? originalPaid) : 0;
    const retainedAmount = reversalChoice!.disposition === "incorrect" ? 0 : round(originalPaid - refundAmount);
    check(["incorrect", "retained-credit", "refunded"].includes(reversalChoice!.disposition), "Choose a valid paid-bill reversal settlement.");
    check(reversalChoice!.disposition !== "refunded" || refundAmount > 0 && refundAmount <= originalPaid, "Enter a refund amount above zero and no greater than the original paid amount.");
    check(retainedAmount >= 0, "Refund amount cannot exceed the original paid amount.");
    const settlementDate = reversalChoice!.date || date;
    if (refundAmount > 0) {
      check(validDate(settlementDate) && settlementDate >= old!.date && settlementDate <= today(), "Refund date must be on or after the original bill date and no later than today.");
      requireOpenDate(s, settlementDate);
      const refundMethod = reversalChoice!.method || old!.method;
      check(refundMethod === "Cash" || refundMethod === "Bank" || (s.financialAccounts || []).some(account => account.name === refundMethod && account.active !== false), "Choose Cash or an active bank/wallet account for the refund.");
    }
    settlement = {
      disposition: reversalChoice!.disposition,
      originalPaid,
      refundAmount,
      retainedAmount,
      date: settlementDate,
      ...(refundAmount > 0 ? {
        method: reversalChoice!.method || old!.method,
        financialAccountId: reversalChoice!.financialAccountId,
        refundPaymentId: reversalChoice!.refundPaymentId || uid(),
      } : {}),
      ...(retainedAmount > 0 ? { advancePaymentId: reversalChoice!.advancePaymentId || uid() } : {}),
    };
  } else if (reversalChoice) check(replacement.status === "void" && old!.paid === 0, "A settlement disposition only applies to a paid bill reversal.");
  const normalized = kind === "Purchase" ? { ...replacement, lines: replacement.lines.map(l => ({ ...l, cost: l.price })), costBefore: Object.fromEntries(replacement.lines.map(l => [l.productId, old!.costBefore?.[l.productId] ?? s.products.find(p => p.id === l.productId)?.cost ?? l.cost])) } : replacement;
  const excessPaid = replacement.status === "void" ? 0 : round(Math.max(0, normalized.paid - total(normalized)));
  if (replacement.status !== "void") normalized.paid = Math.min(normalized.paid, total(normalized));
  const correctedBill = replacement.status === "void" ? old! : normalized;
  const after = {
    ...correctedBill,
    lines: correctedBill.lines.map(line => ({ ...line, locationId: line.locationId || "main" })),
    status: replacement.status === "void" ? "void" as const : "posted" as const,
  };
  const oldQty = new Map<string, { productId: string; locationId: string; quantity: number }>(), newQty = new Map<string, { productId: string; locationId: string; quantity: number }>();
  const collect = (target: Map<string, { productId: string; locationId: string; quantity: number }>, lines: Trade["lines"]) => lines.forEach(line => {
    const locationId = line.locationId || "main", key = `${line.productId}\u0000${locationId}`, existing = target.get(key);
    target.set(key, { productId: line.productId, locationId, quantity: roundQty((existing?.quantity || 0) + line.qty) });
  });
  collect(oldQty, old!.lines);
  if (isPosted(after)) collect(newQty, after.lines);
  const keys = new Set([...oldQty.keys(), ...newQty.keys()]);
  const moves = [...keys].map(key => {
    const previous = oldQty.get(key), next = newQty.get(key), productId = previous?.productId || next!.productId, locationId = previous?.locationId || next!.locationId;
    return { id: uid(), productId, locationId, date, type: "Bill correction", reference: old!.number, reason: reason.trim(), qty: roundQty(((next?.quantity || 0) - (previous?.quantity || 0)) * (kind === "Sale" ? -1 : 1)) };
  }).filter(m => m.qty !== 0);
  moves.forEach(m => check(stockAt(s, m.productId, m.locationId) + m.qty >= 0, "This correction would leave stock below zero at its location. Reduce the returned quantity or add stock before saving."));
  const candidate = { ...s, [key]: s[key].filter(t => t.id !== old!.id), movements: [...s.movements, ...moves] };
  // Validate corrected amounts and lines using the normal bill rules, without a second stock deduction.
  if (isPosted(after)) recordTrade({ ...candidate, movements: [...candidate.movements, ...after.lines.map(l => ({ id: uid(), productId: l.productId, locationId: l.locationId || "main", date, type: "Validation", reference: "", reason: "", qty: kind === "Sale" ? l.qty : 0 }))] }, kind, after, false, true);
  const nextPurchases = kind === "Purchase" ? s.purchases.map(t => t.id === old!.id ? after : t) : s.purchases;
  const products = kind === "Purchase" ? s.products.map(p => {
    if (![...oldQty.values(), ...newQty.values()].some(line => line.productId === p.id)) return p;
    const latest = nextPurchases.filter(isPosted).filter(t => t.lines.some(l => l.productId === p.id)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
    const lines = latest?.lines.filter(l => l.productId === p.id);
    const cost = lines?.length ? round(lines.reduce((n, l) => n + l.qty * l.price, 0) / lines.reduce((n, l) => n + l.qty, 0)) : old!.costBefore?.[p.id] ?? p.cost;
    return { ...p, cost };
  }) : s.products;
  const correction: TradeCorrection = { id: uid(), tradeId: old!.id, kind, date, reason: reason.trim(), actorId: actor.id, occurredAt: new Date().toISOString(), before: old!, after, ...(settlement ? { settlement } : {}) };
  const correctionPayments = s.payments.filter(payment => payment.advanceApplication && payment.tradeId === old!.id && isSettledPayment(payment));
  const correctedPayments = s.payments.filter(payment => !correctionPayments.some(applied => applied.id === payment.id));
  let corrected: Store = { ...s, [key]: s[key].map(t => t.id === old!.id ? after : t), products, movements: [...s.movements, ...moves], corrections: [...(s.corrections || []), correction], payments: correctedPayments };
  if (settlement?.retainedAmount) corrected = recordPayment(corrected, {
    id: settlement.advancePaymentId!, date: settlement.date || date, kind: kind === "Sale" ? "Customer" : "Supplier", contactId: old!.contactId,
    tradeId: "", advance: true, reversalOfCorrectionId: correction.id, amount: settlement.retainedAmount,
    method: "Credit adjustment", head: kind === "Sale" ? "Customer payments" : "Supplier payments", notes: `Retained credit from reversal of ${old!.number}`,
  });
  if (settlement?.refundAmount) corrected = recordPayment(corrected, {
    id: settlement.refundPaymentId!, date: settlement.date!, kind: kind === "Sale" ? "Customer" : "Supplier", contactId: old!.contactId,
    tradeId: "", accountLevel: true, reversalOfCorrectionId: correction.id, amount: -settlement.refundAmount,
    method: settlement.method!, financialAccountId: settlement.financialAccountId,
    voucherNumber: nextContactVoucherNumber(s, kind === "Sale" ? (settlement.method === "Cash" ? "CPV" : "BPV") : (settlement.method === "Cash" ? "CRV" : "BRV"), settlement.date),
    refundSources: [{ tradeId: old!.id, reversalOfCorrectionId: correction.id, amount: settlement.refundAmount }],
    head: kind === "Sale" ? "Customer payments" : "Supplier payments", notes: `Actual refund for reversed ${old!.number}`,
  });
  const appliedAdvance = round(correctionPayments.reduce((sum, payment) => sum + payment.amount, 0));
  if (appliedAdvance > 0 && after.status !== "void") {
    const advanceSource = s.payments.find(payment => payment.id === correctionPayments[0].sourceAdvanceId);
    if (advanceSource && appliedAdvance <= balance(corrected, after)) corrected = applyAdvanceToTrade(corrected, after, appliedAdvance, date);
    else if (advanceSource) corrected = recordPayment(corrected, { id: uid(), date, kind: advanceSource.kind, contactId: advanceSource.contactId, tradeId: "", advance: true, amount: appliedAdvance, method: advanceSource.method, financialAccountId: advanceSource.financialAccountId, head: advanceSource.head, notes: `Advance returned from corrected ${old!.number}` });
  }
  return excessPaid > 0 ? recordPayment(corrected, {
    id: uid(), date, kind: kind === "Sale" ? "Customer" : "Supplier", contactId: old!.contactId,
    tradeId: "", advance: true, amount: excessPaid, method: old!.method,
    financialAccountId: old!.financialAccountId, head: old!.head,
    notes: `Excess paid with corrected ${old!.number}`,
  }) : corrected;
}
export function tradeAt(s: Store, trade: Trade, through = ""): Trade {
  if (!through) return trade;
  return (s.corrections || []).filter(c => c.tradeId === trade.id && c.date > through).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).reduce((t, c) => c.before, trade);
}
export function chequeSettlements(s: Store, p: Payment): { date: string; amount: number; accountId?: string; status: string }[] {
  const events = (s.chequeEvents || []).filter(e => e.paymentId === p.id).sort((a, b) => a.date.localeCompare(b.date) || a.occurredAt.localeCompare(b.occurredAt));
  if (!events.length) return p.chequeStatus === "cleared" ? [{ date: p.clearedDate || p.date, amount: p.amount, accountId: p.financialAccountId, status: "cleared" }] : [];
  const entries: { date: string; amount: number; accountId?: string; status: string }[] = [];
  let status = "pending", accountId = p.financialAccountId;
  // Existing legacy clearances may be followed by a new bounce event.
  if (p.clearedDate && events[0].status !== "cleared") { status = "cleared"; entries.push({ date: p.clearedDate, amount: p.amount, accountId, status }); }
  for (const event of events) {
    if (event.status === "cleared") { accountId = event.accountId; entries.push({ date: event.date, amount: p.amount, accountId, status: event.status }); }
    else if (status === "cleared") entries.push({ date: event.date, amount: -p.amount, accountId, status: event.status });
    status = event.status;
  }
  return entries;
}
export function paymentAt(s: Store, p: Payment, through: string): Payment {
  if (p.method !== "Cheque" || !through) return p;
  const events = chequeSettlements(s, p).filter(e => e.date <= through);
  const amount = round(events.reduce((n, e) => n + e.amount, 0));
  return { ...p, chequeStatus: amount !== 0 ? "cleared" : "pending", clearedDate: events.at(-1)?.date || p.date };
}
export function changeCheque(s: Store, paymentId: string, status: ChequeEvent["status"], date: string, accountId: string, reason: string, actor: Actor): Store {
  const p = s.payments.find(p => p.id === paymentId && p.method === "Cheque");
  const forwarded = (s.crossCheques || []).find(c => c.sourcePaymentId === paymentId);
  check(!!p && ((!p.chequeStatus || p.chequeStatus === "pending") || p.chequeStatus === "cleared" && status === "bounced"), "This cheque cannot make that transition because it has already been processed. Pending cheques can be cleared or bounced, and cleared cheques can be bounced.");
  check(validDate(date) && date >= p!.date && date >= (p!.clearedDate || p!.date) && date <= today(), "Choose a cheque action date on or after the receipt or last clearance date, and no later than today.");
  requireOpenDate(s, date);
  check(!!reason.trim(), "Enter the cheque action reason.");
  if (status === "cleared") {
    // A cheque handed to a supplier never reaches one of our bank accounts.
    // Its destination is already recorded on the forwarding record, so do not
    // ask the user to invent a bank/wallet settlement for it.
    if (!forwarded) check(accountId === cashChequeSettlement
      ? !!chartAccounts(s).find(a => a.name === "Cash" && a.type === "Asset")
      : !!s.financialAccounts?.find(a => a.id === accountId && a.active !== false), "Select Cash in hand or an active bank / wallet for cheque settlement.");
    const trade = [...s.invoices, ...s.purchases].find(t => t.id === p!.tradeId);
    if (p!.allocations?.length) {
      for (const allocation of p!.allocations) {
        const allocatedTrade = [...s.invoices, ...s.purchases].find(t => t.id === allocation.tradeId);
        const pendingOther = s.payments.filter(payment => payment.id !== p!.id && payment.chequeStatus === "pending" && (payment.tradeId === allocation.tradeId || payment.allocations?.some(item => item.tradeId === allocation.tradeId)))
          .reduce((sum, payment) => sum + (payment.allocations?.find(item => item.tradeId === allocation.tradeId)?.amount || (payment.tradeId === allocation.tradeId ? Math.abs(payment.amount) : 0)), 0);
        check(!!allocatedTrade && isPosted(allocatedTrade) && allocation.amount + pendingOther <= Math.max(0, balance(s, allocatedTrade)), "This cheque allocation exceeds a selected bill’s remaining balance.");
      }
    } else if (trade) {
      check(isPosted(trade), "This cheque is linked to a bill that is not posted. Post the bill before clearing the cheque.");
      const due = balance(s, trade);
      check(p!.amount > 0 ? p!.amount <= due : p!.amount >= due, "This cheque exceeds the bill’s remaining balance. Review other payments or clearances before continuing.");
    } else check(!!p!.advance || !!p!.accountLevel, "A cheque without a bill must be an advance or account-level payment.");
  }
  const event: ChequeEvent = { id: uid(), paymentId, status, date, accountId: status === "cleared" ? accountId : p!.financialAccountId || "", reason: reason.trim(), actorId: actor.id, occurredAt: new Date().toISOString() };
  return {
    ...s,
    payments: s.payments.map(payment => payment.id === paymentId ? {
      ...payment,
      chequeStatus: status,
      ...(status === "cleared" ? { clearedDate: date, ...(accountId && accountId !== cashChequeSettlement ? { financialAccountId: accountId } : { financialAccountId: undefined }) } : p!.chequeStatus === "cleared" ? { clearedDate: p!.clearedDate || p!.date } : {}),
    } : payment),
    crossCheques: forwarded ? (s.crossCheques || []).map(c => c.id === forwarded.id ? { ...c, status: status === "cleared" ? "cleared" : status === "bounced" ? "bounced" : status === "cancelled" ? "cancelled" : c.status } : c) : s.crossCheques,
    chequeEvents: [...(s.chequeEvents || []), event],
  };
}
export function cashStatement(s: Store, from = "", to = today()) {
  const cash = chartAccounts(s).find(a => a.name === "Cash" && a.type === "Asset");
  const base = cash && (!to || !cash.openingDate || cash.openingDate <= to) ? cash.openingBalance * (cash.nature === "Debit" ? 1 : -1) : 0;
  const rows = financialRows(s).filter(r => (!to || r.date <= to) && (!cash?.openingDate || r.date >= cash.openingDate));
  const before = from ? rows.filter(r => r.date < from).reduce((n, r) => n + r.cash, 0) : 0;
  const adjustment = from && cash?.openingDate && cash.openingDate >= from ? base : 0;
  const period = rows.filter(r => (!from || r.date >= from) && (!to || r.date <= to));
  const receipts = round(period.reduce((n, r) => n + Math.max(0, r.cash), 0)), payments = round(period.reduce((n, r) => n + Math.max(0, -r.cash), 0));
  const opening = round(base - adjustment + before);
  return { opening, openingAdjustment: adjustment, receipts, payments, closing: round(opening + adjustment + receipts - payments) };
}
export function financialBalanceSnapshot(s: Store): FinancialBalanceSnapshot {
  const bankBalances = bankBalanceSummary(s);
  return {
    cash: cashStatement(s).closing,
    bank: bankBalances.total,
    bankAccounts: bankBalances.balances.map(account => ({ id: account.id, name: account.name, balance: account.balance })),
  };
}
export function cashFlow(s: Store, from = "", to = today()) {
  const cashAccount = chartAccounts(s).find(a => a.name === "Cash" && a.type === "Asset");
  const cash = cashStatement(s, from, to), banks = (s.financialAccounts || []).map(a => bankStatement(s, a, from, to));
  const unassigned = financialRows(s).filter(r => !r.financialAccountId && (!to || r.date <= to));
  const opening = round(cash.opening + banks.reduce((n, b) => n + b.opening, 0) + (from ? unassigned.filter(r => r.date < from).reduce((n, r) => n + r.bank, 0) : 0));
  const flows: number[] = [], grouped = new Map<string, number>();
  for (const row of financialRows(s).filter(r => (!from || r.date >= from) && (!to || r.date <= to))) {
    const bankAccount = (s.financialAccounts || []).find(a => a.id === row.financialAccountId);
    const bankLedger = chartAccounts(s).find(a => a.id === bankAccount?.ledgerAccountId);
    const amount = round((cashAccount?.openingDate && row.date < cashAccount.openingDate ? 0 : row.cash) + ((bankAccount?.openingBalance !== undefined ? bankAccount.openingDate : bankLedger?.openingDate) && row.date < (bankAccount?.openingBalance !== undefined ? bankAccount.openingDate! : bankLedger!.openingDate) ? 0 : row.bank));
    if (row.type === "Journal" || row.type.startsWith("Bank ")) { const key = `${row.date}:${row.reference}`; grouped.set(key, round((grouped.get(key) || 0) + amount)); }
    else flows.push(amount);
  }
  flows.push(...grouped.values());
  const receipts = round(flows.reduce((n, f) => n + Math.max(0, f), 0)), payments = round(flows.reduce((n, f) => n + Math.max(0, -f), 0));
  const adjustment = round(cash.openingAdjustment + banks.reduce((n, b) => n + b.openingAdjustment, 0));
  return { opening, openingAdjustment: adjustment, receipts, payments, net: round(receipts - payments), closing: round(opening + adjustment + receipts - payments) };
}
export function closeDay(s: Store, date: string, counted: number, explanation: string, actor: Actor): Store {
  check(actor.role === "owner", "Only the owner may finalize a daily closing.");
  requireOpenDate(s, date);
  check(date <= today(), "Choose today or an earlier date to close the day.");
  check(Number.isFinite(counted) && counted >= 0 && round(counted) === counted, "Enter counted cash with at most two decimals.");
  const expected = cashStatement(s, "", date).closing, variance = round(counted - expected);
  check(variance === 0 || !!explanation.trim(), "Explain the cash variance before closing.");
  const rows = financialRows(s).filter(r => r.date === date), cash = cashStatement(s, date, date);
  const saleRows = rows.filter(r => r.type === "Sale" || r.type === "Sales return" || ["Bill correction", "Bill correction reversal"].includes(r.type) && r.reference.startsWith("INV"));
  const purchaseRows = rows.filter(r => r.type === "Purchase" || ["Bill correction", "Bill correction reversal"].includes(r.type) && r.reference.startsWith("PUR"));
  const summary = {
    sales: round(saleRows.reduce((n, r) => n + r.amount, 0)),
    purchases: round(-purchaseRows.reduce((n, r) => n + r.amount, 0) - rows.filter(r => r.type === "Purchase return").reduce((n, r) => n + r.amount, 0)),
    expenses: round(-rows.filter(r => r.type === "Expense").reduce((n, r) => n + r.amount, 0)),
    openingCash: round(cash.opening + cash.openingAdjustment), cashReceipts: cash.receipts, cashPayments: cash.payments,
    bankClosing: round(cashFlow(s, "", date).closing - expected),
    bankBalances: (s.financialAccounts || []).map(a => ({ id: a.id, name: a.name, closing: bankStatement(s, a, "", date).closing })),
  };
  const close: DailyClose = { id: uid(), date, status: "closed", expected, counted, variance, summary, explanation: explanation.trim(), actorId: actor.id, ...(actor.name ? { actorName: actor.name } : {}), closedAt: new Date().toISOString() };
  return { ...s, dailyCloses: [...(s.dailyCloses || []), close] };
}
export function reopenDay(s: Store, id: string, reason: string, actor: Actor): Store {
  check(actor.role === "owner" && !!reason.trim(), "Only the owner may reopen a day, with a reason.");
  const close = s.dailyCloses?.find(c => c.id === id);
  check(!!close && close.status === "closed", "Select a closed day.");
  check(!s.dailyCloses?.some(c => c.status === "closed" && c.date > close!.date), "Reopen later closings first.");
  return { ...s, dailyCloses: s.dailyCloses!.map(c => c.id === id ? { ...c, status: "reopened", reopenedAt: new Date().toISOString(), reopenedBy: actor.id, reopenReason: reason.trim() } : c) };
}
export function reverseVoucher(s: Store, type: "Journal" | "Bank", id: string, date: string, reason: string, actor: Actor): Store {
  check(actor.role === "owner" && !!reason.trim(), "Only the owner can reverse vouchers, with a reason."); requireOpenDate(s, date);
  if (type === "Journal") {
    const v = s.journals?.find(v => v.id === id && v.status === "posted");
    check(!!v && !s.journals?.some(r => r.reversalOf === id), "Select a posted journal that has not been reversed."); check(date >= v!.date && date <= today(), "Choose a valid reversal date on or after the original voucher date and no later than today.");
    return saveJournal(s, { ...v!, id: uid(), number: "", date, reversalOf: id, reference: v!.number, notes: reason.trim(), lines: v!.lines.map(l => {
      const linked = (s.financialAccounts || []).filter(bank => bank.ledgerAccountId === l.accountId && (!bank.createdAt || bank.createdAt <= v!.postedAt!));
      return { ...l, financialAccountId: l.financialAccountId || (linked.length === 1 ? linked[0].id : undefined), id: uid(), debit: l.credit, credit: l.debit };
    }) }, true);
  }
  const v = s.bankVouchers?.find(v => v.id === id && v.status === "posted");
  check(!!v && !s.bankVouchers?.some(r => r.reversalOf === id), "Select a posted bank voucher that has not been reversed."); check(date >= v!.date && date <= today(), "Choose a valid reversal date on or after the original voucher date and no later than today.");
  return saveBankVoucher(s, { ...v!, id: uid(), number: "", date, reversalOf: id, reference: v!.number, notes: reason.trim(), kind: v!.kind === "Receipt" ? "Payment" : v!.kind === "Payment" ? "Receipt" : "Transfer", ...(v!.kind === "Transfer" ? { accountId: v!.toAccountId, toAccountId: v!.accountId, ledgerAccountId: v!.toLedgerAccountId || s.financialAccounts?.find(a => a.id === v!.toAccountId)?.ledgerAccountId, toLedgerAccountId: v!.ledgerAccountId || s.financialAccounts?.find(a => a.id === v!.accountId)?.ledgerAccountId } : {}) }, true);
}

export function updateDraft(s: Store, kind: "Sale" | "Purchase", replacement: Trade, actor?: Actor): Store {
  const key = kind === "Sale" ? "invoices" : "purchases", old = s[key].find(t => t.id === replacement.id);
  check(!!old && old.status === "draft", "Only drafts can be edited directly. This bill is no longer a draft. Use the correction or reversal action for posted bills.");
  if (actor) check(actor.role === "owner" || old!.createdBy === actor.id, "Only the draft creator or workshop admin can edit this draft.");
  if (kind !== "Purchase") requireOpenDate(s, old!.date);
  return recordTrade({ ...s, [key]: s[key].filter(t => t.id !== replacement.id) }, kind, {
    ...old!,
    ...replacement,
    // Keep supporting purchase metadata when an older editor/client omits it.
    reference: replacement.reference ?? old!.reference,
    notes: replacement.notes ?? old!.notes,
    attachments: replacement.attachments ?? old!.attachments,
    number: old!.number,
    createdAt: old!.createdAt,
    createdBy: old!.createdBy,
    createdByName: old!.createdByName,
    status: "draft",
  }, kind === "Purchase");
}
export function deleteDraft(s: Store, kind: "Sale" | "Purchase", id: string, actor?: Actor): Store {
  const key = kind === "Sale" ? "invoices" : "purchases";
  const trade = s[key].find(item => item.id === id);
  check(!!trade && trade.status === "draft", "Only a saved draft can be deleted. Posted bills must be reversed or corrected.");
  if (actor) check(actor.role === "owner" || trade!.createdBy === actor.id, "Only the draft creator or workshop admin can delete this draft.");
  check(!s.payments.some(payment => payment.tradeId === id), "This draft has a linked payment and cannot be deleted. Remove or resolve the payment first.");
  return { ...s, [key]: s[key].filter(item => item.id !== id) };
}
export function deletePaidPurchase(s: Store, id: string, actor: Actor): Store {
  // Kept as a compatibility entry point for old clients: posted purchases are
  // immutable and can only be reduced by a dated purchase return/debit note.
  check(actor.role === "owner", "Only the workspace owner can create a purchase debit note.");
  const trade = s.purchases.find(item => item.id === id && isPosted(item));
  check(!!trade, "Select a posted purchase.");
  check(!(s.returns || []).some(record => record.tradeId === id), "This purchase already has a return. Add a separate purchase return against the same bill instead of deleting it.");
  throw new Error("Posted purchases cannot be deleted. Create a purchase return debit note against this bill so stock, vouchers, and the supplier ledger stay auditable.");
}

export type WalkInLink = { id: string; tradeId: string; customerId: string; reason: string; actorId: string; occurredAt: string };
export function linkLegacyWalkIn(s: Store, tradeId: string, customerId: string, reason: string, actor: Actor): Store {
  check(actor.role === "owner" && !!reason.trim(), "Only the owner can link a historical walk-in, with a review reason.");
  const trade = s.invoices.find(t => t.id === tradeId && !t.contactId && isPosted(t));
  check(!!trade, "Select an unlinked historical walk-in bill.");
  const phone = (trade!.walkInPhone || "").replace(/[^0-9+]/g, "");
  const matches = phone ? s.customers.filter(c => c.phone.replace(/[^0-9+]/g, "") === phone) : [];
  check(!!customerId || matches.length <= 1, "Multiple customers share this phone. Select the customer explicitly.");
  const customer = customerId ? s.customers.find(c => c.id === customerId) : matches[0] || { id: uid(), name: trade!.walkInName?.trim() || trade!.walkInCompany?.trim() || `Walk-in ${trade!.number}`, company: trade!.walkInCompany?.trim() || "", phone: trade!.walkInPhone?.trim() || "", email: "", address: trade!.walkInAddress?.trim() || "" };
  check(!!customer, "Select an existing customer.");
  const link: WalkInLink = { id: uid(), tradeId, customerId: customer!.id, reason: reason.trim(), actorId: actor.id, occurredAt: new Date().toISOString() };
  return { ...s, customers: s.customers.some(c => c.id === customer!.id) ? s.customers : [...s.customers, customer!], invoices: s.invoices.map(t => t.id === tradeId ? { ...t, contactId: customer!.id } : t), payments: s.payments.map(p => p.tradeId === tradeId ? { ...p, contactId: customer!.id } : p), walkInLinks: [...(s.walkInLinks || []), link] };
}

export function unpostTrade(s: Store, kind: "Sale" | "Purchase", replacement: Trade, reason: string, actor: Actor, date = today(), reversalChoice?: TradeReversalChoice): Store {
  const reversed = correctTrade(s, kind, { ...replacement, status: "void" }, reason, actor, date, reversalChoice);
  const replacementDraft = { ...replacement, id: uid(), number: "", date, status: "draft" as const, postedAt: undefined, paid: 0, replacementOf: replacement.id, createdBy: actor.id, createdByName: actor.name, previousNumbers: undefined };
  return recordTrade(reversed, kind, replacementDraft);
}
