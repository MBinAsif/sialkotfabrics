const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const m = require(process.env.STOCKWELL_MODEL);
const { getPaymentStatus, filterTrades, filterInventory, searchProducts } = require(path.join(process.env.STOCKWELL_TEST_DIR, "record-selectors.js"));
const { createReportData } = require(path.join(process.env.STOCKWELL_TEST_DIR, "reports.js"));
const { activityRecordSummary } = require(path.join(process.env.STOCKWELL_TEST_DIR, "notification-format.js"));
const { csvContent } = require(path.join(process.env.STOCKWELL_TEST_DIR, "downloads.js"));
const { buildReportPrintHtml, reportPrintFilters } = require(path.join(process.env.STOCKWELL_TEST_DIR, "report-print.js"));
const store = m.emptyStore();
store.products = [{ id: "rice", name: "Basmati Rice", sku: "RICE-01", barcode: "12345", category: "Grocery", cost: 60, price: 100, low: 3 }];
store.customers = [{ id: "customer", name: "Ayesha", phone: "", email: "", address: "" }];
store.suppliers = [{ id: "supplier", name: "Wholesale", phone: "", email: "", address: "" }];
const trade = (id, date, method, paid, contactId = "customer") => ({ id, number: `INV-${id}`, date, method, paid, contactId, lines: [{ productId: "rice", qty: 1, price: 100, cost: 60 }], discount: 0, tax: 0, head: "Sales" });
store.invoices = [trade("1", "2026-10-01", "Cash", 0), trade("2", "2026-10-06", "Bank", 50), trade("3", "2026-10-10", "Bank", 100), trade("4", "2026-09-30", "Bank", 50)];
store.purchases = [trade("5", "2026-10-06", "Bank", 50, "supplier")];
const filters = { query: "", from: "", to: "", status: "All", paymentMethod: "All" };

test("Trial Balance includes saved expenses in cleanup mode and uses the end date", () => {
  const s = m.emptyStore();
  s.inventoryExpenseOnlyMode = true;
  s.expenses = [
    {id:"nov",date:"2026-11-24",category:"Rent",head:"Expenses",amount:1000,method:"Cash",notes:""},
    {id:"dec",date:"2026-12-04",category:"Utilities",head:"Expenses",amount:200,method:"Cash",notes:""},
  ];
  const report = (from,to) => createReportData(s,{...filters,from,to,report:"Trial balance",reportContact:""});
  const november = report("2026-11-24","2026-11-30");
  assert.equal(november.rows.find(row=>row[1]==="Expenses")[3],1000);
  assert.equal(november.rows.find(row=>row[1]==="Cash")[4],1000);
  const december = report("2026-12-04","2026-12-04");
  assert.equal(december.rows.find(row=>row[1]==="Expenses")[3],1200);
  assert.equal(december.rows.find(row=>row[1]==="Cash")[4],1200);
  assert.deepEqual(report("","2026-12-04"),december);
  assert.equal(december.rows.reduce((sum,row)=>sum+Number(row[3])-Number(row[4]),0),0);
});

test("cleanup Trial Balance restores missing settlement head without reviving deleted test opening stock", () => {
  const s = m.emptyStore();
  s.inventoryExpenseOnlyMode = true;
  s.heads = ["Expenses", "Inventory", "Opening inventory equity"];
  s.products = [{id:"deleted",name:"Test",sku:"1",barcode:"",category:"General",cost:10,price:20,low:0,deletedAt:1}];
  s.movements = [{id:"m",productId:"deleted",qty:119,type:"Opening stock",date:"2026-12-03",reference:"OPENING-RESET",reason:"Cleanup",unitCost:10}];
  s.expenses = [{id:"expense",date:"2026-11-24",category:"Rent",head:"Expenses",amount:1000,method:"Cash",notes:""}];
  const before=JSON.stringify(s);
  const report=createReportData(s,{...filters,to:"2026-12-04",report:"Trial balance",reportContact:""});
  assert.equal(report.rows.find(row=>row[1]==="Expenses")[3],1000);
  assert.equal(report.rows.find(row=>row[1]==="Cash")[4],1000);
  assert.equal(report.rows.length,2);
  assert.equal(JSON.stringify(s),before);
  const {getReportStore}=require(path.join(process.env.STOCKWELL_TEST_DIR,"record-selectors.js"));
  s.inventoryExpenseOnlyMode=false;
  assert.equal(getReportStore(s).movements.length,1);
  s.inventoryExpenseOnlyMode=true;
  s.movements[0].reference="GENUINE-OPENING";
  assert.equal(getReportStore(s).movements.length,1);
});

test("current Inventory report excludes deleted catalog stock", () => {
  const s = m.emptyStore();
  const p = {id:"live",name:"Fabric",sku:"1",barcode:"",category:"Fabric",cost:10,price:20,low:1};
  s.products=[p,{...p,id:"deleted",sku:"2",deletedAt:1}];
  s.movements=s.products.map(p=>({id:p.id,productId:p.id,qty:5,date:"2026-12-03",type:"Opening stock",reference:"OPENING",reason:"Opening",unitCost:10}));
  const report=createReportData(s,{...filters,to:"2026-12-04",report:"Inventory report",reportContact:""});
  assert.equal(report.rows.length,1);
  assert.deepEqual(report.productIds,["live"]);
  assert.equal(report.rows[0][9],5);
});

test("dashboard retains saved expenses in cleanup mode and respects expense dates", () => {
  const { getDashboardStore } = require(path.join(process.env.STOCKWELL_TEST_DIR, "record-selectors.js"));
  const s = m.emptyStore();
  s.inventoryExpenseOnlyMode = true;
  s.expenses = [
    { id: "nov", date: "2026-11-24", category: "Rent", head: "Expenses", amount: 1000, method: "Cash", notes: "" },
    { id: "dec", date: "2026-12-04", category: "Utilities", head: "Expenses", amount: 200, method: "Cash", notes: "" },
  ];
  const dashboard = getDashboardStore(s);
  assert.equal(m.profit(dashboard).expenses, 1200);
  assert.equal(m.profit(dashboard, "2026-12-01", "2026-12-04").expenses, 200);
  assert.equal(m.profit(dashboard, "2026-12-01", "2026-12-04").net, -200);
  assert.equal(m.financialRows(dashboard).reduce((sum, row) => sum + row.cash, 0), -1200);
  assert.deepEqual(s.expenses, dashboard.expenses);
});

test("dashboard excludes deleted stock but retains its historical records and inactive catalog products", () => {
  const { getDashboardStore } = require(path.join(process.env.STOCKWELL_TEST_DIR, "record-selectors.js"));
  const s = m.emptyStore();
  const product = { id: "live", name: "Fabric", sku: "1", barcode: "", category: "Fabric", cost: 10, price: 20, low: 2 };
  s.products = [product, { ...product, id: "inactive", active: false }, { ...product, id: "deleted", deletedAt: 1 }];
  s.movements = s.products.map(p => ({ id: p.id, productId: p.id, qty: 5, type: "Opening stock", date: "2026-12-03", reference: "OPENING-RESET", reason: "Opening stock", unitCost: 10 }));
  s.inventoryExpenseOnlyMode = true;
  const dashboard = getDashboardStore(s);
  assert.equal(dashboard.products.length, 2);
  assert.equal(dashboard.products.reduce((sum, p) => sum + m.stock(dashboard, p.id) * p.cost, 0), 100);
  assert.equal(dashboard.movements.length, 3);
  assert.equal(s.products.length, 3);
  s.movements = [];
  const reset = getDashboardStore(s);
  assert.equal(reset.products.length, 2);
  assert.equal(reset.products.reduce((sum, p) => sum + m.stock(reset, p.id) * p.cost, 0), 0);
});

