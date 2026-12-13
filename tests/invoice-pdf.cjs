const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const m = require(process.env.STOCKWELL_MODEL);
const { createInvoicePdf, invoiceLayout, needsUnicodeFont } = require(
  process.env.STOCKWELL_PDF_MODULE,
);
function fixture(count = 2) {
  const s = m.emptyStore();
  s.products = Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    name: `Premium product ${i + 1} / retail pack`,
    sku: `SKU-${String(i + 1).padStart(3, "0")}`,
    barcode: "",
    category: "General",
    cost: 60,
    price: 100,
    low: 5,
  }));
  s.customers.push({
    id: "c1",
    name: "QA Customer",
    phone: "0300 1234567",
    email: "qa@example.test",
    address: "Test Street, Lahore",
  });
  const t = {
    id: "t1",
    number: "INV-00001",
    createdByName: "QA Staff",
    date: "2026-10-06",
    contactId: "c1",
    lines: s.products.map((p) => ({
      productId: p.id,
      qty: 2,
      price: 100,
      cost: 60,
    })),
    discount: 20,
    tax: 10,
    paid: 50,
    method: "Cash",
    head: "Sales",
  };
  s.invoices.push(t);
  return { s, t };
}
test("layout profiles lock printer geometry and safe content margins", () => {
  assert.deepEqual(invoiceLayout("A4"), {
    width: 210,
    margin: 17,
    maxHeight: 297,
    fontSize: 10,
    leading: 5,
  });
  assert.deepEqual(invoiceLayout("80mm"), {
    width: 80,
    margin: 4,
    maxHeight: 1200,
    fontSize: 9,
    leading: 4.2,
  });
  assert.deepEqual(invoiceLayout("58mm"), {
    width: 58,
    margin: 4,
    maxHeight: 1200,
    fontSize: 9,
    leading: 4.2,
  });
  assert.deepEqual(invoiceLayout("56mm"), {
    width: 56,
    margin: 4,
    maxHeight: 1200,
    fontSize: 9,
    leading: 4.2,
  });
  assert.equal(invoiceLayout("80mm").width - invoiceLayout("80mm").margin * 2, 72);
  assert.equal(invoiceLayout("58mm").width - invoiceLayout("58mm").margin * 2, 50);
});
test("PDF uses real text and lossless compression without raster images", () => {
  const { s, t } = fixture();
  const doc = createInvoicePdf(s, t);
  const compressed = Buffer.from(doc.output("arraybuffer"));
  const uncompressed = Buffer.from(
    createInvoicePdf(s, t, "A4", { compress: false }).output("arraybuffer"),
  );
  assert.ok(compressed.byteLength < uncompressed.byteLength);
  assert.ok(
    compressed.byteLength < 12000,
    `Small invoice is ${compressed.byteLength} bytes`,
  );
  assert.ok(compressed.toString("latin1").includes("/FlateDecode"));
  assert.ok(!compressed.toString("latin1").includes("/Subtype /Image"));
  assert.ok(doc.internal.pages[1].join("\n").includes("INV-00001"));
  assert.equal(doc.getNumberOfPages(), 1);
});
test("PDF discount and tax totals include line and invoice discounts", () => {
  const { s, t } = fixture(1);
  t.lines[0].discount = 10;
  const doc = createInvoicePdf(s, t);
  const page = doc.internal.pages[1].join("\n");
  assert.equal(page.split("(190.00) Tj").length - 1, 2);
  assert.ok(page.includes("(-20.00) Tj"));
  assert.ok(page.includes("17.00"));
  assert.ok(page.includes("187.00"));
});
test("corrected invoice reprints show the previous reference and correction instruction", () => {
  const { s, t } = fixture();
  const doc = createInvoicePdf(s, { ...t, number: "INV-00016", previousNumbers: ["INV-00015"] });
  const page = doc.internal.pages[1].join("\n");
  assert.ok(page.includes("INV-00016"));
  assert.ok(page.includes("INV-00015"));
  assert.ok(page.includes("Corrected reference"));
  assert.ok(page.includes("earlier copy"));
});
test("58 mm and 80 mm PDFs use exact paper width and trim blank receipt length", () => {
  const { s, t } = fixture();
  for (const paper of ["56mm", "58mm", "80mm"]) {
    const doc = createInvoicePdf(s, t, paper);
    const box = doc.getPageInfo(1).pageContext.mediaBox;
    const width = (box.topRightX - box.bottomLeftX) / doc.internal.scaleFactor;
    const height = (box.topRightY - box.bottomLeftY) / doc.internal.scaleFactor;
    assert.ok(Math.abs(width - parseInt(paper)) < 0.01);
    assert.ok(height < 297 && height >= 100, `Receipt height ${height} mm`);
    assert.equal(doc.getNumberOfPages(), 1);
  }
});
test("large invoice paginates and keeps its final line and totals", () => {
  const { s, t } = fixture(120);
  const doc = createInvoicePdf(s, t);
  assert.ok(doc.getNumberOfPages() >= 3);
  const text = doc.internal.pages.flat().join("\n");
  assert.ok(text.includes("SKU-120"));
  assert.ok(text.includes("Total \\(PKR\\)"));
  assert.ok(text.includes("Balance / credit"));
});
test("extremely long product name wraps across pages without dropping text", () => {
  const { s, t } = fixture(1);
  s.products[0].name = "Very long product name ".repeat(200) + "FINALMARKER";
  const doc = createInvoicePdf(s, t);
  assert.ok(doc.getNumberOfPages() > 1);
  assert.ok(doc.internal.pages.flat().join("\n").includes("FINALMARKER"));
});
test("Unicode font is required instead of silently corrupting customer or product names", () => {
  const { s, t } = fixture(1);
  s.products[0].name = "چاول";
  assert.equal(needsUnicodeFont(["Rice"]), false);
  assert.equal(needsUnicodeFont(["چاول"]), true);
  assert.throws(() => createInvoicePdf(s, t), /Unicode font required/);
  const base64 = fs
    .readFileSync(
      path.join(process.cwd(), "public/fonts/stockwell-unicode.ttf"),
    )
    .toString("base64");
  const doc = createInvoicePdf(s, t, "A4", { unicodeFont: base64 });
  const buffer = Buffer.from(doc.output("arraybuffer"));
  assert.ok(buffer.toString("latin1").includes("/ToUnicode"));
  assert.ok(buffer.byteLength < 200000);
});
// Optional scratch PDFs for rendering/extraction QA; never use real user records here.
if (process.env.STOCKWELL_PDF_QA) {
  const dir = process.env.STOCKWELL_PDF_QA;
  fs.mkdirSync(dir, { recursive: true });
  for (const paper of ["A4", "58mm", "80mm"]) {
    const { s, t } = fixture();
    const doc = createInvoicePdf(s, t, paper);
    fs.writeFileSync(
      path.join(dir, `${paper}.pdf`),
      Buffer.from(doc.output("arraybuffer")),
    );
  }
  const { s, t } = fixture(120);
  fs.writeFileSync(
    path.join(dir, "multipage.pdf"),
    Buffer.from(createInvoicePdf(s, t).output("arraybuffer")),
  );
}

