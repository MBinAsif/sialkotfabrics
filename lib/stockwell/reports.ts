import { cashFlow, cashStatement, chequeSettlements, paymentAt, tradeAt } from "./operations";
import { bankBalanceSummary, bankStatement } from "./bank-vouchers";
import { chartAccounts } from "./accounts";
import { journalAccountBalance } from "./journals";
import {
  balance,
  compareDatedNewestFirst,
  remainingAdvancePayments,
  contactBaseBalance,
  contactBalance,
  isLinkedReturnCreditAdvance,
  isPosted,
  stockMovementUnitCost,
  today,
  financialRows,
  paid,
  isSettledPayment,
  inventoryValue,
  paymentDate,
  periodMatch,
  profit,
  returned,
  round,
  roundQty,
  subtotal,
  lineDiscount,
  total,
  type Store,
} from "./model";
import {
  filterTrades,
  getReportStore,
  matchesQuery,
  type RecordFilters,
} from "./record-selectors";

export type ReportData = {
  columns: string[];
  rows: unknown[][];
  rowDetails?: (string[] | undefined)[];
  productIds?: (string | undefined)[];
  customerIds?: string[];
  supplierIds?: string[];
  contactIds?: (string | undefined)[];
  contactKinds?: ("Customer" | "Supplier" | undefined)[];
  contactSummary?: { business: number; payments: number; outstanding: number };
  ledgerSummary?: {
    opening: number;
    totalDebit: number;
    totalCredit: number;
    closing: number;
    side: "Dr" | "Cr" | "";
  };
};

export const reportNames = [
  "Cash-in-hand report", "Bank-balance report", "Cash Flow / Fund Movement Report",
  "Unposted bills", "Billing report", "Sales report", "Cash-sale report", "Credit-sale report",
  "Purchase report", "Inventory report", "Damage report", "Product & inventory report",
  "Stock movement report", "Stock aging report", "Daily cash sheet", "Expense report",
  "Payment report", "Customer business report", "Customer ledger", "Supplier ledger",
  "Receivables report", "Payables report", "Partner capital report", "Account aging report",
  "Yearly summary", "Trial balance", "Profit & Loss Report", "Balance sheet",
  "Accounts Head report", "Date-wise transaction report",
] as const;

