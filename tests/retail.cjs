const test = require("node:test");
const assert = require("node:assert/strict");
const m = require(
  process.env.STOCKWELL_MODEL || "/private/tmp/stockwell-tests/model.js",
);
const date = "2026-10-06";
const product = {
  id: "p1",
  name: "Rice",
  sku: "RICE",
  barcode: "123456",
  category: "General",
  cost: 60,
  price: 100,
  low: 3,
};
test("UOM options prioritize textile units and preserve custom-unit order", () => {
  assert.deepEqual(m.standardUnits.slice(0, 4), ["yard", "meter", "kg", "piece"]);
  assert.deepEqual(
    m.orderedUnits(["piece", "roll", "kg", "yard", "bundle", "meter"]),
    ["yard", "meter", "kg", "piece", "roll", "bundle"],
  );
});
function fixture() {
  let s = m.saveProduct(m.emptyStore(), product, 10);
  s.customers.push({
    id: "c1",
    name: "Ali",
    phone: "",
    email: "",
    address: "",
  });
  s.suppliers.push({
    id: "s1",
    name: "Wholesale",
    phone: "",
    email: "",
    address: "",
  });
  return s;
}
function trade(s, kind = "Sale", overrides = {}) {
  return m.recordTrade(s, kind, {
    id: "t1",
    number: "",
    date,
    contactId: kind === "Sale" ? "c1" : "s1",
    lines: [
      { productId: "p1", qty: 2, price: kind === "Sale" ? 100 : 60, cost: 60 },
    ],
    discount: 0,
    tax: 0,
    paid: 0,
    method: "Cash",
    head: kind === "Sale" ? "Sales" : "Purchases",
    ...overrides,
  });
}
function ret(s, overrides = {}) {
  return m.recordReturn(s, {
    id: "r1",
    date,
    kind: "Sales return",
    tradeId: "t1",
    productId: "p1",
    qty: 1,
    amount: 0,
    cost: 0,
    reason: "Returned item",
    ...overrides,
  });
}
function pay(s, overrides = {}) {
  return m.recordPayment(s, {
    id: "pay1",
    date,
    kind: "Customer",
    contactId: "c1",
    tradeId: "t1",
    amount: 50,
    method: "Cash",
    head: "Customer payments",
    notes: "",
    ...overrides,
  });
}
test("returns cannot be dated before the original bill", () => {
  const s = trade(fixture(), "Sale", { date: "2026-10-29" });
  assert.throws(() => ret(s, { date: "2026-10-27" }), /earlier than the original transaction date/);
  assert.equal(ret(s, { date: "2026-10-29" }).returns.length, 1);
});
test("opening stock, SKU and barcode uniqueness", () => {
  const s = fixture();
  assert.equal(m.stock(s, "p1"), 10);
  assert.throws(() => m.saveProduct(s, { ...product, id: "p2" }), /SKU/);
  assert.throws(
    () => m.saveProduct(s, { ...product, id: "p2", sku: "NEW" }),
    /barcode/,
  );
});
test("purchase increases stock, updates cost, creates payable and sequence", () => {
  const s = trade(fixture(), "Purchase", {
    lines: [{ productId: "p1", qty: 5, price: 70, cost: 70 }],
    paid: 100,
  });
  assert.equal(m.stock(s, "p1"), 15);
  assert.equal(s.products[0].cost, 70);
  assert.equal(m.balance(s, s.purchases[0]), 250);
  assert.equal(s.purchases[0].number, "PUR-00001");
});
test("available units merge standards, legacy saved units, and product-specific units", () => {
  const units = m.availableUnits(["PCS"], ["roll", "yard", "ROLL"]);
  assert.ok(units.includes("PCS"));
  assert.ok(units.includes("yard"));
  assert.ok(units.includes("meter"));
  assert.ok(units.includes("roll"));
  assert.equal(units.filter(unit => unit.toLowerCase() === "roll").length, 1);
});
test("bill totals, discount, tax, stock deduction and partial cash", () => {
  const s = trade(fixture(), "Sale", { discount: 20, tax: 10, paid: 50 });
  assert.equal(m.stock(s, "p1"), 8);
  assert.equal(m.total(s.invoices[0]), 198);
  assert.equal(m.balance(s, s.invoices[0]), 148);
  assert.equal(m.financialRows(s).find(row => row.type === "Sale").cash, 50);
  assert.equal(s.invoices[0].number, "INV-00001");
});
test("profit subtracts line discounts and excludes sales tax", () => {
  const s = trade(fixture(), "Sale", {
    lines: [{ productId: "p1", qty: 2, price: 100, cost: 60, discount: 20 }],
    tax: 10,
  });
  assert.equal(m.total(s.invoices[0]), 198);
  assert.equal(m.profit(s).revenue, 180);
  assert.equal(m.profit(s).cogs, 120);
  assert.equal(m.profit(s).net, 60);
});
test("duplicate bill lines cannot oversell", () => {
  assert.throws(
    () =>
      trade(fixture(), "Sale", {
        lines: [
          { productId: "p1", qty: 6, price: 100, cost: 60 },
          { productId: "p1", qty: 6, price: 100, cost: 60 },
        ],
      }),
    /Insufficient stock/,
  );
});
test("walk-in credit, invalid supplier, overpayment and discount are rejected", () => {
  assert.throws(() => trade(fixture(), "Sale", { contactId: "" }), /customer/);
  assert.throws(
    () => trade(fixture(), "Purchase", { contactId: "" }),
    /supplier/,
  );
  assert.throws(() => trade(fixture(), "Sale", { paid: 201 }), /Paid amount/);
  assert.throws(() => trade(fixture(), "Sale", { discount: 201 }), /Discount/);
});
test("payments reduce due without double counting sale revenue", () => {
  const s = pay(trade(fixture()));
  assert.equal(m.balance(s, s.invoices[0]), 150);
  assert.equal(m.profit(s).revenue, 200);
  assert.equal(
    m.financialRows(s).reduce((n, r) => n + r.cash, 0),
    50,
  );
  assert.throws(() => pay(s, { amount: 151 }), /exceeds/);
});
test("payment is restricted to the original contact", () => {
  assert.throws(
    () => pay(trade(fixture()), { contactId: "other" }),
    /belonging/,
  );
});
test("sales return restores stock and proportionally credits tax and discount", () => {
  const s = ret(trade(fixture(), "Sale", { discount: 20, tax: 10 }));
  assert.equal(m.stock(s, "p1"), 9);
  assert.equal(s.returns[0].amount, 99);
  assert.equal(m.balance(s, s.invoices[0]), 99);
  assert.equal(m.profit(s).revenue, 90);
  assert.equal(m.profit(s).cogs, 60);
});
test("return limits include previously returned quantities", () => {
  const s = ret(trade(fixture()));
  assert.throws(() => ret(s, { qty: 2 }), /remaining quantity/);
  assert.throws(() => ret(s, { qty: -1 }), /positive/);
});
test("purchase return removes stock and reduces supplier payable", () => {
  const s = ret(trade(fixture(), "Purchase"), { kind: "Purchase return" });
  assert.equal(m.stock(s, "p1"), 11);
  assert.equal(m.balance(s, s.purchases[0]), 60);
});
test("damage removes stock, requires reason, affects profit", () => {
  const s = ret(fixture(), { kind: "Damaged stock", tradeId: "", qty: 3 });
  assert.equal(m.stock(s, "p1"), 7);
  assert.equal(m.profit(s).damage, 180);
  assert.equal(m.profit(s).net, -180);
  assert.throws(
    () => ret(s, { kind: "Damaged stock", qty: 8 }),
    /Not enough stock/,
  );
  assert.throws(() => ret(s, { reason: "" }), /reason/);
});
test("paid sales return creates credit; refund settles credit and cash", () => {
  let s = ret(trade(fixture(), "Sale", { paid: 200 }));
  assert.equal(m.balance(s, s.invoices[0]), -100);
  s = pay(s, { amount: -100 });
  assert.equal(m.balance(s, s.invoices[0]), 0);
  assert.equal(
    m.financialRows(s).reduce((n, r) => n + r.cash, 0),
    100,
  );
});
test("adjusting a paid return in the ledger keeps credit on the original bill", () => {
  const s = ret(trade(fixture(), "Sale", { paid: 200 }));
  assert.equal(m.balance(s, s.invoices[0]), -100);
  assert.equal(m.contactBalance(s, "Customer", "c1"), -100);
  assert.equal(m.unappliedAdvanceBalance(s, "Customer", "c1"), 0);
  assert.equal(m.financialRows(s).reduce((sum, row) => sum + row.cash + row.bank, 0), 200);
  const source = require("node:fs").readFileSync("components/stockwell/forms/return-form.tsx", "utf8");
  assert.match(source, /<option>Adjust in ledger<\/option>/);
  assert.match(source, /credit left on the party ledger/);
});
test("return credit can be transferred from the original bill to customer or supplier advance without cash movement", () => {
  for (const supplier of [false, true]) {
    const kind = supplier ? "Supplier" : "Customer";
    const originalKind = supplier ? "Purchase" : "Sale";
    let s = ret(trade(fixture(), originalKind, { paid: supplier ? 120 : 200 }), { kind: supplier ? "Purchase return" : "Sales return" });
    const original = supplier ? s.purchases[0] : s.invoices[0];
    const credit = Math.abs(m.balance(s, original));
    const cashBeforeTransfer = m.financialRows(s).reduce((sum, row) => sum + row.cash + row.bank, 0);
    assert.equal(credit, supplier ? 60 : 100);
    s = m.recordPayment(s, { id: `${kind}-return-clearing`, date, kind, contactId: original.contactId, tradeId: original.id, amount: -credit, method: "Credit adjustment", head: supplier ? "Supplier payments" : "Customer payments", notes: "Transfer return credit from original bill" });
    s = m.recordPayment(s, { id: `${kind}-return-advance`, date, kind, contactId: original.contactId, tradeId: "", advance: true, amount: credit, method: "Credit adjustment", head: supplier ? "Supplier payments" : "Customer payments", notes: "Return credit retained as advance" });
    assert.equal(m.balance(s, original), 0);
    assert.equal(m.unappliedAdvanceBalance(s, kind, original.contactId), credit);
    assert.equal(m.contactBalance(s, kind, original.contactId), -credit);
    assert.equal(m.financialRows(s).reduce((sum, row) => sum + row.cash + row.bank, 0), cashBeforeTransfer);
  }
});
test("supplier return credit carries into the next purchase and ledger matches account balance", () => {
  let s = trade(fixture(), "Purchase", {
    id: "purchase-300", lines: [{ productId: "p1", qty: 5, price: 60, cost: 60 }], paid: 30,
  });
  const original = s.purchases[0];
  s = m.recordPayment(s, { id: "later-payment-70", date, kind: "Supplier", contactId: "s1", tradeId: original.id, amount: 70, method: "Cash", head: "Supplier payments", notes: "Later payment" });
  assert.equal(m.balance(s, original), 200);
  s = m.recordReturn(s, { id: "return-300", date, kind: "Purchase return", tradeId: original.id, productId: "p1", qty: 5, amount: 300, cost: 60, reason: "Full return" });
  assert.equal(m.balance(s, original), -100);
  assert.equal(m.contactBalance(s, "Supplier", "s1"), -100);
  s = trade(s, "Purchase", { id: "purchase-200", lines: [{ productId: "p1", qty: 2, price: 100, cost: 60 }], paid: 150 });
  assert.equal(m.balance(s, s.purchases.at(-1)), 50);
  assert.equal(m.contactBalance(s, "Supplier", "s1"), -50);
  const report = require(require("node:path").join(process.env.STOCKWELL_TEST_DIR, "reports.js")).createReportData(s, { report: "Supplier ledger", reportContact: "s1", query: "", from: "", to: "", status: "All", paymentMethod: "All" });
  assert.equal(report.contactSummary.outstanding, -50);
  s = m.applyHeldCreditToTrade(s, "Supplier", s.purchases.at(-1), 50);
  assert.equal(m.balance(s, s.purchases.at(-1)), 0);
  assert.equal(m.availableContactCredit(s, "Supplier", "s1"), 50);
  assert.equal(m.contactBalance(s, "Supplier", "s1"), -50);
});
test("customer return credit offsets later sales at the account level", () => {
  let s = trade(fixture(), "Sale", {
    id: "sale-300", lines: [{ productId: "p1", qty: 5, price: 60, cost: 60 }], paid: 30,
  });
  const original = s.invoices[0];
  s = m.recordPayment(s, { id: "later-customer-payment-70", date, kind: "Customer", contactId: "c1", tradeId: original.id, amount: 70, method: "Cash", head: "Customer payments", notes: "Later payment" });
  assert.equal(m.balance(s, original), 200);
  s = m.recordReturn(s, { id: "customer-return-300", date, kind: "Sales return", tradeId: original.id, productId: "p1", qty: 5, amount: 300, cost: 60, reason: "Full return" });
  assert.equal(m.balance(s, original), -100);
  assert.equal(m.contactBalance(s, "Customer", "c1"), -100);
  s = trade(s, "Sale", { id: "sale-200", lines: [{ productId: "p1", qty: 2, price: 100, cost: 60 }], paid: 150 });
  assert.equal(m.balance(s, s.invoices.at(-1)), 50);
  assert.equal(m.contactBalance(s, "Customer", "c1"), -50);
  const report = require(require("node:path").join(process.env.STOCKWELL_TEST_DIR, "reports.js")).createReportData(s, { report: "Customer ledger", reportContact: "c1", query: "", from: "", to: "", status: "All", paymentMethod: "All" });
  assert.equal(report.contactSummary.outstanding, -50);
});
test("supplier return credit can be received back in bank", () => {
  let s = ret(trade(fixture(), "Purchase", { paid: 120 }), {
    kind: "Purchase return",
  });
  assert.equal(m.balance(s, s.purchases[0]), -60);
  s = pay(s, {
    kind: "Supplier",
    contactId: "s1",
    amount: -60,
    method: "Bank",
    head: "Supplier payments",
  });
  assert.equal(m.balance(s, s.purchases[0]), 0);
  assert.equal(
    m.financialRows(s).reduce((n, r) => n + r.bank, 0),
    60,
  );
});
test("adjustments cannot make stock negative and record reasons", () => {
  const s = m.adjustStock(fixture(), "p1", -5, "Count correction", date);
  assert.equal(m.stock(s, "p1"), 5);
  assert.throws(() => m.adjustStock(s, "p1", -6, "Count", date), /negative/);
  assert.throws(() => m.adjustStock(s, "p1", 1, "", date), /reason/);
});
test("profit uses sale-time cost rather than latest product cost", () => {
  let s = trade(fixture());
  s = m.saveProduct(s, { ...product, cost: 90 });
  assert.equal(m.profit(s).cogs, 120);
  assert.equal(m.profit(s).net, 80);
});
test("expenses reduce profit and correct cash or bank position", () => {
  const s = trade(fixture(), "Sale", { paid: 200 });
  s.expenses.push({
    id: "e1",
    date,
    category: "Utilities",
    head: "Expenses",
    amount: 25,
    method: "Bank",
    notes: "",
  });
  assert.equal(m.profit(s).net, 55);
  assert.equal(
    m.financialRows(s).reduce((n, r) => n + r.bank, 0),
    -25,
  );
});
test("date filters include range endpoints", () => {
  assert.ok(m.periodMatch(date, date, date));
  assert.equal(m.profit(trade(fixture()), "2026-10-07", "").net, 0);
});
test("sequential invoice generation does not duplicate", () => {
  let s = trade(fixture());
  s = trade(s, "Sale", { id: "t2" });
  assert.deepEqual(
    s.invoices.map((t) => t.number),
    ["INV-00001", "INV-00002"],
  );
});
test("rounding of repeated returns never exceeds original invoice value", () => {
  let s = trade(fixture(), "Sale", {
    lines: [{ productId: "p1", qty: 3, price: 1.05, cost: 1 }],
    tax: 10,
  });
  s = ret(s);
  s = ret(s, { id: "r2" });
  s = ret(s, { id: "r3" });
  assert.equal(m.returned(s, "t1"), 3.47);
  assert.equal(m.balance(s, s.invoices[0]), 0);
});

