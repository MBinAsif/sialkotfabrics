import { paymentAt, tradeAt } from "./operations";
import { bankVoucherLines, validateBanks, sharedBankLedger, bankStatement, bankBalanceSummary } from "./bank-vouchers";
import { chartAccounts, type Account } from "./accounts";
import { contactBalance, financialRows, paymentDate, round, type Store } from "./model";

export type JournalLine = { id: string; accountId: string; debit: number; credit: number; description: string; financialAccountId?: string };
export type JournalVoucher = {
  reversalOf?: string;
  sourcePurchaseId?: string;
  id: string;
  number: string;
  date: string;
  reference: string;
  notes: string;
  status: "draft" | "posted";
  createdAt: number;
  postedAt?: string;
  lines: JournalLine[];
};
const check = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };
const cents = (amount: number) => Math.round(amount * 100);
const validAmount = (amount: number) => Number.isFinite(amount) && amount >= 0 && Number.isSafeInteger(cents(amount)) && round(amount) === amount;
export function journalTotals(lines: JournalLine[]) {
  const debit = lines.reduce((n, line) => n + cents(line.debit), 0);
  const credit = lines.reduce((n, line) => n + cents(line.credit), 0);
  return { debit: debit / 100, credit: credit / 100, difference: (debit - credit) / 100 };
}
export function nextJournalNumber(s: Store) {
  const maximum = (s.journals || []).reduce((max, journal) => {
    const match = /^JV-(\d+)$/.exec(journal.number);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `JV-${String(maximum + 1).padStart(4, "0")}`;
}

export function validateJournals(s: Store, before?: Store) {
  const accounts = chartAccounts(s);
  const ids = new Set<string>(), numbers = new Set<string>();
  for (const voucher of s.journals || []) {
    check(typeof voucher.id === "string" && !!voucher.id && !ids.has(voucher.id), `Journal ${voucher.number || "(unnumbered)"} is missing a unique record ID. Reload the page and try again.`); ids.add(voucher.id);
    check(typeof voucher.number === "string" && /^JV-\d+$/.test(voucher.number) && !numbers.has(voucher.number), `Journal ${voucher.number || "(unnumbered)"} must have unique voucher numbers. Reload the journal list and try again.`); numbers.add(voucher.number);
    check(typeof voucher.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(voucher.date) && Number.isFinite(Date.parse(voucher.date)) && new Date(voucher.date).toISOString().slice(0, 10) === voucher.date, "Enter a valid journal date.");
    check(["draft", "posted"].includes(voucher.status), "Choose Draft or Posted as the journal status.");
    check(Number.isFinite(voucher.createdAt) && voucher.createdAt > 0, "Journal creation time is missing. Refresh the page and enter the journal again.");
    check(typeof voucher.reference === "string" && voucher.reference.length <= 200 && typeof voucher.notes === "string" && voucher.notes.length <= 2000, "Keep the journal reference within 200 characters and notes within 2,000 characters.");
    check(Array.isArray(voucher.lines) && voucher.lines.length >= 2 && voucher.lines.length <= 100, "A journal needs between 2 and 100 lines.");
    const lineIds = new Set<string>();
    for (const line of voucher.lines) {
    check(typeof line.id === "string" && !!line.id && !lineIds.has(line.id), `Journal ${voucher.number} has a line without a unique record ID. Reload the journal and try again.`); lineIds.add(line.id);
      const account = accounts.find(a => a.id === line.accountId);
      check(!!account, "Select an existing account for every journal line.");
      if (line.financialAccountId !== undefined) {
        const bank = s.financialAccounts?.find(a => a.id === line.financialAccountId);
        check(typeof line.financialAccountId === "string" && !!bank && bank.ledgerAccountId === line.accountId, "The journal line has an invalid bank reference. Its bank or wallet does not match the ledger. Choose the account linked to this ledger, or clear the payment account field.");
      }
      check(validAmount(line.debit) && validAmount(line.credit) && !(line.debit > 0 && line.credit > 0), "Enter a non-negative amount with up to two decimals in either Debit or Credit on each line, not both.");
      check(typeof line.description === "string" && line.description.length <= 500, `Journal ${voucher.number}, line ${lineIds.size}: Keep the description to 500 characters or fewer.`);
      if (voucher.status === "posted") {
        check(line.debit > 0 || line.credit > 0, "Every posted line must have an amount.");
        check(account!.type !== "Unclassified", "Classify every account before posting a journal.");
        check(!accounts.some(a => a.parentId === account!.id), "Post to a subaccount rather than its parent account.");
        check(!account!.openingDate || voucher.date >= account!.openingDate, "Journal date cannot precede the account opening date.");
      }
    }
    const totals = journalTotals(voucher.lines);
    check(Number.isSafeInteger(cents(totals.debit)) && Number.isSafeInteger(cents(totals.credit)), "Journal total is too large.");
    if (voucher.status === "posted") {
      check(totals.debit > 0 && totals.difference === 0, "The journal cannot be posted until the debit and credit totals balance and are greater than zero.");
      check(typeof voucher.postedAt === "string" && Number.isFinite(Date.parse(voucher.postedAt)), "The journal posting time is missing. Save the journal again, or refresh and retry.");
    } else check(voucher.postedAt === undefined, "A draft cannot have a posting time.");
  }
  if (before) {
    for (const previous of before.journals || []) {
      const next = s.journals?.find(v => v.id === previous.id);
      check(!!next, "This journal is part of the financial history and cannot be deleted. Create a correction voucher to adjust it.");
      check(next!.number === previous.number && next!.createdAt === previous.createdAt, "Journal identity cannot be changed.");
      if (previous.status === "posted") check(JSON.stringify(next) === JSON.stringify(previous), "This journal has already been posted and is locked. Create a correction voucher to adjust it.");
    }
    for (const oldAccount of chartAccounts(before)) {
      const used = (before.journals || []).some(v => v.status === "posted" && v.lines.some(l => l.accountId === oldAccount.id));
      if (!used) continue;
      const next = accounts.find(a => a.id === oldAccount.id);
      check(!!next && next.type === oldAccount.type && next.nature === oldAccount.nature && next.openingBalance === oldAccount.openingBalance && next.openingDate === oldAccount.openingDate, "This account is locked because a posted journal uses it. Its type, balance nature, and opening balance cannot be changed.");
    }
  }
}

export function saveJournal(s: Store, voucher: JournalVoucher, post = false): Store {
  const previous = s.journals?.find(v => v.id === voucher.id);
  check(!previous || previous.status === "draft", "This journal has already been posted and cannot be edited. Create a correction voucher to adjust it.");
  const journal: JournalVoucher = {
    ...voucher, lines: voucher.lines.map(line => {
      if (line.financialAccountId) return { ...line };
      const linked = (s.financialAccounts || []).filter(bank => bank.ledgerAccountId === line.accountId);
      return linked.length === 1 ? { ...line, financialAccountId: linked[0].id } : { ...line };
    }), number: previous?.number || nextJournalNumber(s), createdAt: previous?.createdAt || Date.now(),
    status: post ? "posted" : "draft", postedAt: post ? new Date().toISOString() : undefined,
  };
  const next = { ...s, journals: previous ? s.journals!.map(v => v.id === journal.id ? journal : v) : [...(s.journals || []), journal] };
  validateJournals(next, s);
  validateBanks(next, s);
  return next;
}

/** Ledger balances are debit-positive; a negative value is a credit balance. */
export function journalAccountBalance(s: Store, account: Account, through = "") {
  const linkedBanks = (s.financialAccounts || []).filter(bank => bank.ledgerAccountId === account.id);
  const isSharedBank = account.id === sharedBankLedger(s)?.id;
  if (linkedBanks.length || isSharedBank) {
    // The bank sub-ledgers include every settled operational movement and voucher.
    // Reusing them prevents counting vouchers twice or omitting bill settlements.
    const balances = linkedBanks.reduce((sum, bank) => sum + cents(bankStatement(s, bank, "", through).closing), 0);
    const unassigned = isSharedBank ? cents(bankBalanceSummary(s, through).unassigned) : 0;
    return (balances + unassigned) / 100;
  }
  const opening = (!through || !account.openingDate || account.openingDate <= through)
    ? cents(account.openingBalance) * (account.nature === "Debit" ? 1 : -1) : 0;
  const bankLines = (s.bankVouchers || []).filter(v => v.status === "posted" && (!through || v.date <= through)).flatMap(v => bankVoucherLines(s, v));
  const purchasesById = new Set(s.purchases.map(purchase => purchase.id));
  // A generated purchase journal documents a bill already represented in the operational ledger.
  const partnerHead = /^(Partner capital|Partner drawings) · /;
  const partnerMovements = financialRows(s).filter(row => (!through || row.date <= through) && partnerHead.test(row.head) && row.head === account.name).reduce((sum, row) => sum + cents(row.debit || 0) - cents(row.credit || 0), 0);
  const movements = [...(s.journals || []).filter(v => v.status === "posted" && (!through || v.date <= through) && !(v.sourcePurchaseId && purchasesById.has(v.sourcePurchaseId)))
    .flatMap(v => v.lines), ...bankLines].filter(l => l.accountId === account.id)
    .reduce((n, l) => n + cents(l.debit) - cents(l.credit), 0);
  const accountName = account.name.trim().toLocaleLowerCase();
  // Operational records already carry their selected account head. Reflect
  // those posted movements in the matching ledger automatically, including
  // standard sale, purchase, expense, and payment flows that do not need a
  // separate manually selected journal voucher.
  const rows = financialRows(s).filter(row => (!through || row.date <= through)
    && row.type !== "Journal" && !row.type.startsWith("Bank "));
  const isCash = account.name.trim().toLocaleLowerCase() === "cash" && account.type === "Asset";
  const settlementHead = ["customer payments", "supplier payments"].includes(account.name.trim().toLocaleLowerCase());
  const isInventoryPurchaseHead = accountName === "purchases" && account.type === "Expense";
  const operational = rows.filter(row => isCash || !settlementHead && row.head === account.name && !partnerHead.test(row.head))
    .filter(row => !isInventoryPurchaseHead || !(row.type === "Purchase" || row.type === "Purchase return" || /^(Bill correction|Bill correction reversal)$/.test(row.type) && /^PUR-/.test(row.reference)))
    .reduce((sum, row) => {
      if (isCash) return sum + cents(row.cash);
      // Settlement rows affect cash/bank and the contact balance. Their
      // descriptive head can also be a sales or purchase account.
      if (/^(Customer payment|Supplier payment|Credit appli|Advance )/.test(row.type)) return sum;
      if (row.debit !== undefined || row.credit !== undefined) return sum + cents(row.debit || 0) - cents(row.credit || 0);
      const amount = cents(row.amount);
      // Income and credit-nature accounts grow with credits; expenses and
      // debit-nature accounts grow with debits. Financial rows encode their
      // operational direction as signed amounts.
      const isReturn = row.type === "Sales return" || row.type === "Purchase return";
      return sum + (isReturn || account.type === "Income" || account.type === "Expense" || account.type === "Liability" || account.type === "Equity" || account.nature === "Credit" ? -amount : amount);
    }, 0);
  const contactKind = ["receivables", "accounts receivable"].includes(accountName) ? "Customer"
    : ["payables", "accounts payable"].includes(accountName) ? "Supplier" : undefined;
  let contactLedger = 0;
  if (contactKind) {
    const contactsThrough = (contacts: Store["customers"]) => contacts.map(contact =>
      contact.openingBalanceDate && contact.openingBalanceDate > through ? { ...contact, openingBalance: 0 } : contact);
    const snapshot: Store = through ? {
      ...s,
      invoices: s.invoices.filter(t => t.date <= through).map(t => tradeAt(s, t, through)),
      purchases: s.purchases.filter(t => t.date <= through).map(t => tradeAt(s, t, through)),
      payments: s.payments.map(p => paymentAt(s, p, through)).filter(p => paymentDate(p) <= through),
      returns: s.returns.filter(r => r.date <= through),
      chequeEvents: (s.chequeEvents || []).filter(event => event.date <= through),
      crossCheques: (s.crossCheques || []).filter(cheque => cheque.date <= through),
      customers: contactsThrough(s.customers),
      suppliers: contactsThrough(s.suppliers),
    } : s;
    const contacts = contactKind === "Customer" ? snapshot.customers : snapshot.suppliers;
    contactLedger = contacts.reduce((sum, contact) => sum + cents(contactBalance(snapshot, contactKind, contact.id)), 0);
    if (contactKind === "Supplier") contactLedger = -contactLedger;
  }
  return (opening + movements + partnerMovements + operational + contactLedger) / 100;
}
