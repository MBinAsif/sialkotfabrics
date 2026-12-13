import { readFile, writeFile } from "node:fs/promises";
import { balance, contactBalance, financialRows, isSettledPayment, round, type Payment, type Store } from "../lib/stockwell/model";

type Candidate = { type: "invoice" | "advance" | "account credit" | "opening/account balance"; id: string; reference: string; available: number; availableRange?: { minimum: number; maximum: number }; maximumAllocationIfSelected?: number; beforeInvoice: number | null; afterInvoice?: number | null; beforeAdvance: number | null; afterAdvance?: number | null; beforeSourceBalance?: number; afterSourceBalance?: number; beforeContact?: number; afterContact?: number };
type Proposal = {
  paymentId: string; voucherNumber: string; contactId: string; kind: Payment["kind"]; date: string; amount: number;
  sourceCandidates: Candidate[]; proposedAttribution: Candidate[]; uncoveredAmount: number; status: "review" | "ambiguous" | "insufficient-source-credit";
  reviewReason?: string; contactBalanceBefore: number; contactBalanceAfter: number; cashBankTotalsUnchanged: true;
};

const [inputPath, outputPath = "refund-reconciliation-report.json"] = process.argv.slice(2);
if (!inputPath) throw new Error("Usage: pnpm exec tsx scripts/report-unallocated-refunds.ts <local-store-backup.json> [output.json]");

function orderTime(payment: Payment) { return payment.createdAt || Date.parse(`${payment.date}T23:59:59Z`) || 0; }
function cashBank(s: Store) {
  const rows = financialRows(s);
  return { cash: round(rows.reduce((sum, row) => sum + row.cash, 0)), bank: round(rows.reduce((sum, row) => sum + row.bank, 0)) };
}
function candidatesAt(state: Store, payment: Payment): Candidate[] {
  const trades = payment.kind === "Customer" ? state.invoices : state.purchases;
  const invoices = trades.filter(trade => trade.contactId === payment.contactId && trade.date <= payment.date && balance(state, trade) < 0).map(trade => ({
    type: "invoice" as const, id: trade.id, reference: trade.number, available: round(-balance(state, trade)),
    beforeInvoice: balance(state, trade), beforeAdvance: null,
  }));
  const advances = state.payments.filter(source => source.kind === payment.kind && source.contactId === payment.contactId && source.advance && !source.tradeId && isSettledPayment(source)).map(source => {
    const applied = state.payments.filter(item => item.advanceApplication && item.sourceAdvanceId === source.id && isSettledPayment(item)).reduce((sum, item) => sum + item.amount, 0) + state.payments.filter(item => item.creditApplication && isSettledPayment(item)).flatMap(item => item.creditSources || []).filter(item => item.advanceId === source.id).reduce((sum, item) => sum + item.amount, 0);
    const refunded = state.payments.filter(item => item.amount < 0 && (isSettledPayment(item) || item.method === "Cheque" && (item.chequeStatus || "pending") === "pending")).flatMap(item => item.refundSources || []).filter(item => item.advanceId === source.id).reduce((sum, item) => sum + item.amount, 0);
    return { type: "advance" as const, id: source.id, reference: source.voucherNumber || source.notes || "Advance", available: round(Math.max(0, source.amount - applied - refunded)), beforeInvoice: null, beforeAdvance: round(Math.max(0, source.amount - applied - refunded)) };
  }).filter(item => item.available > 0);
  const accountCredits = state.payments.filter(source => source.kind === payment.kind && source.contactId === payment.contactId && source.accountLevel && source.amount > 0 && isSettledPayment(source)).map(source => {
    const applied = state.payments.filter(item => item.creditApplication && isSettledPayment(item)).flatMap(item => item.creditSources || []).filter(item => item.accountPaymentId === source.id).reduce((sum, item) => sum + item.amount, 0);
    const refunded = state.payments.filter(item => item.amount < 0 && (isSettledPayment(item) || item.method === "Cheque" && (item.chequeStatus || "pending") === "pending")).flatMap(item => item.refundSources || []).filter(item => item.accountPaymentId === source.id).reduce((sum, item) => sum + item.amount, 0);
    return { type: "account credit" as const, id: source.id, reference: source.voucherNumber || source.notes || "Account credit", available: round(Math.max(0, source.amount - applied - refunded)), beforeInvoice: null, beforeAdvance: null };
  }).filter(item => item.available > 0);
  const contact = state[payment.kind === "Customer" ? "customers" : "suppliers"].find(item => item.id === payment.contactId);
  const opening = contact?.openingBalance || 0;
  const positive = [...invoices, ...advances, ...accountCredits].reduce((sum, item) => sum + item.available, 0);
  const fallback = Math.max(0, round(Math.abs(contactBalance(state, payment.kind, payment.contactId)) - positive));
  const result: Candidate[] = [...invoices, ...advances, ...accountCredits];
  if (fallback > 0) result.push({ type: "opening/account balance", id: `opening:${payment.contactId}`, reference: opening ? "Opening balance / residual account credit" : "Residual account credit", available: fallback, beforeInvoice: null, beforeAdvance: null });
  return result;
}

