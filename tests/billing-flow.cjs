const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const m = require(process.env.STOCKWELL_MODEL);
const { getPaymentStatus, filterTrades, matchesProductQuery } = require(path.join(process.env.STOCKWELL_TEST_DIR, "record-selectors.js"));
const { createReportData } = require(path.join(process.env.STOCKWELL_TEST_DIR, "reports.js"));
const { verifyChange } = require(path.join(process.env.STOCKWELL_TEST_DIR, "workspace.js"));
const operations = require(path.join(process.env.STOCKWELL_TEST_DIR, "operations.js"));
const { previousDate } = operations;
const { expenseVoucherDetails } = require(path.join(process.env.STOCKWELL_TEST_DIR, "voucher-register.js"));

test("billing uses the customer picker and add-customer flow instead of duplicate walk-in detail fields", () => {
  const source = fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8");
  assert.match(source, /Search customers/);
  assert.match(source, /Add customer/);
  assert.doesNotMatch(source, /Walk-in customer name \(optional\)|Company name \(optional\)|Walk-in address \(optional\)|name="walkInPhone"/);
});

test("Sales product options render GSM and Sales payment status omits Voided", () => {
  const render = (file, name, props, hooks = {}) => {
    const exported = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInNewContext(source, {
      exports: exported.exports,
      require(module) {
        if (module === "react/jsx-runtime") return require(module);
        if (module === "react") return { useRef: () => ({ current: null }) };
        if (module === "lucide-react") return { Search: "Search", X: "X" };
        if (module === "@/components/stockwell/glass-select") return { GlassSelect: "GlassSelect" };
        if (module === "@/components/stockwell/ui") return { Badge: "Badge", Stat: "Stat", Table: "Table" };
        if (module === "@/lib/stockwell/model") return m;
        if (module === "@/lib/stockwell/record-selectors") return { getPaymentStatus };
        if (module.endsWith("ui-state-recovery")) return { useRecoverableState: () => ["All", () => {}] };
        return hooks[module] || {};
      },
    });
    const tree = exported.exports[name](props);
    const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
    return nodes(tree);
  };
  const noop = () => {};
  let s = m.saveProduct(m.emptyStore(), { id: "gsm-product", name: "Cotton", sku: "GSM-1", barcode: "", category: "Fabric", gsm: 240, cost: 10, price: 20, low: 0 }, 0);
  s.products.push({ id: "piece-product", name: "Button", sku: "BTN", barcode: "", category: "Notions", unit: "piece", cost: 1, price: 2, low: 0 });
  const sales = render("components/stockwell/views/sales-view.tsx", "SalesView", {
    from: "", to: "", setFrom: noop, setTo: noop, s, invoices: [{ id: "mixed", number: "INV-1", date: "2026-12-01", contactId: "", lines: [
      { productId: "gsm-product", qty: 2, unit: "yard", price: 20, cost: 10 },
      { productId: "piece-product", qty: 1, unit: "piece", price: 2, cost: 1 },
    ], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Sales" }], preparedBy: () => "Owner", setInvoice: noop, setPaper: noop,
  });
  assert.equal(sales.find(node => node.type === "option" && node.props.value === "gsm-product").props.children.join(""), "Cotton · 240 GSM");
  const table = sales.find(node => node.type === "Table");
  assert.ok(table.props.headers.includes("Date"));
  assert.ok(table.props.headers.includes("Invoice"));
  assert.ok(!table.props.headers.includes("Date / Invoice"));
  assert.equal(sales.find(node => node.type === "Stat" && node.props.label === "Quantity sold").props.value, "2 yard · 1 piece");

  const filterProps = {
    query: "", setQuery: noop, module: "Sales", status: "All", setStatus: noop, paymentMethod: "All", setPaymentMethod: noop,
    category: "All", setCategory: noop, inventoryColor: "All", setInventoryColor: noop, inventoryGsm: "All", setInventoryGsm: noop,
    inventoryUnit: "All", setInventoryUnit: noop, s, from: "", to: "", setFrom: noop, setTo: noop,
  };
  const filters = render("components/stockwell/record-filters.tsx", "RecordFilters", filterProps);
  const status = filters.find(node => node.type === "GlassSelect" && node.props["aria-label"] === "Payment status");
  const statusOptions = filters.filter(node => node.type === "option").map(node => node.props.children);
  assert.ok(status);
  assert.ok(statusOptions.includes("All"));
  assert.ok(!statusOptions.includes("Voided"));
  const billingFilters = render("components/stockwell/record-filters.tsx", "RecordFilters", { ...filterProps, module: "Billing" });
  assert.ok(billingFilters.filter(node => node.type === "option").some(node => node.props.children === "Voided"));
});

test("customer profiles cap names and sanitize phone numbers to 11 digits", () => {
  const source = fs.readFileSync("components/stockwell/forms/contact-form.tsx", "utf8");
  assert.match(source, /maxLength=\{module === "Customers" \? 16 : 200\}/);
  assert.match(source, /c\.name\.trim\(\)\.length > 16/);
  assert.match(source, /const digitsOnly = \(value: string\) => value\.replace\(\/\\D\/g, ""\)\.slice\(0, 11\)/);
  assert.match(source, /value && !\/\^\\d\{11\}\$\/\.test\(value\)/);
  const employeeSource = fs.readFileSync("components/stockwell/employee-setup.tsx", "utf8");
  assert.match(employeeSource, /value\.replace\(\/\\D\/g, ""\)\.slice\(0, 11\)/);
});

test("shared numeric inputs remove letters and keep only valid decimal notation", () => {
  const exported = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync("components/stockwell/ui.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let hookState = null;
  vm.runInNewContext(source, {
    exports: exported.exports,
    require(name) {
      if (name === "react/jsx-runtime") return require(name);
      if (name === "react") return { cloneElement() {}, useEffect() {}, isValidElement() {}, useRef() {}, useId() {}, useState(initial) { if (hookState === null && initial !== null) hookState = initial; return [hookState, next => { hookState = typeof next === "function" ? next(hookState) : next; }]; } };
      if (name === "lucide-react") return { ArrowDown: "ArrowDown", ArrowDownUp: "ArrowDownUp", ArrowUp: "ArrowUp", Info: "Info", Package: "Package", X: "X" };
      return { clearUiRecoveryPrefix() {}, uiRecoveryKey() {}, useUiRecoveryScope() {} };
    },
  });
  const input = exported.exports.NumericInput({ onChange() {} });
  const el = { value: "1e3abc.4.5", selectionStart: 8, setSelectionRange() {}, setCustomValidity() {} };
  input.props.onChange({ currentTarget: el });
  assert.equal(el.value, "13.45");
  const creditInput = exported.exports.NumericInput({ allowNegative: true });
  const credit = { value: "-92x.5", selectionStart: 6, setSelectionRange() {}, setCustomValidity() {} };
  creditInput.props.onChange({ currentTarget: credit });
  assert.equal(credit.value, "-92.5");
  // Controlled numeric input preserves intermediate decimal states like "0." and "1.0" while typing.
  hookState = null;
  let qty = 1;
  const renderControlled = () => exported.exports.NumericInput({
    value: qty,
    min: "0.05",
    step: "0.05",
    onChange(e) { qty = Number(e.currentTarget.value); },
  });
  for (const typed of ["", "0", "0.", "0.2", "1.0", "1.05"]) {
    const node = renderControlled();
    const target = { value: typed, selectionStart: typed.length, setSelectionRange() {}, setCustomValidity() {} };
    node.props.onChange({ currentTarget: target });
    assert.equal(renderControlled().props.value, typed);
  }
  // External programmatic update overrides draft cleanly.
  qty = 5;
  assert.equal(renderControlled().props.value, 5);
  // Blur clears draft back to canonical numeric value.
  renderControlled().props.onBlur({ currentTarget: { value: "5", setCustomValidity() {} } });
  assert.equal(hookState, null);
});

test("bill form warns per product as soon as requested quantity exceeds available stock", () => {
  const source = fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8");
  assert.match(source, /const insufficientStock = modal === "Bill"/);
  assert.match(source, /quantity > stockAt\(workingStore, key\.split\("\\0"\)\[0\], key\.split\("\\0"\)\[1\]\)/);
  assert.doesNotMatch(source, /Stock location/);
  assert.match(source, /line\.locationId \|\| "main"/);
  assert.match(source, /Insufficient available stock for/);
  assert.match(source, /role="alert" aria-live="polite"/);
});

test("purchase form exposes standard UOMs and adds a newly committed product to its live purchase lines", async () => {
  const source = fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8");
  assert.match(source, /availableUnits\(workingStore\.units, workingStore\.products\.map/);
  assert.match(source, /draft\.cost, draft\.price, draft\.low, draft\.opening/);
  assert.match(source, /Cost price \(PKR\).*required/);
  assert.match(source, /setWorkingStore\(nextStore\)/);
  assert.match(source, /setLines\(current =>/);
  assert.match(source, /recordTrade\(\s*workingStore,/);
  assert.match(source, /if \(savingProduct\) throw new Error\("Wait for the new product to finish saving/);
  assert.match(source, /savingProduct \|\| saving/);
  const units = m.availableUnits(["PCS"], []);
  for (const unit of ["yard", "meter", "kg", "piece"]) assert.ok(units.includes(unit));
});

test("sales and purchase draft editors show matching products directly beneath stock search", () => {
  const editor = fs.readFileSync("components/stockwell/trade-actions.tsx", "utf8");
  assert.match(editor, /<TradeProductSearch query=\{query\} onQueryChange=\{setQuery\} products=\{matching\} onSelect=\{addDraftProduct\} getAvailability=/);
  const search = fs.readFileSync("components/stockwell/trade-product-search.tsx", "utf8");
  assert.match(search, /Available: \{availability\.quantity\} \{availability\.unit\}/);
  assert.match(editor, /\["Product", "GSM", "Colour", "UOM", "Quantity"/);
  assert.match(editor, /label="Reference \/ book no\."/);
  assert.match(editor, /label=\{`Number of rolls for line \$\{index \+ 1\}`\}/);
  assert.match(editor, /Attached supplier copies:/);
  assert.match(editor, /const adjustment = round\(nextTotal - paidAdjustmentTotal\.current\)/);
  assert.match(editor, /current\.paid \+ adjustment/);
});

test("new products default to yards while edits retain the saved measurement unit", () => {
  const source = fs.readFileSync("components/stockwell/forms/product-form.tsx", "utf8");
  assert.match(source, /useRecoverableState\("form\.product\.v2\.unit", editProduct\?\.unit \|\| "yard"\)/);
  assert.match(source, /disabled=\{unitLocked\}/);
});

test("wide tables expose a single horizontal scrollbar", () => {
  const source = fs.readFileSync("components/stockwell/ui.tsx", "utf8");
  const inventory = fs.readFileSync("components/stockwell/views/inventory-view.tsx", "utf8");
  const css = fs.readFileSync("app/globals.css", "utf8");
  assert.equal((source.match(/className="table-scroll"/g) || []).length, 1);
  assert.doesNotMatch(source, /table-scroll-top|topScroll|fromTop|fromBody/);
  assert.doesNotMatch(css, /\.table-scroll-top/);
  assert.doesNotMatch(inventory, /inventory-table-scroll[^\n]*overflow-x-auto/);
  assert.doesNotMatch(css, /\.contact-table-scroll\s*,[^}]*overflow-x:\s*auto/);
  assert.doesNotMatch(css, /\.contact-table-scroll\s*\{[^}]*overflow-x:\s*auto/);
  assert.doesNotMatch(css, /\.modal\s+\.contact-table-scroll\s*\{[^}]*overflow-x:\s*auto/);
});

test("transaction registers gate ledger and product shortcuts by access and preserve record IDs", () => {
  const app = fs.readFileSync("components/stockwell/workspace-app.tsx", "utf8");
  const sales = fs.readFileSync("components/stockwell/views/sales-view.tsx", "utf8");
  const history = fs.readFileSync("components/stockwell/views/trade-history-view.tsx", "utf8");
  const tradeForm = fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8");
  assert.match(app, /!canAccess\("Inventory"\)/);
  assert.match(app, /!canAccess\("Reports"\)/);
  assert.match(app, /setReportContact\(contactId\)/);
  assert.match(app, /canAccess\(supplier \? "Suppliers" : "Customers"\)[\s\S]*?openPartyEntries\(supplier \? "Supplier" : "Customer", t\.contactId!\)/);
  assert.match(app, /canOpenLedger=\{canAccess\("Reports"\)\}/);
  assert.match(sales, /openPartyEntries\(t\.contactId!\)/);
  assert.match(sales, /openProduct\(productId\)/);
  assert.match(history, /TradeItemValues as PurchaseValues/);
  assert.match(fs.readFileSync("components/stockwell/trade-item-values.tsx", "utf8"), /onProduct\(productId\)/);
  assert.match(tradeForm, /openProduct\(l\.productId\)/);
  assert.match(app, /canAccess\("Inventory"\) \? inspectProduct : undefined/);
});

test("managed draft bills ask for payment only after posting and expose no unpost action", () => {
  const editor = fs.readFileSync("components/stockwell/trade-actions.tsx", "utf8");
  assert.doesNotMatch(editor, /!posted\s*&&\s*<Field label="Paid amount"/);
  assert.match(editor, /action === "post"\) \{ setHeldCredit\(false\); setUseAdvance\(false\); setPaidNow\(total\(draft\)\); setSettlementPrompt\(true\); return; \}/);
  assert.match(editor, /postTrade\(updateDraft\(s, kind, nextDraft, actor\), kind, trade\.id, useAdvance\)/);
  assert.match(editor, /settlementPrompt && <section className="trade-settlement-prompt"[\s\S]*?Amount paid now \(PKR\)/);
  assert.match(editor, /<option>Cash<\/option><option>Bank<\/option>/);
  assert.match(editor, /supplierPayableBalance\(s, trade\.contactId\)/);
  assert.match(editor, /recordPayment\(result, \{ id: uid\(\), date: draft\.date, kind: draftContactKind, contactId: trade\.contactId, tradeId: "", allocations/);
  assert.doesNotMatch(editor, /Unpost to replacement draft|value="unpost"/);
  const newForm = fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8");
  assert.match(newForm, /const advanceUsed = t\.status !== "draft" && useAdvance \?/);
  assert.match(newForm, /<option>Cash<\/option><option>Bank<\/option>/);
  assert.match(newForm, /Net amount owed to supplier/);
  assert.match(newForm, /Outstanding invoices to settle/);
  assert.match(newForm, /selectedOlderInvoiceIds\.includes\(invoice\.tradeId\)/);
});

test("payment form supports searchable customer cheques and multiselect supplier bills", () => {
  const source = fs.readFileSync("components/stockwell/forms/payment-form.tsx", "utf8");
  assert.match(source, /Search cheque number or customer/);
  assert.match(source, /payment\.kind === "Customer" && payment\.method === "Cheque"/);
  assert.match(source, /Unpaid or partially paid purchase bills · select one or more/);
  assert.match(source, /setSelectedForwardBillIds\(current => event\.target\.checked/);
  assert.match(source, /Unpaid or partially paid bills · select one or more/);
  assert.match(source, /setSelectedBillIds\(current => event\.target\.checked/);
  assert.match(source, /Use \{contactKind\.toLowerCase\(\)\} credit already held \(advance \/ return credit\)/);
  assert.match(source, /Apply full available credit to selected invoice\(s\)/);
  assert.match(source, /Receive supplier credit back \(full or partial\)/);
  assert.match(source, /Pay back customer credit \(full or partial\)/);
  assert.match(source, /Reserved by pending refund cheques \(still settled credit\)/);
  assert.match(source, /await commit\(recorded, "Credit refund recorded\. Balance updated\."\)/);
  const app = fs.readFileSync("components/stockwell/workspace-app.tsx", "utf8");
  assert.match(app, /if \(saveLock\.current\) return;[\s\S]*?saveLock\.current = true;[\s\S]*?await fn\(new FormData\(form\)\)/);
  assert.match(app, /button\.disabled = true/);
  assert.match(source, /Invoice value \{money\(total\(trade\)\)\}/);
  const ledger = fs.readFileSync("components/stockwell/views/contacts-view.tsx", "utf8");
  assert.match(ledger, /reservedCredit[\s\S]*?reserved by pending refund cheques/);
  assert.match(ledger, />Adjust credit<\/button>/);
  const trade = fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8");
  assert.match(trade, /Receive supplier credit back on this purchase/);
  assert.match(trade, /Pay back customer credit on this bill/);
  assert.match(trade, /creditPayback/);
});

test("payment form awaits workspace commits so intermittent save failures reach the form", () => {
  const payment = fs.readFileSync("components/stockwell/forms/payment-form.tsx", "utf8");
  const app = fs.readFileSync("components/stockwell/workspace-app.tsx", "utf8");
  assert.match(payment, /submit\(e, async \(f\) =>/);
  assert.equal((payment.match(/await commit\(next,/g) || []).length, 3);
  assert.equal((payment.match(/(?<!await )commit\(next,/g) || []).length, 0);
  assert.match(app, /const form = e\.currentTarget;[\s\S]*?await fn\(new FormData\(form\)\)/);
});

test("refunds launched from contacts and trade views commit through Payments", () => {
  const app = fs.readFileSync("components/stockwell/workspace-app.tsx", "utf8");
  const contacts = fs.readFileSync("components/stockwell/views/contacts-view.tsx", "utf8");
  assert.match(app, /async function commitPayment\(next: Store, message: string\)[\s\S]*?workspace\.commit\(next, "Payments", message\)/);
  assert.match(app, /<PaymentForm[\s\S]*?commit=\{commitPayment\}/);
  assert.match(app, /function openCreditPayment\([\s\S]*?open\("Payment"\);[\s\S]*?setModalModule\("Payments"\)/);
  assert.match(app, /adjustCredit=\{\(contact\) => \{[\s\S]*?if \(!canAccess\("Payments"\)\)[\s\S]*?return;[\s\S]*?setModalModule\("Payments"\)/);
  const adjustCredit = app.match(/adjustCredit=\{\(contact\) => \{([\s\S]*?)\n\s*\}\}/)?.[1] || "";
  assert.ok(adjustCredit.indexOf('open("Payment")') < adjustCredit.indexOf("setSelectedContact(contact.id)"));
  assert.match(adjustCredit, /setPaymentPreset\(\{ key: `\$\{Date\.now\(\)\}-\$\{Math\.random\(\)\}`, mode: "adjust" \}\)/);
  assert.match(contacts, /canAdjustCredit: boolean/);
  assert.match(contacts, /disabled=\{!canAdjustCredit\}/);
  assert.match(app, /<ContactsView[\s\S]*?canAdjustCredit=\{canAccess\("Payments"\)\}/);
});

test("sales history summarizes each invoice with product-level quantities, UOM, GSM, and line totals", () => {
  const source = fs.readFileSync("components/stockwell/views/sales-view.tsx", "utf8");
  assert.match(source, /"Quantity",\s*"UOM",\s*"GSM",\s*"Line totals"/);
  assert.match(source, /rows=\{selectedInvoices\.map/);
  assert.match(source, /invoiceLineValues\(t, s, openProduct\)/);
  assert.match(source, /<LineValue label="Line totals"/);
});

test("return original transaction options show the latest invoice number first", () => {
  const source = fs.readFileSync("components/stockwell/forms/return-form.tsx", "utf8");
  assert.match(source, /trades\.filter\(isPosted\)\.slice\(\)\.sort\(compareTradeNumbersNewestFirst\)/);
  assert.match(source, /\{selectableTrades\.map\(\(t\) =>/);
  const payments = fs.readFileSync("components/stockwell/forms/payment-form.tsx", "utf8");
  assert.match(payments, /\.sort\(compareTradeNumbersNewestFirst\)/);
  const sample = ["INV-00002", "INV-00010", "INV-00001"].map(number => ({ number, date: "2026-10-30" })).sort(m.compareTradeNumbersNewestFirst);
  assert.deepEqual(sample.map(trade => trade.number), ["INV-00010", "INV-00002", "INV-00001"]);
});
test("return lines keep source locations internally without exposing location controls", () => {
  const source = fs.readFileSync("components/stockwell/forms/return-form.tsx", "utf8");
  assert.doesNotMatch(source, /Field label="Stock location"/);
  assert.match(source, /returnStockSources\(s, kind, productId, trade\)/);
  assert.match(source, /recordReturnAcrossStock\(next,/);
});

test("return form submits a selected invoice item and commits the resulting return", async () => {
  let store = m.saveProduct(m.emptyStore(), { id: "return-product", name: "Return cloth", sku: "RETURN-1", barcode: "", category: "Fabric", unit: "piece", cost: 5, price: 10, low: 0 }, 10);
  store.customers.push({ id: "return-customer", name: "Return customer", phone: "", email: "", address: "" });
  store = m.recordTrade(store, "Sale", {
    id: "return-sale", date: previousDate(m.today()), contactId: "return-customer",
    lines: [{ productId: "return-product", qty: 2, price: 10, cost: 5 }],
    discount: 0, tax: 0, paid: 20, method: "Cash", head: "Sales",
  });
  const original = store;
  const slots = [];
  let cursor = 0, committed;
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useEffect(effect) { effect(); },
  };
  const exported = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync("components/stockwell/forms/return-form.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: exported.exports,
    require(name) {
      if (name === "react") return hooks;
      if (name.endsWith("ui-state-recovery")) return { useRecoverableState: (_name, initial) => hooks.useState(initial) };
      if (name === "@/lib/stockwell/model") return m;
      if (name === "@/lib/stockwell/operations") return operations;
      if (name === "react/jsx-runtime") return require(name);
      return { BarcodeInput: "BarcodeInput", GlassSelect: "GlassSelect", Field: "Field", NumericInput: "NumericInput" };
    },
  });
  const props = {
    s: store, returnKind: "Sales return", selectedTrade: "return-sale",
    setReturnKind() {}, setSelectedTrade() {}, text: (form, key) => String(form.get(key) || "").trim(),
    submit: async (_event, handler) => handler(formData),
    commit: async next => { committed = next; },
  };
  const elements = tree => Array.isArray(tree) ? tree.flatMap(elements) : tree?.props ? [tree, ...elements(tree.props.children)] : [];
  const render = () => { cursor = 0; return exported.exports.ReturnForm(props); };
  let tree = render();
  const productSelect = elements(tree).find(element => element.type === "Field" && element.props.label === "Product 1").props.children;
  productSelect.props.onValueChange("return-product");
  tree = render();
  const quantity = elements(tree).find(element => element.type === "NumericInput");
  quantity.props.onChange({ target: { value: "1" } });
  const formData = new FormData();
  formData.set("date", m.today());
  formData.set("reason", "Customer returned one piece");
  await render().props.onSubmit({ preventDefault() {} });

  assert.ok(committed, "The completed return form commits its change");
  assert.equal(committed.returns.length, 1);
  assert.equal(committed.returns[0].tradeId, "return-sale");
  assert.equal(committed.returns[0].qty, 1);
  assert.equal(m.stock(committed, "return-product"), m.stock(original, "return-product") + 1);
  assert.doesNotThrow(() => verifyChange(original, committed, "Returns & Damage", { actor: { id: "owner", role: "owner" }, occurredAt: new Date().toISOString() }));
});

test("full return splits a mixed cash and customer-credit settlement before refunding", async () => {
  let store = m.saveProduct(m.emptyStore(), { id: "mixed-return-item", name: "Lining", sku: "MIXED-RETURN", barcode: "", category: "Fabric", unit: "yard", cost: 80, price: 150, low: 0 }, 4);
  store.customers.push({ id: "mixed-buyer", name: "Mixed buyer", phone: "", email: "", address: "" });
  store = m.recordTrade(store, "Sale", { id: "mixed-invoice", date: previousDate(m.today()), contactId: "mixed-buyer", lines: [{ productId: "mixed-return-item", unit: "yard", qty: 4, price: 150, cost: 80 }], discount: 0, tax: 0, paid: 150, method: "Cash", head: "Sales" });
  store = m.recordPayment(store, { id: "mixed-advance", date: previousDate(m.today()), kind: "Customer", contactId: "mixed-buyer", tradeId: "", advance: true, amount: 450, method: "Cash", head: "Customer payments" });
  store = m.recordPayment(store, { id: "mixed-credit-use", date: previousDate(m.today()), kind: "Customer", contactId: "mixed-buyer", tradeId: "", allocations: [{ tradeId: "mixed-invoice", amount: 450 }], creditApplication: true, creditSources: [{ advanceId: "mixed-advance", amount: 450 }], amount: 450, method: "Credit adjustment", head: "Customer payments" });
  const original = store;
  const slots = [];
  let cursor = 0, committed;
  const hooks = { useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }]; }, useEffect(effect) { effect(); } };
  const exported = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync("components/stockwell/forms/return-form.tsx", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(source, { exports: exported.exports, require(name) {
    if (name === "react") return hooks;
    if (name.endsWith("ui-state-recovery")) return { useRecoverableState: (_name, initial) => hooks.useState(initial) };
    if (name === "@/lib/stockwell/model") return m;
    if (name === "@/lib/stockwell/operations") return operations;
    if (name === "react/jsx-runtime") return require(name);
    return { BarcodeInput: "BarcodeInput", GlassSelect: "GlassSelect", Field: "Field", NumericInput: "NumericInput" };
  } });
  const props = { s: store, returnKind: "Sales return", selectedTrade: "mixed-invoice", setReturnKind() {}, setSelectedTrade() {}, text: (form, key) => String(form.get(key) || "").trim(), submit: async (_event, handler) => handler(formData), commit: async next => { committed = next; } };
  const elements = tree => Array.isArray(tree) ? tree.flatMap(elements) : tree?.props ? [tree, ...elements(tree.props.children)] : [];
  const render = () => { cursor = 0; return exported.exports.ReturnForm(props); };
  let tree = render();
  elements(tree).find(element => element.type === "Field" && element.props.label === "Product 1").props.children.props.onValueChange("mixed-return-item");
  tree = render();
  elements(tree).find(element => element.type === "NumericInput").props.onChange({ target: { value: "4" } });
  tree = render();
  const mode = elements(tree).find(element => element.type === "GlassSelect" && element.props.value === "Adjust in ledger");
  mode.props.onValueChange("Refund payment");
  tree = render();
  const preview = elements(tree).find(element => element.props.role === "status");
  assert.match(JSON.stringify(preview.props.children), /Rs.?150/);
  assert.match(JSON.stringify(preview.props.children), /Rs.?450/);
  const formData = new FormData(); formData.set("date", m.today()); formData.set("reason", "All four yards returned"); formData.set("refundMethod", "Cash");
  await render().props.onSubmit({ preventDefault() {} });
  assert.ok(committed);
  const cashRefund = committed.payments.find(payment => payment.notes?.startsWith("Automatic refund for return "));
  assert.equal(cashRefund.amount, -150);
  assert.equal(cashRefund.refundSources[0].amount, 150);
  assert.equal(m.unappliedAdvanceBalance(committed, "Customer", "mixed-buyer"), 450);
  assert.equal(m.balance(committed, committed.invoices.find(trade => trade.id === "mixed-invoice")), 0);
  assert.doesNotThrow(() => verifyChange(original, committed, "Returns & Damage", { actor: { id: "owner", role: "owner" }, occurredAt: new Date().toISOString() }));
});

test("return refunds an allocated cash receipt entirely as cash", async () => {
  let store = m.saveProduct(m.emptyStore(), { id: "mixed-return-item", name: "Lining", sku: "MIXED-RETURN", barcode: "", category: "Fabric", unit: "yard", cost: 80, price: 150, low: 0 }, 4);
  store.customers.push({ id: "mixed-buyer", name: "Mixed buyer", phone: "", email: "", address: "" });
  store = m.recordTrade(store, "Sale", { id: "mixed-invoice", date: previousDate(m.today()), contactId: "mixed-buyer", lines: [{ productId: "mixed-return-item", unit: "yard", qty: 4, price: 150, cost: 80 }], discount: 0, tax: 0, paid: 150, method: "Cash", head: "Sales" });
  store = m.recordPayment(store, { id: "mixed-advance", date: previousDate(m.today()), kind: "Customer", contactId: "mixed-buyer", tradeId: "", accountLevel: true, amount: 450, method: "Cash", head: "Customer payments" });
  store = m.recordPayment(store, { id: "mixed-credit-use", date: previousDate(m.today()), kind: "Customer", contactId: "mixed-buyer", tradeId: "", allocations: [{ tradeId: "mixed-invoice", amount: 450 }], creditApplication: true, creditSources: [{ accountPaymentId: "mixed-advance", amount: 450 }], amount: 450, method: "Credit adjustment", head: "Customer payments" });
  const original = store;
  const slots = [];
  let cursor = 0, committed;
  const hooks = { useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }]; }, useEffect(effect) { effect(); } };
  const exported = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync("components/stockwell/forms/return-form.tsx", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(source, { exports: exported.exports, require(name) {
    if (name === "react") return hooks;
    if (name.endsWith("ui-state-recovery")) return { useRecoverableState: (_name, initial) => hooks.useState(initial) };
    if (name === "@/lib/stockwell/model") return m;
    if (name === "@/lib/stockwell/operations") return operations;
    if (name === "react/jsx-runtime") return require(name);
    return { BarcodeInput: "BarcodeInput", GlassSelect: "GlassSelect", Field: "Field", NumericInput: "NumericInput" };
  } });
  const props = { s: store, returnKind: "Sales return", selectedTrade: "mixed-invoice", setReturnKind() {}, setSelectedTrade() {}, text: (form, key) => String(form.get(key) || "").trim(), submit: async (_event, handler) => handler(formData), commit: async next => { committed = next; } };
  const elements = tree => Array.isArray(tree) ? tree.flatMap(elements) : tree?.props ? [tree, ...elements(tree.props.children)] : [];
  const render = () => { cursor = 0; return exported.exports.ReturnForm(props); };
  let tree = render();
  elements(tree).find(element => element.type === "Field" && element.props.label === "Product 1").props.children.props.onValueChange("mixed-return-item");
  tree = render();
  elements(tree).find(element => element.type === "NumericInput").props.onChange({ target: { value: "4" } });
  tree = render();
  const mode = elements(tree).find(element => element.type === "GlassSelect" && element.props.value === "Adjust in ledger");
  mode.props.onValueChange("Refund payment");
  tree = render();
  const preview = elements(tree).find(element => element.props.role === "status");
  assert.match(JSON.stringify(preview.props.children), /Rs.?600/);
  assert.match(JSON.stringify(preview.props.children), /Rs.?0/);
  const formData = new FormData(); formData.set("date", m.today()); formData.set("reason", "All four yards returned"); formData.set("refundMethod", "Cash");
  await render().props.onSubmit({ preventDefault() {} });
  assert.ok(committed);
  const cashRefund = committed.payments.find(payment => payment.notes?.startsWith("Automatic refund for return "));
  assert.equal(cashRefund.amount, -600);
  assert.equal(cashRefund.refundSources[0].amount, 600);
  assert.equal(m.unappliedAdvanceBalance(committed, "Customer", "mixed-buyer"), 0);
  assert.equal(m.balance(committed, committed.invoices.find(trade => trade.id === "mixed-invoice")), 0);
  assert.doesNotThrow(() => verifyChange(original, committed, "Returns & Damage", { actor: { id: "owner", role: "owner" }, occurredAt: new Date().toISOString() }));
});

test("partner ledger and capital movements are gated to workspace owners", () => {
  const payments = fs.readFileSync("components/stockwell/views/payments-view.tsx", "utf8");
  const reports = fs.readFileSync("components/stockwell/views/reports-view.tsx", "utf8");
  assert.match(payments, /actor\.role === "owner" && <section className="card mt-8 partner-ledger-card">/);
  assert.match(payments, /actor\.role === "owner" && <section className="card mt-8">/);
  assert.match(reports, /\.filter\(name => owner \|\| name !== "Partner capital report"\)/);
});

test("Payment History is first in Payments and shows cash plus each bank-account snapshot", () => {
  const source = fs.readFileSync("components/stockwell/views/payments-view.tsx", "utf8");
  const firstHistory = source.indexOf("{paymentHistorySection}");
  const firstStats = source.indexOf('<div className="stats-grid three">', firstHistory);
  assert.ok(firstHistory >= 0 && firstStats > firstHistory);
  assert.match(source, /Cash balance recorded/);
  assert.match(source, /\(s\.financialAccounts \|\| \[\]\)\.map\(account => `\$\{account\.name\} balance recorded`\)/);
  assert.match(source, /p\.balanceAfter\.bankAccounts\.find/);
});

test("main navigation stays compact on desktop and becomes labeled scrolling rows on narrow widths", () => {
  const css = fs.readFileSync("app/globals.css", "utf8");
  assert.match(css, /\.top-navigation > button\s*\{[^}]*flex:\s*0 0 44px/s);
  assert.match(css, /\.top-navigation > button:hover \.nav-label,[\s\S]*?\.top-navigation > button:focus-visible \.nav-label/);
  assert.match(css, /@media \(min-width:\s*901px\) and \(max-width:\s*1100px\)[\s\S]*?\.top-navigation\s*\{[\s\S]*?overflow-x:\s*auto/);
  assert.match(css, /@media \(max-width:\s*900px\)[\s\S]*?\.nav-label\s*\{[^}]*position:\s*static;[^}]*opacity:\s*1/s);
  assert.match(css, /\.top-navigation\s*\{[^}]*scrollbar-width:\s*thin/);
  assert.match(css, /\.top-navigation::-webkit-scrollbar\s*\{[^}]*height:\s*6px/);
  assert.match(css, /\.table-scroll\s*\{[^}]*scrollbar-width:\s*thin/);
  assert.match(css, /\.table-scroll::-webkit-scrollbar\s*\{[^}]*height:\s*8px/);
  assert.doesNotMatch(css, /\.table-scroll::-webkit-scrollbar\s*\{[^}]*display:\s*none/);
});

test("Employees is hidden from navigation and routing while its setup stays reusable", () => {
  const nav = fs.readFileSync("components/stockwell/navigation.ts", "utf8");
  const workspace = fs.readFileSync("components/stockwell/workspace-app.tsx", "utf8");
  const notifications = fs.readFileSync("components/stockwell/views/notifications-view.tsx", "utf8");
  const employeeSetup = fs.readFileSync("components/stockwell/employee-setup.tsx", "utf8");
  assert.doesNotMatch(nav, /\{ name: "Employees"/);
  assert.match(nav, /hiddenModules = new Set<Module>\(\["Employees"\]\)/);
  for (const moduleName of ["Dashboard", "Inventory", "Purchases", "Billing", "Sales", "Accounts Heads", "Expenses", "Payments", "Vouchers", "Suppliers", "Customers", "Returns & Damage", "Reports", "Closing"]) {
    assert.ok(nav.includes(`{ name: "${moduleName}"`), `${moduleName} should stay in navigation`);
  }
  assert.doesNotMatch(workspace, /EmployeeSetup|employee-setup/);
  assert.match(workspace, /isModuleVisible\(name\) && name\.toLowerCase\(\)/);
  assert.match(workspace, /isModuleVisible\(requestedModule\) \? requestedModule : "Dashboard"/);
  assert.match(notifications, /isModuleVisible\(a\.module\)/);
  assert.match(employeeSetup, /export function EmployeeSetup/);
});

test("expense form passes signed-in creator details into expense validation", () => {
  const source = fs.readFileSync("components/stockwell/forms/expense-form.tsx", "utf8");
  assert.match(source, /createdBy:\s*expense\?\.createdBy \|\| actor\.id/);
  assert.match(source, /createdByName:\s*expense\?\.createdByName \|\| actor\.name/);
});

test("transaction forms require their essential account, contact, and source selections", () => {
  const expense = fs.readFileSync("components/stockwell/forms/expense-form.tsx", "utf8");
  assert.match(expense, /name="category"[^>]*required/);
  assert.match(expense, /name="head"[^>]*required/);
  const bank = fs.readFileSync("components/stockwell/forms/bank-voucher-form.tsx", "utf8");
  assert.match(bank, /if \(!accountId\) throw new Error\("Select a bank or wallet\."\)/);
  assert.match(bank, /Select a destination bank or wallet/);
  assert.match(bank, /Select a counter-account/);
  const journal = fs.readFileSync("components/stockwell/forms/journal-form.tsx", "utf8");
  assert.match(journal, /Account for line \$\{index \+ 1\}.*required/s);
  assert.match(journal, /lines\.some\(line => \(line\.debit <= 0 && line\.credit <= 0\)/);
  const trade = fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8");
  assert.match(trade, /modal === "Purchase" && !text\(f, "contact"\)/);
  assert.match(trade, /settlementPrompt && pendingPost/);
  assert.match(trade, /Payment method/);
  assert.doesNotMatch(trade.slice(trade.indexOf('<form'), trade.indexOf('{settlementPrompt && pendingPost')), /Amount paid now/);
  const payment = fs.readFileSync("components/stockwell/forms/payment-form.tsx", "utf8");
  assert.match(payment, /key=\{`\$\{creditAdjustment \? "credit-adjustment-amount" : "payment-amount"\}-\$\{preset\?\.key \|\| ""\}`\}/);
  assert.match(payment, /if \(!selectedContact\) throw new Error/);
  assert.match(payment, /if \(\(useAdvance \|\| contactAccountLevel\) && !selectedContactId\)/);
  const returns = fs.readFileSync("components/stockwell/forms/return-form.tsx", "utf8");
  assert.match(returns, /kind !== "Damaged stock" && !original/);
  const adjustment = fs.readFileSync("components/stockwell/forms/adjustment-form.tsx", "utf8");
  assert.match(adjustment, /quantity === 0/);
});

test("workspace setup forms reject empty team access, duplicate units, and blank payment account names", () => {
  const settings = fs.readFileSync("components/stockwell/workspace-settings.tsx", "utf8");
  const payments = fs.readFileSync("components/stockwell/views/payments-view.tsx", "utf8");
  assert.match(settings, /Select at least one module for this team member/);
  assert.match(settings, /That unit already exists/);
  assert.match(payments, /Enter an account name/);
});

test("product setup requires a real custom unit and an explicit opening-stock value", () => {
  const source = fs.readFileSync("components/stockwell/forms/product-form.tsx", "utf8");
  assert.match(source, /isCustomUnit && !customUnit\.trim\(\)/);
  assert.match(source, /name="opening"[\s\S]*?required/);
  assert.match(source, /locationThresholds: Object\.keys\(locationThresholds\)\.length/);
  assert.doesNotMatch(source, /Default stock location|locationLow_/);
  assert.match(source, /editProduct\?\.locationId \|\| "main"/);
  const inventory = fs.readFileSync("components/stockwell/views/inventory-view.tsx", "utf8");
  assert.match(inventory, /const quantityAt = \(product: Product\) => stock\(s, product\.id\)/);
  assert.doesNotMatch(inventory, /Manage locations|Transfer stock|Stock location|Count location/);
});

test("product and bill forms lock base and line units to preserve transaction UOM", () => {
  const product = fs.readFileSync("components/stockwell/forms/product-form.tsx", "utf8");
  const bill = fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8");
  const correction = fs.readFileSync("components/stockwell/trade-actions.tsx", "utf8");
  const returns = fs.readFileSync("components/stockwell/forms/return-form.tsx", "utf8");
  assert.match(product, /productUnitLocked\(s, editProduct\.id\)/);
  assert.match(product, /<GlassSelect name="unit" value=\{unit\} onValueChange=\{setUnit\} disabled=\{unitLocked\}>/);
  assert.match(bill, /onValueChange=\{\(value\) => setLines\([\s\S]*?disabled/);
  assert.match(correction, /UOM line \$\{index \+ 1\}.*?disabled>/);
  assert.match(returns, /const lineUom = sourceUnits\.length > 1 \? "mixed historical units"/);
  assert.match(returns, /Original bill unit differs from the product base unit/);
});

test("closing screen blocks a second close for the selected closed date and shows its date", () => {
  const source = fs.readFileSync("components/stockwell/views/daily-closing-view.tsx", "utf8");
  assert.match(source, /\{!activeClose && \(/);
  assert.match(source, /formatClosingDate\(activeClose\.date\).*already closed/s);
  assert.match(source, /type="submit" form="daily-close-form"/);
});

test("stock movement form sorts newest first with time while product ledger follows chronological stock card standard", () => {
  const listSource = fs.readFileSync("components/stockwell/forms/movements-form.tsx", "utf8");
  const itemSource = fs.readFileSync("components/stockwell/views/product-detail-view.tsx", "utf8");
  assert.match(listSource, /b\.date\.localeCompare\(a\.date\).*b\.createdAt/);
  assert.match(itemSource, /a\.date\.localeCompare\(b\.date\).*a\.createdAt/);
  assert.doesNotMatch(listSource, /Location/);
  assert.doesNotMatch(itemSource, /movement\.locationId \|\| "main"/);
  assert.match(listSource, /"Time"/);
  assert.doesNotMatch(itemSource, /"Time"/);
});

test("a product detail opens the Reports stock history prefiltered to that product", () => {
  const detail = fs.readFileSync("components/stockwell/views/product-detail-view.tsx", "utf8");
  const workspace = fs.readFileSync("components/stockwell/workspace-app.tsx", "utf8");
  assert.match(detail, /Open stock report/);
  assert.match(detail, /label="Current stock"/);
  assert.doesNotMatch(detail, /Stock and thresholds by location|stockAt\(s, product\.id, location\.id\)/);
  assert.match(workspace, /setReport\("Stock movement report"\)/);
  assert.match(workspace, /setReportProduct\(detailProduct\.id\)/);
  assert.match(detail, /Product ledger/);
  assert.match(detail, /\["Date", "Reference", "Particulars", "In", "Out", "Balance", "Unit Cost", "Value"\]/);
  assert.match(detail, /aria-label=\{`Open \$\{label\} \$\{trade\.number\}`\}/);
  assert.match(workspace, /openInvoice=\{openTradeInvoice\}/);
});

test("voucher register lists cash, bank, receipt, payment, and journal vouchers with invoice links", () => {
  const view = fs.readFileSync("components/stockwell/views/vouchers-view.tsx", "utf8");
  const nav = fs.readFileSync("components/stockwell/navigation.ts", "utf8");
  assert.match(nav, /\| "Vouchers"/);
  for (const prefix of ["CPV", "CRV", "BPV", "BRV", "JV"]) assert.ok(view.includes(prefix));
  assert.match(view, /Purchase order \/ sales invoice/);
  assert.match(view, /openTrade\(trade\)/);
  assert.match(view, /selected\?\.journal \? selected\.journal\.lines\.map/);
  assert.match(view, /for \(const entry of s\.returns\)/);
  assert.match(view, /payment\.notes\?\.startsWith\("Automatic refund for return "\)/);
  assert.match(view, /Refund · \$\{refund\.method\} · \$\{refund\.balanceAfter \? "balance snapshot recorded" : "balance not recorded"\}/);
  assert.match(view, /Purchase debit note/);
  assert.match(view, /for \(const expense of s\.expenses\)/);
  assert.match(view, /`expense:\$\{expense\.id\}`/);
  assert.match(view, /row\.type = "Expense"/);
  assert.match(view, /expenseVoucherDetails\(expense, settlementAccount\(expense\.method, expense\.financialAccountId\)\)/);
  assert.match(view, /`trade:\$\{invoice\.id\}`/);
  assert.match(view, /`payment:\$\{payment\.id\}`/);
  assert.match(view, /const selected = rows\.get\(selectedKey\)/);
  assert.match(view, /expenseVoucherDetails\(expense, settlementAccount/);
  assert.match(view, /row\.entries\.push\(\.\.\.details\.entries\)/);
  const expenseVoucher = expenseVoucherDetails({ id: "expense-1234", number: "EXP-00002", date: "2026-11-27", createdAt: "2026-11-27T10:00:00.000Z", category: "General", head: "Account 6298", amount: 7, method: "Cash", notes: "Demo expense" }, "Cash in hand");
  assert.deepEqual(expenseVoucher, {
    number: "EXP-00002", date: "2026-11-27", createdAt: Date.parse("2026-11-27T10:00:00.000Z"), category: "General", method: "Cash", amount: 7, notes: "Demo expense",
    entries: [
      { account: "Account 6298", description: "Demo expense", debit: 7, credit: 0 },
      { account: "Cash in hand", description: "Demo expense", debit: 0, credit: 7 },
    ],
  });
  assert.equal(expenseVoucherDetails({ id: "12345678-90ab-cdef", date: "2026-11-27", category: "General", head: "Expenses", amount: 5, method: "Cash", notes: "" }, "Cash").number, "EXP-12345678");
  const returns = fs.readFileSync("components/stockwell/forms/return-form.tsx", "utf8");
  assert.match(returns, /availableFor\(line\.productId, trade\) > 0/);
  assert.match(returns, /debitNoteNumber,\s*\}, original\), s\)/);
  assert.doesNotMatch(returns, /debitNoteNumber: undefined/);
});

test("return refunds are searchable by return ID and distinguish method from recorded cash movement", () => {
  const view = fs.readFileSync("components/stockwell/views/payments-view.tsx", "utf8");
  assert.match(view, /returnNotesWithNumbers\(p, s\.returns, true\)/);
  assert.match(view, /reference: isReturnRefund \? `\$\{reference\} · \$\{returnReferences\}`/);
  assert.match(view, /Refund · \$\{p\.method\} · \$\{p\.balanceAfter \? "balance snapshot recorded" : "balance not recorded"\}/);
  const form = fs.readFileSync("components/stockwell/forms/return-form.tsx", "utf8");
  assert.match(form, /useState<RefundMode>\("Adjust in ledger"\)/);
  assert.doesNotMatch(form, /useRecoverableState<RefundMode>/);
  assert.match(form, /voucherNumber: nextContactVoucherNumber\(returned, refundVoucherPrefix, text\(f, "date"\)\)/);
  assert.match(form, /const snapshot = financialBalanceSnapshot\(next\)/);
  assert.match(form, /balanceAfter: snapshot/);
});

// Exercise the real form's action and submit handler with deterministic hooks.
// Accounting uses the actual model; visual controls remain React elements.
function formDevice(options = {}) {
  let s = m.saveProduct(m.emptyStore(), { id: "cloth", name: "Lining", sku: "2601", barcode: "", category: "Fabric", unit: "yard", cost: 100, price: 130, low: 0 }, 20);
  s.customers.push({ id: "regular", name: "Regular buyer", phone: "", email: "", address: "" });
  s.suppliers.push({ id: "supplier", name: "Regular supplier", phone: "", email: "", address: "" });
  if (options.existingBillDue) {
    const supplier = options.kind === "Supplier";
    s = m.recordTrade(s, supplier ? "Purchase" : "Sale", {
      id: "older-contact-bill", date: previousDate(m.today()), contactId: supplier ? "supplier" : "regular",
      lines: [{ productId: "cloth", unit: "yard", qty: 1, price: options.existingBillDue, cost: 100 }],
      discount: 0, tax: 0, paid: 0, method: "Cash", head: supplier ? "Purchases" : "Sales",
    });
  }
  if (options.advance) {
    const supplier = options.kind === "Supplier";
    s = m.recordPayment(s, {
      id: "opening-advance", date: m.today(), kind: supplier ? "Supplier" : "Customer",
      contactId: supplier ? "supplier" : "regular", tradeId: "", advance: true, amount: options.advance,
      method: "Cash", head: supplier ? "Supplier payments" : "Customer payments",
      voucherNumber: supplier ? "CPV-00001" : "CRV-00001", notes: "Opening advance",
    });
  }
  const slots = [];
  let cursor = 0, committed, preview, requestedPayment, pendingRequest, lastToast, render;
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; },
    useEffect() {},
  };
  const exported = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: exported.exports,
    structuredClone,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    document: { getElementById(id) { return id.includes("-post") ? {} : { requestSubmit: () => { pendingRequest = submitCurrent(); } }; } },
    window: { setTimeout: callback => callback(), dispatchEvent: event => { lastToast = event.detail?.message; } },
    require(name) {
      if (name === "react") return hooks;
      if (name.endsWith("ui-state-recovery")) return { useRecoverableState: (_name, initial) => hooks.useState(initial) };
      if (name === "@/lib/stockwell/model") return m;
      if (name === "@/lib/stockwell/accounts") return require(path.join(process.env.STOCKWELL_TEST_DIR, "accounts.js"));
      if (name === "@/lib/stockwell/journals") return require(path.join(process.env.STOCKWELL_TEST_DIR, "journals.js"));
      if (name === "@/lib/stockwell/operations") return operations;
      if (name === "@/lib/stockwell/record-selectors") return { matchesProductQuery };
      if (name === "react/jsx-runtime") return require(name);
      // The form does not call the visual controls or upload a sale attachment.
      return new Proxy({}, { get: (_, key) => String(key) });
    },
  });
  const submitCurrent = () => {
    const tree = render(), formData = new FormData();
    for (const element of elements(tree)) if (element.props.name) formData.set(element.props.name, String(element.props.value ?? element.props.defaultValue ?? ""));
    formData.set("walkInName", "New buyer"); formData.set("walkInPhone", "03001234567");
    return tree.props.onSubmit({ formData, nativeEvent: { submitter: { getAttribute: () => "post" } } });
  };
  // The form's second step requests the original form submit after confirmation.
  const noop = () => {};
  const props = {
    s, modal: options.kind === "Supplier" ? "Purchase" : "Bill", isOwner: options.isOwner ?? true, creator: { id: "owner", name: "Owner" },
    lines: [{ productId: "cloth", unit: "yard", qty: 10, price: 130, cost: 100 }],
    discount: 0, tax: 0, billTotal: 1300,
    text: (f, key) => String(f.get(key) || "").trim(),
    num: (f, key) => Number(f.get(key) || 0),
    submit: async (event, handle) => handle(event.formData),
    commit: async next => { if (options.onCommit) await options.onCommit(next); committed = next; },
    setInvoice: invoice => { preview = invoice; },
    setPaper: noop, scanInput: { current: null }, scan: "", setScan: noop,
    scanProduct: noop, addLine: noop, pName: () => "Lining", setLines: noop,
    setDiscount: noop, setTax: noop, setModal: noop,
    canAddSupplier: false, addSupplier: noop, canAddCustomer: false,
    addCustomer: noop, canChangeHead: false, canAddProduct: false, addProduct: noop,
  };
  render = () => { cursor = 0; return exported.exports.TradeForm(props); };
  const elements = tree => {
    if (Array.isArray(tree)) return tree.flatMap(elements);
    return tree?.props ? [tree, ...elements(tree.props.children)] : [];
  };
  const find = match => elements(render()).find(element => match(element.props));
  return {
    s,
    preview: () => preview,
    toast: () => lastToast,
    dateField: () => find(p => p.name === "date").props,
    selectRegular() {
      const supplier = options.kind === "Supplier";
      find(p => p["aria-label"] === (supplier ? "Search suppliers" : "Search customers")).props.onChange({ target: { value: supplier ? "Regular supplier" : "Regular buyer" } });
      find(p => p.role === "option").props.onClick();
    },
    pay(amount) { requestedPayment = amount; },
    chooseExcess(disposition) {
      const option = elements(render()).find(element => element.type === "label" && element.props.className === "checkbox-row payment-advance-toggle" && element.props.children[0]?.props?.value === disposition);
      assert.ok(option, `Overpayment disposition ${disposition} is available`);
      option.props.children[0].props.onChange({ target: { checked: true } });
    },
    payBackCredit(amount) {
      const labelText = options.kind === "Supplier" ? "Receive supplier credit back on this purchase" : "Pay back customer credit on this bill";
      const control = elements(render()).find(element => element.type === "label" && element.props.className === "checkbox-row payment-advance-toggle" && JSON.stringify(element.props.children).includes(labelText));
      assert.ok(control, `${labelText} is offered when the contact has an advance credit`);
      control.props.children[0].props.onChange({ target: { checked: true } });
      find(p => p.name === "creditPayback").props.onChange({ target: { value: String(amount) } });
    },
    action() { return find(p => p.className === "primary" && ["post", "unpaid"].includes(p.value)).props; },
    async save(date) {
      const tree = render(), action = this.action();
      const formData = new FormData();
      for (const element of elements(tree)) {
        const p = element.props;
        if (p.name) formData.set(p.name, String(p.value ?? p.defaultValue ?? ""));
      }
      formData.set("walkInName", "New buyer");
      formData.set("walkInPhone", "03001234567");
      if (date) formData.set("date", date);
      await tree.props.onSubmit({ formData, nativeEvent: { submitter: { getAttribute: () => action.value } } });
      if (!committed) {
        if (options.applyAdvance) find(p => p.className === "checkbox-row payment-advance-toggle form-wide").props.children[0].props.onChange({ target: { checked: true } });
        if (requestedPayment !== undefined) {
          find(p => p["aria-label"] === "Amount paid now (PKR)").props.onChange({ target: { value: String(requestedPayment) } });
        }
        if (options.allocateExisting) {
          const allocation = find(p => p.className === "supplier-invoice-option");
          assert.ok(allocation, "Existing unpaid bill is available to allocate from the new bill");
          allocation.props.children[0].props.onChange({ target: { checked: true } });
        }
        if (options.excessDisposition) this.chooseExcess(options.excessDisposition);
        find(p => p.type === "button" && p.className === "primary").props.onClick();
        if (pendingRequest) await pendingRequest;
      }
      assert.ok(committed, "Form must commit the trade");
      const trades = options.kind === "Supplier" ? committed.purchases : committed.invoices;
      assert.equal(trades.length, (options.kind === "Supplier" ? s.purchases.length : s.invoices.length) + 1, "One submission must create one bill");
      const savedTrade = trades.at(-1);
      assert.equal(savedTrade.status, "posted", "Unpaid bills are actual sales/purchases, not drafts");
      if (options.kind !== "Supplier") assert.equal(preview.id, savedTrade.id);
      assert.equal(m.stock(committed, "cloth"), m.stock(s, "cloth") + (options.kind === "Supplier" ? 10 : -10));
      return committed;
    },
  };
}

test("staff date is read-only and a manipulated past date never creates an invoice preview", async () => {
  let commits = 0;
  const d = formDevice({ isOwner: false, onCommit: () => { commits++; } });
  assert.equal(d.dateField().readOnly, true);
  await assert.rejects(d.save(previousDate(m.today())), /only for today/);
  assert.equal(commits, 0);
  assert.equal(d.preview(), undefined);
});

test("an asynchronously rejected save never opens an invoice preview", async () => {
  const d = formDevice({ onCommit: async () => { throw new Error("Save rejected by validation"); } });
  await assert.rejects(d.save(), /Save rejected/);
  assert.equal(d.preview(), undefined);
});

test("invoice preview waits for the save promise to finish", async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const d = formDevice({ onCommit: () => pending });
  const saving = d.save();
  assert.equal(d.preview(), undefined);
  release();
  await saving;
  assert.ok(d.preview());
});

test("server permits a valid offline staff sale to sync the next day but rejects backdating", async () => {
  const d = formDevice(); d.selectRegular();
  const yesterday = previousDate(m.today());
  const next = await d.save(yesterday);
  const times = { occurredAt: `${yesterday}T08:00:00Z`, receivedAt: `${m.today()}T08:00:00Z` };
  const staffSale = { ...next, invoices: next.invoices.map(invoice => ({ ...invoice, createdBy: "staff", createdByName: "Staff" })) };
  assert.doesNotThrow(() => verifyChange(d.s, staffSale, "Billing", { ...times, actor: { id: "staff", name: "Staff", role: "member" } }));
  assert.throws(() => verifyChange(d.s, staffSale, "Billing", { ...times, occurredAt: `${previousDate(yesterday)}T08:00:00Z`, actor: { id: "staff", name: "Staff", role: "member" } }), /Staff can create sales only for today/);
  assert.doesNotThrow(() => verifyChange(d.s, next, "Billing", { ...times, actor: { id: "owner", role: "owner" } }));
});

test("unconfirmed invoices expose no printable document and cannot invoke Print", async () => {
  const d = formDevice(), s = await d.save();
  const exported = { exports: {} };
  let printed = 0;
  const source = ts.transpileModule(fs.readFileSync("components/stockwell/invoice-preview.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: exported.exports, window: { print: () => { printed++; } },
    require(name) {
      if (name === "@/lib/stockwell/model") return m;
      if (name === "react/jsx-runtime") return require(name);
      return new Proxy({}, { get: (_, key) => String(key) });
    },
  });
  const elements = tree => Array.isArray(tree) ? tree.flatMap(elements) : tree?.props ? [tree, ...elements(tree.props.children)] : [];
  const noop = () => {};
  const props = { s, invoice: s.invoices[0], preparedBy: "QA Staff", canIssueInvoice: false, paper: "A4", setInvoice: noop, setPaper: noop, pdfBusy: false, saveInvoicePdf: noop, pdfError: "", cName: () => "Buyer", pName: () => "Lining", paymentStatus: t => getPaymentStatus(s, t) };
  const blocked = elements(exported.exports.InvoicePreview(props));
  assert.equal(blocked.filter(e => e.type === "article").length, 0);
  assert.equal(blocked.filter(e => e.type === "button" && e.props.disabled === true).length, 2);
  blocked.find(e => e.type === "button" && e.props.className === "primary").props.onClick();
  assert.equal(printed, 0);
  const allowed = elements(exported.exports.InvoicePreview({ ...props, canIssueInvoice: true }));
  assert.equal(allowed.filter(e => e.type === "article").length, 1);
  assert.match(JSON.stringify(allowed), /Prepared by/);
  assert.match(JSON.stringify(allowed), /QA Staff/);
  allowed.find(e => e.type === "button" && e.props.className === "primary").props.onClick();
  assert.equal(printed, 1);
});

for (const amount of [0, 1210]) {
  test(`regular-customer bill with ${amount} paid posts once and updates the ledger`, async () => {
    const d = formDevice(); d.selectRegular(); d.pay(amount);
    assert.equal(d.action().value, "post");
    const s = await d.save(), invoice = s.invoices[0];
    assert.equal(invoice.contactId, "regular");
    assert.equal(invoice.createdBy, "owner");
    assert.equal(invoice.createdByName, "Owner");
    assert.deepEqual(invoice.balanceAfter, { cash: amount, bank: 0, bankAccounts: [] });
    assert.equal(s.customers.length, 1);
    assert.equal(m.paid(s, invoice), amount);
    assert.equal(m.balance(s, invoice), 1300 - amount);
    assert.equal(m.contactBalance(s, "Customer", "regular"), 1300 - amount);
    const report = createReportData(s, { report: "Customer ledger", reportContact: "regular", query: "", from: "", to: "", status: "All", paymentMethod: "All" });
    assert.equal(report.contactSummary.outstanding, 1300 - amount);
  });
}

function voucherTables(s) {
  const exported = { exports: {} };
  let selected = "";
  const source = ts.transpileModule(fs.readFileSync("components/stockwell/views/vouchers-view.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: exported.exports,
    require(name) {
      if (name === "react") return { useState: () => [selected, value => { selected = value; }] };
      if (name === "react/jsx-runtime") return require(name);
      if (name === "@/lib/stockwell/model") return m;
      if (name === "@/lib/stockwell/accounts") return require(path.join(process.env.STOCKWELL_TEST_DIR, "accounts.js"));
      if (name === "@/lib/stockwell/journals") return require(path.join(process.env.STOCKWELL_TEST_DIR, "journals.js"));
      return new Proxy({}, { get: (_, key) => String(key) });
    },
  });
  const elements = node => Array.isArray(node) ? node.flatMap(elements) : node?.props ? [node, ...elements(node.props.children)] : [];
  return () => elements(exported.exports.VouchersView({ s, inRange: () => true, matches: () => true }))
    .filter(node => node.type === "Table").map(node => node.props.rows);
}

function printableInvoiceText(s, invoice) {
  const exported = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync("components/stockwell/invoice-preview.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: exported.exports,
    require(name) {
      if (name === "@/lib/stockwell/model") return m;
      if (name === "react/jsx-runtime") return require(name);
      return new Proxy({}, { get: (_, key) => String(key) });
    },
  });
  const elements = tree => Array.isArray(tree) ? tree.flatMap(elements) : tree?.props ? [tree, ...elements(tree.props.children)] : [];
  const noop = () => {};
  const tree = exported.exports.InvoicePreview({
    s, invoice, preparedBy: "QA", canIssueInvoice: true, paper: "A4", setInvoice: noop, setPaper: noop,
    pdfBusy: false, saveInvoicePdf: noop, pdfError: "", cName: () => "Buyer", pName: () => "Lining",
    paymentStatus: trade => getPaymentStatus(s, trade),
  });
  return JSON.stringify(elements(tree));
}

function paymentFormDevice(s, kind, contactId) {
  const slots = [];
  let cursor = 0, committed;
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; },
    useEffect() {},
  };
  const exported = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync("components/stockwell/forms/payment-form.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: exported.exports,
    require(name) {
      if (name === "react") return hooks;
      if (name.endsWith("ui-state-recovery")) return { useRecoverableState: (_name, initial) => hooks.useState(initial) };
      if (name === "@/lib/stockwell/model") return m;
      if (name === "@/lib/stockwell/operations") return operations;
      if (name === "react/jsx-runtime") return require(name);
      return { GlassSelect: "GlassSelect", Field: "Field" };
    },
  });
  const formData = new FormData();
  const props = {
    s, paymentKind: kind, selectedContact: contactId,
    text: (form, key) => String(form.get(key) || "").trim(),
    num: (form, key) => Number(form.get(key) || 0),
    submit: async (_event, handler) => handler(formData),
    commit: async next => { committed = next; },
    setPaymentKind() {}, setSelectedContact() {}, setSelectedTrade() {},
  };
  const elements = tree => Array.isArray(tree) ? tree.flatMap(elements) : tree?.props ? [tree, ...elements(tree.props.children)] : [];
  const render = () => { cursor = 0; return exported.exports.PaymentForm(props); };
  const find = match => elements(render()).find(element => match(element.props));
  return {
    formData,
    find,
    selectBill(trade) {
      const row = elements(render()).find(element => element.type === "label" && element.props.className === "checkbox-row" && JSON.stringify(element.props.children).includes(trade.number));
      assert.ok(row, `Payment form lists ${trade.number}`);
      row.props.children[0].props.onChange({ target: { checked: true } });
    },
    payBackCustomerCredit() {
      const row = elements(render()).find(element => element.type === "label" && element.props.className === "checkbox-row payment-advance-toggle" && JSON.stringify(element.props.children).includes("Pay back customer credit"));
      assert.ok(row, "Customer credit refund option is visible");
      row.props.children[0].props.onChange({ target: { checked: true } });
    },
    toggleCustomerAccountPayment() {
      const row = elements(render()).find(element => element.type === "label" && element.props.className === "checkbox-row payment-advance-toggle" && JSON.stringify(element.props.children).includes("Pay back customer credit"));
      assert.ok(row, "Customer account payment/refund option is visible");
      row.props.children[0].props.onChange({ target: { checked: true } });
    },
    receiveSupplierCredit() {
      const field = elements(render()).find(element => element.type === "Field" && element.props.label === "Supplier payment purpose");
      assert.ok(field, "Supplier payment purpose selector is visible");
      field.props.children.props.onValueChange("account");
    },
    async save(amount) {
      formData.set("amount", String(amount));
      formData.set("date", m.today());
      formData.set("method", "Cash");
      formData.set("head", kind === "Customer" ? "Customer payments" : "Supplier payments");
      formData.set("notes", "Settlement test");
      await render().props.onSubmit({ preventDefault() {} });
      assert.ok(committed, "Payment form commits the settlement");
      return committed;
    },
  };
}

test("posted bills expose balanced accrual and inventory-cost vouchers with ledger account labels", () => {
  const date = m.today();
  let s = m.saveProduct(m.emptyStore(), { id: "cloth", name: "Cloth", sku: "VOUCHER-1", barcode: "", category: "Fabric", cost: 100, price: 200, low: 0 }, 0);
  s.customers.push({ id: "buyer", name: "Buyer", phone: "", email: "", address: "" });
  s.suppliers.push({ id: "vendor", name: "Vendor", phone: "", email: "", address: "" });
  s = m.recordTrade(s, "Purchase", { id: "purchase", date, contactId: "vendor", lines: [{ productId: "cloth", qty: 2, price: 100, cost: 100 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Purchases" });
  s = m.recordTrade(s, "Sale", { id: "sale", date, contactId: "buyer", lines: [{ productId: "cloth", qty: 1, price: 200, cost: 100 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Sales" });
  const render = voucherTables(s);
  const [vouchers] = render();
  for (const [type, expectedAccounts] of [
    ["Purchase accrual", ["Inventory", "Accounts payable"]],
    ["Sales accrual", ["Accounts receivable", "Sales"]],
    ["Cost of goods sold", ["Cost of goods sold", "Inventory"]],
  ]) {
    const voucher = vouchers.find(row => row[2] === type);
    assert.ok(voucher, `${type} voucher is present`);
    voucher[1].props.onClick();
    const details = render()[1];
    const text = JSON.stringify(details);
    for (const account of expectedAccounts) assert.ok(text.includes(account), `${type} includes ${account}`);
  }
  s = m.recordPayment(s, { id: "receipt-part", date, kind: "Customer", contactId: "buyer", tradeId: "sale", amount: 100, method: "Cash", head: "Customer payments", voucherNumber: "CRV-0001", notes: "Part payment" });
  s = m.recordPayment(s, { id: "payment-part", date, kind: "Supplier", contactId: "vendor", tradeId: "purchase", amount: 100, method: "Cash", head: "Supplier payments", voucherNumber: "CPV-0001", notes: "Part payment" });
  const renderSettlements = voucherTables(s);
  const [settlements] = renderSettlements();
  for (const [type, expectedAccounts] of [
    ["Cash receipt", ["Cash", "Accounts receivable"]],
    ["Cash payment", ["Cash", "Accounts payable"]],
  ]) {
    const voucher = settlements.find(row => row[2] === type && row[5] === m.money(100));
    assert.ok(voucher, `${type} voucher is present for the partial settlement`);
    voucher[1].props.onClick();
    const text = JSON.stringify(renderSettlements()[1]);
    for (const account of expectedAccounts) assert.ok(text.includes(account), `${type} includes ${account}`);
  }
});

for (const kind of ["Customer", "Supplier"]) {
  test(`${kind} advance stays opt-in and reconciles across ledgers, reports, and vouchers`, async () => {
    const supplier = kind === "Supplier";
    const contact = supplier ? "supplier" : "regular";
    const receiptNumber = supplier ? "CPV-00001" : "CRV-00001";
    for (const applyAdvance of [false, true]) {
      const d = formDevice({ kind, advance: 30, applyAdvance });
      d.selectRegular();
      d.pay(0);
      const s = await d.save(), invoice = (supplier ? s.purchases : s.invoices)[0];
      assert.doesNotThrow(() => verifyChange(d.s, s, supplier ? "Purchases" : "Billing", {
        actor: { id: "owner", role: "owner" }, occurredAt: new Date().toISOString(),
      }));
      assert.equal(invoice.paid, 0);
      assert.equal(m.balance(s, invoice), applyAdvance ? 1270 : 1300);
      assert.equal(m.unappliedAdvanceBalance(s, kind, contact), applyAdvance ? 0 : 30);
      if (!applyAdvance) assert.throws(() => m.applyHeldCreditToTrade(s, kind, invoice, 30), /credit changed/);
      const report = name => createReportData(s, {
        report: name, reportContact: contact, query: "", from: "", to: m.today(), status: "All", paymentMethod: "All",
      });
      const ledger = report(`${kind} ledger`);
      assert.deepEqual(ledger.contactSummary, { business: 1300, payments: 30, outstanding: 1270 });
      assert.equal(ledger.rows.some(row => row[2] === "Advance applied to invoice" && row[1] === invoice.number && row[supplier ? 3 : 4] === 30), applyAdvance);
      const open = report(supplier ? "Payables report" : "Receivables report");
      assert.equal(open.rows.reduce((sum, row) => sum + row[9], 0), 1270);
      assert.equal(open.rows.some(row => row[0] === "ADVANCE" && row[9] === -30), !applyAdvance);
      const cash = report("Cash-in-hand report");
      assert.equal(cash.rows.find(row => row[0] === "Net movement")[1], supplier ? -30 : 30);
      const yearly = report("Yearly summary").rows.find(row => String(row[0]) === m.today().slice(0, 4));
      assert.deepEqual(yearly.slice(6), supplier ? [0, 30, -30] : [30, 0, 30]);
      const render = voucherTables(s);
      const [vouchers] = render();
      assert.equal(vouchers.some(row => row[2] === "Purchase accrual" && row[5] === m.money(1300)), supplier);
      const cashVouchers = vouchers.filter(row => /^(CPV|CRV|BPV|BRV)-/.test(row[1].props.children));
      assert.deepEqual(Array.from(cashVouchers, row => row[1].props.children), [receiptNumber]);
      const adjustment = vouchers.find(row => row[2] === "Advance application");
      assert.equal(!!adjustment, applyAdvance);
      if (adjustment) {
        assert.equal(adjustment[6], "Credit adjustment");
        adjustment[1].props.onClick();
        const [, entries] = render();
        assert.deepEqual(Array.from(entries, row => Array.from(row)), [
          [supplier ? "Accounts payable" : "Customer advances", `Advance from ${receiptNumber}`, m.money(30), m.money(0)],
          [supplier ? "Supplier advances" : "Accounts receivable", `Advance from ${receiptNumber}`, m.money(0), m.money(30)],
        ]);
      }
    }
  });
}

test("customer and supplier advance refunds use the advance subledger in their vouchers", () => {
  for (const kind of ["Customer", "Supplier"]) {
    const supplier = kind === "Supplier";
    const contactId = supplier ? "supplier" : "regular";
    const head = supplier ? "Supplier payments" : "Customer payments";
    const sourceVoucher = supplier ? "CPV-00001" : "CRV-00001";
    const refundVoucher = supplier ? "CRV-00001" : "CPV-00001";
    let s = formDevice().s;
    s = m.recordPayment(s, {
      id: `voucher-refund-advance-${kind}`, date: m.today(), kind, contactId, tradeId: "", advance: true,
      amount: 100, method: "Cash", head, voucherNumber: sourceVoucher, notes: "Original advance",
    });
    s = m.recordTrade(s, supplier ? "Purchase" : "Sale", {
      id: `voucher-refund-bill-${kind}`, date: m.today(), contactId,
      lines: [{ productId: "cloth", unit: "yard", qty: 1, price: 10, cost: 5 }],
      discount: 0, tax: 0, paid: 0, method: "Cash", head: supplier ? "Purchases" : "Sales",
    });
    let refunded = m.refundContactCredit(s, kind, contactId, 50, "Cash", head, m.today(), "Credit paid back with invoice", `advance:voucher-refund-advance-${kind}`);
    const refund = refunded.payments.at(-1);
    refunded = { ...refunded, payments: refunded.payments.map(payment => payment.id === refund.id ? { ...payment, voucherNumber: refundVoucher } : payment) };
    const balanceAfter = operations.financialBalanceSnapshot(refunded);
    refunded = { ...refunded, payments: refunded.payments.map(payment => payment.id === refund.id ? { ...payment, balanceAfter } : payment) };

    const render = voucherTables(refunded);
    const [vouchers] = render();
    const voucher = vouchers.find(row => row[1].props.children === refundVoucher);
    assert.ok(voucher, `${kind} refund has a numbered payment voucher`);
    voucher[1].props.onClick();
    const details = JSON.stringify(render()[1]);
    assert.ok(details.includes(supplier ? "Supplier advances" : "Customer advances"));
    assert.ok(!details.includes(supplier ? "Accounts payable" : "Accounts receivable"));
  }
});

test("a sale fully settled with an advance is excluded from the cash-sale report", async () => {
  const d = formDevice({ advance: 1300, applyAdvance: true });
  d.selectRegular();
  d.pay(0);
  const s = await d.save();
  assert.equal(m.balance(s, s.invoices[0]), 0);
  const report = createReportData(s, { report: "Cash-sale report", reportContact: "", query: "", from: "", to: m.today(), status: "All", paymentMethod: "All" });
  assert.equal(report.rows.length, 0);
});

test("overpayment is split between the bill and an unapplied customer advance", async () => {
  const d = formDevice({ excessDisposition: "advance" }); d.selectRegular(); d.pay(1400);
  const s = await d.save(), invoice = s.invoices[0];
  assert.equal(invoice.paid, 1300);
  assert.equal(m.balance(s, invoice), 0);
  assert.equal(m.unappliedAdvanceBalance(s, "Customer", "regular"), 100);
  assert.equal(m.contactBalance(s, "Customer", "regular"), -100);
  assert.equal(m.financialRows(s).reduce((sum, row) => sum + row.cash, 0), 1400);
  const advance = s.payments.find(payment => payment.advance && payment.notes === `Excess paid with ${invoice.number}`);
  assert.deepEqual(invoice.balanceAfter, { cash: 1300, bank: 0, bankAccounts: [] });
  assert.deepEqual(advance.balanceAfter, { cash: 1400, bank: 0, bankAccounts: [] });
  assert.match(printableInvoiceText(s, invoice), /Excess kept as advance/);
});

test("purchase form splits overpayment into the posted bill and a supplier advance", async () => {
  const d = formDevice({ kind: "Supplier", excessDisposition: "advance" }); d.selectRegular(); d.pay(1400);
  const s = await d.save(), purchase = s.purchases[0];
  assert.equal(purchase.paid, 1300);
  assert.equal(m.balance(s, purchase), 0);
  assert.equal(m.unappliedAdvanceBalance(s, "Supplier", "supplier"), 100);
  assert.equal(m.contactBalance(s, "Supplier", "supplier"), -100);
  assert.equal(m.financialRows(s).reduce((sum, row) => sum + row.cash, 0), -1400);
  const advance = s.payments.find(payment => payment.advance && payment.notes === `Excess paid with ${purchase.number}`);
  assert.deepEqual(purchase.balanceAfter, { cash: -1300, bank: 0, bankAccounts: [] });
  assert.deepEqual(advance.balanceAfter, { cash: -1400, bank: 0, bankAccounts: [] });
});

test("posting an overpaid bill can record the excess as returned instead of an advance", async () => {
  const d = formDevice({ excessDisposition: "returned" }); d.selectRegular(); d.pay(1400);
  const s = await d.save(), invoice = s.invoices[0];
  assert.equal(invoice.paid, 1300);
  assert.deepEqual(m.excessHeldForTrade(s, invoice), { received: 100, returned: 100, kept: 0, appliedToOlderBills: 0 });
  assert.equal(m.unappliedAdvanceBalance(s, "Customer", "regular"), 0);
  assert.equal(m.contactBalance(s, "Customer", "regular"), 0);
  assert.equal(m.financialRows(s).reduce((sum, row) => sum + row.cash, 0), 1300);
  const printable = printableInvoiceText(s, invoice);
  assert.match(printable, /Total received at issue/);
  assert.match(printable, /Excess returned/);
  assert.doesNotMatch(printable, /Excess kept as advance/);
});

test("posting an overpaid bill requires an explicit excess disposition", async () => {
  const d = formDevice(); d.selectRegular(); d.pay(1400);
  await assert.rejects(d.save(), /Form must commit the trade/);
  assert.match(d.toast(), /Choose whether the extra amount was returned or kept as an advance/);
});

test("actual Bill and Purchase forms can refund part of a saved customer or supplier advance", async () => {
  for (const kind of ["Customer", "Supplier"]) {
    const supplier = kind === "Supplier";
    const d = formDevice({ kind, advance: 100 });
    d.selectRegular();
    d.pay(0);
    d.payBackCredit(50);
    const s = await d.save();
    const trade = supplier ? s.purchases[0] : s.invoices[0];
    const payment = s.payments.find(item => item.notes === `Credit paid back with ${trade.number}`);
    assert.ok(payment, `${kind} credit payback is posted with its new bill`);
    assert.equal(payment.amount, -50);
    assert.equal(payment.voucherNumber, m.nextContactVoucherNumber(d.s, supplier ? "CRV" : "CPV", m.today()));
    assert.ok(payment.balanceAfter);
    assert.equal(m.balance(s, trade), 1300);
    assert.equal(m.unappliedAdvanceBalance(s, kind, supplier ? "supplier" : "regular"), 50);
    assert.equal(supplier ? m.supplierPayableBalance(s, "supplier") : m.contactBalance(s, "Customer", "regular"), 1250);
    assert.doesNotThrow(() => verifyChange(d.s, s, supplier ? "Purchases" : "Billing", {
      actor: { id: "owner", role: "owner" }, occurredAt: new Date().toISOString(),
    }));
    const ledger = createReportData(s, {
      report: `${kind} ledger`, reportContact: supplier ? "supplier" : "regular", query: "", from: "", to: m.today(), status: "All", paymentMethod: "All",
    });
    assert.deepEqual(ledger.contactSummary, { business: 1300, payments: 50, outstanding: 1250 });
  }
});

test("Billing and Purchases allocate an overpayment to an older bill and reconcile its reports and voucher", async () => {
  for (const kind of ["Customer", "Supplier"]) {
    const supplier = kind === "Supplier";
    const d = formDevice({ kind, existingBillDue: 50, allocateExisting: true });
    d.selectRegular();
    d.pay(1350);
    const s = await d.save();
    const trades = supplier ? s.purchases : s.invoices;
    const priorBill = trades.find(trade => trade.id === "older-contact-bill");
    const newBill = trades.find(trade => trade.id !== "older-contact-bill");
    assert.equal(m.balance(s, priorBill), 0);
    assert.equal(m.balance(s, newBill), 0);
    const allocation = s.payments.find(payment => payment.allocations?.some(item => item.tradeId === priorBill.id));
    assert.equal(allocation.amount, 50);
    assert.deepEqual(Array.from(allocation.allocations, item => ({ tradeId: item.tradeId, amount: item.amount })), [{ tradeId: priorBill.id, amount: 50 }]);
    assert.doesNotThrow(() => verifyChange(d.s, s, supplier ? "Purchases" : "Billing", {
      actor: { id: "owner", role: "owner" }, occurredAt: new Date().toISOString(),
    }));

    const report = name => createReportData(s, {
      report: name, reportContact: supplier ? "supplier" : "regular", query: "", from: "", to: m.today(), status: "All", paymentMethod: "All",
    });
    const ledger = report(`${kind} ledger`);
    assert.deepEqual(ledger.contactSummary, { business: 1350, payments: 1350, outstanding: 0 });
    const balanceReport = report(supplier ? "Payables report" : "Receivables report");
    assert.equal(balanceReport.rows.reduce((sum, row) => sum + row[9], 0), 0);
    assert.equal(report("Cash-in-hand report").rows.find(row => row[0] === "Net movement")[1], supplier ? -1350 : 1350);

    const renderVouchers = voucherTables(s);
    const [vouchers] = renderVouchers();
    const expectedType = supplier ? "Cash payment" : "Cash receipt";
    const voucher = vouchers.find(row => row[2] === expectedType && row[5] === m.money(1350));
    assert.ok(voucher, `${expectedType} combines the new bill payment and older-bill allocation`);
    voucher[1].props.onClick();
    const details = renderVouchers();
    const accountingDetails = JSON.stringify(details[1]);
    const allocationDetails = JSON.stringify(details[2]);
    assert.ok(accountingDetails.includes(supplier ? "Accounts payable" : "Accounts receivable"));
    assert.ok(allocationDetails.includes(priorBill.number));
    assert.ok(allocationDetails.includes(newBill.number));
  }
});

test("Payments form collects customer receivables and pays supplier payables through bills", async () => {
  for (const kind of ["Customer", "Supplier"]) {
    const supplier = kind === "Supplier";
    let s = m.emptyStore();
    s = m.saveProduct(s, { id: "settlement-item", name: "Settlement item", sku: "SETTLE-1", barcode: "", category: "General", cost: 10, price: 20, low: 0 }, 2);
    if (supplier) s.suppliers.push({ id: "settlement-contact", name: "Settlement supplier", phone: "", email: "", address: "" });
    else s.customers.push({ id: "settlement-contact", name: "Settlement customer", phone: "", email: "", address: "" });
    s = m.recordTrade(s, supplier ? "Purchase" : "Sale", {
      id: "settlement-bill", date: m.today(), contactId: "settlement-contact",
      lines: [{ productId: "settlement-item", qty: 1, price: supplier ? 10 : 20, cost: 10 }],
      discount: 0, tax: 0, paid: 0, method: "Cash", head: supplier ? "Purchases" : "Sales",
    });
    const bill = supplier ? s.purchases[0] : s.invoices[0];
    const device = paymentFormDevice(s, kind, "settlement-contact");
    device.selectBill(bill);
    const next = await device.save(supplier ? 10 : 20);
    assert.equal(m.balance(next, bill), 0);
    assert.equal(supplier ? m.supplierPayableBalance(next, "settlement-contact") : m.contactBalance(next, "Customer", "settlement-contact"), 0);
    assert.doesNotThrow(() => verifyChange(s, next, "Payments", { actor: { id: "owner", role: "owner" }, occurredAt: new Date().toISOString() }));
    const ledger = createReportData(next, {
      report: `${kind} ledger`, reportContact: "settlement-contact", query: "", from: "", to: m.today(), status: "All", paymentMethod: "All",
    });
    const expected = supplier ? 10 : 20;
    assert.deepEqual(ledger.contactSummary, { business: expected, payments: expected, outstanding: 0 });
    const balanceReport = createReportData(next, {
      report: supplier ? "Payables report" : "Receivables report", reportContact: "", query: "", from: "", to: m.today(), status: "All", paymentMethod: "All",
    });
    assert.equal(balanceReport.rows.reduce((sum, row) => sum + row[9], 0), 0);
    assert.equal(createReportData(next, { report: "Cash-in-hand report", reportContact: "", query: "", from: "", to: m.today(), status: "All", paymentMethod: "All" }).rows.find(row => row[0] === "Net movement")[1], supplier ? -10 : 20);
    const render = voucherTables(next);
    const [vouchers] = render();
    const type = supplier ? "Cash payment" : "Cash receipt";
    const voucher = vouchers.find(row => row[2] === type && row[5] === m.money(expected));
    assert.ok(voucher, `${type} voucher appears in Payments`);
    voucher[1].props.onClick();
    const details = JSON.stringify(render()[1]);
    assert.ok(details.includes(supplier ? "Accounts payable" : "Accounts receivable"));
    const allocationDetails = JSON.stringify(render()[2]);
    assert.ok(allocationDetails.includes(bill.number));
  }
});

test("Payments form refunds held customer and supplier advances with correct ledger and voucher treatment", async () => {
  for (const kind of ["Customer", "Supplier"]) {
    const supplier = kind === "Supplier";
    const contactId = "refund-contact";
    const sourceId = `refund-source-${kind}`;
    const sourceVoucher = supplier ? "CPV-00001" : "CRV-00001";
    const head = supplier ? "Supplier payments" : "Customer payments";
    let s = m.emptyStore();
    if (supplier) s.suppliers.push({ id: contactId, name: "Refund supplier", phone: "", email: "", address: "" });
    else s.customers.push({ id: contactId, name: "Refund customer", phone: "", email: "", address: "" });
    s = m.recordPayment(s, {
      id: sourceId, date: m.today(), kind, contactId, tradeId: "", advance: true,
      amount: 100, method: "Cash", head, voucherNumber: sourceVoucher, notes: "Held advance",
    });
    const device = paymentFormDevice(s, kind, contactId);
    if (supplier) device.receiveSupplierCredit();
    else device.toggleCustomerAccountPayment();
    const next = await device.save(40);
    const refund = next.payments.find(payment => payment.amount === -40);
    assert.ok(refund, `${kind} credit refund is recorded as cash paid out`);
    assert.ok(refund.refundSources?.some(source => source.advanceId === sourceId && source.amount === 40));
    assert.equal(refund.voucherNumber, m.nextContactVoucherNumber(s, supplier ? "CRV" : "CPV", m.today()));
    assert.ok(refund.balanceAfter);
    assert.equal(m.unappliedCreditBalance(next, kind, contactId), 60);
    assert.equal(supplier ? m.supplierPayableBalance(next, contactId) : m.contactBalance(next, kind, contactId), -60);
    assert.doesNotThrow(() => verifyChange(s, next, "Payments", { actor: { id: "owner", role: "owner" }, occurredAt: new Date().toISOString() }));
    const ledger = createReportData(next, {
      report: `${kind} ledger`, reportContact: contactId, query: "", from: "", to: m.today(), status: "All", paymentMethod: "All",
    });
    assert.equal(ledger.contactSummary.outstanding, -60);
    const balanceReport = createReportData(next, {
      report: supplier ? "Payables report" : "Receivables report", reportContact: "", query: "", from: "", to: m.today(), status: "All", paymentMethod: "All",
    });
    assert.equal(balanceReport.rows.reduce((sum, row) => sum + row[9], 0), -60);
    assert.equal(createReportData(next, { report: "Cash-in-hand report", reportContact: "", query: "", from: "", to: m.today(), status: "All", paymentMethod: "All" }).rows.find(row => row[0] === "Net movement")[1], supplier ? -60 : 60);
    const render = voucherTables(next);
    const [vouchers] = render();
    const type = supplier ? "Cash receipt" : "Cash payment";
    const voucher = vouchers.find(row => row[2] === type && row[5] === m.money(40));
    assert.ok(voucher, `${type} refund voucher appears`);
    voucher[1].props.onClick();
    const details = JSON.stringify(render()[1]);
    assert.ok(details.includes(supplier ? "Supplier advances" : "Customer advances"));
    assert.ok(details.includes(sourceVoucher));
  }
});

test("fully paid new walk-in uses Post bill and has no balance", async () => {
  const d = formDevice();
  assert.equal(d.action().value, "post");
  const s = await d.save(), invoice = s.invoices[0];
  assert.equal(invoice.createdBy, "owner");
  assert.equal(invoice.createdByName, "Owner");
  assert.deepEqual(invoice.balanceAfter, { cash: 1300, bank: 0, bankAccounts: [] });
  assert.equal(m.paid(s, invoice), 1300);
  assert.equal(m.balance(s, invoice), 0);
  assert.equal(getPaymentStatus(s, invoice), "Paid");
});

for (const amount of [0, 1210]) {
  test(`new walk-in with ${amount} paid uses Record unpaid bill and can settle later`, async () => {
    const d = formDevice(); d.pay(amount);
    assert.equal(d.action().value, "post");
    assert.equal(d.action().children, "Post bill");
    const s = await d.save(), invoice = s.invoices[0];
    assert.equal(s.customers.length, 2);
    assert.equal(m.paid(s, invoice), amount);
    assert.equal(m.balance(s, invoice), 1300 - amount);
    assert.equal(getPaymentStatus(s, invoice), amount ? "Partial" : "Unpaid");
    const settled = m.recordPayment(s, { id: "receipt", date: m.today(), kind: "Customer", contactId: invoice.contactId, tradeId: invoice.id, advance: false, amount: 1300 - amount, method: "Cash", head: "Customer payments", notes: "Remaining bill payment" });
    assert.equal(settled.invoices.length, 1);
    assert.equal(m.balance(settled, invoice), 0);
    assert.equal(getPaymentStatus(settled, invoice), "Paid");
    assert.equal(m.contactBalance(settled, "Customer", invoice.contactId), 0);
  });
}

test("customer and supplier bill balances, cash and inventory reconcile through settlement", async () => {
  for (const kind of ["Customer", "Supplier"]) {
    const supplier = kind === "Supplier";
    const device = formDevice({ kind });
    device.selectRegular();
    device.pay(0);
    const before = await device.save();
    const beforeTrades = supplier ? before.purchases : before.invoices;
    const bill = beforeTrades[0];
    const totalDue = m.balance(before, bill);
    const cash = store => m.round(m.financialRows(store).reduce((sum, row) => sum + row.cash, 0));
    const contactBalance = store => supplier
      ? m.supplierPayableBalance(store, bill.contactId)
      : m.contactBalance(store, kind, bill.contactId);
    const openingStock = before.products.map(product => m.stock(before, product.id));
    assert.equal(contactBalance(before), totalDue);
    assert.equal(getPaymentStatus(before, bill), "Unpaid");

    const partial = m.recordPayment(before, {
      id: `partial-settlement-${kind.toLowerCase()}`,
      date: m.today(),
      kind,
      contactId: bill.contactId,
      tradeId: bill.id,
      advance: false,
      amount: 1,
      method: "Cash",
      head: supplier ? "Supplier payments" : "Customer payments",
      notes: "Partial bill settlement",
    });
    assert.equal(m.paid(partial, bill), 1);
    assert.equal(m.balance(partial, bill), totalDue - 1);
    assert.equal(contactBalance(partial), totalDue - 1);
    assert.equal(cash(partial) - cash(before), supplier ? -1 : 1);
    assert.equal(getPaymentStatus(partial, bill), "Partial");

    const settled = m.recordPayment(partial, {
      id: `full-settlement-${kind.toLowerCase()}`,
      date: m.today(),
      kind,
      contactId: bill.contactId,
      tradeId: bill.id,
      advance: false,
      amount: m.balance(partial, bill),
      method: "Cash",
      head: supplier ? "Supplier payments" : "Customer payments",
      notes: "Full invoice settlement",
    });
    const settledTrades = supplier ? settled.purchases : settled.invoices;
    const updatedBill = settledTrades.find(item => item.id === bill.id);
    assert.ok(updatedBill);
    assert.equal(settledTrades.length, beforeTrades.length);
    assert.equal(m.total(updatedBill), m.total(bill));
    assert.equal(m.paid(settled, updatedBill), totalDue);
    assert.equal(contactBalance(settled), 0);
    assert.equal(m.round(cash(settled) - cash(before)), supplier ? -totalDue : totalDue);
    assert.deepEqual(settled.products.map(product => m.stock(settled, product.id)), openingStock);
    assert.equal(m.balance(settled, updatedBill), 0);
    assert.equal(getPaymentStatus(settled, updatedBill), "Paid");
    assert.deepEqual(filterTrades(settled, settledTrades, {
      query: "", from: "", to: "", status: "Paid", paymentMethod: "All",
    }, supplier), [updatedBill]);
    assert.equal(filterTrades(settled, settledTrades, {
      query: "", from: "", to: "", status: "Unpaid", paymentMethod: "All",
    }, supplier).length, 0);
  }
});

test("all customer and supplier bill status surfaces use the live payment-status selector", () => {
  const actions = fs.readFileSync("components/stockwell/trade-actions.tsx", "utf8");
  assert.match(actions, /\$\{trade\.number\} · \$\{getPaymentStatus\(s, trade\)\}/);
  const workspace = fs.readFileSync("components/stockwell/workspace-app.tsx", "utf8");
  assert.match(workspace, /const invoice = selectedInvoice\s*\? s\.invoices\.find[\s\S]*?s\.purchases\.find/);
  assert.match(workspace, /const paymentStatus = \(trade: Trade\) => getPaymentStatus\(s, trade\)/);
  assert.match(workspace, /<Badge[^>]*>[\s\S]*?\{paymentStatus\(t\)\}/);
  const sales = fs.readFileSync("components/stockwell/views/sales-view.tsx", "utf8");
  assert.match(sales, /getPaymentStatus\(s, t\)/);
  const contacts = fs.readFileSync("components/stockwell/views/contacts-view.tsx", "utf8");
  assert.match(contacts, /tradeRows\(\(module === "Suppliers" \? s\.purchases : s\.invoices\)/);
  const history = fs.readFileSync("components/stockwell/views/trade-history-view.tsx", "utf8");
  assert.match(history, /tradeRows\(\[p\], true\)/);
  const dashboard = fs.readFileSync("components/stockwell/views/dashboard-view.tsx", "utf8");
  assert.match(dashboard, /\{paymentStatus\(t\)\}/);
  assert.match(dashboard, /\{paymentStatus\(trade\)\}/);
  const pdf = fs.readFileSync("lib/stockwell/invoice-pdf.ts", "utf8");
  assert.match(pdf, /const status = getPaymentStatus\(s, t\)/);
  const preview = fs.readFileSync("components/stockwell/invoice-preview.tsx", "utf8");
  assert.match(preview, /\{paymentStatus\(invoice\)\}/);
});

test("list views sort latest entries on top by default", () => {
  const table = fs.readFileSync("components/stockwell/ui.tsx", "utf8");
  assert.match(table, /const \[page, setPage\] = useState\(0\)/);
  assert.match(table, /pageResetKey[\s\S]*useEffect\(\(\) => setPage\(0\), \[pageResetKey\]\)/);

  const expenses = fs.readFileSync("components/stockwell/views/expenses-view.tsx", "utf8");
  assert.match(expenses, /compareDatedNewestFirst\(a, b\)/);
  assert.match(expenses, /visibleExpenses\.slice\(\)\.reverse\(\)\.sort/);

  const payments = fs.readFileSync("components/stockwell/views/payments-view.tsx", "utf8");
  assert.match(payments, /paymentHistoryEntries[\s\S]*\.reverse\(\)[\s\S]*\.sort\(\(a, b\) => compareDatedNewestFirst/);
  assert.match(payments, /partnerLedgerEntries[\s\S]*\(a\.createdAt \|\| 0\) - \(b\.createdAt \|\| 0\)/);
  assert.match(payments, /partners \|\| \[\]\)[\s\S]*\.reverse\(\)\.sort\(compareDatedNewestFirst\)/);
  assert.match(payments, /bankHistory[\s\S]*\.sort\(\(a, b\) => b\.row\.date\.localeCompare\(a\.row\.date\) \|\| b\.row\.reference\.localeCompare/);
  assert.match(payments, /accountHistory[\s\S]*\.sort\(\(a, b\) => a\.date\.localeCompare\(b\.date\) \|\| a\.reference\.localeCompare/);

  const accounts = fs.readFileSync("components/stockwell/views/account-heads-view.tsx", "utf8");
  assert.match(accounts, /const transactions = accounting[\s\S]*\.sort\(\(a, b\) => b\.date\.localeCompare\(a\.date\) \|\| b\.reference\.localeCompare/);

  const inventory = fs.readFileSync("components/stockwell/views/inventory-view.tsx", "utf8");
  assert.match(inventory, /const sortedCounts = \(s\.stockCounts \|\| \[\]\)\.slice\(\)\.sort\(\(a, b\) => b\.date\.localeCompare\(a\.date\) \|\| b\.createdAt - a\.createdAt \|\| b\.id\.localeCompare\(a\.id\)\)/);

  const notifications = fs.readFileSync("components/stockwell/views/notifications-view.tsx", "utf8");
  assert.match(notifications, /account\.audit\.filter[\s\S]*\.slice\(\)\.sort\(\(a, b\) => b\.occurredAt\.localeCompare\(a\.occurredAt\) \|\| b\.id\.localeCompare\(a\.id\)\)/);

  const productSearch = fs.readFileSync("components/stockwell/product-search.tsx", "utf8");
  assert.match(productSearch, /searchProducts\(store\.products, query\)\.reverse\(\)/);
  assert.match(productSearch, /store\.customers\.slice\(\)\.reverse\(\)/);
  assert.match(productSearch, /store\.suppliers\.slice\(\)\.reverse\(\)/);

  const contacts = fs.readFileSync("components/stockwell/views/contacts-view.tsx", "utf8");
  assert.match(contacts, /rows=\{\(module === "Suppliers" \? s\.suppliers : s\.customers\)\.slice\(\)\.reverse\(\)/);
  assert.match(contacts, /tradeRows\([\s\S]*\.reverse\(\)\.sort\(\(a, b\) => \(b\.createdAt \|\| 0\) - \(a\.createdAt \|\| 0\) \|\| compareTradeNumbersNewestFirst\(a, b\)\)/);
  assert.match(contacts, /Payment history[\s\S]*\.reverse\(\)\.sort\(compareDatedNewestFirst\)\.map/);

  const returns = fs.readFileSync("components/stockwell/views/returns-view.tsx", "utf8");
  assert.match(returns, /\.slice\(\)\s*\.reverse\(\)\s*\.sort\(compareDatedNewestFirst\)/);

  const cheques = fs.readFileSync("components/stockwell/views/cheque-register.tsx", "utf8");
  assert.match(cheques, /chequeEvents[\s\S]*\.reverse\(\)\.sort\(\(a, b\) => b\.date\.localeCompare\(a\.date\) \|\| b\.occurredAt\.localeCompare\(a\.occurredAt\)\)/);

  const actions = fs.readFileSync("components/stockwell/trade-actions.tsx", "utf8");
  assert.match(actions, /corrections[\s\S]*\.reverse\(\)\.sort\(\(a, b\) => b\.date\.localeCompare\(a\.date\) \|\| b\.occurredAt\.localeCompare\(a\.occurredAt\)\)/);

  const walkIn = fs.readFileSync("components/stockwell/views/walk-in-review.tsx", "utf8");
  assert.match(walkIn, /\.slice\(\)\.reverse\(\)\.sort\(\(a, b\) => \(b\.createdAt \|\| 0\) - \(a\.createdAt \|\| 0\) \|\| compareTradeNumbersNewestFirst\(a, b\)\)/);

  const employees = fs.readFileSync("components/stockwell/employee-setup.tsx", "utf8");
  assert.match(employees, /\(s\.employees \|\| \[\]\)\.slice\(\)\.reverse\(\)/);
  assert.match(employees, /\(s\.holidays \|\| \[\]\)\.slice\(\)\.sort\(\(a, b\) => b\.date\.localeCompare\(a\.date\)\)/);
});

test('inline customer save accepts company-only profiles and blocks repeated clicks while pending', async () => {
  const source = fs.readFileSync('components/stockwell/forms/trade-form.tsx', 'utf8');
  const handler = source.slice(source.indexOf('  async function saveCustomer()'), source.indexOf('  async function saveNewProduct()'));
  for (const customerKind of ['Company', 'Walk-in customer']) {
    let release, calls = [], error = '', addingCustomer = true;
    const gate = new Promise(resolve => { release = resolve; });
    const customer = { name: customerKind === 'Company' ? '' : 'Muhammad', company: 'Company From Previous Mode', phone: '', mobile: '', address: '', email: '' };
    const context = { customer, customerKind, customerSaveLock: { current: false }, uid: () => 'new-customer',
      setSavingCustomer() {}, setCustomerError(value) { error = value; }, setPurchaseNotice() {}, setContact() {}, setContactQuery() {}, setAddingCustomer(value) { addingCustomer = value; }, setCustomerKind() {}, setCustomer() {},
      async addCustomer(created) {
        calls.push(created);
        const saved = m.saveContact(m.emptyStore(), 'Customer', created);
        assert.equal(saved.customers.length, 1);
        await gate;
      },
    };
    vm.createContext(context);
    vm.runInContext(ts.transpileModule(handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + '\nthis.saveCustomer = saveCustomer;', context);
    const first = context.saveCustomer();
    await context.saveCustomer();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, customerKind === 'Company' ? customer.company : customer.name);
    assert.equal(calls[0].company, customerKind === 'Company' ? customer.company : '');
    release(); await first;
    assert.equal(error, '');
    assert.equal(addingCustomer, false);
    assert.equal(context.customerSaveLock.current, false);
  }

  let addingCustomer = true, error = '';
  const failedContext = { customer: { name: 'Retry me', company: '', phone: '', mobile: '', address: '', email: '' }, customerKind: 'Walk-in customer',
    customerSaveLock: { current: false }, uid: () => 'failed-customer', setSavingCustomer() {}, setCustomerError(value) { error = value; },
    setPurchaseNotice() {}, setContact() {}, setContactQuery() {}, setAddingCustomer(value) { addingCustomer = value; }, setCustomerKind() {}, setCustomer() {},
    async addCustomer() { throw new Error('Save failed'); },
  };
  vm.createContext(failedContext);
  vm.runInContext(ts.transpileModule(handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + '\nthis.saveCustomer = saveCustomer;', failedContext);
  await failedContext.saveCustomer();
  assert.equal(addingCustomer, true);
  assert.match(error, /could not be added|Save failed/);
  assert.equal(failedContext.customerSaveLock.current, false);
});

test("repeated partial returns preserve cash/credit split, paid amount, and customer balance", async () => {
  let store = m.saveProduct(m.emptyStore(), { id: "partial-item", name: "Twill", sku: "TWILL-3", barcode: "", category: "Fabric", unit: "yard", cost: 60, price: 100, low: 0 }, 5);
  store.customers.push({ id: "repeat-buyer", name: "Repeat buyer", phone: "", email: "", address: "" });
  store = m.recordPayment(store, { id: "repeat-adv", date: previousDate(m.today()), kind: "Customer", contactId: "repeat-buyer", tradeId: "", advance: true, amount: 100, method: "Cash", head: "Customer payments", notes: "Prior credit" });
  store = m.recordTrade(store, "Sale", { id: "repeat-inv", date: previousDate(m.today()), contactId: "repeat-buyer", lines: [{ productId: "partial-item", unit: "yard", qty: 3, price: 100, cost: 60 }], discount: 0, tax: 0, paid: 100, method: "Cash", head: "Sales" });
  store = m.recordPayment(store, { id: "repeat-acct-cash", date: previousDate(m.today()), kind: "Customer", contactId: "repeat-buyer", tradeId: "", accountLevel: true, amount: 100, method: "Cash", head: "Customer payments", notes: "Account receipt" });
  store = m.recordPayment(store, { id: "repeat-credit-app", date: previousDate(m.today()), kind: "Customer", contactId: "repeat-buyer", tradeId: "", allocations: [{ tradeId: "repeat-inv", amount: 200 }], creditApplication: true, creditSources: [{ advanceId: "repeat-adv", amount: 100 }, { accountPaymentId: "repeat-acct-cash", amount: 100 }], amount: 200, method: "Credit adjustment", head: "Customer payments" });

  const submitReturn = async (currentStore, qty, modeChoice) => {
    const slots = [];
    let cursor = 0, committed;
    const hooks = { useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }]; }, useEffect(effect) { effect(); } };
    const exported = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync("components/stockwell/forms/return-form.tsx", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(source, { exports: exported.exports, require(name) {
      if (name === "react") return hooks;
      if (name.endsWith("ui-state-recovery")) return { useRecoverableState: (_name, initial) => hooks.useState(initial) };
      if (name === "@/lib/stockwell/model") return m;
      if (name === "@/lib/stockwell/operations") return operations;
      if (name === "react/jsx-runtime") return require(name);
      return { BarcodeInput: "BarcodeInput", GlassSelect: "GlassSelect", Field: "Field", NumericInput: "NumericInput" };
    } });
    const formData = new FormData();
    formData.set("date", m.today());
    formData.set("reason", `Partial return ${qty}`);
    formData.set("refundMethod", "Cash");
    const props = { s: currentStore, returnKind: "Sales return", selectedTrade: "repeat-inv", setReturnKind() {}, setSelectedTrade() {}, text: (form, key) => String(form.get(key) || "").trim(), submit: async (_event, handler) => handler(formData), commit: async next => { committed = next; } };
    const elements = tree => Array.isArray(tree) ? tree.flatMap(elements) : tree?.props ? [tree, ...elements(tree.props.children)] : [];
    const render = () => { cursor = 0; return exported.exports.ReturnForm(props); };
    let tree = render();
    elements(tree).find(element => element.type === "Field" && element.props.label === "Product 1").props.children.props.onValueChange("partial-item");
    tree = render();
    elements(tree).find(element => element.type === "NumericInput").props.onChange({ target: { value: String(qty) } });
    tree = render();
    if (modeChoice !== "Adjust in ledger") {
      const mode = elements(tree).find(element => element.type === "GlassSelect" && element.props.value === "Adjust in ledger");
      mode.props.onValueChange(modeChoice);
      tree = render();
    }
    const preview = elements(tree).find(element => element.props.role === "status")?.props.children;
    await render().props.onSubmit({ preventDefault() {} });
    assert.ok(committed);
    assert.doesNotThrow(() => verifyChange(currentStore, committed, "Returns & Damage", { actor: { id: "owner", role: "owner" }, occurredAt: new Date().toISOString() }));
    return { next: committed, preview: preview ? JSON.stringify(preview) : "" };
  };

  // Three repeated Rs 100 partial refunds must sum to exact Rs 200 cash and Rs 100 restored credit.
  let s = store;
  const expectedSplits = [
    { cash: 66.67, credit: 33.33, totalCredit: -33.33 },
    { cash: 66.66, credit: 33.34, totalCredit: -66.67 },
    { cash: 66.67, credit: 33.33, totalCredit: -100 },
  ];
  for (const step of expectedSplits) {
    const { next, preview } = await submitReturn(s, 1, "Refund payment");
    assert.ok(preview.includes(String(step.cash)) && preview.includes(String(step.credit)));
    const refund = next.payments.slice(s.payments.length).find(payment => payment.amount < 0 && payment.method === "Cash");
    assert.equal(refund.amount, -step.cash);
    assert.equal(m.paid(next, next.invoices[0]), 300);
    assert.equal(m.balance(next, next.invoices[0]), 0);
    assert.equal(m.contactBalance(next, "Customer", "repeat-buyer"), step.totalCredit);
    assert.equal(m.unappliedAdvanceBalance(next, "Customer", "repeat-buyer"), -step.totalCredit);
    assert.equal(m.availableContactCredit(next, "Customer", "repeat-buyer"), -step.totalCredit);
    s = next;
  }
  const ledger = createReportData(s, { report: "Customer ledger", reportContact: "repeat-buyer", query: "", from: "", to: m.today(), status: "All", paymentMethod: "All" });
  assert.deepEqual(ledger.contactSummary, { business: 0, payments: 100, outstanding: -100 });

  // Leaving a prior partial return in the ledger must not block credit restoration on a later refund.
  let mixed = (await submitReturn(store, 1, "Adjust in ledger")).next;
  assert.equal(m.balance(mixed, mixed.invoices[0]), -100);
  mixed = (await submitReturn(mixed, 1, "Refund payment")).next;
  assert.equal(m.paid(mixed, mixed.invoices[0]), 300);
  assert.equal(m.balance(mixed, mixed.invoices[0]), -100);
  assert.equal(m.unappliedAdvanceBalance(mixed, "Customer", "repeat-buyer"), 33.33);
  assert.equal(m.contactBalance(mixed, "Customer", "repeat-buyer"), -133.33);
  assert.equal(m.availableContactCredit(mixed, "Customer", "repeat-buyer"), 133.33);
});