test("daily cash sheet includes every selected date and carries balances across inactive days", () => {
  const s = m.emptyStore();
  s.payments = [
    { id: "opening", date: "2026-09-30", kind: "Customer", amount: 100, method: "Cash", contactId: "customer", head: "Sales", notes: "" },
    { id: "receipt", date: "2026-10-02", kind: "Customer", amount: 50, method: "Cash", contactId: "customer", head: "Sales", notes: "" },
    { id: "payment", date: "2026-10-03", kind: "Supplier", amount: 20, method: "Cash", contactId: "supplier", head: "Purchases", notes: "" },
    { id: "later", date: "2026-10-09", kind: "Customer", amount: 999, method: "Cash", contactId: "customer", head: "Sales", notes: "" },
  ];
  s.dailyCloses = [{ id: "close", date: "2026-10-03", status: "closed", counted: 125, variance: -5 }];
  const options = { ...filters, report: "Daily cash sheet", reportContact: "", from: "2026-10-01", to: "2026-10-08" };
  const { rows } = createReportData(s, options);
  assert.equal(rows.length, 8);
  assert.deepEqual(rows[0], ["2026-10-01", 100, 0, 0, 100, "—", "—"]);
  assert.deepEqual(rows[1], ["2026-10-02", 100, 50, 0, 150, "—", "—"]);
  assert.deepEqual(rows[2], ["2026-10-03", 150, 0, 20, 130, 125, -5]);
  assert.deepEqual(rows[7], ["2026-10-08", 130, 0, 0, 130, "—", "—"]);
  assert.equal(createReportData(s, { ...options, from: options.to }).rows.length, 1);
  assert.deepEqual(createReportData(s, { ...options, from: "2026-10-09" }).rows, []);
});

test("daily cash sheet iterates through month and leap-year boundaries", () => {
  const { rows } = createReportData(m.emptyStore(), { ...filters, report: "Daily cash sheet", reportContact: "", from: "2028-02-28", to: "2028-03-01" });
  assert.deepEqual(rows.map(row => row[0]), ["2028-02-28", "2028-02-29", "2028-03-01"]);
});

test("daily cash sheet includes opening-balance adjustments in opening cash", () => {
  const s = m.emptyStore();
  s.accounts = [{ id: "cash", code: "1000", name: "Cash", parentId: "", type: "Asset", nature: "Debit", openingBalance: 50, openingDate: "2026-10-10", description: "" }];
  const { rows } = createReportData(s, { ...filters, report: "Daily cash sheet", reportContact: "", from: "2026-10-10", to: "2026-10-10" });
  assert.deepEqual(rows[0], ["2026-10-10", 50, 0, 0, 50, "—", "—"]);
});

test("activity notification summaries include current party names and record amounts", () => {
  const s = m.emptyStore();
  s.customers = [{ id: "customer", name: "Ayesha Textiles", phone: "", email: "", address: "" }];
  s.suppliers = [{ id: "supplier", name: "Glacier International", phone: "", email: "", address: "" }];
  const invoice = { id: "invoice", number: "INV-00015", contactId: "customer", lines: [{ productId: "rice", qty: 6, price: 150, cost: 100 }], discount: 0, tax: 0, paid: 900 };
  const invoiceSummary = activityRecordSummary(invoice, s);
  assert.match(invoiceSummary, /Customer: Ayesha Textiles/);
  assert.match(invoiceSummary, /Total:/);
  assert.match(invoiceSummary, /Paid:/);
  assert.match(invoiceSummary, /Due:/);
  const paymentSummary = activityRecordSummary({ id: "payment", contactId: "supplier", amount: 680 }, s);
  assert.match(paymentSummary, /Supplier: Glacier International/);
  assert.match(paymentSummary, /Amount:/);
  const expenseSummary = activityRecordSummary({ id: "expense", number: "EXP-00002", amount: 7 }, s);
  assert.match(expenseSummary, /Amount:/);
  const source = require("node:fs").readFileSync("components/stockwell/views/notifications-view.tsx", "utf8");
  assert.match(source, /activityRecordSummary\(record\.record, account\.store\)/);
  assert.match(source, /className="activity-record-summary"/);
});