async function main() {
  const raw = JSON.parse(await readFile(inputPath!, "utf8"));
  const store: Store = (typeof raw.store === "string" ? JSON.parse(raw.store) : raw.store || raw) as Store;
  const baselineCashBank = cashBank(store);
  const refunds = store.payments.filter(payment => payment.amount < 0 && payment.accountLevel && !payment.tradeId && !payment.refundSources?.length)
    .slice().sort((a, b) => orderTime(a) - orderTime(b) || a.id.localeCompare(b.id));
  const report: Proposal[] = [];
  const proposedSources = new Map<string, NonNullable<Payment["refundSources"]>>();
  const paymentOrder = new Map(store.payments.map((payment, index) => [payment.id, index]));
  const beforePayment = (candidate: Payment, current: Payment) => orderTime(candidate) < orderTime(current) || orderTime(candidate) === orderTime(current) && (paymentOrder.get(candidate.id) || 0) < (paymentOrder.get(current.id) || 0);
  for (const payment of refunds) {
    const atTime = orderTime(payment);
    const before: Store = {
      ...store,
      invoices: store.invoices.filter(trade => trade.date <= payment.date && (!trade.createdAt || trade.createdAt <= atTime)),
      purchases: store.purchases.filter(trade => trade.date <= payment.date && (!trade.createdAt || trade.createdAt <= atTime)),
      returns: store.returns.filter(item => item.date <= payment.date && (!item.createdAt || item.createdAt <= atTime)),
      payments: store.payments.filter(candidate => beforePayment(candidate, payment)).map(candidate => {
        const refundSources = proposedSources.get(candidate.id);
        return refundSources ? { ...candidate, refundSources } : candidate;
      }),
    };
    const candidates = candidatesAt(before, payment);
    const amount = Math.abs(payment.amount);
    const notedInvoiceReferences = [...new Set((payment.notes || "").match(/\b(?:INV|PUR)-\d{5}\b/g) || [])];
    const unavailableNotedInvoice = notedInvoiceReferences.find(reference => {
      const trades = payment.kind === "Customer" ? before.invoices : before.purchases;
      const trade = trades.find(item => item.contactId === payment.contactId && item.number === reference);
      return !!trade && balance(before, trade) >= 0;
    });
    const priorUnallocatedRefunds = round(before.payments.filter(item => item.kind === payment.kind && item.contactId === payment.contactId && item.accountLevel && item.amount < 0 && isSettledPayment(item)).reduce((sum, item) => sum + Math.max(0, Math.abs(item.amount) - (item.refundSources || []).reduce((sourceSum, source) => sourceSum + source.amount, 0)), 0));
    for (const candidate of candidates) candidate.availableRange = { minimum: round(Math.max(0, candidate.available - priorUnallocatedRefunds)), maximum: candidate.available };
    let remaining = amount;
    const proposedAttribution: Candidate[] = [];
    const beforeContact = contactBalance(before, payment.kind, payment.contactId);
    const after = { ...before, payments: [...before.payments, payment] };
    const afterContact = contactBalance(after, payment.kind, payment.contactId);
    for (const candidate of candidates) {
      const hypotheticalAmount = round(Math.min(amount, candidate.availableRange?.minimum || 0));
      candidate.maximumAllocationIfSelected = hypotheticalAmount;
      candidate.beforeContact = beforeContact;
      candidate.afterContact = afterContact;
      if (candidate.type === "invoice") candidate.afterInvoice = round((candidate.beforeInvoice || 0) + hypotheticalAmount);
      if (candidate.type === "advance") candidate.afterAdvance = round((candidate.beforeAdvance || 0) - hypotheticalAmount);
      candidate.beforeSourceBalance = candidate.type === "invoice" ? candidate.beforeInvoice ?? undefined : candidate.type === "advance" ? candidate.beforeAdvance ?? undefined : candidate.available;
      candidate.afterSourceBalance = candidate.type === "invoice" ? candidate.afterInvoice ?? undefined : candidate.type === "advance" ? candidate.afterAdvance ?? undefined : round(candidate.available - hypotheticalAmount);
    }
    if (candidates.length === 1 && !unavailableNotedInvoice) {
      const candidate = candidates[0];
      const portion = round(Math.min(remaining, candidate.availableRange?.minimum || 0));
      if (portion > 0) proposedAttribution.push({ ...candidate, available: portion });
      remaining = round(remaining - portion);
    }
    const sourceCapacityAfterPriorReservations = round(Math.max(0, candidates.reduce((sum, candidate) => sum + candidate.available, 0) - priorUnallocatedRefunds));
    const uncoveredAmount = round(Math.max(0, amount - sourceCapacityAfterPriorReservations));
    const status = uncoveredAmount > 0 ? "insufficient-source-credit" : candidates.length !== 1 || !!unavailableNotedInvoice ? "ambiguous" : "review";
    if (proposedAttribution.length) {
      proposedSources.set(payment.id, proposedAttribution.map(candidate => ({
        ...(candidate.type === "invoice" ? { tradeId: candidate.id } : {}),
        ...(candidate.type === "advance" ? { advanceId: candidate.id } : {}),
        ...(candidate.type === "account credit" ? { accountPaymentId: candidate.id } : {}),
        ...(candidate.type === "opening/account balance" ? { accountBalance: true } : {}),
        amount: candidate.available,
      })));
    }
    report.push({
      paymentId: payment.id, voucherNumber: payment.voucherNumber || "", contactId: payment.contactId, kind: payment.kind,
      date: payment.date, amount, sourceCandidates: candidates, proposedAttribution, uncoveredAmount, status,
      ...(unavailableNotedInvoice ? { reviewReason: `Note references ${unavailableNotedInvoice}, which had no remaining credit at this time; confirm the refund source before attribution.` } : {}),
      contactBalanceBefore: beforeContact, contactBalanceAfter: afterContact, cashBankTotalsUnchanged: true,
    });
  }
  const output = { generatedAt: new Date().toISOString(), source: inputPath, readOnly: true, baselineCashBank, finalCashBank: cashBank(store), proposals: report };
  await writeFile(outputPath!, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ output: outputPath, proposals: report.length, ambiguous: report.filter(item => item.status !== "review").length, readOnly: true, cashBankUnchanged: JSON.stringify(baselineCashBank) === JSON.stringify(cashBank(store)) }));
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Refund reconciliation report failed."); process.exitCode = 1; });