export function createReportData(
  s: Store,
  options: RecordFilters & {
    report: string;
    reportContact: string;
    reportProduct?: string;
    reportLocation?: string;
    owner?: boolean;
    ledgerMode?: "summary" | "detailed";
  },
): ReportData {
  s = getReportStore(s);
  const { report, reportContact, reportProduct = "", reportLocation = "", from, to, query, ledgerMode = "summary" } = options;
  if (!(reportNames as readonly string[]).includes(report) && !["Cash-flow report", "Income statement", "Profit summary"].includes(report))
    throw new Error("Choose a supported report.");
  if (from && to && from > to) return { columns: ["Date range"], rows: [] };
  const through = to || today();
  const locationName = reportLocation ? s.locations?.find(location => location.id === reportLocation)?.name || "Unknown location" : "All locations";
  const locationMatches = (locationId?: string) => !reportLocation || (locationId || "main") === reportLocation;
  // The start date selects bills; all settlements through the end date count,
  // including those before the start date. Status filtering uses that same snapshot.
  const asOf: Store = {
    ...s,
    invoices: s.invoices.map(t => tradeAt(s, t, through)).filter(t => t.date <= through),
    purchases: s.purchases.map(t => tradeAt(s, t, through)).filter(t => t.date <= through),
    payments: s.payments.map(p => paymentAt(s, p, through)).filter((p) => paymentDate(p) <= through),
    returns: s.returns.filter((r) => r.date <= through),
    chequeEvents: (s.chequeEvents || []).filter(event => event.date <= through),
    crossCheques: (s.crossCheques || []).filter(crossCheque => crossCheque.date <= through),
    customers: s.customers.map(c => c.openingBalanceDate && c.openingBalanceDate > through ? { ...c, openingBalance: 0 } : c),
    suppliers: s.suppliers.map(c => c.openingBalanceDate && c.openingBalanceDate > through ? { ...c, openingBalance: 0 } : c),
  };
  const invoices = filterTrades(asOf, asOf.invoices, options);
  const purchases = filterTrades(asOf, asOf.purchases, options, true);
  const accounting = financialRows(s);
  const matches = (...values: unknown[]) => matchesQuery(query, ...values);
  const inRange = (date: string) => periodMatch(date, from, through);
  const pName = (id: string) =>
    s.products.find((p) => p.id === id)?.name || "Unknown item";
  const cName = (id: string, supplier = false, trade?: { walkInName?: string; walkInCompany?: string; walkInPhone?: string }) => {
    const contact = (supplier ? s.suppliers : s.customers).find((c) => c.id === id);
    if (contact) return [contact.name, contact.company, contact.phone].filter(Boolean).join(" · ");
    return [trade?.walkInName, trade?.walkInCompany, trade?.walkInPhone].filter(Boolean).join(" · ") || "Walk-in customer";
  };
  if (report === "Customer business report") {
    const groups = new Map<string, typeof invoices>();
    invoices.filter(t => isPosted(t) && t.contactId && (!reportContact || t.contactId === reportContact)).forEach(t => {
      groups.set(t.contactId, [...(groups.get(t.contactId) || []), t]);
    });
    const customerIds = [...groups.keys()].sort((a, b) => cName(a).localeCompare(cName(b), undefined, { sensitivity: "base" }));
    return {
      columns: ["Customer", "Bills", "Billed total", "Return credit", "Total business", "Paid", "Outstanding on these bills", "Credit refunded / transferred"],
      customerIds,
      rows: customerIds.map(id => {
        const bills = groups.get(id)!;
        const billed = round(bills.reduce((n, t) => n + total(t), 0));
        const credits = round(bills.reduce((n, t) => n + returned(asOf, t.id), 0));
        const billIds = new Set(bills.map(t => t.id));
        const released = round(asOf.payments.filter(isSettledPayment).reduce((sum,payment) => sum +
          (payment.refundSources || []).filter(source => source.tradeId && billIds.has(source.tradeId)).reduce((n,source) => n + source.amount,0) +
          (payment.tradeId && billIds.has(payment.tradeId) && payment.amount < 0 && payment.method === "Credit adjustment" ? Math.abs(payment.amount) : 0),0));
        return [cName(id), bills.length, billed, credits, round(billed - credits), round(bills.reduce((n, t) => n + paid(asOf, t), 0)), round(bills.reduce((n, t) => n + balance(asOf, t), 0)), released];
      }),
    };
  }
  if (
    [
      "Billing report",
      "Sales report",
      "Cash-sale report",
      "Credit-sale report",
      "Purchase report",
      "Receivables report",
      "Payables report",
    ].includes(report)
  ) {
    const supplier =
      report === "Purchase report" || report === "Payables report";
    let list = (supplier ? purchases : invoices).filter(isPosted).filter(t => !reportContact || t.contactId === reportContact);
    if (report === "Cash-sale report") {
      const advanceBills = new Set(asOf.payments.filter(p => p.advanceApplication && isSettledPayment(p)).map(p => p.tradeId));
      list = list.filter(t => t.method === "Cash" && balance(asOf, t) === 0 && !advanceBills.has(t.id));
    }
    if (report === "Credit-sale report") list = list.filter(t => balance(asOf, t) > 0);
    if (report === "Receivables report" || report === "Payables report")
      list = list.filter((t) => balance(asOf, t) !== 0);
    const tradeRows = list.flatMap((t) => {
      const row = [
        t.number,
        t.date,
        cName(t.contactId, supplier, t),
        subtotal(t),
        round(t.discount + lineDiscount(t)),
        t.tax,
        total(t),
        returned(asOf, t.id),
        paid(asOf, t),
        balance(asOf, t),
        t.reference?.trim() || "—",
      ];
      const productNames = t.lines.map(line => pName(line.productId));
      if (!inRange(String(row[1])) || !matches(row[0], row[1], row[2], t.reference, ...productNames)) return [];
      return [{ date: t.date, createdAt: t.createdAt, number: t.number, contactId: t.contactId, row }];
    });
    const kind = supplier ? "Supplier" : "Customer";
    const remainingAdvances = new Map<string, Map<string, number>>();
    const appliedAccountPayments = new Map<string, number>();
    const refundedAccountPayments = new Map<string, number>();
    for (const payment of asOf.payments) {
      if (payment.kind !== kind || !isSettledPayment(payment)) continue;
      if (payment.creditApplication) {
        for (const source of payment.creditSources || []) {
          if (source.accountPaymentId)
            appliedAccountPayments.set(source.accountPaymentId, (appliedAccountPayments.get(source.accountPaymentId) || 0) + source.amount);
        }
      }
      if (payment.amount < 0) {
        for (const source of payment.refundSources || []) {
          if (source.accountPaymentId)
            refundedAccountPayments.set(source.accountPaymentId, (refundedAccountPayments.get(source.accountPaymentId) || 0) + source.amount);
        }
      }
    }
    const advanceRows = report === "Receivables report" || report === "Payables report"
      ? asOf.payments
          .filter(p => p.kind === (supplier ? "Supplier" : "Customer") && (p.advance || p.accountLevel && p.amount > 0) && !p.tradeId && isSettledPayment(p) && inRange(p.date))
          .filter(p => !reportContact || p.contactId === reportContact)
          .filter(p => matches(p.date, cName(p.contactId, supplier), p.accountLevel ? "Supplier account payment" : "Unapplied advance", p.method, p.head, p.notes))
          .flatMap(p => {
            if (p.accountLevel) {
              const remaining = round(p.amount - (appliedAccountPayments.get(p.id) || 0) - (refundedAccountPayments.get(p.id) || 0));
              return remaining ? [{ date: p.date, createdAt: p.createdAt, number: p.voucherNumber || "", contactId: p.contactId, row: ["ACCOUNT PAYMENT", p.date, cName(p.contactId, supplier), 0, 0, 0, 0, 0, remaining, -remaining, "—"] }] : [];
            }
            if (!remainingAdvances.has(p.contactId))
              remainingAdvances.set(p.contactId, new Map(remainingAdvancePayments(asOf, kind, p.contactId).map(source => [source.payment.id, source.amount])));
            const remaining = remainingAdvances.get(p.contactId)?.get(p.id) || 0;
            if (!remaining) return [];
            return [{ date: p.date, createdAt: p.createdAt, number: p.voucherNumber || "", contactId: p.contactId, row: ["ADVANCE", p.date, cName(p.contactId, supplier), 0, 0, 0, 0, 0, remaining, -remaining, "—"] }];
          })
      : [];
    const forwardedChequeRows = supplier && report === "Payables report"
      ? (asOf.crossCheques || []).filter(c => c.destinationKind === "Supplier" && (!reportContact || c.destinationId === reportContact))
          .flatMap(c => {
            const source = asOf.payments.find(p => p.id === c.sourcePaymentId);
            if (!source) return [];
            const allocated = (c.allocations || []).reduce((sum, allocation) => sum + allocation.amount, 0);
            const unallocatedShare = Math.max(0, c.amount - allocated) / Math.max(c.amount, 1);
            if (!unallocatedShare) return [];
            return chequeSettlements(asOf, source)
              .filter(entry => (entry.status === "cleared" || entry.status === "bounced") && inRange(entry.date))
              .filter(entry => matches(entry.date, c.destinationName, "Forwarded customer cheque", source.chequeNumber, source.chequeBank))
              .map(entry => {
                const amount = round(entry.amount * unallocatedShare);
                return { date: entry.date, createdAt: source.createdAt, number: source.chequeNumber || "", contactId: c.destinationId, row: ["FORWARDED CHEQUE", entry.date, c.destinationName, 0, 0, 0, 0, 0, amount, -amount, "—"] };
              });
          })
      : [];
    const openingRows = report === "Receivables report" || report === "Payables report"
      ? (supplier ? s.suppliers : s.customers).filter(contact => contact.openingBalance && (!reportContact || reportContact === contact.id) && inRange(contact.openingBalanceDate || ""))
          .filter(contact => matches(contact.name, contact.company, contact.phone, "Opening balance"))
          .map(contact => {
            const opening = contact.openingBalance || 0;
            return { date: contact.openingBalanceDate || "", createdAt: 0, number: "OPENING", contactId: contact.id, row: ["OPENING", contact.openingBalanceDate || "", cName(contact.id, supplier), opening, 0, 0, opening, 0, 0, opening, "—"] };
          })
      : [];
    const combinedRows = [...tradeRows, ...advanceRows, ...forwardedChequeRows, ...openingRows]
      .reverse()
      .sort(compareDatedNewestFirst);
    return {
      customerIds: supplier ? undefined : combinedRows.map(entry => entry.contactId),
      supplierIds: supplier ? combinedRows.map(entry => entry.contactId) : undefined,
      columns: [
        "Reference",
        "Date",
        supplier ? "Supplier" : "Customer",
        "Subtotal",
        "Discount",
        "Tax %",
        "Original total",
        "Return credit",
        "Paid",
        ...(report === "Cash-sale report" ? [] : ["Balance"]),
        "Ref / book no.",
      ],
      rows: combinedRows.map(entry => report === "Cash-sale report" ? [...entry.row.slice(0, 9), entry.row[10]] : entry.row),
    };
  }
  if (report === "Payment report") {
    const entries = [
      ...s.invoices.filter(t => isPosted(t) && t.paymentVoucherNumber && t.paid > 0 && inRange(t.date) && matches(t.date, "Customer", t.method, t.number, cName(t.contactId, false, t), `Collected at ${t.number}`)).map(t => ({date:t.date,createdAt:t.createdAt,number:t.number,row:[t.date, "Customer", t.paid, t.method, "—", `Collected at ${t.number}`]})),
      ...s.purchases.filter(t => isPosted(t) && t.paymentVoucherNumber && t.paid > 0 && inRange(t.date) && matches(t.date, "Supplier", t.method, t.number, cName(t.contactId, true, t), `Paid at ${t.number}`)).map(t => ({date:t.date,createdAt:t.createdAt,number:t.number,row:[t.date, "Supplier", t.paid, t.method, "—", `Paid at ${t.number}`]})),
      ...s.payments
      .filter(p => inRange(p.date) && matches(p.date, p.kind, p.method, p.head, p.notes, p.chequeNumber, p.chequeBank))
      .map(p => ({date:p.date,createdAt:p.createdAt,number:p.voucherNumber,row:[p.date, p.kind, p.amount, p.method, p.chequeStatus || "—", p.notes]})),
    ];
    const rows=entries.reverse().sort(compareDatedNewestFirst).map(entry=>entry.row);
    return { columns: ["Date", "Kind", "Amount", "Method", "Cheque status", "Notes"], rows };
  }
  if (report === "Partner capital report") {
    if (options.owner !== true) {
      return { columns: ["Access"], rows: [["Partner capital report is available to the workspace owner only."]] };
    }
    const partners = Array.from(new Set((s.partners || []).map(entry => entry.partner))).sort((a, b) => a.localeCompare(b));
    const rows = partners.map(partner => {
      const entries = (s.partners || []).filter(entry => entry.partner === partner && (!to || entry.date <= to));
      const opening = round(entries.filter(entry => !!from && entry.date < from).reduce((sum, entry) => sum + (entry.kind === "Contribution" ? entry.amount : -entry.amount), 0));
      const contributions = round(entries.filter(entry => inRange(entry.date) && entry.kind === "Contribution").reduce((sum, entry) => sum + entry.amount, 0));
      const drawings = round(entries.filter(entry => inRange(entry.date) && entry.kind === "Withdrawal").reduce((sum, entry) => sum + entry.amount, 0));
      const closing = round(opening + contributions - drawings);
      return [partner, opening, contributions, drawings, closing];
    }).filter(row => matches(row[0]) && (Number(row[1]) || Number(row[2]) || Number(row[3]) || Number(row[4])));
    const totals: (string | number)[] = ["TOTAL", ...[1, 2, 3, 4].map(index => round(rows.reduce((sum, row) => sum + Number(row[index]), 0)))];
    return { columns: ["Partner", "Opening capital", "Contributions", "Drawings / withdrawals", "Closing capital"], rows: rows.length ? [...rows, totals] : [] };
  }
  if (report === "Account aging report") {
    const through = to || today();
    const age = (date: string) => Math.max(0, Math.floor((Date.parse(`${through}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86400000));
    const contacts = [...asOf.customers.map(c => ({ ...c, kind: "Customer" as const })), ...asOf.suppliers.map(c => ({ ...c, kind: "Supplier" as const }))];
    const contactRows = contacts.filter(c => !reportContact || c.id === reportContact).map(c => {
      const trades = c.kind === "Customer" ? asOf.invoices : asOf.purchases;
      const debts = trades.filter(t => isPosted(t) && t.contactId === c.id && balance(asOf, t) > 0)
        .map(t => ({ date: t.date, amount: balance(asOf, t) }));
      if ((c.openingBalance || 0) > 0) debts.push({ date: c.openingBalanceDate || through, amount: c.openingBalance! });
      debts.sort((a,b) => a.date.localeCompare(b.date));
      const net = contactBalance(asOf, c.kind, c.id);
      const buckets = [0, 0, 0, 0];
      // Show net debt after settled credits, applying credits to oldest debt first.
      // This presentation does not post a credit allocation to any bill.
      let credit = Math.max(0, round(debts.reduce((sum,d) => sum + d.amount, 0) - net));
      for (const debt of debts) {
        const applied = Math.min(debt.amount, credit);
        credit = round(credit - applied);
        const days = age(debt.date);
        buckets[days < 30 ? 0 : days < 60 ? 1 : days < 90 ? 2 : 3] += debt.amount - applied;
      }
      buckets[0] += round(net - buckets.reduce((sum,amount) => sum + amount, 0));
      return { id: c.id, kind: c.kind, row: [c.kind, c.name, c.company || "", ...buckets.map(round), net] };
    }).filter(({ row }) => row[7] !== 0 && matches(row[0], row[1], row[2]));
    return {
      columns: ["Type", "Contact", "Company", "Current", "30–59 days", "60–89 days", "90+ days", "Total outstanding"],
      contactIds: contactRows.map(entry => entry.id),
      contactKinds: contactRows.map(entry => entry.kind),
      rows: contactRows.map(entry => entry.row),
    };
  }
  if (report === "Yearly summary") {
    const originals = (trades: Store["invoices"]) => trades.map(t => s.corrections?.find(c => c.tradeId === t.id)?.before || t);
    const dates = [...accounting.map(r => r.date), ...s.invoices.map(t => t.date), ...s.purchases.map(t => t.date), ...s.expenses.map(e => e.date)];
    const years = new Set(dates.filter(inRange).map(date => date.slice(0, 4)));
    const rows = [...years].sort((a,b) => b.localeCompare(a)).map(year => {
      const start = from && from > `${year}-01-01` ? from : `${year}-01-01`;
      const end = through < `${year}-12-31` ? through : `${year}-12-31`;
      const selected = (date: string) => periodMatch(date, start, end);
      const billed = (trades: Store["invoices"], kind: "Sale" | "Purchase") => round(
        originals(trades).filter(t => isPosted(t) && selected(t.date)).reduce((sum,t) => sum + total(t), 0) +
        (s.corrections || []).filter(c => c.kind === kind && selected(c.date)).reduce((sum,c) => sum + (isPosted(c.after) ? total(c.after) : 0) - total(c.before), 0));
      const sales = billed(s.invoices, "Sale");
      const salesReturns = round(s.returns.filter(r => r.kind === "Sales return" && selected(r.date)).reduce((sum,r) => sum + r.amount, 0));
      const expenses = round(s.expenses.filter(e => selected(e.date)).reduce((sum,e) => sum + e.amount, 0));
      const movement = cashFlow(s, start, end);
      return [year, sales, salesReturns, round(sales-salesReturns), billed(s.purchases, "Purchase"), expenses, movement.receipts, movement.payments, movement.net];
    }).filter(row => matches(row[0]));
    return { columns: ["Year", "Gross sales", "Sales returns", "Net sales", "Purchases", "Expenses", "Cash/bank receipts", "Cash/bank payments", "Net cash movement (receipts − payments)"], rows };
  }
  if (report === "Trial balance") {
    const trialRows = chartAccounts(s).map(a => { const balance = journalAccountBalance(s, a, to || today()); return [a.code, a.name, a.type, balance > 0 ? balance : 0, balance < 0 ? -balance : 0] as (string | number)[]; }).filter(r => Number(r[3]) || Number(r[4]));
    const rows = trialRows;
    return { columns: ["Code", "Account", "Type", "Debit", "Credit"], rows };
  }
  if (report === "Profit & Loss Report" || report === "Income statement" || report === "Profit summary") {
    const p = profit(s, from, through);
    return { columns: ["Measure", "Amount (PKR)"], rows: [["Sales revenue", p.revenue], ["Other income", p.otherIncome], ["Cost of goods sold", p.cogs], ["Operating expenses", p.expenses], ["Other expenses", p.otherExpenses], ["Damaged stock", p.damage], ["Net income", p.net]] };
  }
  if (report === "Cash Flow / Fund Movement Report") {
    const through = to || today();
    const cash = cashStatement(s, from, through);
    const bankAccounts = (s.financialAccounts || []).map(account => ({ account, statement: bankStatement(s, account, from, through) }));
    const movements = accounting.filter(row => inRange(row.date));
    const unassignedMovements = movements.filter(row => !row.financialAccountId && row.bank !== 0);
    const unassignedClosing = bankBalanceSummary(s, through).unassigned;
    const unassignedReceipts = round(unassignedMovements.reduce((sum, row) => sum + Math.max(0, row.bank), 0));
    const unassignedPayments = round(unassignedMovements.reduce((sum, row) => sum + Math.max(0, -row.bank), 0));
    const unassignedOpening = round(unassignedClosing - unassignedReceipts + unassignedPayments);
    const rowValues = (label: string, cashValue: number, bankValues: number[], unassignedValue: number) => [label, round(cashValue), ...bankValues.map(round), round(unassignedValue)];
    const expenses = movements.filter(row => row.type === "Expense");
    const withdrawals = movements.filter(row => row.type === "Partner withdrawal");
    const cashExpenses = round(-expenses.reduce((sum, row) => sum + Math.min(0, row.cash), 0));
    const cashWithdrawals = round(-withdrawals.reduce((sum, row) => sum + Math.min(0, row.cash), 0));
    const accountExpense = (id: string) => round(-expenses.filter(row => row.financialAccountId === id).reduce((sum, row) => sum + Math.min(0, row.bank), 0));
    const accountWithdrawal = (id: string) => round(-withdrawals.filter(row => row.financialAccountId === id).reduce((sum, row) => sum + Math.min(0, row.bank), 0));
    const unassignedExpenses = round(-expenses.filter(row => !row.financialAccountId).reduce((sum, row) => sum + Math.min(0, row.bank), 0));
    const unassignedWithdrawals = round(-withdrawals.filter(row => !row.financialAccountId).reduce((sum, row) => sum + Math.min(0, row.bank), 0));
    const rows = [
      rowValues("Opening balances", cash.opening + cash.openingAdjustment, bankAccounts.map(({ statement }) => statement.opening + statement.openingAdjustment), unassignedOpening),
      rowValues("Money received", cash.receipts, bankAccounts.map(({ statement }) => statement.receipts), unassignedReceipts),
      rowValues("Business expenses paid", cashExpenses, bankAccounts.map(({ account }) => accountExpense(account.id)), unassignedExpenses),
      rowValues("Investor withdrawals", cashWithdrawals, bankAccounts.map(({ account }) => accountWithdrawal(account.id)), unassignedWithdrawals),
      rowValues("Other payments and fund movements", round(cash.payments - cashExpenses - cashWithdrawals), bankAccounts.map(({ account, statement }) => round(statement.payments - accountExpense(account.id) - accountWithdrawal(account.id))), round(unassignedPayments - unassignedExpenses - unassignedWithdrawals)),
      rowValues("Closing balances", cash.closing, bankAccounts.map(({ statement }) => statement.closing), unassignedClosing),
    ].filter(row => matches(row[0]));
    return {
      columns: ["Movement", "Cash in drawer", ...bankAccounts.map(({ account }) => `${account.name} (${account.type})`), "Unassigned bank / wallet"],
      rows,
    };
  }
  if (report === "Balance sheet") {
    const through = to || today();
    const rows = chartAccounts(s).filter(a => ["Asset", "Liability", "Equity"].includes(a.type)).map(a => {
      const ledgerBalance = journalAccountBalance(s, a, through);
      const balance = a.name === "Cash" && a.type === "Asset"
        ? cashStatement(s, "", through).closing
        : ledgerBalance;
      // Equity balances follow credit-minus-debit presentation. In particular,
      // partner drawings are debit-balance contra-equity and must reduce equity.
      const naturalBalance = a.type === "Asset" ? balance : -balance;
      return [a.code, a.name, a.type, naturalBalance];
    }).filter(r => Number(r[3]));
    const currentEarnings = profit(s, "", through).net;
    if (currentEarnings) rows.push(["RETAINED", "Current period earnings", "Equity", currentEarnings]);
    return { columns: ["Code", "Account", "Type", "Balance"], rows };
  }
  if (report === "Unposted bills") {
    const unposted = [...asOf.invoices.map(t => ({ trade: t, supplier: false })), ...asOf.purchases.map(t => ({ trade: t, supplier: true }))]
      .filter(({ trade: t, supplier }) => t.status === "draft" && inRange(t.date) && matches(t.number, cName(t.contactId, supplier, t), t.walkInName, t.walkInCompany, t.walkInPhone))
      .reverse().sort((a, b) => compareDatedNewestFirst(a.trade, b.trade));
    return {
      columns: ["Reference", "Date", "Type", "Contact", "Total"],
      contactIds: unposted.map(({ trade }) => trade.contactId),
      contactKinds: unposted.map(({ supplier }) => supplier ? "Supplier" : "Customer"),
      rows: unposted.map(({ trade, supplier }) => [trade.number, trade.date, supplier ? "Purchase" : "Sale", cName(trade.contactId, supplier, trade), total(trade)]),
    };
  }
  if (report === "Cash-in-hand report" || report === "Cash-flow report") {
    const statement = report === "Cash-in-hand report" ? cashStatement(s, from, to || today()) : cashFlow(s, from, to || today());
    return { columns: ["Measure", "Amount (PKR)"], rows: [["Opening balance", statement.opening], ["Opening adjustments", statement.openingAdjustment], ["Receipts", statement.receipts], ["Payments", statement.payments], ["Net movement", round(statement.receipts - statement.payments)], ["Closing balance", statement.closing]] };
  }
  if (report === "Bank-balance report") {
    const rows = (s.financialAccounts || []).filter(a => matches(a.name, a.type)).map(a => {
      const b = bankStatement(s, a, from, through);
      const ledger = chartAccounts(s).find(account => account.id === a.ledgerAccountId);
      const openingDate = a.openingBalance !== undefined ? a.openingDate : ledger?.openingDate;
      const salesReceipts = round(accounting.filter(row => row.financialAccountId === a.id && row.bank > 0)
        .filter(row => (!openingDate || row.date >= openingDate) && periodMatch(row.date, from, through))
        .filter(row => row.type === "Sale" || row.type === "Customer payment")
        .reduce((sum,row) => sum + row.bank, 0));
      return [a.name,a.type,b.opening,b.openingAdjustment,b.receipts,salesReceipts,b.payments,b.closing];
    });
    const unassigned = accounting.filter(row => !row.financialAccountId && row.bank !== 0 && periodMatch(row.date,from,through));
    const closing = bankBalanceSummary(s,through).unassigned;
    const receipts = round(unassigned.reduce((sum,row) => sum + Math.max(0,row.bank),0));
    const payments = round(-unassigned.reduce((sum,row) => sum + Math.min(0,row.bank),0));
    if ((closing || unassigned.length) && matches("Unassigned bank entries","Unassigned"))
      rows.push(["Unassigned bank entries","Unassigned",round(closing-receipts+payments),0,receipts,
        round(unassigned.filter(row => row.type === "Sale" || row.type === "Customer payment").reduce((sum,row) => sum + Math.max(0,row.bank),0)),payments,closing]);
    return { columns:["Account","Type","Opening","Opening adjustments","Receipts","Sales receipts","Payments","Closing"],rows };
  }
  if (report === "Inventory report")
    return (() => {
      const through = to || today();
      const stockThrough = (productId: string) => roundQty(s.movements.filter(movement => movement.productId === productId && movement.date <= through && (!reportLocation || (movement.locationId || "main") === reportLocation)).reduce((sum, movement) => sum + movement.qty, 0));
      const products = s.products.filter((p) => !p.deletedAt && (!reportProduct || p.id === reportProduct) && matches(p.name, p.sku, p.category));
      return {
      productIds: products.map(p => p.id),
      columns: [
        "SKU",
        "Product",
        "Category",
        "Colour",
        "GSM",
        "Packing",
        "Store",
        "Size",
        "Inventory location",
        "Stock",
        "Unit",
        "Cost price",
        "Selling price",
        "Inventory value",
        "Low-stock threshold",
        "Maximum-stock threshold",
      ],
      rows: products.map((p) => [
          p.sku,
          p.name,
          p.category,
          p.color || "",
          p.gsm ?? "",
          p.packing || "",
          p.store || "",
          p.size || "",
          locationName,
          stockThrough(p.id),
          p.unit || "piece",
          p.cost,
          p.price,
          inventoryValue(s, p.id, through, reportLocation),
          reportLocation ? p.locationThresholds?.[reportLocation]?.low ?? p.low : p.low,
          (reportLocation ? p.locationThresholds?.[reportLocation]?.maximum ?? p.maximum : p.maximum) ?? "",
        ]),
      };
    })();
  if (report === "Damage report") {
    const damageEntries = asOf.returns
      .filter(entry => entry.kind === "Damaged stock" && inRange(entry.date) && locationMatches(entry.locationId))
      .filter(entry => !reportProduct || entry.productId === reportProduct)
      .filter(entry => matches(entry.number, entry.date, pName(entry.productId), entry.reason, entry.locationId))
      .slice()
      .sort(compareDatedNewestFirst);
    return {
      productIds: damageEntries.map(entry => entry.productId),
      columns: ["Damage", "Date", "Product", "Location", "Quantity", "Unit", "Recorded unit cost", "Damage value", "Reason"],
      rows: damageEntries.map(entry => [
        entry.number || "—",
        entry.date,
        pName(entry.productId),
        s.locations?.find(location => location.id === (entry.locationId || "main"))?.name || "Main Store",
        entry.qty,
        s.products.find(product => product.id === entry.productId)?.unit || "piece",
        entry.cost,
        round(entry.qty * entry.cost),
        entry.reason,
      ]),
    };
  }
  if (report === "Product & inventory report") {
    const through = to || today();
    const stockThrough = (productId: string) => roundQty(s.movements.filter(movement => movement.productId === productId && movement.date <= through && (!reportLocation || (movement.locationId || "main") === reportLocation)).reduce((sum, movement) => sum + movement.qty, 0));
    const postedPurchases = asOf.purchases.filter(trade => isPosted(trade) && trade.date <= through)
      .sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0));
    const periodPurchases = postedPurchases.filter(trade => inRange(trade.date));
    const sales = s.invoices.map(trade => s.corrections?.find(c => c.tradeId === trade.id)?.before || trade)
      .filter(trade => isPosted(trade) && trade.date <= through && inRange(trade.date))
      .map(trade => ({ trade, sign: 1, movementCost: true }));
    for (const correction of s.corrections || []) {
      if (correction.kind !== "Sale" || correction.date > through || !inRange(correction.date)) continue;
      sales.push({ trade: correction.before, sign: -1, movementCost: false });
      if (isPosted(correction.after)) sales.push({ trade: correction.after, sign: 1, movementCost: false });
    }
    const salesReturns = s.returns.filter(r => r.kind === "Sales return" && r.date <= through && inRange(r.date) && locationMatches(r.locationId));
    const hasPeriodHistory = (id: string) => purchaseLinesForProduct(id) || sales.some(({trade}) => trade.lines.some(line => line.productId === id)) || salesReturns.some(r => r.productId === id);
    const purchaseLinesForProduct = (id: string) => periodPurchases.some(trade => trade.lines.some(line => line.productId === id));
    const products = s.products.filter(product => (!product.deletedAt || hasPeriodHistory(product.id)) && (!reportProduct || product.id === reportProduct) && matches(product.name, product.sku, product.category));
    const items = products.map(product => {
      const purchaseLines = periodPurchases.flatMap(trade => trade.lines.filter(line => line.productId === product.id && locationMatches(line.locationId)).map(line => ({ line, trade })));
      let quantity = 0, revenue = 0, cost = 0;
      for (const { trade, sign, movementCost } of sales) {
        const netLines = trade.lines.map(line => line.qty * line.price - (line.discount || 0));
        const netSubtotal = netLines.reduce((sum, amount) => sum + amount, 0);
        const matchingLines = trade.lines.map((line, index) => ({ line, index }))
          .filter(({ line }) => line.productId === product.id && locationMatches(line.locationId));
        matchingLines.forEach(({ line, index }) => {
          quantity += sign * line.qty;
          revenue += sign * (netLines[index] - (netSubtotal ? trade.discount * netLines[index] / netSubtotal : 0));
        });
        if (movementCost) {
          const movementRows = s.movements.filter(movement => movement.type === "Sale" && movement.reference === trade.number && movement.productId === product.id && movement.date <= through && inRange(movement.date) && locationMatches(movement.locationId));
          cost += sign * (movementRows.length
            ? movementRows.reduce((sum, movement) => sum + Math.abs(movement.qty) * stockMovementUnitCost(s, movement), 0)
            : matchingLines.reduce((sum, item) => sum + item.line.qty * item.line.cost, 0));
        } else cost += sign * matchingLines.reduce((sum, item) => sum + item.line.qty * item.line.cost, 0);
      }
      for (const entry of salesReturns) {
        if (entry.productId !== product.id) continue;
        quantity -= entry.qty;
        const tax = s.invoices.find(trade => trade.id === entry.tradeId)?.tax || 0;
        revenue -= entry.amount / (1 + tax / 100);
        cost -= entry.qty * entry.cost;
      }
      const qtySold = roundQty(quantity);
      const salesAmount = round(revenue);
      const cogs = round(cost);
      const grossProfit = round(salesAmount - cogs);
      const margin = salesAmount ? round(grossProfit / salesAmount * 100) : 0;
      const weightedCost = (trade: Store["purchases"][number] | undefined) => {
        const lines = trade?.lines.filter(line => line.productId === product.id && locationMatches(line.locationId)) || [];
        const quantity = lines.reduce((sum, line) => sum + line.qty, 0);
        return quantity ? round(lines.reduce((sum, line) => sum + line.qty * line.price, 0) / quantity) : undefined;
      };
      const prior = postedPurchases.filter(trade => !!from && trade.date < from && trade.lines.some(line => line.productId === product.id && locationMatches(line.locationId))).at(-1);
      const latestPurchase = purchaseLines.at(-1)?.trade;
      // Product cost is editable and cannot stand in for a historical purchase price.
      const previousCost = weightedCost(prior);
      const currentCost = weightedCost(latestPurchase) ?? previousCost;
      const costChange = previousCost !== undefined && currentCost !== undefined ? round(currentCost - previousCost) : undefined;
      const costChangeLabel = latestPurchase && costChange !== undefined ? costChange > 0 ? "More expensive" : costChange < 0 ? "Cheaper" : "No change" : latestPurchase ? "No prior purchase" : "No purchase in period";
      const row = [product.sku, product.name, stockThrough(product.id), product.unit || "piece", previousCost ?? "—", currentCost ?? "—", costChange ?? "—", costChangeLabel, roundQty(purchaseLines.reduce((sum, entry) => sum + entry.line.qty, 0)), qtySold, salesAmount, cogs, grossProfit, margin, inventoryValue(s, product.id, through, reportLocation), locationName];
      return { productId: product.id, row };
    }).filter(item => matches(...item.row));
    items.sort((a, b) => Number(b.row[9]) - Number(a.row[9]) || String(a.row[1]).localeCompare(String(b.row[1])));
    return { columns: ["SKU", "Product", "Current stock", "Unit", "Cost before period", "Latest period cost", "Cost change", "Price trend", "Purchased quantity", "Sold quantity", "Sales", "Cost of goods sold", "Gross profit", "Sales margin %", "Current inventory value", "Inventory location"], productIds: items.map(item => item.productId), rows: items.map(item => item.row) };
  }
  if (report === "Stock movement report")
    return (() => {
      const balances = new Map<string, number>();
      const movementRows = [...s.movements]
        .filter(m => !to || m.date <= to)
        .filter(m => !reportProduct || m.productId === reportProduct)
        .filter(m => locationMatches(m.locationId))
        .sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id))
        .flatMap(m => {
          const key = reportLocation ? `${m.productId}:${m.locationId || "main"}` : m.productId;
          const balance = roundQty((balances.get(key) || 0) + m.qty);
          balances.set(key, balance);
          const movementLocation = s.locations?.find(location => location.id === (m.locationId || "main"))?.name || "Main Store";
          return inRange(m.date) && matches(pName(m.productId), m.reference, m.reason)
            ? [{ movement: m, row: [m.date, pName(m.productId), movementLocation, m.type, m.qty, balance, m.reference, m.reason] }]
            : [];
        });
      const sorted = movementRows.sort((a, b) => compareDatedNewestFirst(a.movement, b.movement) || b.movement.id.localeCompare(a.movement.id));
      return {
      productIds: sorted.map(entry => entry.movement.productId),
      columns: [
        "Date",
        "Product",
        "Location",
        "Type",
        "Quantity change",
        "Running balance",
        "Reference",
        "Reason",
      ],
      rows: sorted.map(entry => entry.row),
    }; })();
  if (report === "Stock aging report") {
    const through = to || today();
    const items = s.products.filter(p => !p.deletedAt && (!reportProduct || p.id === reportProduct) && matches(p.name, p.sku, p.category)).map(p => {
      const movements = s.movements.filter(m => m.productId === p.id && m.date <= through)
        .sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0));
      type Lot = { date: string; qty: number };
      const lots = new Map<string, Lot[]>();
      const deficits = new Map<string, number>();
      const transfers = new Map((s.stockTransfers || []).map(transfer => [transfer.id, transfer]));
      const handledTransfers = new Set<string>();
      const consume = (locationId: string, quantity: number) => {
        const current = (lots.get(locationId) || []).sort((a,b) => a.date.localeCompare(b.date));
        let remaining = quantity;
        const consumed: Lot[] = [];
        while (remaining > 0 && current.length) {
          const used = Math.min(remaining, current[0].qty);
          consumed.push({ date: current[0].date, qty: used });
          current[0].qty = roundQty(current[0].qty - used);
          remaining = roundQty(remaining - used);
          if (current[0].qty <= 0) current.shift();
        }
        lots.set(locationId, current);
        return { current, moved: roundQty(quantity - remaining), consumed };
      };
      // Apply transfers as lot movements, preserving each item's original receipt date.
      for (const movement of movements) {
        const locationId = movement.locationId || "main";
        if (movement.type === "Stock transfer") {
          const transfer = transfers.get(movement.reference);
          if (!transfer || handledTransfers.has(transfer.id)) continue;
          handledTransfers.add(transfer.id);
          const { moved, consumed } = consume(transfer.fromLocationId, transfer.qty);
          const received = consumed;
          const missing = roundQty(transfer.qty - moved);
          if (missing > 0) {
            deficits.set(transfer.fromLocationId, (deficits.get(transfer.fromLocationId) || 0) + missing);
            received.unshift({ date: transfer.date, qty: missing });
          }
          let deficit = deficits.get(transfer.toLocationId) || 0;
          for (const lot of received) { const used = Math.min(deficit,lot.qty); deficit=roundQty(deficit-used); lot.qty=roundQty(lot.qty-used); }
          deficits.set(transfer.toLocationId,deficit);
          lots.set(transfer.toLocationId, [...(lots.get(transfer.toLocationId) || []), ...received]);
          continue;
        }
        if (movement.qty > 0) {
          const deficit=deficits.get(locationId) || 0;
          const offset=Math.min(deficit,movement.qty);
          deficits.set(locationId,roundQty(deficit-offset));
          if(movement.qty>offset) lots.set(locationId, [...(lots.get(locationId) || []), { date: movement.date, qty: roundQty(movement.qty-offset) }]);
        } else if (movement.qty < 0) {
          const consumed=consume(locationId, Math.abs(movement.qty));
          deficits.set(locationId,roundQty((deficits.get(locationId) || 0) + Math.abs(movement.qty)-consumed.moved));
        }
      }
      const remainingLots = [...lots.entries()].filter(([id]) => locationMatches(id)).flatMap(([, entries]) => entries).filter(lot => lot.qty > 0);
      const qty = roundQty(remainingLots.reduce((sum, lot) => sum + lot.qty, 0));
      const oldest = remainingLots.sort((a, b) => a.date.localeCompare(b.date))[0]?.date || "";
      const days = oldest ? Math.max(0, Math.floor((Date.parse(`${through}T12:00:00Z`) - Date.parse(`${oldest}T12:00:00Z`)) / 86400000)) : 0;
      return { productId: p.id, row: [p.sku, p.name, locationName, qty, oldest || "—", days, inventoryValue(s, p.id, through, reportLocation)] };
    }).filter(item => Number(item.row[3]) > 0);
    return { columns: ["SKU", "Product", "Location", "Stock at cutoff", "Oldest receipt", "Age (days)", "Stock value"], productIds: items.map(item => item.productId), rows: items.map(item => item.row) };
  }
  if (report === "Daily cash sheet") {
    const firstDate = from || to || today();
    const lastDate = to || from || today();
    const rows: unknown[][] = [];
    for (let cursor = new Date(`${firstDate}T12:00:00Z`), end = new Date(`${lastDate}T12:00:00Z`); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      const date = cursor.toISOString().slice(0, 10);
      const closedDays = (s.dailyCloses || []).filter(c => c.status === "closed" && c.date === date);
      const statement = cashStatement(s, date, date);
      const counted = closedDays.length ? round(closedDays.reduce((sum, close) => sum + close.counted, 0)) : "—";
      const variance = closedDays.length ? round(closedDays.reduce((sum, close) => sum + close.variance, 0)) : "—";
      rows.push([date, round(statement.opening + statement.openingAdjustment), statement.receipts, statement.payments, statement.closing, counted, variance]);
    }
    return { columns: ["Date", "Opening cash", "Receipts", "Payments", "Expected closing", "Counted cash", "Variance"], rows };
  }
  if (report === "Expense report")
    return {
      columns: [
        "Expense",
        "Date",
        "Category",
        "Account head",
        "Amount",
        "Method",
        "Notes",
      ],
      rows: s.expenses
        .filter((e) => inRange(e.date) && matches(e.number, e.id, e.category, e.head, e.method, e.notes, String(e.amount)))
        .slice()
        .reverse()
        .sort(compareDatedNewestFirst)
        .map((e) => [e.number || e.id, e.date, e.category, e.head, e.amount, e.method, e.notes]),
    };
  if (report === "Profit summary") {
    const p = profit(s, from, through);
    return {
      columns: ["Measure", "Amount (PKR)"],
      rows: [
        ["Net sales excluding tax", p.revenue],
        ["Other income", p.otherIncome],
        ["Cost of goods sold", p.cogs],
        ["Expenses", p.expenses],
        ["Other expenses", p.otherExpenses],
        ["Damaged stock cost", p.damage],
        ["Net profit", p.net],
      ],
    };
  }
  if (report === "Customer ledger" || report === "Supplier ledger") {
    const supplier = report === "Supplier ledger";
    const detailed = ledgerMode === "detailed";
    const trades = supplier ? s.purchases : s.invoices;
    const kind = supplier ? "Supplier" : "Customer";
    const partyLabel = (id: string, trade?: { walkInName?: string; walkInCompany?: string }) => {
      const contact = (supplier ? s.suppliers : s.customers).find((c) => c.id === id);
      if (contact) return contact.name;
      return trade?.walkInName || trade?.walkInCompany || "Walk-in customer";
    };
    const balanceSide = (signed: number) =>
      signed === 0 ? "" : supplier ? (signed > 0 ? "Cr" : "Dr") : (signed > 0 ? "Dr" : "Cr");
    const formatLineDetail = (line: Store["invoices"][number]["lines"][number]) => {
      const product = s.products.find(item => item.id === line.productId);
      const name = line.productSnapshot?.name || product?.name || "Unknown item";
      const color = (line.productSnapshot ?? product)?.color || "";
      const gsm = (line.productSnapshot ?? product)?.gsm;
      const unit = line.unit || product?.unit || "piece";
      const label = [name, color, gsm ? `${gsm} GSM` : ""].filter(Boolean).join(" · ");
      return `${label} — ${line.qty} ${unit} @ ${line.price.toFixed(2)}`;
    };
    const formatReturnDetail = (r: Store["returns"][number]) => {
      const product = s.products.find(item => item.id === r.productId);
      const name = product?.name || "Unknown item";
      const color = product?.color || "";
      const unit = product?.unit || "piece";
      const rate = r.qty ? round(r.amount / r.qty) : r.amount;
      const label = [name, color].filter(Boolean).join(" · ");
      return `${label} — ${r.qty} ${unit} @ ${rate.toFixed(2)}`;
    };
    const entries: {
      date: string;
      ref: string;
      name: string;
      type: string;
      charge: number;
      payment: number;
      id: string;
      order: number;
      subOrder?: number;
      details?: string[];
    }[] = [];
    const contacts = supplier ? s.suppliers : s.customers;
    contacts.filter(contact => contact.openingBalance).filter(contact => !reportContact || contact.id === reportContact).forEach(contact => entries.push({
      date: contact.openingBalanceDate || "",
      ref: "",
      name: contact.name,
      type: "Opening balance",
      charge: contact.openingBalance || 0,
      payment: 0,
      id: contact.id,
      order: Number.NEGATIVE_INFINITY,
    }));
    trades
      .map(t => (s.corrections || []).find(c => c.tradeId === t.id)?.before || t)
      .filter(isPosted)
      .filter(
        (t) => t.contactId && (!reportContact || t.contactId === reportContact),
      )
      .forEach((t) => {
        entries.push({
          date: t.date,
          ref: t.number,
          name: partyLabel(t.contactId, t),
          type: `${supplier ? "Purchase invoice" : "Sales invoice"}${t.reference?.trim() ? ` · Ref: ${t.reference.trim()}` : ""}`,
          charge: total(t),
          payment: 0,
          id: t.contactId,
          order: t.createdAt || 0,
          subOrder: 0,
          ...(detailed && t.lines.length ? { details: t.lines.map(formatLineDetail) } : {}),
        });
        if (t.paid > 0) {
          entries.push({
            date: t.date,
            ref: t.paymentVoucherNumber || t.number,
            name: partyLabel(t.contactId, t),
            type: supplier ? "Payment made" : "Payment received",
            charge: 0,
            payment: t.paid,
            id: t.contactId,
            order: t.createdAt || 0,
            subOrder: 1,
          });
        }
        s.returns
          .filter((r) => r.tradeId === t.id)
          .forEach((r) =>
            entries.push({
              date: r.date,
              ref: r.debitNoteNumber || r.number || t.number,
              name: partyLabel(t.contactId, t),
              type: r.kind,
              charge: -r.amount,
              payment: 0,
              id: t.contactId,
              order: r.createdAt || 0,
              ...(detailed ? { details: [formatReturnDetail(r)] } : {}),
            }),
          );
      });
    (s.corrections || []).filter(c => c.kind === (supplier ? "Purchase" : "Sale") && (!reportContact || c.after.contactId === reportContact)).forEach(c => {
      const chargeDelta = round((isPosted(c.after) ? total(c.after) : 0) - total(c.before));
      const paymentDelta = round((isPosted(c.after) ? c.after.paid : 0) - c.before.paid);
      if (chargeDelta !== 0) {
        entries.push({
          date: c.date,
          ref: c.after.number,
          name: partyLabel(c.after.contactId, c.after),
          type: c.after.status === "void" ? "Invoice reversal" : "Invoice adjustment",
          charge: chargeDelta,
          payment: 0,
          id: c.after.contactId,
          order: Date.parse(c.occurredAt),
          subOrder: 0,
        });
      }
      if (paymentDelta !== 0) {
        entries.push({
          date: c.date,
          ref: c.after.paymentVoucherNumber || c.after.number,
          name: partyLabel(c.after.contactId, c.after),
          type: "Payment adjustment",
          charge: 0,
          payment: paymentDelta,
          id: c.after.contactId,
          order: Date.parse(c.occurredAt),
          subOrder: 1,
        });
      }
    });
    s.payments.filter(p => p.kind === kind && (!reportContact || p.contactId === reportContact)).forEach(p => {
      if (p.creditApplication && p.allocations?.length) {
        (p.creditSources || []).forEach(source => {
          const trade = source.tradeId ? trades.find(item => item.id === source.tradeId) : undefined;
          const reference = trade?.number || (source.accountPaymentId ? "Account credit" : source.advanceId ? "Advance" : "Account credit");
          entries.push({ date: p.date, ref: reference, name: partyLabel(p.contactId, trade), type: "Credit source reallocated", charge: source.amount, payment: 0, id: p.contactId, order: p.createdAt || 0, subOrder: 0 });
        });
        p.allocations.forEach(allocation => {
          const trade = trades.find(item => item.id === allocation.tradeId);
          entries.push({ date: p.date, ref: trade?.number || "", name: partyLabel(p.contactId, trade), type: "Credit applied to invoice", charge: 0, payment: allocation.amount, id: p.contactId, order: p.createdAt || 0, subOrder: 1 });
        });
        return;
      }
      if (p.advanceApplication) {
        const trade = trades.find(item => item.id === p.tradeId);
        const source = s.payments.find(payment => payment.id === p.sourceAdvanceId);
        entries.push({ date: p.date, ref: source?.voucherNumber || "Advance", name: partyLabel(p.contactId, trade), type: "Advance released", charge: p.amount, payment: 0, id: p.contactId, order: p.createdAt || 0, subOrder: 0 });
        entries.push({ date: p.date, ref: trade?.number || "", name: partyLabel(p.contactId, trade), type: "Advance applied to invoice", charge: 0, payment: p.amount, id: p.contactId, order: p.createdAt || 0, subOrder: 1 });
        return;
      }
      if (isLinkedReturnCreditAdvance(p)) {
        const match = (p.notes || "").match(/^Return credit (held|restored|retained) as advance(?: from (.+))?$/);
        const reference = match?.[2] || "";
        const sourceTrade = reference ? trades.find(trade => trade.number === reference) : undefined;
        const type = match?.[1] === "restored" ? "Return credit restored as advance" : "Return credit held as advance";
        entries.push({ date: p.date, ref: sourceTrade?.number || p.voucherNumber || "", name: partyLabel(p.contactId), type, charge: 0, payment: p.amount, id: p.contactId, order: p.createdAt || 0, subOrder: 1 });
        return;
      }
      if (p.advance && !p.tradeId) {
        const remaining = remainingAdvancePayments(asOf, kind, p.contactId).find(source => source.payment.id === p.id)?.amount || 0;
        const offsetsTradeCredit = remaining > 0 && contactBaseBalance(asOf, kind, p.contactId) < 0;
        entries.push({ date: p.date, ref: p.voucherNumber || "", name: partyLabel(p.contactId), type: supplier ? "Advance paid" : "Advance received", charge: offsetsTradeCredit ? p.amount : 0, payment: offsetsTradeCredit ? 0 : p.amount, id: p.contactId, order: p.createdAt || 0, subOrder: 0 });
        return;
      }
      const settlements = p.method === "Cheque" ? chequeSettlements(s, p) : [{ date: p.date, amount: p.amount, status: "paid" }];
      const trade = trades.find(t => t.id === p.tradeId);
      const entryType = (status: string) => status === "bounced"
        ? "Cheque bounced"
        : p.amount < 0 && p.method !== "Credit adjustment"
          ? supplier ? "Supplier credit paid back" : "Customer credit refunded"
          : p.amount < 0 && p.method === "Credit adjustment"
            ? /^Return credit restored from /.test(p.notes || "")
              ? "Return credit restored to advance"
              : "Return credit transferred to advance"
            : supplier ? "Payment made" : "Payment received";
      settlements.forEach(e => entries.push({ date: e.date, ref: p.voucherNumber || trade?.number || "", name: partyLabel(p.contactId, trade), type: entryType(e.status), charge: 0, payment: e.amount, id: p.contactId, order: p.createdAt || 0, subOrder: 0 }));
    });
    if (supplier) (s.crossCheques || [])
      .filter(c => c.destinationKind === "Supplier" && (!reportContact || c.destinationId === reportContact))
      .forEach(c => {
        const source = s.payments.find(p => p.id === c.sourcePaymentId);
        if (!source) return;
        chequeSettlements(s, source)
          .filter(e => e.status === "cleared" || e.status === "bounced")
          .forEach(e => entries.push({
            date: e.date,
            ref: source.chequeNumber || trades.find(t => t.id === source.tradeId)?.number || "",
            name: c.destinationName,
            type: e.status === "bounced" ? "Forwarded cheque bounced" : "Forwarded customer cheque",
            charge: 0,
            payment: e.amount,
            id: c.destinationId,
            order: source.createdAt || 0,
          }));
      });
    const balances = new Map<string, number>();
    const chronologicalRows: unknown[][] = [];
    const chronologicalDetails: (string[] | undefined)[] = [];
    const sortedEntries = entries
      .map((entry, seq) => ({ ...entry, seq }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || (a.subOrder || 0) - (b.subOrder || 0) || a.ref.localeCompare(b.ref, undefined, { numeric: true }) || a.seq - b.seq);
    let broughtForward = 0;
    let totalDebit = 0;
    let totalCredit = 0;
    for (const e of sortedEntries) {
      const delta = round(e.charge - e.payment);
      const debit = supplier ? (delta < 0 ? round(-delta) : 0) : (delta > 0 ? delta : 0);
      const credit = supplier ? (delta > 0 ? delta : 0) : (delta < 0 ? round(-delta) : 0);
      const nextBalance = round((balances.get(e.id) || 0) + delta);
      balances.set(e.id, nextBalance);
      if (reportContact && from && (!e.date || e.date < from)) {
        broughtForward = nextBalance;
      }
      if (inRange(e.date) && matches(e.name, e.ref, e.type, ...(e.details || []))) {
        totalDebit = round(totalDebit + debit);
        totalCredit = round(totalCredit + credit);
        const row = reportContact
          ? [e.date, e.ref, e.type, debit || "", credit || "", Math.abs(nextBalance), balanceSide(nextBalance)]
          : [e.date, e.name, e.ref, e.type, debit || "", credit || "", Math.abs(nextBalance), balanceSide(nextBalance)];
        chronologicalRows.push(row);
        chronologicalDetails.push(e.details);
      }
    }
    const rows: unknown[][] = [];
    const rowDetails: (string[] | undefined)[] = [];
    if (reportContact && from && broughtForward !== 0) {
      rows.push([from, "", "Balance b/f", "", "", Math.abs(broughtForward), balanceSide(broughtForward)]);
      rowDetails.push(undefined);
    }
    rows.push(...chronologicalRows);
    rowDetails.push(...chronologicalDetails);
    let contactSummary: ReportData["contactSummary"];
    let ledgerSummary: ReportData["ledgerSummary"];
    if (reportContact) {
      const reallocations = new Set(["Advance released", "Advance applied to invoice", "Credit source reallocated", "Credit applied to invoice"]);
      const periodEntries = sortedEntries.filter(e => inRange(e.date) && !reallocations.has(e.type));
      const business = round(periodEntries.reduce((n, e) => n + e.charge, 0));
      const payments = round(periodEntries.reduce((n, e) => n + e.payment, 0));
      const outstanding = round(sortedEntries.filter(e => e.id === reportContact && (!to || !e.date || e.date <= to)).reduce((n, e) => n + e.charge - e.payment, 0));
      contactSummary = { business, payments, outstanding };
      ledgerSummary = {
        opening: broughtForward,
        totalDebit,
        totalCredit,
        closing: outstanding,
        side: balanceSide(outstanding),
      };
      if (rows.length || outstanding !== 0) {
        rows.push(["", "", "Totals", totalDebit, totalCredit, Math.abs(outstanding), balanceSide(outstanding)]);
        rowDetails.push(undefined);
      }
    }
    return {
      contactSummary,
      ledgerSummary,
      ...(detailed ? { rowDetails } : {}),
      columns: reportContact
        ? ["Date", "Reference", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"]
        : ["Date", supplier ? "Supplier" : "Customer", "Reference", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"],
      rows,
    };
  }
  if (report === "Accounts Head report")
    return {
      columns: [
        "Account head",
        "Transaction count",
        "Net transaction amount",
        "Voucher debits",
        "Voucher credits",
        "Cash movement",
        "Bank movement",
      ],
      rows: Array.from(new Set([...s.heads, ...accounting.map(row => row.head)]))
        .filter((h) => matches(h))
        .map((h) => {
          const rows = accounting.filter(
            (r) => r.head === h && inRange(r.date),
          );
          return [
            h,
            rows.length,
            round(rows.reduce((n, r) => n + r.amount, 0)),
            round(rows.reduce((n, r) => n + (r.debit || 0), 0)),
            round(rows.reduce((n, r) => n + (r.credit || 0), 0)),
            round(rows.reduce((n, r) => n + r.cash, 0)),
            round(rows.reduce((n, r) => n + r.bank, 0)),
          ];
        }),
    };
  return {
    columns: [
      "Date",
      "Reference",
      "Type",
      "Account head",
      "Method",
      "Amount",
      "Voucher debit",
      "Voucher credit",
      "Cash movement",
      "Bank movement",
    ],
    rows: accounting
      .filter((r) => inRange(r.date) && matches(r.reference, r.type, r.head))
      .map((r) => [
        r.date,
        r.reference,
        r.type,
        r.head,
        r.method,
        r.amount,
        r.debit ?? "",
        r.credit ?? "",
        r.cash,
        r.bank,
      ]),
  };
}