test("trade search, status, method, and inclusive dates narrow the same list", () => {
  const selected = { ...filters, query: " ayesha ", status: "Partial", paymentMethod: "Bank", from: "2026-10-01", to: "2026-10-06" };
  assert.deepEqual(filterTrades(store, store.invoices, selected).map(t => t.id), ["2"]);
  assert.equal(filterTrades(store, store.invoices, { ...selected, paymentMethod: "Cash" }).length, 0);
  assert.equal(filterTrades(store, store.invoices, filters).length, 4);
});
test("inventory search, category, and status filters produce one shared summary set", () => {
  const s = m.emptyStore();
  s.products = [
    { id: "low-cloth", name: "Cotton cloth", sku: "C1", barcode: "", category: "Fabric", color: "Blue", gsm: 180, unit: "yard", cost: 10, price: 20, low: 5 },
    { id: "good-cloth", name: "Silk cloth", sku: "S1", barcode: "", category: "Fabric", unit: "piece", cost: 20, price: 30, low: 2 },
    { id: "empty-rice", name: "Rice", sku: "R1", barcode: "", category: "Grocery", cost: 5, price: 10, low: 4 },
  ];
  s.movements = [{ id: "low", productId: "low-cloth", date: "2026-10-01", qty: 4, type: "Opening", reference: "", reason: "" }, { id: "good", productId: "good-cloth", date: "2026-10-01", qty: 8, type: "Opening", reference: "", reason: "" }];
  assert.deepEqual(filterInventory(s, "", "Fabric", "All").map(p => p.id), ["low-cloth", "good-cloth"]);
  assert.deepEqual(filterInventory(s, "180 gsm", "Fabric", "Low Stock").map(p => p.id), ["low-cloth"]);
  assert.deepEqual(filterInventory(s, "cotton 180 blue", "Fabric", "All", "Blue", "180", "All").map(p => p.id), ["low-cloth"]);
  assert.deepEqual(filterInventory(s, "cloth", "All", "All", "All", "All", "yard").map(p => p.id), ["low-cloth"]);
  assert.deepEqual(filterInventory(s, "", "All", "All", "All", "All", "piece").map(p => p.id), ["good-cloth", "empty-rice"]);
  assert.deepEqual(filterInventory(s, "cloth", "All", "All", "Blue", "200", "All").map(p => p.id), []);
  assert.deepEqual(filterInventory(s, "", "All", "Out of stock").map(p => p.id), ["empty-rice"]);
});
test("inactive products are identifiable through an explicit inventory filter", () => {
  const s = m.emptyStore();
  s.products = [
    { id: "active", name: "Active item", sku: "A1", barcode: "", category: "General", cost: 1, price: 2, low: 0 },
    { id: "inactive", name: "Retired item", sku: "I1", barcode: "", category: "General", cost: 1, price: 2, low: 0, active: false },
  ];
  s.movements = [
    { id: "old-stock", productId: "inactive", date: "2026-10-01", qty: 4, type: "Opening", reference: "", reason: "" },
    { id: "active-stock", productId: "active", date: "2026-10-01", qty: 3, type: "Opening", reference: "", reason: "" },
  ];
  assert.deepEqual(filterInventory(s, "", "All", "All").map(product => product.id), ["active", "inactive"]);
  assert.deepEqual(filterInventory(s, "retired", "All", "Inactive").map(product => product.id), ["inactive"]);
  assert.deepEqual(filterInventory(s, "", "All", "In Stock").map(product => product.id), ["active"]);
});
test("inventory identifies products above their optional maximum-stock threshold", () => {
  const s = m.emptyStore();
  s.products = [
    { id: "over", name: "Overstocked", sku: "O1", barcode: "", category: "General", cost: 1, price: 2, low: 1, maximum: 5 },
    { id: "within", name: "Within maximum", sku: "W1", barcode: "", category: "General", cost: 1, price: 2, low: 1, maximum: 5 },
    { id: "unlimited", name: "No maximum", sku: "N1", barcode: "", category: "General", cost: 1, price: 2, low: 1 },
  ];
  s.movements = [
    { id: "over-stock", productId: "over", date: "2026-10-01", qty: 6, type: "Opening", reference: "", reason: "" },
    { id: "within-stock", productId: "within", date: "2026-10-01", qty: 5, type: "Opening", reference: "", reason: "" },
    { id: "unlimited-stock", productId: "unlimited", date: "2026-10-01", qty: 20, type: "Opening", reference: "", reason: "" },
  ];
  assert.deepEqual(filterInventory(s, "", "All", "Above maximum").map(product => product.id), ["over"]);
});
test("inventory low and maximum filters use per-location overrides and aggregate fallbacks", () => {
  const s = m.emptyStore();
  s.locations = [...s.locations, { id: "west", name: "West Store", active: true }];
  s.products = [
    { id: "item", name: "Item", sku: "I1", barcode: "", category: "General", cost: 2, price: 3, low: 10, maximum: 15, locationThresholds: { west: { low: 4 } } },
    { id: "over", name: "Over item", sku: "O1", barcode: "", category: "General", cost: 2, price: 3, low: 1, locationThresholds: { west: { maximum: 2 } } },
  ];
  s.movements = [
    { id: "main", productId: "item", locationId: "main", date: "2026-10-01", qty: 8, type: "Opening", reference: "", reason: "" },
    { id: "west", productId: "item", locationId: "west", date: "2026-10-01", qty: 3, type: "Opening", reference: "", reason: "" },
    { id: "over-west", productId: "over", locationId: "west", date: "2026-10-01", qty: 3, type: "Opening", reference: "", reason: "" },
  ];
  assert.deepEqual(filterInventory(s, "", "All", "In Stock").map(product => product.id), ["item", "over"]);
  assert.deepEqual(filterInventory(s, "", "All", "In Stock", "All", "All", "All", "west"), []);
  assert.deepEqual(filterInventory(s, "", "All", "Low Stock", "All", "All", "All", "west").map(product => product.id), ["item"]);
  assert.deepEqual(filterInventory(s, "", "All", "Above maximum", "All", "All", "All", "west").map(product => product.id), ["over"]);
  assert.deepEqual(filterInventory(s, "", "All", "Above maximum", "All", "All", "All", "main"), []);
});
test("single-product stock movement report filters dates while keeping historical running balance", () => {
  const s = structuredClone(store);
  s.products.push({ id: "silk", name: "Silk", sku: "SILK-1", barcode: "", category: "Fabric", cost: 5, price: 10, low: 0 });
  s.movements = [
    { id: "opening", productId: "rice", date: "2026-09-30", qty: 10, type: "Opening", reference: "", reason: "" },
    { id: "sale", productId: "rice", date: "2026-10-03", qty: -2, type: "Sale", reference: "INV-1", reason: "" },
    { id: "other", productId: "silk", date: "2026-10-04", qty: 5, type: "Opening", reference: "", reason: "" },
    { id: "later", productId: "rice", date: "2026-10-09", qty: -1, type: "Sale", reference: "INV-2", reason: "" },
  ];
  const result = createReportData(s, { ...filters, report: "Stock movement report", reportContact: "", reportProduct: "rice", from: "2026-10-01", to: "2026-10-06" });
  assert.deepEqual(result.rows, [["2026-10-03", "Basmati Rice", "Main Store", "Sale", -2, 8, "INV-1", ""]]);
  const view = require("node:fs").readFileSync("components/stockwell/views/reports-view.tsx", "utf8");
  assert.match(view, /Product stock history/);
  assert.match(view, /Print report/);
});

