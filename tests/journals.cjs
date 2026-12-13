const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const m = require(process.env.STOCKWELL_MODEL);
const a = require(path.join(process.env.STOCKWELL_TEST_DIR, "accounts.js"));
const j = require(path.join(process.env.STOCKWELL_TEST_DIR, "journals.js"));
const w = require(path.join(process.env.STOCKWELL_TEST_DIR, "workspace.js"));
const reports = require(path.join(process.env.STOCKWELL_TEST_DIR, "reports.js"));
function fixture() {
  let s = m.emptyStore();
  const asset = { id: "asset", code: "1000", name: "Equipment", parentId: "", type: "Asset", nature: "Debit", openingBalance: 50, openingDate: "2026-10-01", description: "" };
  const equity = { ...asset, id: "equity", code: "3000", name: "Capital", type: "Equity", nature: "Credit" };
  s = a.saveAccount(a.saveAccount(s, asset), equity);
  const voucher = { id: "journal", number: "ignored", date: "2026-10-09", reference: "Asset contribution", notes: "", status: "draft", createdAt: 1, lines: [
    { id: "debit1", accountId: "asset", debit: 0.1, credit: 0, description: "First contribution" },
    { id: "debit2", accountId: "asset", debit: 0.2, credit: 0, description: "Second contribution" },
    { id: "credit", accountId: "equity", debit: 0, credit: 0.3, description: "Capital contribution" },
  ] };
  return { s, asset, equity, voucher };
}

test("unbalanced drafts have no financial effect and can be edited before posting", () => {
  const { s, asset, voucher } = fixture();
  voucher.lines[2].credit = 0.1;
  const draft = j.saveJournal(s, voucher);
  assert.equal(draft.journals[0].status, "draft");
  assert.equal(j.journalAccountBalance(draft, asset), 50);
  assert.deepEqual(m.financialRows(draft), []);
  assert.throws(() => j.saveJournal(draft, draft.journals[0], true), /balance/);
  const fixed = { ...draft.journals[0], lines: voucher.lines.map(l => l.id === "credit" ? { ...l, credit: 0.3 } : l) };
  const posted = j.saveJournal(draft, fixed, true);
  assert.equal(posted.journals.length, 1);
  assert.equal(posted.journals[0].number, draft.journals[0].number);
  assert.equal(posted.journals[0].createdAt, draft.journals[0].createdAt);
  assert.ok(w.verifyChange(draft, posted, "Accounts Heads").includes("journals:"));
});

test("multi-line posting balances exact cents and applies opening balances as of date", () => {
  const { s, asset, equity, voucher } = fixture();
  const posted = j.saveJournal(s, voucher, true);
  assert.deepEqual(j.journalTotals(posted.journals[0].lines), { debit: 0.3, credit: 0.3, difference: 0 });
  assert.equal(j.journalAccountBalance(posted, asset, "2026-09-30"), 0);
  assert.equal(j.journalAccountBalance(posted, asset, "2026-10-08"), 50);
  assert.equal(j.journalAccountBalance(posted, asset, "2026-10-09"), 50.3);
  assert.equal(j.journalAccountBalance(posted, equity), -50.3);
  const rows = m.financialRows(posted);
  assert.equal(rows.length, 3);
  assert.ok(rows.every(r => r.type === "Journal" && r.reference === "JV-0001" && r.cash === 0 && r.bank === 0));
  assert.equal(rows[2].credit, 0.3);
});