test("company invoices include optional NTN and work with name-only customer profiles", () => {
  const { s, t } = fixture();
  s.customers[0] = { id: "c1", name: "Hale Trading", phone: "", email: "", address: "", ntn: "0012345-6" };
  const pdf = Buffer.from(createInvoicePdf(s, t, "A4", { compress: false }).output("arraybuffer")).toString("latin1");
  assert.ok(pdf.includes("Hale Trading"));
  assert.ok(pdf.includes("Prepared by: QA Staff"));
  assert.ok(pdf.includes("NTN: 0012345-6"));
  delete s.customers[0].ntn;
  const nameOnly = Buffer.from(createInvoicePdf(s, t, "A4", { compress: false }).output("arraybuffer")).toString("latin1");
  assert.ok(nameOnly.includes("Hale Trading"));
  assert.ok(!nameOnly.includes("NTN:"));
});

test("bill and purchase notes persist and appear in invoice preview and downloaded PDFs", () => {
  const { s, t } = fixture();
  const { updateDraft } = require(path.join(process.env.STOCKWELL_TEST_DIR, "operations.js"));
  const { validateStore } = require(path.join(process.env.STOCKWELL_TEST_DIR, "operation-validation.js"));
  const saleWithNotes = { ...t, notes: "Deliver before 5 PM - fragile fabric" };
  for (const paper of ["A4", "80mm"]) {
    const pdf = Buffer.from(createInvoicePdf(s, saleWithNotes, paper, { compress: false }).output("arraybuffer")).toString("latin1");
    assert.ok(pdf.includes("NOTES"), `${paper} PDF should include NOTES heading`);
    assert.ok(pdf.includes("Deliver before 5 PM"), `${paper} PDF should include note text`);
  }
  const withoutNotes = Buffer.from(createInvoicePdf(s, t, "A4", { compress: false }).output("arraybuffer")).toString("latin1");
  assert.ok(!withoutNotes.includes("(NOTES)"));

  // Purchase record notes also save, validate, survive draft edits, and render in PDF.
  let store = m.emptyStore();
  store = m.saveProduct(store, { id: "p1", name: "Cotton", sku: "CT-1", barcode: "", category: "Fabric", cost: 100, price: 150, low: 5 }, 0);
  store.suppliers.push({ id: "sup1", name: "Mill One", phone: "", email: "", address: "" });
  const draft = {
    id: "pur-notes-1", number: "", status: "draft", date: m.today(), contactId: "sup1",
    lines: [{ productId: "p1", qty: 2, price: 100, cost: 100 }], discount: 0, tax: 0, paid: 0,
    method: "Cash", head: "Purchases", notes: "  Inspect dye lot on arrival  ",
  };
  let next = m.recordTrade(store, "Purchase", draft);
  assert.equal(next.purchases[0].notes, "Inspect dye lot on arrival");
  assert.doesNotThrow(() => validateStore(next, store));
  next = updateDraft(next, "Purchase", { ...next.purchases[0], notes: "Updated supplier note" });
  assert.equal(next.purchases[0].notes, "Updated supplier note");
  const postedPurchase = { ...next.purchases[0], number: "PUR-00001", status: "posted" };
  const purchasePdf = Buffer.from(createInvoicePdf(next, postedPurchase, "A4", { compress: false }).output("arraybuffer")).toString("latin1");
  assert.ok(purchasePdf.includes("Updated supplier note"));

  // Unicode characters in notes trigger unicode font detection.
  const { invoiceText, needsUnicodeFont } = require(path.join(process.env.STOCKWELL_TEST_DIR, "invoice-pdf.js"));
  assert.equal(needsUnicodeFont(invoiceText(s, { ...t, notes: "حوالہ نوٹ" })), true);

  // Forms and InvoicePreview wire notes input and display.
  assert.match(fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8"), /name="notes"/);
  assert.match(fs.readFileSync("components/stockwell/trade-actions.tsx", "utf8"), /draft\.notes/);
  assert.match(fs.readFileSync("components/stockwell/invoice-preview.tsx", "utf8"), /invoice\.notes\?\.trim\(\)/);
});

test("reference / book no. renders in invoice and purchase PDFs, triggers unicode font detection, and is wired in preview and forms", () => {
  const { s, t } = fixture(1);
  const withRef = { ...t, reference: "BOOK-409" };
  const a4 = Buffer.from(createInvoicePdf(s, withRef, "A4", { compress: false }).output("arraybuffer")).toString("latin1");
  const receipt = Buffer.from(createInvoicePdf(s, withRef, "80mm", { compress: false }).output("arraybuffer")).toString("latin1");
  assert.ok(a4.includes("Ref / book no.: BOOK-409"));
  assert.ok(receipt.includes("Ref / book no.: BOOK-409"));
  const { invoiceText, needsUnicodeFont } = require(path.join(process.env.STOCKWELL_TEST_DIR, "invoice-pdf.js"));
  assert.equal(needsUnicodeFont(invoiceText(s, { ...t, reference: "بک-409" })), true);
  assert.match(fs.readFileSync("components/stockwell/invoice-preview.tsx", "utf8"), /invoice\.reference\?\.trim\(\)/);
  assert.match(fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8"), /name="reference".*defaultValue=/);

  // Posted bills (even with linked payments) allow updating reference & notes via updatePostedTradeMetadata.
  const { updatePostedTradeMetadata } = require(path.join(process.env.STOCKWELL_TEST_DIR, "operations.js"));
  const { validateOperations } = require(path.join(process.env.STOCKWELL_TEST_DIR, "operation-validation.js"));
  let store = m.emptyStore();
  store = m.saveProduct(store, { id: "p1", name: "Cotton", sku: "CT-1", barcode: "", category: "Fabric", cost: 100, price: 150, low: 5 }, 0);
  store.suppliers.push({ id: "sup1", name: "Mill One", phone: "", email: "", address: "" });
  store = m.recordTrade(store, "Purchase", {
    id: "pur-meta-1", number: "", status: "posted", date: m.today(), contactId: "sup1",
    lines: [{ productId: "p1", qty: 2, price: 100, cost: 100 }], discount: 0, tax: 0, paid: 0,
    method: "Cash", head: "Purchases",
  });
  store = m.recordPayment(store, {
    id: "pay-meta-1", date: m.today(), kind: "Supplier", contactId: "sup1", tradeId: "pur-meta-1",
    amount: 50, method: "Cash", head: "Purchases", notes: "Partial payment",
  });
  const owner = { id: "owner-1", role: "owner", name: "Owner" };
  const staff = { id: "staff-1", role: "staff", name: "Staff" };
  const updated = updatePostedTradeMetadata(store, "Purchase", "pur-meta-1", { reference: "  SUP-BOOK-77  ", notes: "  Updated after posting  " }, owner);
  assert.equal(updated.purchases[0].reference, "SUP-BOOK-77");
  assert.equal(updated.purchases[0].notes, "Updated after posting");
  assert.doesNotThrow(() => validateOperations(store, updated, "Purchases", { actor: owner, occurredAt: new Date().toISOString() }));
  // Non-owner cannot update posted purchase metadata.
  assert.throws(() => validateOperations(store, updated, "Purchases", { actor: staff, occurredAt: new Date().toISOString() }));
  // Mutating financial fields without a correction is still rejected.
  const tampered = { ...updated, purchases: [{ ...updated.purchases[0], discount: 10 }] };
  assert.throws(() => validateOperations(store, tampered, "Purchases", { actor: owner, occurredAt: new Date().toISOString() }));
});

test("UI wiring covers Ref / book no. table columns, expense amount search, file-picker cancel guard, and decimal min/step alignment", () => {
  assert.match(fs.readFileSync("components/stockwell/views/trade-history-view.tsx", "utf8"), /"Ref \/ book no\."/);
  assert.match(fs.readFileSync("components/stockwell/views/sales-view.tsx", "utf8"), /"Ref \/ book no\."/);
  assert.match(fs.readFileSync("components/stockwell/views/expenses-view.tsx", "utf8"), /String\(e\.amount\)/);
  assert.match(fs.readFileSync("components/stockwell/ui.tsx", "utf8"), /if \(event\.target !== event\.currentTarget\) return;/);
  assert.match(fs.readFileSync("components/stockwell/forms/trade-form.tsx", "utf8"), /min=\{unitAllowsDecimals\([^\n]+\) \? "0\.01" : "1"\}/);
  assert.match(fs.readFileSync("components/stockwell/trade-actions.tsx", "utf8"), /min=\{unitAllowsDecimals\([^\n]+\) \? "0\.01" : "1"\}/);

  const { createReportData } = require(path.join(process.env.STOCKWELL_TEST_DIR, "reports.js"));
  const s = m.emptyStore();
  s.expenses.push(
    { id: "e1", number: "EXP-00001", date: m.today(), category: "Transport", head: "Expenses", amount: 600, method: "Cash", notes: "Delivery" },
    { id: "e2", number: "EXP-00002", date: m.today(), category: "Tea", head: "Expenses", amount: 150, method: "Cash", notes: "Office" },
  );
  const matched = createReportData(s, { report: "Expense report", query: "600", from: "", to: m.today(), status: "All", paymentMethod: "All", reportContact: "", owner: true });
  assert.equal(matched.rows.length, 1);
  assert.equal(matched.rows[0][4], 600);
});