test("barcode lookup preserves leading zeroes, trims scanner terminators, and rejects ambiguity", () => {
  const p = { ...product, barcode: "001234" };
  assert.equal(m.findProductByCode([p], " 001234\r\n").id, p.id);
  assert.equal(m.findProductByCode([p], "rice").id, p.id);
  assert.throws(() => m.findProductByCode([p], "1234"), /No product/);
  assert.throws(() => m.findProductByCode([p, { ...product, id: "p2", sku: "001234", barcode: "" }], "001234"), /multiple products/);
});
test("product codes are normalized and barcode/SKU collisions cannot be saved", () => {
  const s = fixture();
  assert.throws(() => m.saveProduct(s, { ...product, id: "p2", sku: "OTHER", barcode: " rice " }), /another product/);
  assert.throws(() => m.saveProduct(s, { ...product, id: "p2", sku: "123456", barcode: "" }), /another product/);
  const next = m.saveProduct(s, { ...product, barcode: " 001234 " });
  assert.equal(next.products[0].barcode, "001234");
});

test("company customers require only a name and preserve optional NTN on edits", () => {
  let s = m.saveContact(m.emptyStore(), "Customer", { id: "company", name: "  Hale Trading  ", phone: "", email: "", address: "" });
  assert.equal(s.customers[0].name, "Hale Trading");
  assert.equal(s.customers[0].ntn, "");
  s = m.saveContact(s, "Customer", { ...s.customers[0], ntn: " 0012345-6 " });
  assert.equal(s.customers.length, 1);
  assert.equal(s.customers[0].ntn, "0012345-6");
  s = m.saveContact(s, "Customer", { ...s.customers[0], ntn: "" });
  assert.equal(s.customers[0].ntn, "");
  assert.throws(() => m.saveContact(s, "Customer", { ...s.customers[0], name: " " }), /customer or company name/);
});