test("chart balances update automatically from posted sales, purchases, cash and contact activity", () => {
  let s = m.saveProduct(m.emptyStore(), { id: "cloth", name: "Cloth", sku: "AUTO-1", barcode: "", category: "Fabric", cost: 5, price: 10, low: 0 }, 20);
  s.customers.push({ id: "buyer", name: "Buyer", phone: "", email: "", address: "" });
  s.suppliers.push({ id: "vendor", name: "Vendor", phone: "", email: "", address: "" });
  const date = m.today();
  s = m.recordTrade(s, "Sale", { id: "sale", date, contactId: "buyer", lines: [{ productId: "cloth", qty: 2, price: 10, cost: 5 }], discount: 0, tax: 0, paid: 5, method: "Cash", head: "Sales" });
  s = m.recordTrade(s, "Purchase", { id: "purchase", date, contactId: "vendor", lines: [{ productId: "cloth", qty: 2, price: 5, cost: 5 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Purchases" });
  const accounts = a.chartAccounts(s);
  assert.equal(j.journalAccountBalance(s, accounts.find(account => account.name === "Sales")), -20);
  assert.equal(j.journalAccountBalance(s, accounts.find(account => account.name === "Purchases")), 0);
  assert.equal(j.journalAccountBalance(s, accounts.find(account => account.name === "Inventory")), 100);
  assert.equal(j.journalAccountBalance(s, accounts.find(account => account.name === "Cost of goods sold")), 10);
  assert.equal(j.journalAccountBalance(s, accounts.find(account => account.name === "Opening inventory equity")), -100);
  assert.equal(j.journalAccountBalance(s, accounts.find(account => account.name === "Cash")), 5);
  assert.equal(j.journalAccountBalance(s, accounts.find(account => account.name === "Receivables")), 15);
  assert.equal(j.journalAccountBalance(s, accounts.find(account => account.name === "Payables")), -10);
  assert.equal(accounts.reduce((sum, account) => sum + j.journalAccountBalance(s, account), 0), 0);
  const historical = structuredClone(s);
  historical.invoices[0].date = "2020-01-01";
  historical.purchases[0].date = "2020-01-01";
  historical.payments.push({ id: "receipt", date: "2020-02-01", kind: "Customer", contactId: "buyer", tradeId: "sale", amount: 15, method: "Cash", head: "Sales", notes: "" });
  const ledger = (name, through) => j.journalAccountBalance(historical, accounts.find(account => account.name === name), through);
  assert.equal(ledger("Receivables", "2020-01-31"), 15);
  assert.equal(ledger("Payables", "2020-01-31"), -10);
  assert.equal(ledger("Receivables", "2020-02-01"), 0);
  assert.equal(ledger("Cash", "2020-02-01"), 20);
  assert.equal(ledger("Sales", "2020-02-01"), -20);
});

test("sales and purchase returns reverse their original chart account balances", () => {
  let s = m.saveProduct(m.emptyStore(), { id: "cloth", name: "Cloth", sku: "RETURN-1", barcode: "", category: "Fabric", cost: 5, price: 10, low: 0 }, 20);
  s.customers.push({ id: "buyer", name: "Buyer", phone: "", email: "", address: "" });
  s.suppliers.push({ id: "vendor", name: "Vendor", phone: "", email: "", address: "" });
  const date = m.today();
  s = m.recordTrade(s, "Sale", { id: "returned-sale", date, contactId: "buyer", lines: [{ productId: "cloth", qty: 2, price: 10, cost: 5 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Sales" });
  s = m.recordReturn(s, { id: "sale-return", date, kind: "Sales return", tradeId: "returned-sale", productId: "cloth", qty: 2, amount: 0, cost: 0, reason: "Full sale return" });
  s = m.recordTrade(s, "Purchase", { id: "returned-purchase", date, contactId: "vendor", lines: [{ productId: "cloth", qty: 2, price: 8, cost: 8 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Purchases" });
  s = m.recordReturn(s, { id: "purchase-return", date, kind: "Purchase return", tradeId: "returned-purchase", productId: "cloth", qty: 2, amount: 0, cost: 0, reason: "Full purchase return" });
  const accounts = a.chartAccounts(s);
  assert.equal(j.journalAccountBalance(s, accounts.find(account => account.name === "Sales")), 0);
  assert.equal(j.journalAccountBalance(s, accounts.find(account => account.name === "Purchases")), 0);
  assert.ok(m.financialRows(s).filter(row => row.type.endsWith("return")).every(row => row.head === (row.type === "Sales return" ? "Sales" : "Inventory")));
});

test("part-paid and fully settled customer and supplier bills reconcile stock, ledger, trial balance, and balance sheet", () => {
  const date = m.today();
  let s = m.saveProduct(m.emptyStore(), { id: "cloth", name: "Cloth", sku: "RECON-1", barcode: "", category: "Fabric", cost: 100, price: 200, low: 0 }, 0);
  s.customers.push({ id: "buyer", name: "Buyer", phone: "", email: "", address: "" });
  s.suppliers.push({ id: "vendor", name: "Vendor", phone: "", email: "", address: "" });
  s = m.recordTrade(s, "Purchase", { id: "purchase", date, contactId: "vendor", lines: [{ productId: "cloth", qty: 2, price: 100, cost: 100 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Purchases" });
  s = m.recordTrade(s, "Sale", { id: "sale", date, contactId: "buyer", lines: [{ productId: "cloth", qty: 1, price: 200, cost: 100 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Sales" });
  const pay = (store, id, kind, contactId, tradeId, amount) => m.recordPayment(store, { id, date, kind, contactId, tradeId, amount, method: "Cash", head: kind === "Customer" ? "Customer payments" : "Supplier payments", notes: "" });
  s = pay(s, "customer-1", "Customer", "buyer", "sale", 100);
  s = pay(s, "supplier-1", "Supplier", "vendor", "purchase", 100);
  assert.equal(m.balance(s, s.invoices[0]), 100);
  assert.equal(m.balance(s, s.purchases[0]), 100);
  const options = { from: "", to: date, query: "", status: "All", paymentMethod: "All", reportContact: "" };
  const customerLedger = reports.createReportData(s, { ...options, report: "Customer ledger", reportContact: "buyer" });
  const supplierLedger = reports.createReportData(s, { ...options, report: "Supplier ledger", reportContact: "vendor" });
  assert.equal(customerLedger.contactSummary?.outstanding, 100);
  assert.equal(customerLedger.rows.at(-1)?.[5], 100);
  assert.equal(customerLedger.rows.at(-1)?.[6], "Dr");
  assert.equal(supplierLedger.contactSummary?.outstanding, 100);
  assert.equal(supplierLedger.rows.at(-1)?.[5], 100);
  assert.equal(supplierLedger.rows.at(-1)?.[6], "Cr");
  assert.equal(supplierLedger.rows.filter(row => row[2] === "Product purchased").length, 0);
  assert.equal(reports.createReportData(s, { ...options, report: "Receivables report", reportContact: "buyer" }).rows[0][9], 100);
  assert.equal(reports.createReportData(s, { ...options, report: "Payables report", reportContact: "vendor" }).rows[0][9], 100);
  s = pay(s, "customer-2", "Customer", "buyer", "sale", 100);
  s = pay(s, "supplier-2", "Supplier", "vendor", "purchase", 100);
  assert.equal(m.balance(s, s.invoices[0]), 0);
  assert.equal(m.balance(s, s.purchases[0]), 0);
  assert.equal(reports.createReportData(s, { ...options, report: "Customer ledger", reportContact: "buyer" }).contactSummary?.outstanding, 0);
  assert.equal(reports.createReportData(s, { ...options, report: "Supplier ledger", reportContact: "vendor" }).contactSummary?.outstanding, 0);
  assert.equal(reports.createReportData(s, { ...options, report: "Receivables report", reportContact: "buyer" }).rows.length, 0);
  assert.equal(reports.createReportData(s, { ...options, report: "Payables report", reportContact: "vendor" }).rows.length, 0);

  const accountBalance = name => j.journalAccountBalance(s, a.chartAccounts(s).find(account => account.name === name), date);
  assert.equal(accountBalance("Inventory"), 100);
  assert.equal(accountBalance("Cost of goods sold"), 100);
  assert.equal(accountBalance("Sales"), -200);
  assert.equal(accountBalance("Purchases"), 0);
  assert.equal(accountBalance("Cash"), 0);
  assert.equal(accountBalance("Receivables"), 0);
  assert.equal(accountBalance("Payables"), 0);
  assert.equal(a.chartAccounts(s).reduce((sum, account) => sum + accountBalance(account.name), 0), 0);

  const trial = reports.createReportData(s, { ...options, report: "Trial balance" });
  assert.equal(trial.rows.reduce((sum, row) => sum + Number(row[3]), 0), 200);
  assert.equal(trial.rows.reduce((sum, row) => sum + Number(row[4]), 0), 200);
  const balanceSheet = reports.createReportData(s, { ...options, report: "Balance sheet" });
  const inventory = balanceSheet.rows.find(row => row[1] === "Inventory");
  const earnings = balanceSheet.rows.find(row => row[1] === "Current period earnings");
  assert.equal(inventory?.[3], 100);
  assert.equal(earnings?.[3], 100);
  const inventoryReport = reports.createReportData(s, { ...options, report: "Inventory report" });
  assert.equal(inventoryReport.rows[0][13], inventory?.[3]);
  const productReport = reports.createReportData(s, { ...options, report: "Product & inventory report" });
  assert.equal(productReport.rows[0][14], inventory?.[3]);
  const pnl = reports.createReportData(s, { ...options, report: "Profit & Loss Report" }).rows;
  assert.equal(pnl.at(-1)[1], 100);
});

test("inventory ledger allocates discounts and tax separately from revenue and cost", () => {
  const date = m.today();
  let s = m.saveProduct(m.emptyStore(), { id: "cloth", name: "Cloth", sku: "RECON-TAX", barcode: "", category: "Fabric", cost: 100, price: 200, low: 0 }, 0);
  s.suppliers.push({ id: "vendor", name: "Vendor", phone: "", email: "", address: "" });
  s.customers.push({ id: "buyer", name: "Buyer", phone: "", email: "", address: "" });
  s = m.recordTrade(s, "Purchase", { id: "purchase-tax", date, contactId: "vendor", lines: [{ productId: "cloth", qty: 2, price: 100, cost: 100, discount: 10 }], discount: 0, tax: 10, paid: 209, method: "Cash", head: "Purchases" });
  s = m.recordTrade(s, "Sale", { id: "sale-tax", date, contactId: "buyer", lines: [{ productId: "cloth", qty: 1, price: 200, cost: 95, discount: 20 }], discount: 0, tax: 10, paid: 198, method: "Cash", head: "Sales" });
  const accountBalance = name => j.journalAccountBalance(s, a.chartAccounts(s).find(account => account.name === name), date);
  assert.equal(accountBalance("Inventory"), 95);
  assert.equal(accountBalance("Input tax asset"), 19);
  assert.equal(accountBalance("Cost of goods sold"), 95);
  assert.equal(accountBalance("Sales"), -180);
  assert.equal(accountBalance("Sales tax payable"), -18);
  assert.equal(accountBalance("Cash"), -11);
  assert.equal(a.chartAccounts(s).reduce((sum, account) => sum + accountBalance(account.name), 0), 0);
  const options = { from: "", to: date, query: "", status: "All", paymentMethod: "All", reportContact: "" };
  const trial = reports.createReportData(s, { ...options, report: "Trial balance" });
  assert.equal(trial.rows.reduce((sum, row) => sum + Number(row[3]), 0), 209);
  assert.equal(trial.rows.reduce((sum, row) => sum + Number(row[4]), 0), 209);
  const pnl = reports.createReportData(s, { ...options, report: "Profit & Loss Report" }).rows;
  assert.equal(pnl.find(row => row[0] === "Sales revenue")[1], 180);
  assert.equal(pnl.find(row => row[0] === "Cost of goods sold")[1], 95);
  assert.equal(pnl.at(-1)[1], 85);
  const balanceSheet = reports.createReportData(s, { ...options, report: "Balance sheet" }).rows;
  const totalAssets = balanceSheet.filter(row => row[2] === "Asset").reduce((sum, row) => sum + Number(row[3]), 0);
  const totalLiabilitiesAndEquity = balanceSheet.filter(row => row[2] === "Liability" || row[2] === "Equity").reduce((sum, row) => sum + Number(row[3]), 0);
  assert.equal(totalAssets, totalLiabilitiesAndEquity);
});

test("sales and purchase returns reverse revenue, COGS, inventory, tax, and supplier balances once", () => {
  const date = m.today();
  let s = m.saveProduct(m.emptyStore(), { id: "cloth", name: "Cloth", sku: "RECON-RETURN", barcode: "", category: "Fabric", cost: 100, price: 200, low: 0 }, 0);
  s.customers.push({ id: "buyer", name: "Buyer", phone: "", email: "", address: "" });
  s.suppliers.push({ id: "vendor", name: "Vendor", phone: "", email: "", address: "" });
  s = m.recordTrade(s, "Purchase", { id: "purchase-return", date, contactId: "vendor", lines: [{ productId: "cloth", qty: 2, price: 100, cost: 100 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Purchases" });
  s = m.recordTrade(s, "Sale", { id: "sale-return", date, contactId: "buyer", lines: [{ productId: "cloth", qty: 1, price: 200, cost: 100 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Sales" });
  s = m.recordReturn(s, { id: "sales-return", date, kind: "Sales return", tradeId: "sale-return", productId: "cloth", qty: 1, amount: 0, cost: 0, reason: "Customer return" });
  s = m.recordReturn(s, { id: "purchase-return", date, kind: "Purchase return", tradeId: "purchase-return", productId: "cloth", qty: 1, amount: 0, cost: 0, reason: "Supplier return" });
  const accountBalance = name => j.journalAccountBalance(s, a.chartAccounts(s).find(account => account.name === name), date);
  assert.equal(accountBalance("Inventory"), 100);
  assert.equal(accountBalance("Cost of goods sold"), 0);
  assert.equal(accountBalance("Sales"), 0);
  assert.equal(accountBalance("Receivables"), 0);
  assert.equal(accountBalance("Payables"), -100);
  assert.equal(a.chartAccounts(s).reduce((sum, account) => sum + accountBalance(account.name), 0), 0);
  const options = { from: "", to: date, query: "", status: "All", paymentMethod: "All", reportContact: "" };
  const trial = reports.createReportData(s, { ...options, report: "Trial balance" });
  assert.equal(trial.rows.reduce((sum, row) => sum + Number(row[3]), 0), 100);
  assert.equal(trial.rows.reduce((sum, row) => sum + Number(row[4]), 0), 100);
  const pnl = reports.createReportData(s, { ...options, report: "Profit & Loss Report" }).rows;
  assert.equal(pnl.find(row => row[0] === "Sales revenue")[1], 0);
  assert.equal(pnl.find(row => row[0] === "Cost of goods sold")[1], 0);
  assert.equal(pnl.at(-1)[1], 0);
});

test("server rejects posted journal edits, unposting, deletion and foreign-module writes", () => {
  const { s, voucher } = fixture();
  const posted = j.saveJournal(s, voucher, true);
  for (const patch of [{ reference: "altered" }, { status: "draft", postedAt: undefined }, { date: "2026-10-10" }]) {
    const changed = { ...posted, journals: [{ ...posted.journals[0], ...patch }] };
    assert.throws(() => w.verifyChange(posted, changed, "Accounts Heads"));
  }
  assert.throws(() => w.verifyChange(posted, { ...posted, journals: [] }, "Accounts Heads"), /deleted/);
  assert.throws(() => w.verifyChange(s, posted, "Billing"), /cannot change/);
  assert.throws(() => j.saveJournal(posted, posted.journals[0]), /cannot be edited/);
});

test("posting rejects unclassified, parent, missing and pre-opening accounts", () => {
  const { s, asset, voucher } = fixture();
  const legacy = a.chartAccounts(s).find(x => x.type === "Unclassified");
  for (const accountId of [legacy.id, "missing"]) {
    const bad = structuredClone(voucher); bad.lines[0].accountId = accountId;
    assert.throws(() => j.saveJournal(s, bad, true));
  }
  const child = { ...asset, id: "child", code: "1000.01", name: "Tools", parentId: "asset" };
  assert.throws(() => j.saveJournal(a.saveAccount(s, child), voucher, true), /parent/);
  assert.throws(() => j.saveJournal(s, { ...voucher, date: "2026-09-30" }, true), /opening date/);
});

test("server rejects malformed lines and duplicate voucher identities", () => {
  const { s, voucher } = fixture();
  for (const patch of [{ debit: -1 }, { debit: NaN }, { debit: 0.001 }, { credit: 0.1 }, { debit: 0 }, { id: "credit" }]) {
    const bad = structuredClone(voucher); bad.lines[0] = { ...bad.lines[0], ...patch };
    assert.throws(() => j.saveJournal(s, bad, true));
  }
  assert.throws(() => j.saveJournal(s, { ...voucher, date: "2026-02-30" }, true), /valid journal date/);
  const posted = j.saveJournal(s, voucher, true);
  assert.throws(() => w.verifyChange(posted, { ...posted, journals: [...posted.journals, { ...posted.journals[0], id: "duplicate" }] }, "Accounts Heads"), /numbers/);
});

test("accounts with posted journals protect opening balances and classification", () => {
  const { s, asset, voucher } = fixture();
  const posted = j.saveJournal(s, voucher, true);
  for (const patch of [{ openingBalance: 60 }, { openingDate: "2026-10-02" }, { nature: "Credit" }, { type: "Expense" }]) {
    assert.throws(() => a.saveAccount(posted, { ...asset, ...patch }), /locked/);
    const changed = { ...posted, accounts: posted.accounts.map(x => x.id === asset.id ? { ...x, ...patch } : x) };
    assert.throws(() => w.verifyChange(posted, changed, "Accounts Heads"), /locked/);
  }
  assert.doesNotThrow(() => a.saveAccount(posted, { ...asset, description: "Reviewed" }));
});

test("voucher numbers remain distinct across drafts, posting and later entries", () => {
  const { s, voucher } = fixture();
  const first = j.saveJournal(s, voucher);
  const second = j.saveJournal(first, { ...voucher, id: "second" }, true);
  assert.deepEqual(second.journals.map(v => v.number), ["JV-0001", "JV-0002"]);
  assert.equal(j.nextJournalNumber(second), "JV-0003");
});