test("same-day stock movement balances follow posting time while the latest movement displays first", () => {
  const s = structuredClone(store);
  const date = "2026-11-27";
  s.movements = [
    { id: "purchase-first", productId: "rice", date, createdAt: 10, qty: 20, type: "Purchase", reference: "PUR-00001", reason: "" },
    { id: "sale-second", productId: "rice", date, createdAt: 20, qty: -8, type: "Sale", reference: "INV-00001", reason: "" },
    { id: "return-third", productId: "rice", date, createdAt: 30, qty: 9, type: "Sales return", reference: "INV-00001", reason: "" },
    { id: "damage-fourth", productId: "rice", date, createdAt: 40, qty: -2, type: "Damaged stock", reference: "Damage", reason: "" },
  ];
  const { rows } = createReportData(s, { ...filters, report: "Stock movement report", reportContact: "", reportProduct: "rice", from: date, to: date });
  assert.deepEqual(rows.map(row => [row[6], row[5]]), [
    ["Damage", 19],
    ["INV-00001", 21],
    ["INV-00001", 12],
    ["PUR-00001", 20],
  ]);
});
test("damage report lists damaged stock with recorded cost, unit, location and date/product filters", () => {
  const s = structuredClone(store);
  s.locations = [{ id: "main", name: "Main Store", active: true }, { id: "west", name: "West Store", active: true }];
  s.returns = [
    { id: "damage-old", number: "RTN-00001", date: "2026-10-01", createdAt: 10, kind: "Damaged stock", tradeId: "", productId: "rice", locationId: "main", qty: 2, amount: 0, cost: 60, reason: "Water damage" },
    { id: "sales-return", number: "RTN-00002", date: "2026-10-05", createdAt: 20, kind: "Sales return", tradeId: "1", productId: "rice", locationId: "main", qty: 1, amount: 100, cost: 60, reason: "Customer return" },
    { id: "damage-new", number: "RTN-00003", date: "2026-10-06", createdAt: 30, kind: "Damaged stock", tradeId: "", productId: "rice", locationId: "west", qty: 3, amount: 0, cost: 62.5, reason: "Torn fabric" },
    { id: "damage-later", number: "RTN-00004", date: "2026-10-10", createdAt: 40, kind: "Damaged stock", tradeId: "", productId: "rice", locationId: "main", qty: 5, amount: 0, cost: 60, reason: "Later damage" },
  ];
  const options = { ...filters, report: "Damage report", reportContact: "", reportProduct: "", from: "2026-10-01", to: "2026-10-06" };
  const result = createReportData(s, options);
  assert.deepEqual(result.columns, ["Damage", "Date", "Product", "Location", "Quantity", "Unit", "Recorded unit cost", "Damage value", "Reason"]);
  assert.deepEqual(result.rows.map(row => [row[0], row[3], row[4], row[7]]), [["RTN-00003", "West Store", 3, 187.5], ["RTN-00001", "Main Store", 2, 120]]);
  assert.deepEqual(result.productIds, ["rice", "rice"]);
  const filtered = createReportData(s, { ...options, reportProduct: "rice", query: "Water damage" });
  assert.deepEqual(filtered.rows.map(row => row[0]), ["RTN-00001"]);
  const view = require("node:fs").readFileSync("components/stockwell/views/reports-view.tsx", "utf8");
  assert.match(view, /"Damage report"/);
  assert.match(view, /Recorded damage value/);
});
test("report print filters include only active values for the selected report", () => {
  const input = {
    expenseCategory: "Utilities", contactId: "customer", productId: "product", locationId: "west",
    customers: [{ id: "customer", name: "A Customer" }],
    suppliers: [{ id: "supplier", name: "A Supplier" }],
    products: [{ id: "product", name: "Cotton", sku: "C-1" }],
    locations: [{ id: "west", name: "West Store" }],
  };
  assert.deepEqual(reportPrintFilters({ ...input, report: "Inventory report" }), ["Product: Cotton · C-1", "Location: West Store"]);
  assert.deepEqual(reportPrintFilters({ ...input, report: "Damage report" }), ["Product: Cotton · C-1", "Location: West Store"]);
  assert.deepEqual(reportPrintFilters({ ...input, report: "Inventory report", products: [{ id: "product", name: "Cotton" }] }), ["Product: Cotton", "Location: West Store"]);
  assert.deepEqual(reportPrintFilters({ ...input, report: "Expense report" }), ["Category: Utilities"]);
  assert.deepEqual(reportPrintFilters({ ...input, report: "Supplier ledger", contactId: "supplier" }), ["Supplier: A Supplier"]);
  assert.deepEqual(reportPrintFilters({ ...input, report: "Cash-in-hand report" }), []);
});
test("report print preview escapes data and includes dates, summary and empty states", () => {
  const html = buildReportPrintHtml({
    report: '<img src=x onerror="alert(1)">', from: "2026-10-01", to: "",
    filters: ["Location: <West & North>"], columns: ["Product <name>", "Stock"],
    rows: [["<script>alert('row')</script>", 4]], summary: [{ label: "Total <items>", value: "& 4" }],
  });
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
  assert.ok(html.includes("Location: &lt;West &amp; North&gt;"));
  assert.ok(html.includes("Product &lt;name&gt;"));
  assert.ok(html.includes("&lt;script&gt;alert(&#39;row&#39;)&lt;/script&gt;"));
  assert.ok(html.includes("Total &lt;items&gt;"));
  assert.ok(html.includes("<strong>&amp; 4</strong>"));
  assert.ok(html.includes("From: 2026-10-01"));
  assert.ok(html.includes("To: Any date"));
  assert.ok(html.includes('aria-label="Report summary"'));
  assert.ok(!html.includes("<script>alert('row')</script>"));
  const empty = buildReportPrintHtml({ report: "Empty", from: "", to: "", filters: [], columns: [], rows: [], summary: [] });
  assert.ok(empty.includes('colspan="1">No records match this report.'));
  assert.ok(empty.includes("Applied filters:</strong>None"));
  const view = require("node:fs").readFileSync("components/stockwell/views/reports-view.tsx", "utf8");
  assert.match(view, /if \(!popup\)\s*\{\s*window\.alert\("Allow pop-ups to print this report\."\)/);
  assert.match(view, /popup\.document\.write\(html\)/);
});
test("inventory print previews describe the dates used by each report", () => {
  const input = { from: "2026-10-01", to: "2026-10-05", filters: [], columns: [], rows: [], summary: [] };
  const inventory = buildReportPrintHtml({ ...input, report: "Inventory report" });
  assert.match(inventory, /Recorded stock value as of: 2026-10-05/);
  assert.doesNotMatch(inventory, /2026-10-01/);
  const aging = buildReportPrintHtml({ ...input, report: "Stock aging report" });
  assert.match(aging, /As of: 2026-10-05/);
  assert.doesNotMatch(aging, /2026-10-01/);
  const currentAging = buildReportPrintHtml({ ...input, report: "Stock aging report", to: "" });
  assert.ok(currentAging.includes(`As of: ${m.today()}`));
  const stock = buildReportPrintHtml({ ...input, report: "Stock report", to: "2026-10-05", columns: ["Product", "Stock value"], rows: [["Cotton", "Rs 500"]], summary: [{ label: "Current stock value", value: "Rs 500" }] });
  assert.ok(stock.includes(`Current stock value as of: ${m.today()}`));
  assert.ok(stock.includes("Current stock value"));
  assert.ok(stock.includes("Rs 500"));
  const inventoryView = require("node:fs").readFileSync("components/stockwell/views/inventory-view.tsx", "utf8");
  assert.match(inventoryView, /Print Stock/);
  assert.match(inventoryView, /report: "Stock report"/);
});
test("cash-sale report contains only fully paid cash bills", () => {
  const s = structuredClone(store);
  s.invoices = [trade("cash-paid", "2026-10-10", "Cash", 100), trade("cash-unpaid", "2026-10-10", "Cash", 0), trade("cash-partial", "2026-10-10", "Cash", 50)];
  const result = createReportData(s, { ...filters, to: "2026-10-10", report: "Cash-sale report", reportContact: "" });
  assert.deepEqual(result.rows.map(row => row[0]), ["INV-cash-paid"]);
  assert.ok(!result.columns.includes("Balance"));
  assert.equal(result.rows[0].length, result.columns.length);
});
test("inventory, movement, and aging reports calculate balances independently by location", () => {
  const s = structuredClone(store);
  s.locations = [...(s.locations || []), { id: "west", name: "West Store", active: true }];
  s.movements = [
    { id: "main-in", productId: "rice", locationId: "main", date: "2026-10-01", qty: 10, type: "Opening stock", reference: "", reason: "" },
    { id: "west-in", productId: "rice", locationId: "west", date: "2026-10-01", qty: 4, type: "Stock in", reference: "", reason: "" },
    { id: "west-out", productId: "rice", locationId: "west", date: "2026-10-02", qty: -1, type: "Sale", reference: "INV-W", reason: "" },
  ];
  s.products = s.products.map(product => product.id === "rice" ? { ...product, maximum: 10, locationThresholds: { west: { low: 4 } } } : product);
  const inventory = createReportData(s, { ...filters, report: "Inventory report", reportContact: "", reportProduct: "rice", reportLocation: "west" });
  assert.equal(inventory.rows[0][inventory.columns.indexOf("Stock")], 3);
  assert.equal(inventory.rows[0][inventory.columns.indexOf("Inventory value")], 180);
  assert.equal(inventory.rows[0][inventory.columns.indexOf("Low-stock threshold")], 4);
  assert.equal(inventory.rows[0][inventory.columns.indexOf("Maximum-stock threshold")], 10);
  const ledger = createReportData(s, { ...filters, report: "Stock movement report", reportContact: "", reportProduct: "rice", reportLocation: "west", from: "2026-10-01", to: "2026-10-05" });
  assert.deepEqual(ledger.rows.map(row => [row[2], row[4], row[5]]), [["West Store", -1, 3], ["West Store", 4, 4]]);
  const aging = createReportData(s, { ...filters, report: "Stock aging report", reportContact: "", reportProduct: "rice", reportLocation: "west", to: "2026-10-05" });
  assert.deepEqual(aging.rows[0].slice(2, 6), ["West Store", 3, "2026-10-01", 4]);
  const aggregate = createReportData(s, { ...filters, report: "Stock movement report", reportContact: "", reportProduct: "rice", from: "2026-10-02", to: "2026-10-05" });
  assert.equal(aggregate.rows[0][5], 13);
});

test("inventory report carries each product unit instead of summing unlike quantities", () => {
  const s = structuredClone(store);
  s.products[0].unit = "yard";
  s.products.push({ id: "buttons", name: "Buttons", sku: "BTN-1", barcode: "", category: "Notions", unit: "piece", cost: 1, price: 2, low: 0 });
  s.movements = [
    { id: "fabric", productId: "rice", date: "2026-10-01", qty: 4, type: "Opening stock" },
    { id: "buttons", productId: "buttons", date: "2026-10-01", qty: 7, type: "Opening stock" },
  ];
  const { columns, rows } = createReportData(s, { ...filters, report: "Inventory report", reportContact: "", to: "2026-10-10" });
  assert.equal(rows[0][columns.indexOf("Unit")], "yard");
  assert.equal(rows[1][columns.indexOf("Unit")], "piece");
  assert.match(require("node:fs").readFileSync("components/stockwell/views/reports-view.tsx", "utf8"), /Stock by unit/);
});
test("trade search matches references and product names, with open-ended date ranges", () => {
  assert.deepEqual(filterTrades(store, store.invoices, { ...filters, query: "INV-3" }).map(t => t.id), ["3"]);
  const corrected = { ...trade("corrected", "2026-10-10", "Cash", 100), number: "INV-00016", previousNumbers: ["INV-00015"] };
  assert.deepEqual(filterTrades(store, [corrected], { ...filters, query: "INV-00015" }).map(t => t.id), ["corrected"]);
  assert.equal(filterTrades(store, store.invoices, { ...filters, query: "BASMATI", from: "2026-10-06" }).length, 2);
  assert.equal(filterTrades(store, store.invoices, { ...filters, to: "2026-10-01" }).length, 2);
});
test("purchase filtering searches suppliers and reports reuse combined filters", () => {
  const selected = { ...filters, query: "wholesale", paymentMethod: "Bank", status: "Partial" };
  assert.deepEqual(filterTrades(store, store.purchases, selected, true).map(t => t.id), ["5"]);
  assert.equal(createReportData(store, { ...selected, report: "Purchase report", reportContact: "" }).rows.length, 1);
});
test("purchase search includes the resolved Prepared by name", () => {
  const purchase = { ...store.purchases[0], createdBy: "member-1", createdByName: "Omer" };
  const selected = { ...filters, query: "Omer", preparerName: trade => trade.createdByName };
  assert.deepEqual(filterTrades(store, [purchase], selected, true).map(item => item.id), ["5"]);
});
test("supplier ledger follows international AP format without non-ledger product line items", () => {
  const options = { ...filters, report: "Supplier ledger", reportContact: "supplier" };
  const result = createReportData(store, options);
  assert.deepEqual(result.columns, ["Date", "Reference", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"]);
  assert.equal(result.rows.filter(row => row[2] === "Product purchased").length, 0);
  assert.ok(result.rows.some(row => row[2] === "Purchase invoice"));
});
test("supplier ledger CSV carries reference, particulars, debit, credit, and Dr/Cr balance values", () => {
  const s = structuredClone(store);
  s.purchases = [{ id: "csv-purchase", number: "PUR-00009", date: "2026-10-10", contactId: "supplier", lines: [{ productId: "rice", qty: 1, price: 100, cost: 60 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Purchases", status: "posted" }];
  s.payments = [{ id: "csv-payment", date: "2026-10-10", kind: "Supplier", contactId: "supplier", tradeId: "csv-purchase", amount: 40, method: "Cash", head: "Supplier payments", notes: "Test settlement" }];
  const report = createReportData(s, { ...filters, report: "Supplier ledger", reportContact: "supplier", to: "2026-10-10" });
  const text = csvContent(report.columns, report.rows);
  assert.match(text, /PUR-00009/);
  assert.match(text, /Purchase invoice/);
  assert.match(text, /Payment made/);
  assert.match(text, /"100"/);
  assert.match(text, /"40"/);
  assert.match(text, /"60"/);
  assert.match(text, /Cr/);
});
test("product search matches name, SKU, barcode, category, and clears to all products", () => {
  for (const query of ["basmati", "rice-01", "12345", "grocery", ""]) assert.equal(searchProducts(store.products, query).length, 1);
  for (const query of ["rice 01", "RICE01", "basmatí"]) assert.equal(searchProducts(store.products, query).length, 1);
  assert.equal(searchProducts(store.products, "missing").length, 0);
});

test("billing search can find a company's optional NTN without changing legacy customers", () => {
  const companyStore = { ...store, customers: [{ ...store.customers[0], ntn: "0012345-6" }] };
  assert.equal(filterTrades(companyStore, companyStore.invoices, { ...filters, query: "0012345-6" }).length, 4);
  assert.equal(filterTrades(store, store.invoices, { ...filters, query: "0012345-6" }).length, 0);
});

for (const supplier of [false, true]) {
  const kind = supplier ? "Supplier" : "Customer";
  const report = supplier ? "Payables report" : "Receivables report";
  const ledger = supplier ? "Supplier ledger" : "Customer ledger";
  const fixture = () => {
    const s = structuredClone(store);
    const bill = trade("due", "2026-10-01", "Cash", 0, supplier ? "supplier" : "customer");
    s.invoices = supplier ? [] : [bill];
    s.purchases = supplier ? [bill] : [];
    s.payments = [{ id: "payment", date: "2026-10-02", kind, contactId: bill.contactId, tradeId: bill.id, amount: 100, method: "Cheque", head: "Bank", notes: "", chequeStatus: "pending", chequeDate: "2026-10-03" }];
    return { s, bill };
  };
  test(`${kind} ledger excludes pending, bounced, and unconfirmed cheques`, () => {
    for (const status of ["pending", "bounced", undefined]) {
      const { s, bill } = fixture();
      s.payments[0].chequeStatus = status;
      const rows = createReportData(s, { ...filters, report: ledger, reportContact: "" }).rows;
      assert.equal(rows.filter(row => row[3] !== "Product purchased").length, 1);
      assert.equal(rows.find(row => row[3] !== "Product purchased")[6], 100);
      assert.equal(m.balance(s, bill), 100);
      assert.equal(getPaymentStatus(s, bill), "Unpaid");
    }
  });
  test(`${kind} clearance preserves receipt date and settles on clearance date`, () => {
    const { s, bill } = fixture();
    const cleared = m.clearCheque(s, "payment");
    assert.equal(getPaymentStatus(cleared, bill), "Paid");
    assert.equal(cleared.payments[0].date, "2026-10-02");
    assert.equal(cleared.payments[0].clearedDate, m.today());
    cleared.payments[0].clearedDate = "2026-10-10";
    const before = createReportData(cleared, { ...filters, to: "2026-10-09", status: "Unpaid", report, reportContact: "" }).rows;
    assert.equal(before[0][8], 0);
    assert.equal(before[0][9], 100);
    assert.equal(createReportData(cleared, { ...filters, to: "2026-10-10", report, reportContact: "" }).rows.length, 0);
    const rows = createReportData(cleared, { ...filters, report: ledger, reportContact: "" }).rows;
    const settled = rows.find(row => row[3] === (supplier ? "Payment made" : "Payment received"));
    assert.equal(settled[0], "2026-10-10");
    assert.equal(settled[6], m.balance(cleared, bill));
    assert.equal(m.financialRows(cleared).find(r => r.type === `${kind} payment`).date, "2026-10-10");
  });
  test(`${kind} outstanding uses dated payments and returns with inclusive cutoff`, () => {
    const { s } = fixture();
    s.payments = [{ ...s.payments[0], method: "Cash", chequeStatus: undefined, amount: 30, date: "2026-10-05" }];
    s.returns = [{ id: "return", tradeId: "due", date: "2026-10-08", amount: 20, kind: supplier ? "Purchase return" : "Sales return" }];
    const row = to => createReportData(s, { ...filters, to, report, reportContact: "" }).rows[0];
    assert.deepEqual(row("2026-10-04").slice(7, 10), [0, 0, 100]);
    assert.deepEqual(row("2026-10-05").slice(7, 10), [0, 30, 70]);
    assert.deepEqual(row("2026-10-08").slice(7, 10), [20, 30, 50]);
    assert.deepEqual(row("").slice(7, 10), [20, 30, 50]);
  });
  test(`${kind} legacy cleared cheques retain their recorded settlement date`, () => {
    const { s } = fixture();
    s.payments[0].chequeStatus = "cleared";
    assert.equal(createReportData(s, { ...filters, to: "2026-10-01", report, reportContact: "" }).rows[0][9], 100);
    assert.equal(createReportData(s, { ...filters, to: "2026-10-02", report, reportContact: "" }).rows.length, 0);
  });
}


test("customer business report totals posted bills, returns and settled payments by customer", () => {
  const s = structuredClone(store);
  s.invoices.push({ ...trade("draft", "2026-10-06", "Cash", 0), status: "draft" });
  s.returns.push({ id: "return", tradeId: "2", kind: "Sales return", date: "2026-10-07", amount: 20, lines: [] });
  const result = createReportData(s, { ...filters, from: "2026-10-01", to: "2026-10-10", report: "Customer business report", reportContact: "" });
  assert.deepEqual(result.customerIds, ["customer"]);
  assert.deepEqual(result.rows[0].slice(1), [3, 300, 20, 280, 150, 130, 0]);
  assert.equal(createReportData(s, { ...filters, report: "Customer business report", reportContact: "other" }).rows.length, 0);
  for (const report of ["Sales report", "Billing report"]) {
    assert.deepEqual(createReportData(s, { ...filters, report, reportContact: "" }).customerIds, ["customer", "customer", "customer", "customer"]);
  }
});

test("selected customer total includes opening debt and ignores text search and future entries", () => {
  const result = createReportData(store, { ...filters, from: "2026-10-01", to: "2026-10-06", query: "INV-2", report: "Customer ledger", reportContact: "customer" });
  assert.deepEqual(result.contactSummary, { business: 200, payments: 50, outstanding: 200 });
  assert.equal(result.rows.at(-1)[5], 200);
  assert.equal(result.rows.at(-1)[6], "Dr");
  const empty = createReportData(store, { ...filters, report: "Customer ledger", reportContact: "other" });
  assert.deepEqual(empty.contactSummary, { business: 0, payments: 0, outstanding: 0 });
});

test("customer opening balances appear in ledgers and carry forward as Balance b/f", () => {
  const s = structuredClone(store);
  s.customers[0].openingBalance = 75;
  s.customers[0].openingBalanceDate = "2026-09-29";
  const allTime = createReportData(s, { ...filters, report: "Customer ledger", reportContact: "customer" });
  const opening = allTime.rows.find(row => row[2] === "Opening balance");
  assert.ok(opening);
  assert.equal(opening[0], "2026-09-29");
  assert.equal(opening[5], 75);
  assert.equal(opening[6], "Dr");
  const period = createReportData(s, { ...filters, from: "2026-10-01", to: "2026-10-06", report: "Customer ledger", reportContact: "customer" });
  assert.equal(period.rows[0][2], "Balance b/f");
  assert.equal(period.rows[0][5], 125);
  assert.equal(period.rows[0][6], "Dr");
  assert.equal(period.rows.at(-1)[5], 275);
  assert.equal(period.rows.at(-1)[6], "Dr");
  assert.deepEqual(period.contactSummary, { business: 200, payments: 50, outstanding: 275 });
  const beforeOpening = createReportData(s, { ...filters, to: "2026-09-28", report: "Customer ledger", reportContact: "customer" });
  assert.deepEqual(beforeOpening.contactSummary, { business: 0, payments: 0, outstanding: 0 });
  const futureOpening = { ...structuredClone(store), customers: [{ ...store.customers[0], openingBalance: 500, openingBalanceDate: "2099-01-01" }] };
  assert.equal(m.contactBalance(futureOpening, "Customer", "customer"), m.contactBalance(store, "Customer", "customer"));
});

test("receivable opening credit stays signed and is not mislabeled as a return", () => {
  const s = structuredClone(store);
  s.customers[0].openingBalance = -100;
  s.customers[0].openingBalanceDate = "2026-10-01";
  const { rows } = createReportData(s, { ...filters, report: "Receivables report", reportContact: "customer", to: "2026-10-10" });
  const opening = rows.find(row => row[0] === "OPENING");
  assert.ok(opening);
  assert.equal(opening[3], -100);
  assert.equal(opening[6], -100);
  assert.equal(opening[7], 0);
  assert.equal(opening[9], -100);
});

test("payment report includes bill-time receipts and supports customer-name search", () => {
  const s = structuredClone(store);
  s.invoices = [{ ...trade("paid-at-create", "2026-10-10", "Cash", 40), status: "posted", paymentVoucherNumber: "CRV-00001" }];
  const result = createReportData(s, { ...filters, query: "Ayesha", report: "Payment report", reportContact: "" });
  assert.deepEqual(result.rows, [["2026-10-10", "Customer", 40, "Cash", "—", "Collected at INV-paid-at-create"]]);
});

test("sales and expense reports search by product name and expense reference", () => {
  const s = structuredClone(store);
  s.invoices = [{ ...trade("find-product", "2026-10-10", "Cash", 0), status: "posted" }];
  s.expenses = [{ id: "expense", number: "EXP-REF-123", date: "2026-10-10", category: "Office", head: "Expenses", amount: 5, method: "Cash", notes: "" }];
  assert.equal(createReportData(s, { ...filters, query: "Basmati", report: "Sales report", reportContact: "" }).rows.length, 1);
  assert.equal(createReportData(s, { ...filters, query: "EXP-REF-123", report: "Expense report", reportContact: "" }).rows.length, 1);
});

test("cleared customer cheques forwarded to a supplier appear in that supplier ledger", () => {
  const s = structuredClone(store);
  s.payments = [{ id: "forwarded-source", date: "2026-10-10", clearedDate: "2026-10-12", kind: "Customer", contactId: "", tradeId: "walkin-invoice", amount: 10625, method: "Cheque", head: "Bank", notes: "", chequeNumber: "asdas", chequeStatus: "cleared" }];
  s.crossCheques = [{ id: "forwarded", sourcePaymentId: "forwarded-source", date: "2026-10-10", customerId: "", destinationKind: "Supplier", destinationId: "supplier", destinationName: "Wholesale", amount: 10625, status: "cleared", notes: "" }];
  const result = createReportData(s, { ...filters, report: "Supplier ledger", reportContact: "supplier" });
  const payment = result.rows.find(row => row[2] === "Forwarded customer cheque");
  assert.ok(payment);
  assert.equal(payment[0], "2026-10-12");
  assert.equal(payment[1], "asdas");
  assert.equal(payment[3], 10625);
});

test("product report reconciles invoice discounts and returns to net sales and cost", () => {
  const s = structuredClone(store);
  s.invoices = [{ ...trade("net", "2026-10-10", "Cash", 0), discount: 20,
    lines: [{ productId: "rice", qty: 2, price: 100, cost: 60, discount: 20 }] }];
  s.returns = [{ id: "return", tradeId: "net", productId: "rice", kind: "Sales return",
    date: "2026-10-11", qty: 1, amount: 80, cost: 60, reason: "Returned" }];
  const { columns, rows } = createReportData(s, { ...filters, report: "Product & inventory report", reportContact: "", from: "2026-10-10", to: "2026-10-11" });
  assert.deepEqual(["Sold quantity", "Sales", "Cost of goods sold", "Gross profit"].map(label => rows[0][columns.indexOf(label)]), [1, 80, 60, 20]);
});

test("product report uses quantity weighted cost for multiple rates on the latest purchase", () => {
  const s = structuredClone(store);
  s.purchases = [{ ...trade("weighted", "2026-10-06", "Cash", 0, "supplier"),
    lines: [{ productId: "rice", qty: 3, price: 40, cost: 40 }, { productId: "rice", qty: 1, price: 80, cost: 80 }] }];
  const { columns, rows } = createReportData(s, { ...filters, report: "Product & inventory report", reportContact: "", from: "2026-10-01", to: "2026-10-10" });
  assert.equal(rows[0][columns.indexOf("Latest period cost")], 50);
});

test("stock aging at a historical cutoff excludes later receipts and exhausted stock", () => {
  const s = structuredClone(store);
  s.movements = [
    { id: "old", productId: "rice", date: "2026-10-01", qty: 4 },
    { id: "sold", productId: "rice", date: "2026-10-02", qty: -4 },
    { id: "restock", productId: "rice", date: "2026-10-03", qty: 2 },
    { id: "later", productId: "rice", date: "2026-10-10", qty: 8 },
  ];
  const { rows } = createReportData(s, { ...filters, report: "Stock aging report", reportContact: "", to: "2026-10-05" });
  assert.deepEqual(rows[0].slice(3, 6), [2, "2026-10-03", 2]);
});

test("product report allocates the invoice discount across product lines after line discounts", () => {
  const s = structuredClone(store);
  s.products.push({ ...s.products[0], id: "silk", sku: "SILK", name: "Silk" });
  s.invoices = [{ ...trade("split", "2026-10-06", "Cash", 0), discount: 30, lines: [
    { productId: "rice", qty: 1, price: 100, discount: 20, cost: 60 },
    { productId: "silk", qty: 1, price: 40, cost: 15 },
  ] }];
  const { columns, rows } = createReportData(s, { ...filters, report: "Product & inventory report", reportContact: "" });
  assert.deepEqual(Object.fromEntries(rows.map(row => [row[0], row[columns.indexOf("Sales")]])), { "RICE-01": 60, SILK: 30 });
});

test("product report counts a taxed return in its own period without sales tax", () => {
  const s = structuredClone(store);
  s.invoices = [{ ...trade("taxed", "2026-10-06", "Cash", 0), tax: 10 }];
  s.returns = [{ id: "return", tradeId: "taxed", productId: "rice", kind: "Sales return",
    date: "2026-10-11", qty: 1, amount: 110, cost: 60, reason: "Returned" }];
  const { columns, rows } = createReportData(s, { ...filters, report: "Product & inventory report", reportContact: "", from: "2026-10-11", to: "2026-10-11" });
  assert.deepEqual(["Sold quantity", "Sales", "Cost of goods sold", "Gross profit"].map(label => rows[0][columns.indexOf(label)]), [-1, -100, -60, -40]);
});

test("product report carries the weighted prior cost into a period without purchases", () => {
  const s = structuredClone(store);
  s.purchases = [{ ...trade("prior", "2026-10-06", "Cash", 0, "supplier"), lines: [
    { productId: "rice", qty: 3, price: 40 }, { productId: "rice", qty: 1, price: 80 },
  ] }];
  const { columns, rows } = createReportData(s, { ...filters, report: "Product & inventory report", reportContact: "", from: "2026-10-10", to: "2026-10-15" });
  assert.deepEqual(["Cost before period", "Latest period cost", "Cost change", "Price trend"].map(label => rows[0][columns.indexOf(label)]), [50, 50, 0, "No purchase in period"]);
});

test("product cost trend does not present editable current cost as historical purchase data", () => {
  const s = structuredClone(store);
  s.products[0].cost = 999;
  s.purchases = [];
  const { columns, rows } = createReportData(s, { ...filters, report: "Product & inventory report", reportContact: "", from: "2026-10-10", to: "2026-10-15" });
  assert.deepEqual(["Cost before period", "Latest period cost", "Cost change", "Price trend"].map(label => rows[0][columns.indexOf(label)]), ["—", "—", "—", "No purchase in period"]);
});

test("stock aging preserves the oldest partially consumed receipt", () => {
  const s = structuredClone(store);
  s.movements = [
    { id: "old", productId: "rice", date: "2026-10-01", qty: 4 },
    { id: "sold", productId: "rice", date: "2026-10-02", qty: -3 },
    { id: "restock", productId: "rice", date: "2026-10-03", qty: 2 },
  ];
  const { rows } = createReportData(s, { ...filters, report: "Stock aging report", reportContact: "", to: "2026-10-05" });
  assert.deepEqual(rows[0].slice(3, 6), [3, "2026-10-01", 4]);
});

test("stock aging preserves original receipt age across location transfers", () => {
  const s = structuredClone(store);
  s.locations = [{ id: "main", name: "Main Store", active: true }, { id: "west", name: "West Store", active: true }];
  s.stockTransfers = [{ id: "transfer", date: "2026-10-03", productId: "rice", fromLocationId: "main", toLocationId: "west", qty: 4, reason: "Move stock", outMovementId: "out", inMovementId: "in", createdAt: 3 }];
  s.movements = [
    { id: "receipt", productId: "rice", locationId: "main", date: "2026-10-01", createdAt: 1, qty: 4, type: "Opening stock" },
    { id: "out", productId: "rice", locationId: "main", date: "2026-10-03", createdAt: 3, qty: -4, type: "Stock transfer", reference: "transfer" },
    { id: "in", productId: "rice", locationId: "west", date: "2026-10-03", createdAt: 3, qty: 4, type: "Stock transfer", reference: "transfer" },
  ];
  const { rows } = createReportData(s, { ...filters, report: "Stock aging report", reportContact: "", reportLocation: "west", to: "2026-10-05" });
  assert.deepEqual(rows[0].slice(3, 6), [4, "2026-10-01", 4]);
});

test("stock aging values historical stock at purchase costs available by the cutoff", () => {
  const s = structuredClone(store);
  s.products[0].cost = 999;
  s.purchases = [{ ...trade("historical-cost", "2026-10-01", "Cash", 0, "supplier"), lines: [
    { productId: "rice", qty: 2, price: 40, cost: 40 },
    { productId: "rice", qty: 2, price: 60, cost: 60 },
  ] }];
  s.movements = [{ id: "opening", productId: "rice", date: "2026-10-01", qty: 4 }];
  const { rows } = createReportData(s, { ...filters, report: "Stock aging report", reportContact: "", to: "2026-10-05" });
  assert.equal(rows[0][6], 200);
});

test("inventory valuation, Stock Aging, Accounts Heads, P&L and product COGS reconcile legacy movements", () => {
  const s = structuredClone(store);
  const date = "2026-10-10";
  s.products = s.products.map(product => product.id === "rice" ? { ...product, cost: 93.33 } : product);
  s.purchases = [{ id: "discounted-purchase", number: "PUR-DISCOUNT", date: "2026-10-05", contactId: "supplier", lines: [
    { productId: "rice", qty: 3, price: 100, cost: 100 },
  ], discount: 20, tax: 0, paid: 0, method: "Cash", head: "Purchases", status: "posted" }];
  s.invoices = [{ id: "legacy-sale", number: "INV-LEGACY", date: "2026-10-06", contactId: "customer", lines: [
    { productId: "rice", qty: 1, price: 150, cost: 100 },
  ], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Sales", status: "posted" }];
  s.movements = [
    { id: "discounted-purchase-movement", productId: "rice", date: "2026-10-05", qty: 3, unitCost: 93.33, type: "Purchase", reference: "PUR-DISCOUNT" },
    { id: "legacy-sale-movement", productId: "rice", date: "2026-10-06", qty: -1, type: "Sale", reference: "INV-LEGACY" },
  ];
  const options = { ...filters, reportContact: "", reportProduct: "", reportLocation: "", to: date };
  const inventory = createReportData(s, { ...options, report: "Inventory report" });
  const aging = createReportData(s, { ...options, report: "Stock aging report" });
  const accountHeads = createReportData(s, { ...options, report: "Accounts Head report", query: "Inventory" });
  const product = createReportData(s, { ...options, report: "Product & inventory report" });
  assert.equal(inventory.rows[0][inventory.columns.indexOf("Inventory value")], 180);
  assert.equal(aging.rows[0][aging.columns.indexOf("Stock value")], 180);
  assert.equal(accountHeads.rows.find(row => row[0] === "Inventory")[2], 180);
  assert.equal(m.profit(s, "", date).cogs, 100);
  assert.equal(product.rows[0][product.columns.indexOf("Cost of goods sold")], 100);
});

test("purchase valuation matches repeated product movements to their individual discounted lines", () => {
  const s = structuredClone(store);
  s.products = s.products.map(product => product.id === "rice" ? { ...product, cost: 0 } : product);
  s.purchases = [{ id: "multi-line-purchase", number: "PUR-MULTI", date: "2026-10-05", createdAt: 100, contactId: "supplier", lines: [
    { productId: "rice", qty: 1, price: 100, discount: 20, cost: 80 },
    { productId: "rice", qty: 1, price: 100, cost: 100 },
  ], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Purchases", status: "posted" }];
  s.movements = [
    { id: "first-line", productId: "rice", date: "2026-10-05", createdAt: 100, qty: 1, unitCost: 80, type: "Purchase", reference: "PUR-MULTI" },
    { id: "second-line", productId: "rice", date: "2026-10-05", createdAt: 100, qty: 1, unitCost: 100, type: "Purchase", reference: "PUR-MULTI" },
  ];
  assert.equal(m.stockMovementUnitCost(s, s.movements[0]), 80);
  assert.equal(m.stockMovementUnitCost(s, s.movements[1]), 100);
  assert.equal(m.inventoryValue(s, "rice", "2026-10-05"), 180);
});

test("legacy refund references resolve repeated product and date entries one-to-one", () => {
  const productId = "12345678-1234-1234-1234-123456789abc";
  const payment = { id: "refund", kind: "Customer", amount: -20, date: "2026-10-05", tradeId: "invoice", notes: `Automatic refund for return ${productId}, ${productId}` };
  const returns = [
    { id: "return-a", number: "RTN-00001", kind: "Sales return", tradeId: "invoice", productId, date: "2026-10-05", createdAt: 1 },
    { id: "return-b", number: "RTN-00002", kind: "Sales return", tradeId: "invoice", productId, date: "2026-10-05", createdAt: 2 },
  ];
  assert.equal(m.returnNotesWithNumbers(payment, returns, true), "Automatic refund for return RTN-00001, RTN-00002");
});

test("partner capital report exposes partner balances only to an owner", () => {
  const s = structuredClone(store);
  s.partners = [{ id: "capital", date: "2026-10-10", partner: "Owner Partner", kind: "Contribution", amount: 500, method: "Cash", notes: "capital" }];
  const options = { ...filters, report: "Partner capital report", reportContact: "" };
  assert.deepEqual(createReportData(s, options).rows, [["Partner capital report is available to the workspace owner only."]]);
  assert.equal(createReportData(s, { ...options, owner: true }).rows[0][0], "Owner Partner");
});

test("dated entry lists, financial rows, and reports place the latest entry on top by default", () => {
  const s = structuredClone(store);
  s.customers.push({ id: "second", name: "Bilal", phone: "", email: "", address: "" });
  s.invoices = [
    { ...trade("1", "2026-10-01", "Cash", 100, "customer"), number: "INV-00001", createdAt: 100 },
    { ...trade("2", "2026-10-10", "Cash", 100, "second"), number: "INV-00002", createdAt: 200 },
    { ...trade("3", "2026-10-10", "Cash", 100, "customer"), number: "INV-00003", createdAt: 300 },
    { ...trade("4", "2026-10-05", "Cash", 0, "second"), number: "SL-00001", status: "draft", createdAt: 150 },
    { ...trade("5", "2026-10-11", "Cash", 0, "customer"), number: "SL-00002", status: "draft", createdAt: 350 },
  ];
  s.purchases = [
    { ...trade("p1", "2026-10-02", "Cash", 0, "supplier"), number: "PUR-00001", createdAt: 120 },
    { ...trade("p2", "2026-10-10", "Cash", 0, "supplier"), number: "PUR-00002", createdAt: 250 },
  ];
  s.payments = [
    { id: "pay1", date: "2026-10-10", createdAt: 100, kind: "Customer", contactId: "customer", tradeId: "1", amount: 10, method: "Cash", head: "Sales", notes: "earlier" },
    { id: "pay2", date: "2026-10-10", createdAt: 200, kind: "Customer", contactId: "customer", tradeId: "1", amount: 20, method: "Cash", head: "Sales", notes: "latest" },
    { id: "pay3", date: "2026-10-08", createdAt: 300, kind: "Customer", contactId: "customer", tradeId: "1", amount: 5, method: "Cash", head: "Sales", notes: "older-date" },
  ];
  s.expenses = [
    { id: "e1", number: "EXP-00001", date: "2026-10-10", createdAt: "2026-10-10T09:00:00.000Z", category: "General", head: "Expenses", amount: 50, method: "Cash", notes: "first" },
    { id: "e2", number: "EXP-00002", date: "2026-10-10", createdAt: "2026-10-10T10:00:00.000Z", category: "General", head: "Expenses", amount: 75, method: "Cash", notes: "second" },
    { id: "e3", number: "EXP-00003", date: "2026-10-09", createdAt: "2026-10-10T11:00:00.000Z", category: "General", head: "Expenses", amount: 25, method: "Cash", notes: "earlier-day" },
  ];

  const billing = createReportData(s, { ...filters, report: "Billing report", reportContact: "" });
  assert.deepEqual(billing.rows.map(row => row[0]), ["INV-00003", "INV-00002", "INV-00001"]);
  assert.deepEqual(billing.customerIds, ["customer", "second", "customer"]);

  const sales = createReportData(s, { ...filters, report: "Sales report", reportContact: "" });
  assert.deepEqual(sales.rows.map(row => row[0]), ["INV-00003", "INV-00002", "INV-00001"]);
  assert.deepEqual(sales.customerIds, ["customer", "second", "customer"]);

  const purchases = createReportData(s, { ...filters, report: "Purchase report", reportContact: "" });
  assert.deepEqual(purchases.rows.map(row => row[0]), ["PUR-00002", "PUR-00001"]);

  const payments = createReportData(s, { ...filters, report: "Payment report", reportContact: "" });
  assert.deepEqual(payments.rows.map(row => row[5]), ["latest", "earlier", "older-date"]);

  const expenses = createReportData(s, { ...filters, report: "Expense report", reportContact: "" });
  assert.deepEqual(expenses.rows.map(row => row[0]), ["EXP-00002", "EXP-00001", "EXP-00003"]);

  const unposted = createReportData(s, { ...filters, report: "Unposted bills", reportContact: "" });
  assert.deepEqual(unposted.rows.map(row => row[0]), ["SL-00002", "SL-00001"]);

  const finRows = m.financialRows(s);
  const oct10Refs = finRows.filter(row => row.date === "2026-10-10").map(row => row.reference);
  assert.ok(oct10Refs.indexOf("INV-00003") < oct10Refs.indexOf("INV-00002"));
  assert.ok(oct10Refs.indexOf("second") < oct10Refs.indexOf("first"));
});
