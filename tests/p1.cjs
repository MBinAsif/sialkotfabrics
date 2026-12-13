const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const fs = require('node:fs'), os = require('node:os'), { spawnSync } = require('node:child_process');
const m = require(process.env.STOCKWELL_MODEL);
const o = require(path.join(process.env.STOCKWELL_TEST_DIR, 'operations.js'));
const w = require(path.join(process.env.STOCKWELL_TEST_DIR, 'workspace.js'));
const a = require(path.join(process.env.STOCKWELL_TEST_DIR, 'accounts.js'));
const j = require(path.join(process.env.STOCKWELL_TEST_DIR, 'journals.js'));
const b = require(path.join(process.env.STOCKWELL_TEST_DIR, 'bank-vouchers.js'));
const r = require(path.join(process.env.STOCKWELL_TEST_DIR, 'reports.js'));
const recovery = require(path.join(process.env.STOCKWELL_TEST_DIR, 'recovery.js'));
const validation = require(path.join(process.env.STOCKWELL_TEST_DIR, 'operation-validation.js'));
const invoicePdf = require(path.join(process.env.STOCKWELL_TEST_DIR, 'invoice-pdf.js'));
const owner = { id: 'owner', role: 'owner' }, clerk = { id: 'clerk', role: 'member' };
const day = m.today(), yesterday = o.previousDate(day), before = o.previousDate(day, 2);
const context = actor => ({ actor, occurredAt: new Date().toISOString() });
function fixture() {
 let s = m.saveProduct(m.emptyStore(), { id: 'p', name: 'Cloth', sku: 'P1', barcode: '', category: 'General', cost: 5, price: 10, low: 0 }, 20);
 s.customers.push({ id: 'customer', name: 'Buyer', phone: '+92 300-123', address: '', email: '' });
 s.suppliers.push({ id: 'supplier', name: 'Supplier', phone: '', address: '', email: '' });
 return s;
}
const bill = patch => ({ id: 'bill', number: '', date: before, contactId: 'customer', lines: [{ productId: 'p', qty: 2, price: 10, cost: 5 }], discount: 0, tax: 0, paid: 0, method: 'Cash', head: 'Sales', ...patch });
const opts = (report, to = '', from = '') => ({ report, to, from, query: '', status: 'All', paymentMethod: 'All', reportContact: '' });
function posted() { return m.recordTrade(fixture(), 'Sale', bill()); }
test('posted invoice product identity remains stable after catalog edits', () => {
 const s = posted(), saved = s.invoices[0];
 assert.deepEqual(saved.lines[0].productSnapshot, { name: 'Cloth', sku: 'P1', color: undefined, gsm: undefined, packing: undefined, size: undefined });
 const renamed = { ...s, products: s.products.map(product => ({ ...product, name: 'New catalog name', sku: 'P2', color: 'Later colour' })) };
 const text = invoicePdf.invoiceText(renamed, saved);
 assert.ok(text.includes('Cloth')); assert.ok(text.includes('P1')); assert.ok(!text.includes('New catalog name')); assert.ok(!text.includes('Later colour'));
});
test('product identity for a draft bill is captured when the bill posts', () => {
 const draft = m.recordTrade(fixture(), 'Sale', bill({ status: 'draft', paid: 20 }));
 const updatedCatalog = { ...draft, products: draft.products.map(product => ({ ...product, name: 'Renamed before posting', sku: 'P2' })) };
 const posted = o.postTrade(updatedCatalog, 'Sale', 'bill');
 assert.equal(posted.invoices[0].lines[0].productSnapshot.name, 'Renamed before posting');
 assert.equal(posted.invoices[0].lines[0].productSnapshot.sku, 'P2');
});
test('product base unit stays editable after purchases until a sale or return exists', () => {
 let s = m.saveProduct(m.emptyStore(), { id: 'p-u', name: 'Fleece', sku: 'U1', barcode: '', category: 'General', unit: 'yard', cost: 5, price: 10, low: 0 }, 0);
 s.suppliers.push({ id: 'supplier', name: 'Supplier', phone: '', address: '', email: '' });
 s.customers.push({ id: 'customer', name: 'Buyer', phone: '+92 300-123', address: '', email: '' });
 s = m.recordTrade(s, 'Purchase', bill({ id: 'pur-u', contactId: 'supplier', head: 'Purchases', lines: [{ productId: 'p-u', unit: 'yard', qty: 5.25, price: 10, cost: 10 }] }));
 // With only a purchase (no sales yet), changing yard -> kg succeeds on both model and server validation.
 const toKg = m.saveProduct(s, { ...s.products[0], unit: 'kg' });
 assert.equal(toKg.products[0].unit, 'kg');
 assert.doesNotThrow(() => validation.validateOperations(s, toKg, 'Inventory', context(owner)));
 // Switching to a whole-number unit while fractional stock exists is blocked.
 assert.throws(() => m.saveProduct(s, { ...s.products[0], unit: 'piece' }), /whole-number unit/);
 // Once a sale exists, changing the base unit is locked.
 const sold = m.recordTrade(toKg, 'Sale', bill({ id: 'inv-u', lines: [{ productId: 'p-u', unit: 'kg', qty: 1, price: 10, cost: 5 }] }));
 assert.throws(() => m.saveProduct(sold, { ...sold.products[0], unit: 'gram' }), /base unit cannot change/);
 const changed = { ...sold, products: sold.products.map(product => product.id === 'p-u' ? { ...product, unit: 'gram' } : product) };
 assert.throws(() => validation.validateOperations(sold, changed, 'Inventory', context(owner)), /base unit cannot change/);
 assert.throws(() => w.prepareSyncChange(sold, { store: changed, module: 'Inventory', id: 'stale-uom-edit', actorId: owner.id, action: 'Change product unit', occurredAt: new Date().toISOString() }, context(owner)), /base unit cannot change/);
 assert.equal(sold.products[0].unit, 'kg');
});
test('new bill lines must use the product base unit', () => {
 assert.throws(() => m.recordTrade(fixture(), 'Sale', { ...bill(), lines: [{ productId: 'p', unit: 'yard', qty: 1, price: 10, cost: 5 }] }), /Use piece/);
 const s = fixture(), valid = m.recordTrade(s, 'Sale', bill());
 const tampered = { ...valid, invoices: valid.invoices.map(trade => ({ ...trade, lines: trade.lines.map(line => ({ ...line, unit: 'yard' })) })) };
 assert.throws(() => w.prepareSyncChange(s, { store: tampered, module: 'Billing', id: 'stale-line-unit', actorId: owner.id, action: 'Post bill', occurredAt: new Date().toISOString() }, context(owner)), /Use piece/);
});
test('returns against a known historical unit mismatch require review', () => {
 let s = m.recordTrade(fixture(), 'Sale', { ...bill(), lines: [{ productId: 'p', unit: 'piece', qty: 2, price: 10, cost: 5 }] });
 s = { ...s, products: s.products.map(product => product.id === 'p' ? { ...product, unit: 'gram' } : product) };
 assert.throws(() => m.recordReturn(s, { id: 'legacy-return', date: day, kind: 'Sales return', tradeId: 'bill', productId: 'p', qty: 1, amount: 10, cost: 5, reason: 'Test legacy mismatch' }), /different unit than the product's current base unit/);
 const oldLine = s.invoices[0].lines[0];
 const reorderedLine = { unit: oldLine.unit, productId: oldLine.productId, qty: oldLine.qty, price: oldLine.price, cost: oldLine.cost, locationId: oldLine.locationId, discount: oldLine.discount };
 assert.doesNotThrow(() => o.correctTrade(s, 'Sale', { ...s.invoices[0], lines: [reorderedLine] }, 'Preserve historical line units', owner, day));
 assert.throws(() => o.correctTrade(s, 'Sale', { ...s.invoices[0], lines: [{ ...s.invoices[0].lines[0], qty: 3 }] }, 'Do not add another mismatched line', owner, day), /Use gram/);
 assert.equal(s.invoices[0].lines[0].unit, 'piece');
});
test('customer and supplier refunds reduce only attributed invoice credit and reserve pending cheques', () => {
 for (const supplier of [false, true]) {
  const kind = supplier ? 'Supplier' : 'Customer';
  const billKind = supplier ? 'Purchase' : 'Sale';
  const contactId = supplier ? 'supplier' : 'customer';
  let s = m.recordTrade(fixture(), billKind, bill({ id: `refund-${kind}`, contactId, head: supplier ? 'Purchases' : 'Sales', paid: 20 }));
  const trade = (supplier ? s.purchases : s.invoices)[0];
  s = m.recordReturn(s, { id: `return-${kind}`, date: day, kind: supplier ? 'Purchase return' : 'Sales return', tradeId: trade.id, productId: 'p', qty: 1, amount: 10, cost: 5, reason: 'Test return' });
  assert.equal(m.balance(s, trade), -10);
  const cashBeforeRefund = m.financialRows(s).reduce((sum, row) => sum + row.cash + row.bank, 0);
  s = m.refundContactCredit(s, kind, contactId, 5, 'Cash', supplier ? 'Supplier payments' : 'Customer payments', day, 'Partial refund', `trade:${trade.id}`);
  const currentTrade = (supplier ? s.purchases : s.invoices)[0];
  assert.equal(m.balance(s, currentTrade), -5);
  assert.equal(m.contactBalance(s, kind, contactId), -5);
  assert.equal(m.financialRows(s).reduce((sum, row) => sum + row.cash + row.bank, 0) - cashBeforeRefund, supplier ? 5 : -5);
  const savedRefund = s.payments.at(-1);
  const retry = m.recordPayment(s, savedRefund);
  assert.equal(retry.payments.length, s.payments.length);
  assert.deepEqual(m.financialRows(retry).map(row => [row.cash, row.bank]), m.financialRows(s).map(row => [row.cash, row.bank]));
  assert.throws(() => m.refundContactCredit(s, kind, contactId, 6, 'Cash', supplier ? 'Supplier payments' : 'Customer payments', day, 'Too much', `trade:${trade.id}`), /source no longer has enough/);
  const cheque = m.refundContactCredit(s, kind, contactId, 5, 'Cheque', supplier ? 'Supplier payments' : 'Customer payments', day, 'Pending refund', `trade:${trade.id}`, { chequeNumber: `REF-${kind}`, chequeBank: 'HBL', chequeDate: day });
  assert.equal(m.balance(cheque, currentTrade), -5);
  assert.equal(m.availableContactCredit(cheque, kind, contactId), 0);
  const restored = o.changeCheque(cheque, cheque.payments.at(-1).id, 'bounced', day, '', 'Bounced refund', owner);
  assert.equal(m.availableContactCredit(restored, kind, contactId), 5);
  const clearedCheque = o.changeCheque(cheque, cheque.payments.at(-1).id, 'cleared', day, 'cash', 'Cleared refund', owner);
  assert.equal(m.balance(clearedCheque, currentTrade), 0);
  assert.equal(m.availableContactCredit(clearedCheque, kind, contactId), 0);
 }
});
test('server validation rejects new unallocated negative account payments', () => {
 const s = posted();
 const invalid = { id: 'unallocated-refund', date: day, kind: 'Customer', contactId: 'customer', tradeId: '', accountLevel: true, amount: -1, method: 'Cash', head: 'Customer payments', notes: 'No source' };
 assert.throws(() => w.verifyChange(s, { ...s, payments: [...s.payments, invalid] }, 'Payments', context(clerk)), /Select one or more credit sources/);
});
test('account refunds require Payments while source-linked return refunds stay in Returns & Damage', () => {
 for (const supplier of [false, true]) {
  const kind = supplier ? 'Supplier' : 'Customer';
  const contactId = supplier ? 'supplier' : 'customer';
  const billKind = supplier ? 'Purchase' : 'Sale';
  const billModule = supplier ? 'Purchases' : 'Billing';
  const returnKind = supplier ? 'Purchase return' : 'Sales return';
  const head = supplier ? 'Supplier payments' : 'Customer payments';
  const makeTrade = () => m.recordTrade(fixture(), billKind, bill({ id: `module-route-${kind}`, contactId, head: supplier ? 'Purchases' : 'Sales', paid: 20 }));
  const original = makeTrade();
  const trade = (supplier ? original.purchases : original.invoices)[0];
  const returnInput = { id: `module-route-return-${kind}`, date: day, kind: returnKind, tradeId: trade.id, productId: 'p', qty: 1, amount: 10, cost: 5, reason: 'Module routing regression' };
  const withCredit = m.recordReturn(original, returnInput);
  const contactRefund = m.refundContactCredit(withCredit, kind, contactId, 5, 'Cash', head, day, 'Profile refund', `trade:${trade.id}`);
  assert.doesNotThrow(() => w.verifyChange(withCredit, contactRefund, 'Payments', context(owner)));
  for (const wrongModule of [supplier ? 'Suppliers' : 'Customers', billModule, 'Sales', 'Returns & Damage']) {
   assert.throws(() => w.verifyChange(withCredit, contactRefund, wrongModule, context(owner)), /cannot change those records|account-level .* Payments/i, `${kind} profile refund must not be authorized through ${wrongModule}`);
  }

  const returnWithRefund = m.recordPayment(m.recordReturn(original, returnInput), {
   id: `module-route-automatic-refund-${kind}`, date: day, kind, contactId, tradeId: '', accountLevel: true,
   amount: -10, method: 'Cash', head, notes: 'Automatic refund for return RTN-00001',
   refundSources: [{ tradeId: trade.id, amount: 10 }],
  });
  assert.doesNotThrow(() => w.verifyChange(original, returnWithRefund, 'Returns & Damage', context(owner)));
 }
});
test('billing and purchases can pay back an existing customer or supplier credit with the new bill', () => {
 for (const supplier of [false, true]) {
  const kind = supplier ? 'Supplier' : 'Customer';
  const contactId = supplier ? 'supplier' : 'customer';
  const billKind = supplier ? 'Purchase' : 'Sale';
  const billModule = supplier ? 'Purchases' : 'Billing';
  const head = supplier ? 'Supplier payments' : 'Customer payments';
  const original = m.recordPayment(fixture(), {
   id: `credit-payback-source-${kind}`, date: before, kind, contactId, tradeId: '', advance: true,
   amount: 100, method: 'Cash', head, voucherNumber: supplier ? 'CPV-00001' : 'CRV-00001', notes: 'Existing credit',
  });
  const next = m.recordTrade(original, billKind, bill({
   id: `credit-payback-bill-${kind}`, contactId, head: supplier ? 'Purchases' : 'Sales', paid: 0,
  }));
  const trade = (supplier ? next.purchases : next.invoices).find(item => item.id === `credit-payback-bill-${kind}`);
  let refunded = m.refundContactCredit(next, kind, contactId, 50, 'Cash', head, day, `Credit paid back with ${trade.number}`);
  const refundPayment = refunded.payments.at(-1);
  const refundPrefix = supplier ? 'CRV' : 'CPV';
  refunded = { ...refunded, payments: refunded.payments.map(payment => payment.id === refundPayment.id
   ? { ...payment, voucherNumber: m.nextContactVoucherNumber(refunded, refundPrefix, day) }
   : payment) };
  const refundSnapshot = o.financialBalanceSnapshot(refunded);
  refunded = { ...refunded, payments: refunded.payments.map(payment => payment.id === refundPayment.id
   ? { ...payment, balanceAfter: refundSnapshot }
   : payment) };
  assert.doesNotThrow(() => w.verifyChange(original, refunded, billModule, context(owner)));
  assert.equal(m.contactBalance(refunded, kind, contactId), -30);
  const cashMovement = store => m.financialRows(store).reduce((sum, row) => sum + row.cash, 0);
  assert.equal(cashMovement(refunded) - cashMovement(next), supplier ? 50 : -50);
  const ledger = r.createReportData(refunded, { ...opts(supplier ? 'Supplier ledger' : 'Customer ledger', day), reportContact: contactId });
  assert.deepEqual(ledger.contactSummary, { business: 20, payments: 50, outstanding: -30 });
  const accountReport = r.createReportData(refunded, opts(supplier ? 'Payables report' : 'Receivables report', day));
  assert.ok(accountReport.rows.some(row => row[0] === 'ADVANCE' && row[9] === -50));
  assert.equal(accountReport.rows.reduce((sum, row) => sum + row[9], 0), -30);
  assert.equal(refunded.payments.at(-1).voucherNumber, m.nextContactVoucherNumber(next, refundPrefix, day));
  assert.deepEqual(refunded.payments.at(-1).balanceAfter, refundSnapshot);
 }
});
test('one refund can settle portions of invoice credit and an advance', () => {
 let s = m.recordPayment(fixture(), { id: 'mixed-advance', date: before, kind: 'Customer', contactId: 'customer', tradeId: '', advance: true, amount: 20, method: 'Cash', head: 'Customer payments', notes: 'Advance source' });
 s = m.recordTrade(s, 'Sale', bill({ id: 'mixed-credit', lines: [{ productId: 'p', qty: 2, price: 10, cost: 5 }], paid: 20 }));
 s = m.recordReturn(s, { id: 'mixed-return', date: day, kind: 'Sales return', tradeId: 'mixed-credit', productId: 'p', qty: 1, amount: 10, cost: 5, reason: 'Return credit' });
 s = m.recordTrade(s, 'Sale', bill({ id: 'mixed-due', lines: [{ productId: 'p', qty: 4, price: 10, cost: 5 }], paid: 0 }));
 assert.equal(m.balance(s, s.invoices.find(item => item.id === 'mixed-credit')), -10);
 s = m.refundContactCredit(s, 'Customer', 'customer', 15, 'Bank', 'Customer payments', day, 'Mixed-source refund');
 const payment = s.payments.at(-1);
 assert.deepEqual(payment.refundSources.map(source => source.amount), [10, 5]);
 assert.equal(payment.refundSources[0].tradeId, 'mixed-credit');
 assert.equal(payment.refundSources[1].advanceId, 'mixed-advance');
 assert.equal(m.balance(s, s.invoices.find(item => item.id === 'mixed-credit')), 0);
 assert.equal(m.remainingAdvancePayments(s, 'Customer', 'customer').find(item => item.payment.id === 'mixed-advance')?.amount, 15);
});
test('two PKR 150 returns reconcile as invoice credit plus held advance without failed-refund mutations', () => {
 let initial = fixture();
 initial = { ...initial, movements: [...initial.movements, { id: 'extra-return-stock', productId: 'p', qty: 100, unitCost: 5, date: before, type: 'Opening stock', reference: 'extra stock' }] };
 let s = m.recordTrade(initial, 'Sale', bill({ id: 'mixed-two-returns', lines: [{ productId: 'p', qty: 90, price: 10, cost: 5 }], paid: 900 }));
 const invoice = s.invoices.find(item => item.id === 'mixed-two-returns');
 s = m.recordReturn(s, { id: 'return-as-advance', date: day, kind: 'Sales return', tradeId: invoice.id, productId: 'p', qty: 15, amount: 0, cost: 0, reason: 'Hold return as advance' });
 s = m.recordPayment(s, { id: 'return-credit-transfer', date: day, kind: 'Customer', contactId: 'customer', tradeId: invoice.id, amount: -150, method: 'Credit adjustment', head: 'Customer payments', notes: 'Return credit transferred to advance' });
 s = m.recordPayment(s, { id: 'return-held-advance', date: day, kind: 'Customer', contactId: 'customer', tradeId: '', advance: true, amount: 150, method: 'Credit adjustment', head: 'Customer payments', notes: `Return credit held as advance from ${invoice.number}` });
 s = m.recordReturn(s, { id: 'return-as-bill-credit', date: day, kind: 'Sales return', tradeId: invoice.id, productId: 'p', qty: 15, amount: 0, cost: 0, reason: 'Keep credit on bill' });
 assert.equal(m.balance(s, invoice), -150);
 assert.equal(m.contactBalance(s, 'Customer', 'customer'), -300);
 assert.equal(m.contactCreditBreakdown(s, 'Customer', 'customer').availableAmount, 300);
 assert.equal(m.remainingAdvancePayments(s, 'Customer', 'customer').find(item => item.payment.id === 'return-held-advance')?.amount, 150);
 const ledger = r.createReportData(s, { ...opts('Customer ledger', day), reportContact: 'customer' });
 assert.equal(ledger.contactSummary?.outstanding, -300);
 const beforeRejectedRefund = structuredClone(s);
 assert.throws(() => m.refundContactCredit(s, 'Customer', 'customer', 301, 'Cash', 'Customer payments', day, 'Must reject over-refund'), /available balance/i);
 assert.deepEqual(s, beforeRejectedRefund, 'rejected refund leaves all balances and records unchanged');
});
test('multi-source refund rows total the settlement and preserve proportional cents', () => {
 let s = fixture();
 s = m.recordPayment(s, { id: 'mixed-source-advance-regression', date: before, kind: 'Customer', contactId: 'customer', tradeId: '', advance: true, amount: 50, method: 'Cash', head: 'Customer payments', notes: 'Advance' });
 s = m.recordTrade(s, 'Sale', bill({ id: 'mixed-source-invoice-regression', lines: [{ productId: 'p', qty: 2, price: 100, cost: 5 }], paid: 100 }));
 s = m.recordReturn(s, { id: 'mixed-source-return-regression', date: day, kind: 'Sales return', tradeId: 'mixed-source-invoice-regression', productId: 'p', qty: 1, amount: 100, cost: 5, reason: 'Refund source test' });
 s = { ...s, payments: [...s.payments, { id: 'manual-mixed-refund-row-regression', date: day, kind: 'Customer', contactId: 'customer', tradeId: '', accountLevel: true, amount: -150, method: 'Cash', head: 'Customer payments', notes: 'Mixed-source refund', refundSources: [{ tradeId: 'mixed-source-invoice-regression', amount: 100 }, { advanceId: 'mixed-source-advance-regression', amount: 50 }] }] };
 const refundRows = m.financialRows(s).filter(row => row.type === 'Customer credit refund');
 assert.equal(refundRows.reduce((sum, row) => sum + row.cash, 0), -150, 'a refund split across sources must create one cash movement equal to the refund');
 const centSplit = m.financialRows({ ...s, payments: [{ id: 'cent-split-refund-regression', date: day, kind: 'Customer', contactId: 'customer', tradeId: '', accountLevel: true, amount: -0.05, method: 'Cash', head: 'Customer payments', refundSources: [{ tradeId: 'mixed-source-invoice-regression', amount: 0.01 }, { advanceId: 'mixed-source-advance-regression', amount: 0.02 }] }] }).filter(row => row.type === 'Customer credit refund');
 assert.equal(centSplit.reduce((sum, row) => sum + row.cash, 0), -0.05, 'rounded source movements still sum to the exact settled amount');
});
test('three-source refund rows conserve customer and supplier cash/bank movement', () => {
 const sources = [{ tradeId: 'invoice-source', amount: 100 }, { advanceId: 'advance-source', amount: 30 }, { accountBalance: true, amount: 20 }];
 const payments = [
  { id: 'customer-cash-three-sources', date: day, kind: 'Customer', contactId: 'customer', tradeId: '', accountLevel: true, amount: -150, method: 'Cash', head: 'Customer payments', refundSources: sources },
  { id: 'customer-bank-three-sources', date: day, kind: 'Customer', contactId: 'customer', tradeId: '', accountLevel: true, amount: -150, method: 'Bank', head: 'Customer payments', refundSources: sources },
  { id: 'supplier-cash-three-sources', date: day, kind: 'Supplier', contactId: 'supplier', tradeId: '', accountLevel: true, amount: -150, method: 'Cash', head: 'Supplier payments', refundSources: sources },
  { id: 'supplier-bank-three-sources', date: day, kind: 'Supplier', contactId: 'supplier', tradeId: '', accountLevel: true, amount: -150, method: 'Bank', head: 'Supplier payments', refundSources: sources },
 ];
 const rows = m.financialRows({ ...fixture(), payments });
 const type = kind => rows.filter(row => row.type === `${kind} credit refund`);
 assert.equal(type('Customer').filter(row => row.method === 'Cash').reduce((sum, row) => sum + row.cash, 0), -150);
 assert.equal(type('Customer').filter(row => row.method === 'Bank').reduce((sum, row) => sum + row.bank, 0), -150);
 assert.equal(type('Supplier').filter(row => row.method === 'Cash').reduce((sum, row) => sum + row.cash, 0), 150);
 assert.equal(type('Supplier').filter(row => row.method === 'Bank').reduce((sum, row) => sum + row.bank, 0), 150);
});
test('pending advance refund reservation remains distinct in balances, reports, ledgers and cheque outcomes', () => {
 for (const kind of ['Customer', 'Supplier']) {
  const contactId = kind === 'Customer' ? 'customer' : 'supplier';
  const head = kind === 'Customer' ? 'Customer payments' : 'Supplier payments';
  let s = m.recordPayment(fixture(), { id: `${kind}-advance-800-report`, date: before, kind, contactId, tradeId: '', advance: true, amount: 800, method: 'Cash', head, notes: 'Advance' });
  const originalCash = o.cashStatement(s).closing;
  s = m.refundContactCredit(s, kind, contactId, 300, 'Cheque', head, day, 'Reserved refund', `advance:${kind}-advance-800-report`, { chequeNumber: `RES-${kind}`, chequeBank: 'HBL', chequeDate: day });
  assert.equal(m.contactBalance(s, kind, contactId), -800, `${kind} settled liability stays at 800`);
  assert.equal(m.contactCreditBreakdown(s, kind, contactId).availableAmount, 500, `${kind} available credit is 500`);
  assert.equal(m.contactCreditBreakdown(s, kind, contactId).reservedAmount, 300, `${kind} reserved credit is 300`);
  assert.equal(o.cashStatement(s).closing, originalCash, `${kind} pending cheque does not move cash`);
  assert.equal(r.createReportData(s, { ...opts(`${kind} ledger`), reportContact: contactId }).contactSummary.outstanding, -800, `${kind} ledger retains settled balance`);
  const advanceReport = r.createReportData(s, opts(kind === 'Customer' ? 'Receivables report' : 'Payables report'));
  const availableRow = advanceReport.rows.find(row => row[0] === 'ADVANCE');
  assert.equal(availableRow?.[8], 500, `${kind} receivable/payable report shows only unreserved credit as available`);
  const paymentId = s.payments.at(-1).id;
  const cleared = o.changeCheque(s, paymentId, 'cleared', day, 'cash', 'Cleared refund', owner);
  assert.equal(m.contactBalance(cleared, kind, contactId), -500);
  assert.equal(o.cashStatement(cleared).closing, originalCash + (kind === 'Customer' ? -300 : 300));
  assert.equal(m.contactCreditBreakdown(cleared, kind, contactId).reservedAmount, 0);
  const bounced = o.changeCheque(s, paymentId, 'bounced', day, '', 'Bounced refund', owner);
  assert.equal(m.contactBalance(bounced, kind, contactId), -800);
  assert.equal(m.contactCreditBreakdown(bounced, kind, contactId).availableAmount, 800);
  assert.equal(o.cashStatement(bounced).closing, originalCash);
  const cancelled = o.changeCheque(s, paymentId, 'cancelled', day, '', 'Cancelled refund', owner);
  assert.equal(m.contactBalance(cancelled, kind, contactId), -800);
  assert.equal(m.contactCreditBreakdown(cancelled, kind, contactId).availableAmount, 800);
  assert.equal(m.contactCreditBreakdown(cancelled, kind, contactId).reservedAmount, 0);
 }
});
test('opening credit can mix with direct refund sources and pending cheque reservations', () => {
 let s = fixture();
 s = m.saveContact(s, 'Customer', { ...s.customers[0], openingBalance: -500, openingBalanceDate: before });
 s = m.recordTrade(s, 'Sale', bill({ id: 'opening-mixed-invoice', paid: 20 }));
 s = m.recordReturn(s, { id: 'opening-mixed-return', date: day, kind: 'Sales return', tradeId: 'opening-mixed-invoice', productId: 'p', qty: 1, amount: 10, cost: 5, reason: 'Mixed opening credit' });
 assert.equal(m.contactCreditBreakdown(s, 'Customer', 'customer').availableAmount, 510);
 s = m.refundContactCredit(s, 'Customer', 'customer', 150, 'Bank', 'Customer payments', day, 'Mixed direct and opening credit', 'multiple');
 assert.deepEqual(s.payments.at(-1).refundSources.map(source => source.amount), [10, 140]);
 assert.equal(s.payments.at(-1).refundSources[1].accountBalance, true);
 assert.equal(m.availableContactCredit(s, 'Customer', 'customer'), 360);
 const pending = m.refundContactCredit(s, 'Customer', 'customer', 100, 'Cheque', 'Customer payments', day, 'Opening credit reservation', 'balance', { chequeNumber: 'OPEN-100', chequeBank: 'HBL', chequeDate: day });
 assert.equal(m.contactBalance(pending, 'Customer', 'customer'), -360);
 assert.equal(m.contactCreditBreakdown(pending, 'Customer', 'customer').reservedAmount, 100);
 assert.equal(m.availableContactCredit(pending, 'Customer', 'customer'), 260);
});
test('negative opening account credit can be saved, refunded partially or fully, and applied to a bill', () => {
 const base = fixture();
 const opening = m.saveContact(base, 'Customer', { ...base.customers[0], openingBalance: -500, openingBalanceDate: before });
 const partial = m.refundContactCredit(opening, 'Customer', 'customer', 200, 'Cash', 'Customer payments', day, 'Partial opening refund', 'balance');
 assert.deepEqual(partial.payments.at(-1).refundSources, [{ accountBalance: true, amount: 200 }]);
 assert.equal(m.availableContactCredit(partial, 'Customer', 'customer'), 300);
 const full = m.refundContactCredit(partial, 'Customer', 'customer', 300, 'Bank', 'Customer payments', day, 'Remaining opening refund', 'balance');
 assert.equal(m.availableContactCredit(full, 'Customer', 'customer'), 0);
 let withBill = m.recordTrade(opening, 'Sale', bill({ id: 'opening-credit-application', contactId: 'customer', paid: 0 }));
 withBill = m.applyHeldCreditToTrade(withBill, 'Customer', withBill.invoices[0], 20);
 assert.deepEqual(withBill.payments.at(-1).creditSources, [{ accountBalance: true, amount: 20 }]);
});
test('daily closing subtracts purchase returns from net purchases', () => {
 let s = fixture();
 const date = day;
 s = m.recordTrade(s, 'Purchase', { id: 'close-purchase-1000', date, contactId: 'supplier', lines: [{ productId: 'p', qty: 20, price: 50, cost: 5 }], discount: 0, tax: 0, paid: 0, method: 'Cash', head: 'Purchases' });
 s = m.recordReturn(s, { id: 'close-purchase-return-200', date, kind: 'Purchase return', tradeId: 'close-purchase-1000', productId: 'p', qty: 4, amount: 200, cost: 5, reason: 'Return goods' });
 const closed = o.closeDay(s, date, o.cashStatement(s, '', date).closing, '', owner);
 assert.equal(closed.dailyCloses.at(-1).summary.purchases, -800);
});
test('yearly summary shows gross sales, returns, net sales, and all cash/bank movement', () => {
 const date = day;
 let s = m.recordTrade(fixture(), 'Sale', bill({ id: 'yearly-sales-return', date, lines: [{ productId: 'p', qty: 10, price: 10, cost: 5 }], paid: 100 }));
 s = m.recordReturn(s, { id: 'yearly-return', date, kind: 'Sales return', tradeId: 'yearly-sales-return', productId: 'p', qty: 2, amount: 0, cost: 0, reason: 'Year summary return' });
 s = m.refundContactCredit(s, 'Customer', 'customer', 20, 'Cash', 'Customer payments', date, 'Cash return refund', 'trade:yearly-sales-return');
 const summary = r.createReportData(s, opts('Yearly summary', date)).rows.find(row => row[0] === date.slice(0, 4));
 assert.deepEqual(summary, [date.slice(0, 4), 100, 20, 80, 0, 0, 100, 20, 80]);
 const columns = r.createReportData(s, opts('Yearly summary', date)).columns;
 assert.ok(columns.at(-1).includes('receipts − payments'));
});
test('customer and supplier ledgers follow international chronological double-entry format with Dr/Cr balances', () => {
 const oldDate = before, newDate = day;
 let customerStore = m.recordTrade(fixture(), 'Sale', bill({ id: 'ledger-sale-old', date: oldDate, lines: [{ productId: 'p', qty: 2, price: 10, cost: 5 }], paid: 0 }));
 customerStore = m.recordPayment(customerStore, { id: 'ledger-sale-payment-new', date: newDate, kind: 'Customer', contactId: 'customer', tradeId: '', allocations: [{ tradeId: 'ledger-sale-old', amount: 10 }], amount: 10, method: 'Cash', head: 'Customer payments', notes: 'Later receipt' });
 const customerReport = r.createReportData(customerStore, { ...opts('Customer ledger', newDate), reportContact: 'customer' });
 assert.deepEqual(customerReport.columns, ['Date', 'Reference', 'Particulars', 'Debit', 'Credit', 'Balance', 'Dr/Cr']);
 const customerRows = customerReport.rows.filter(row => ['Sales invoice', 'Payment received'].includes(row[2]));
 assert.deepEqual(customerRows.map(row => [row[0], row[2], row[3], row[4], row[5], row[6]]), [
  [oldDate, 'Sales invoice', 20, '', 20, 'Dr'],
  [newDate, 'Payment received', '', 10, 10, 'Dr'],
 ]);

 let supplierStore = m.recordTrade(fixture(), 'Purchase', bill({ id: 'ledger-purchase-old', date: oldDate, contactId: 'supplier', head: 'Purchases', lines: [{ productId: 'p', qty: 2, price: 10, cost: 5 }], paid: 0 }));
 supplierStore = m.recordPayment(supplierStore, { id: 'ledger-purchase-payment-new', date: newDate, kind: 'Supplier', contactId: 'supplier', tradeId: '', allocations: [{ tradeId: 'ledger-purchase-old', amount: 10 }], amount: 10, method: 'Cash', head: 'Supplier payments', notes: 'Later payment' });
 const supplierReport = r.createReportData(supplierStore, { ...opts('Supplier ledger', newDate), reportContact: 'supplier' });
 assert.deepEqual(supplierReport.columns, ['Date', 'Reference', 'Particulars', 'Debit', 'Credit', 'Balance', 'Dr/Cr']);
 const supplierRows = supplierReport.rows.filter(row => ['Purchase invoice', 'Payment made'].includes(row[2]));
 assert.deepEqual(supplierRows.map(row => [row[0], row[2], row[3], row[4], row[5], row[6]]), [
  [oldDate, 'Purchase invoice', '', 20, 20, 'Cr'],
  [newDate, 'Payment made', 10, '', 10, 'Cr'],
 ]);
});
test('full settlement fixture preserves sales, return and cash totals with explicit source allocation', () => {
 let s = fixture();
 s = m.saveProduct(s, { id: 'p2', name: 'Bulk cloth', sku: 'P2', barcode: '', category: 'General', cost: 5, price: 10, low: 0 }, 500);
 const makeBill = (id, number, qty, paid) => ({ id, number, date: before, contactId: 'customer', lines: [{ productId: 'p2', qty, price: 10, cost: 5 }], discount: 0, tax: 0, paid, method: 'Cash', head: 'Sales' });
 s = m.recordTrade(s, 'Sale', makeBill('INV-00058', 'INV-00058', 40, 400));
 s = m.recordReturn(s, { id: 'RTN-00019', number: 'RTN-00019', date: day, kind: 'Sales return', tradeId: 'INV-00058', productId: 'p2', qty: 20, amount: 200, cost: 100, reason: 'Production fixture' });
 s = m.recordTrade(s, 'Sale', makeBill('INV-00059', 'INV-00059', 200, 2000));
 s = m.recordReturn(s, { id: 'RTN-00020', number: 'RTN-00020', date: day, kind: 'Sales return', tradeId: 'INV-00059', productId: 'p2', qty: 80, amount: 800, cost: 400, reason: 'Production fixture' });
 s = m.refundContactCredit(s, 'Customer', 'customer', 100, 'Cash', 'Customer payments', day, 'CPV-0032', 'trade:INV-00058');
 assert.equal(m.balance(s, s.invoices.find(item => item.id === 'INV-00058')), -100);
 s = m.refundContactCredit(s, 'Customer', 'customer', 100, 'Cash', 'Customer payments', day, 'CPV-0033', 'trade:INV-00058');
 assert.equal(m.balance(s, s.invoices.find(item => item.id === 'INV-00058')), 0);
 assert.throws(() => m.refundContactCredit(s, 'Customer', 'customer', 1, 'Cash', 'Customer payments', day, 'Already settled', 'trade:INV-00058'), /source no longer has enough/);
 s = m.recordPayment(s, { id: 'credit-transfer-800', date: day, kind: 'Customer', contactId: 'customer', tradeId: 'INV-00059', amount: -800, method: 'Credit adjustment', head: 'Customer payments', notes: 'Transfer return credit to advance' });
 s = m.recordPayment(s, { id: 'advance-800', date: day, kind: 'Customer', contactId: 'customer', tradeId: '', advance: true, amount: 800, method: 'Credit adjustment', head: 'Customer payments', notes: 'Return credit held as advance' });
 assert.equal(m.balance(s, s.invoices.find(item => item.id === 'INV-00059')), 0);
 s = { ...s, payments: [...s.payments,
  { id: 'legacy-refund-0034', date: day, kind: 'Customer', contactId: 'customer', tradeId: '', accountLevel: true, amount: -200, method: 'Cash', head: 'Customer payments', notes: 'CPV-0034 · Refund for INV-00058' },
  { id: 'legacy-refund-0035', date: day, kind: 'Customer', contactId: 'customer', tradeId: '', accountLevel: true, amount: -200, method: 'Cash', head: 'Customer payments', notes: 'CPV-0035 · Refund for INV-00058' },
 ] };
 assert.equal(m.availableContactCredit(s, 'Customer', 'customer'), 400);
 assert.equal(m.availableAdvancePayments(s, 'Customer', 'customer').reduce((sum, item) => sum + item.amount, 0), 400, 'legacy unallocated refunds cannot leave more advance available than the net credit');
 const futureStore = m.recordTrade(s, 'Sale', makeBill('future-bill', 'INV-00060', 50, 0));
 assert.throws(() => m.applyAdvanceToTrade(futureStore, futureStore.invoices.at(-1), 401), /available advance changed/);
 const sales = s.invoices.reduce((sum, trade) => sum + m.total(trade), 0);
 const returns = s.returns.reduce((sum, entry) => sum + entry.amount, 0);
 const cash = m.financialRows(s).reduce((sum, row) => sum + row.cash, 0);
 assert.equal(sales, 2400);
 assert.equal(returns, 1000);
 assert.equal(sales - returns, 1400);
 assert.equal(cash, 1800);
 assert.equal(m.contactBalance(s, 'Customer', 'customer'), -400);
});
test('read-only reconciliation uses the verified 444 Demo production timestamps and preserves unresolved vouchers', () => {
 const demoContactId = '70cb8f41-b943-4e8d-9825-f773cf1ceea0';
 const customerInvoice58 = 'e1af9a0f-d75a-476b-b63c-29d01f44be3e';
 const customerInvoice59 = '88f561df-00cf-4baf-bece-f8747cd4595d';
 let s = fixture();
 s = { ...s,
  customers: s.customers.map(contact => contact.id === 'customer' ? { ...contact, id: demoContactId, name: '444 demo', openingBalance: 0 } : contact),
  suppliers: s.suppliers.map(contact => ({ ...contact, name: '444 demo' })),
 };
 s = m.saveProduct(s, { id: '1dcff8b3-2899-4a09-ac5c-d17be5bf4eed', name: 'Demo cloth', sku: 'DEMO', barcode: '', category: 'General', unit: 'yard', cost: 10, price: 20, low: 0 }, 500);
 const make = (id, number, qty, paid, createdAt, postedAt) => ({ ...bill({ id, number, date: day, contactId: demoContactId, lines: [{ productId: '1dcff8b3-2899-4a09-ac5c-d17be5bf4eed', unit: 'yard', qty, price: 20, cost: 10 }], paid, method: 'Cash', head: 'Sales' }), createdAt, postedAt });
 s = m.recordTrade(s, 'Sale', make(customerInvoice58, 'INV-00058', 20, 400, 1795607754823, '2026-11-25T11:55:54.823Z'));
 s = { ...s, invoices: s.invoices.map(trade => trade.id === customerInvoice58 ? { ...trade, createdAt: 1795607754823, postedAt: '2026-11-25T11:55:54.823Z' } : trade) };
 s = m.recordReturn(s, { id: '16778152-229f-4c37-8407-e84c688b52c5', number: 'RTN-00019', date: day, kind: 'Sales return', tradeId: customerInvoice58, productId: '1dcff8b3-2899-4a09-ac5c-d17be5bf4eed', qty: 10, amount: 200, cost: 100, reason: '444 demo' });
 s = { ...s, returns: s.returns.map(entry => entry.id === '16778152-229f-4c37-8407-e84c688b52c5' ? { ...entry, createdAt: 1795607791308 } : entry) };
 s = { ...s, payments: [...s.payments,
  { id: 'b71140c6-c31f-4c35-9ef4-532544ad3105', voucherNumber: 'CPV-0032', createdAt: 1795607850356, date: day, kind: 'Customer', contactId: demoContactId, tradeId: '', accountLevel: true, advance: false, amount: -100, method: 'Cash', head: 'Customer payments', notes: '' },
  { id: 'a960aaf5-0999-482b-b1cc-16efe6ed4563', voucherNumber: 'CPV-0033', createdAt: 1795608014090, date: day, kind: 'Customer', contactId: demoContactId, tradeId: '', accountLevel: true, advance: false, amount: -100, method: 'Cash', head: 'Customer payments', notes: '' },
 ] };
 s = m.recordTrade(s, 'Sale', make(customerInvoice59, 'INV-00059', 100, 2000, 1795608255566, '2026-11-25T12:04:15.566Z'));
 s = { ...s, invoices: s.invoices.map(trade => trade.id === customerInvoice59 ? { ...trade, createdAt: 1795608255566, postedAt: '2026-11-25T12:04:15.566Z' } : trade) };
 s = m.recordReturn(s, { id: '85156fa9-9608-48c0-9921-f5aaaa327312', number: 'RTN-00020', date: day, kind: 'Sales return', tradeId: customerInvoice59, productId: '1dcff8b3-2899-4a09-ac5c-d17be5bf4eed', qty: 40, amount: 800, cost: 400, reason: '444 demo' });
 s = { ...s, returns: s.returns.map(entry => entry.id === '85156fa9-9608-48c0-9921-f5aaaa327312' ? { ...entry, createdAt: 1795608305278 } : entry) };
 s = { ...s, payments: [...s.payments,
  { id: '8f9cd2a4-bcce-4669-8b7d-901f18be7fa0', createdAt: 1795608305279, date: day, kind: 'Customer', contactId: demoContactId, tradeId: customerInvoice59, amount: -800, method: 'Credit adjustment', head: 'Customer payments', notes: 'Return credit transferred to advance for INV-00059' },
  { id: '6fa58827-e9a9-46a2-b1c5-cf5389bba45f', createdAt: 1795608305279, date: day, kind: 'Customer', contactId: demoContactId, tradeId: '', advance: true, amount: 800, method: 'Credit adjustment', head: 'Customer payments', notes: 'Return credit held as advance from INV-00059' },
  { id: '2407ad79-3b8b-474b-b07d-d52a66bc632a', voucherNumber: 'CPV-0034', createdAt: 1795608567881, date: day, kind: 'Customer', contactId: demoContactId, tradeId: '', accountLevel: true, advance: false, amount: -200, method: 'Cash', head: 'Customer payments', notes: 'Refund for INV-00058' },
  { id: '9fe93f9c-d97d-4fae-ba50-0117aeff04f7', voucherNumber: 'CPV-0035', createdAt: 1795608591228, date: day, kind: 'Customer', contactId: demoContactId, tradeId: '', accountLevel: true, advance: false, amount: -200, method: 'Cash', head: 'Customer payments', notes: 'Refund for INV-00058' },
 ] };
 assert.equal(s.invoices.reduce((sum, trade) => sum + m.total(trade), 0), 2400);
 assert.equal(s.returns.reduce((sum, entry) => sum + entry.amount, 0), 1000);
 assert.equal(m.balance(s, s.invoices.find(trade => trade.id === customerInvoice58)), -200, 'stored legacy refunds still leave INV-00058 displaying its original Rs 200 credit');
 assert.equal(m.financialRows(s).reduce((sum, row) => sum + row.cash, 0), 1800);
 assert.equal(m.contactBalance(s, 'Customer', demoContactId), -400);
 assert.equal(r.createReportData(s, { ...opts('Customer ledger'), reportContact: demoContactId }).contactSummary.outstanding, -400);
 const cashReport = r.createReportData(s, opts('Cash-in-hand report'));
 assert.deepEqual(cashReport.rows.map(row => row[1]), [0, 0, 2400, 600, 1800, 1800]);
 const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'stockwell-refund-report-'));
 const input = path.join(folder, '444-demo.json'), output = path.join(folder, 'report.json');
 try {
  fs.writeFileSync(input, JSON.stringify({ store: s }));
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/report-unallocated-refunds.ts', input, output], { cwd: process.cwd(), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(fs.readFileSync(output, 'utf8'));
  assert.deepEqual(report.proposals.map(item => item.paymentId), ['b71140c6-c31f-4c35-9ef4-532544ad3105', 'a960aaf5-0999-482b-b1cc-16efe6ed4563', '2407ad79-3b8b-474b-b07d-d52a66bc632a', '9fe93f9c-d97d-4fae-ba50-0117aeff04f7']);
  assert.deepEqual(report.proposals.map(item => item.status), ['review', 'review', 'ambiguous', 'ambiguous']);
  assert.deepEqual(report.proposals.slice(0, 2).map(item => [item.sourceCandidates[0].reference, item.sourceCandidates[0].available, item.proposedAttribution[0].available]), [['INV-00058', 200, 100], ['INV-00058', 100, 100]]);
  assert.deepEqual(report.proposals.slice(0, 2).map(item => [item.sourceCandidates[0].beforeInvoice, item.sourceCandidates[0].afterInvoice]), [[-200, -100], [-100, 0]]);
  assert.deepEqual(report.proposals.slice(2).map(item => item.proposedAttribution), [[], []], 'CPV-0034/0035 must not be silently assigned to the advance');
  assert.deepEqual(report.proposals.slice(2).map(item => item.sourceCandidates[0].beforeAdvance), [800, 800]);
  assert.deepEqual(report.proposals[3].sourceCandidates[0].availableRange, { minimum: 600, maximum: 800 }, 'unresolved CPV-0034 reserves capacity when CPV-0035 is reviewed');
  assert.ok(report.proposals.slice(2).every(item => item.status === 'ambiguous' && item.reviewReason.includes('INV-00058')));
  assert.deepEqual(report.proposals.map(item => [item.contactBalanceBefore, item.contactBalanceAfter]), [[-200, -100], [-100, 0], [-800, -600], [-600, -400]]);
  assert.ok(report.proposals.every(item => item.contactId === demoContactId && item.kind === 'Customer'), 'same-name supplier must not be included');
  assert.equal(report.readOnly, true);
  assert.equal(JSON.parse(result.stdout.trim()).cashBankUnchanged, true);
  assert.ok(JSON.parse(fs.readFileSync(input, 'utf8')).store.payments.filter(payment => payment.amount < 0).every(payment => !payment.refundSources?.length), 'actual historical refund records stay source-less');
  assert.deepEqual(report.baselineCashBank, report.finalCashBank);
 } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
test('inventory stock count snapshots stock and posts an exact variance once', () => {
 const base = fixture(), draft = m.startStockCount(base, day), count = draft.stockCounts.at(-1);
 assert.equal(count.status, 'draft'); assert.equal(count.lines[0].expected, 20);
 w.verifyChange(base, draft, 'Inventory', context(clerk));
 const next = m.postStockCount(draft, count.id, { p: 17 });
 assert.equal(m.stock(next, 'p'), 17); assert.equal(next.stockCounts[0].status, 'posted');
 assert.equal(next.movements.at(-1).qty, -3);
 w.verifyChange(draft, next, 'Inventory', context(clerk));
 assert.throws(() => m.postStockCount(next, count.id, { p: 18 }), /no longer open/);
});
test('inventory count rejects incomplete, negative, and stale quantity submissions', () => {
 const base = fixture(), draft = m.startStockCount(base, day), id = draft.stockCounts[0].id;
 assert.throws(() => m.postStockCount(draft, id, {}), /valid counted quantity/);
 assert.throws(() => m.postStockCount(draft, id, { p: -1 }), /valid counted quantity/);
 const stale = { ...draft, movements: [...draft.movements, { id: 'changed-stock', productId: 'p', qty: 1, date: day, type: 'Stock in', reference: 'Adjustment', reason: 'Receipt' }] };
 assert.throws(() => m.postStockCount(stale, id, { p: 20 }), /Stock changed/);
});
test('inventory count posting rejects forged movement and non-inventory module changes', () => {
 const base = fixture(), draft = m.startStockCount(base, day), count = draft.stockCounts[0];
 const postedCount = m.postStockCount(draft, count.id, { p: 17 });
 const forged = { ...postedCount, movements: postedCount.movements.map(movement => movement.reference.startsWith('COUNT-') ? { ...movement, qty: -2 } : movement) };
 assert.throws(() => w.verifyChange(draft, forged, 'Inventory', context(clerk)), /match the posted count quantities/);
 assert.throws(() => w.verifyChange(base, draft, 'Billing', context(clerk)), /cannot change those records/);
});
test('zero-variance stock count posts without creating a movement', () => {
 const base = fixture(), draft = m.startStockCount(base, day), count = draft.stockCounts[0];
 const next = m.postStockCount(draft, count.id, { p: 20 });
 assert.equal(next.movements.length, base.movements.length);
 w.verifyChange(draft, next, 'Inventory', context(clerk));
});
test('stock counts require active products and quantities at stock precision', () => {
 assert.throws(() => m.startStockCount(m.emptyStore(), day), /active product/);
 const base = fixture(), draft = m.startStockCount(base, day), count = draft.stockCounts[0];
 assert.throws(() => m.postStockCount(draft, count.id, { p: 20.0001 }), /valid counted quantity/);
 const view = require('node:fs').readFileSync('components/stockwell/views/inventory-view.tsx', 'utf8');
 assert.match(view, /const beginCount =/); assert.match(view, /role="alert">\{countError\}/);
});
test('legacy stock migrates to Main Store without changing product totals or bill history', () => {
 const current = posted(), legacy = structuredClone(current), beforeTotal = m.stock(current, 'p');
 delete legacy.locations;
 legacy.products.forEach(product => { delete product.locationId; });
 legacy.movements.forEach(movement => { delete movement.locationId; });
 legacy.invoices.forEach(trade => trade.lines.forEach(line => { delete line.locationId; }));
 const migrated = m.normalizeStore(legacy);
 assert.equal(m.stock(migrated, 'p'), beforeTotal);
 assert.equal(m.stockAt(migrated, 'p', 'main'), beforeTotal);
 assert.ok(migrated.movements.every(movement => movement.locationId === 'main'));
 assert.ok(migrated.invoices.flatMap(trade => trade.lines).every(line => line.locationId === 'main'));
 assert.equal(migrated.locations.find(location => location.id === 'main').active, true);
});
test('sales validate stock at the selected location while aggregate stock remains available', () => {
 const store = m.saveInventoryLocation(fixture(), { id: 'west', name: 'West Store', active: true });
 const split = m.adjustStock(store, 'p', 6, 'Opening location balance', day, 'west');
 assert.equal(m.stock(split, 'p'), 26);
 assert.equal(m.stockAt(split, 'p', 'west'), 6);
 assert.throws(() => m.recordTrade(split, 'Sale', bill({ id: 'sale-too-much-west', lines: [{ productId: 'p', locationId: 'west', qty: 7, price: 10, cost: 5 }] })), /Insufficient stock.*6 available, 7 requested/);
 const sale = m.recordTrade(split, 'Sale', bill({ id: 'sale-west', lines: [{ productId: 'p', locationId: 'west', qty: 5, price: 10, cost: 5 }] }));
 assert.equal(m.stockAt(sale, 'p', 'west'), 1);
 assert.equal(m.stock(sale, 'p'), 21);
});
test('purchase returns restore only to their original location and damaged stock cannot overdraw it', () => {
 const store = m.saveInventoryLocation(fixture(), { id: 'west', name: 'West Store', active: true });
 const purchase = m.recordTrade(store, 'Purchase', bill({ id: 'purchase-west', contactId: 'supplier', head: 'Purchases', lines: [{ productId: 'p', locationId: 'west', qty: 4, price: 5, cost: 5 }] }));
 const returned = m.recordReturn(purchase, { id: 'return-west', date: before, kind: 'Purchase return', tradeId: 'purchase-west', productId: 'p', locationId: 'west', qty: 2, amount: 0, cost: 0, reason: 'Return to supplier' });
 assert.equal(m.stockAt(returned, 'p', 'west'), 2);
 assert.equal(m.stockAt(returned, 'p', 'main'), 20);
 assert.throws(() => m.adjustStock(returned, 'p', -3, 'Overdraw', day, 'west'), /negative at this location/);
});
test('purchase returns can be split across multiple transactions until the source location is exhausted', () => {
 const store = m.saveInventoryLocation(fixture(), { id: 'west', name: 'West Store', active: true });
 const purchase = m.recordTrade(store, 'Purchase', bill({ id: 'purchase-partial', contactId: 'supplier', head: 'Purchases', lines: [{ productId: 'p', locationId: 'west', qty: 4, price: 5, cost: 5 }] }));
 const first = m.recordReturn(purchase, { id: 'partial-one', date: day, kind: 'Purchase return', tradeId: 'purchase-partial', productId: 'p', locationId: 'west', qty: 2, amount: 0, cost: 0, reason: 'First supplier return' });
 const second = m.recordReturn(first, { id: 'partial-two', date: day, kind: 'Purchase return', tradeId: 'purchase-partial', productId: 'p', locationId: 'west', qty: 1, amount: 0, cost: 0, reason: 'Second supplier return' });
 assert.equal(m.stockAt(second, 'p', 'west'), 1);
 assert.throws(() => m.recordReturn(second, { id: 'partial-three', date: day, kind: 'Purchase return', tradeId: 'purchase-partial', productId: 'p', locationId: 'west', qty: 2, amount: 0, cost: 0, reason: 'Over return' }), /exceeds.*1 remaining/);
});
test('returns require a source location when the same product was sold from multiple locations', () => {
 const store = m.saveInventoryLocation(fixture(), { id: 'west', name: 'West Store', active: true });
 const split = m.adjustStock(store, 'p', 5, 'West opening', day, 'west');
 const sale = m.recordTrade(split, 'Sale', bill({ id: 'sale-split', date: before, lines: [
   { productId: 'p', locationId: 'main', qty: 2, price: 10, cost: 5 },
   { productId: 'p', locationId: 'west', qty: 3, price: 12, cost: 5 },
 ] }));
 assert.throws(() => m.recordReturn(sale, { id: 'ambiguous', date: day, kind: 'Sales return', tradeId: 'sale-split', productId: 'p', qty: 1, amount: 0, cost: 0, reason: 'Customer return' }), /Choose an active location/);
 const returned = m.recordReturn(sale, { id: 'west-return', date: day, kind: 'Sales return', tradeId: 'sale-split', productId: 'p', locationId: 'west', qty: 2, amount: 0, cost: 0, reason: 'Customer return' });
 assert.equal(m.stockAt(returned, 'p', 'west'), 4);
 assert.equal(m.stockAt(returned, 'p', 'main'), 18);
 assert.throws(() => m.recordReturn(returned, { id: 'too-many', date: day, kind: 'Sales return', tradeId: 'sale-split', productId: 'p', locationId: 'west', qty: 2, amount: 0, cost: 0, reason: 'Customer return' }), /exceeds/);
 const request = { id: 'automatic', date: day, kind: 'Sales return', tradeId: 'sale-split', productId: 'p', qty: 3, amount: 0, cost: 0, reason: 'Customer return' };
 const completed = m.recordReturnAcrossStock(returned, request, sale.invoices[0]);
 assert.deepEqual(completed.returns.slice(-2).map(entry => [entry.locationId, entry.qty, entry.amount]), [['main', 2, 20], ['west', 1, 12]]);
 assert.doesNotThrow(() => w.verifyChange(returned, completed, 'Returns & Damage', context(owner)));
 assert.throws(() => m.recordReturnAcrossStock(returned, { ...request, qty: 4 }, sale.invoices[0]), /Only 3 units/);
});
test('physical counts are location-scoped and location deactivation preserves stock history', () => {
 const store = m.saveInventoryLocation(fixture(), { id: 'west', name: 'West Store', active: true });
 const adjusted = m.adjustStock(store, 'p', 6, 'Move stock to West', day, 'west');
 const draft = m.startStockCount(adjusted, day, 'west'), count = draft.stockCounts.at(-1);
 assert.equal(count.lines[0].expected, 6);
 const posted = m.postStockCount(draft, count.id, { p: 4 });
 assert.equal(m.stockAt(posted, 'p', 'west'), 4);
 assert.equal(m.stock(posted, 'p'), 24);
 assert.throws(() => m.saveInventoryLocation(posted, { id: 'west', name: 'West Store', active: false }), /still has stock/);
 assert.throws(() => w.verifyChange(posted, { ...posted, locations: posted.locations.map(location => location.id === 'west' ? { ...location, active: false } : location) }, 'Inventory', context(clerk)), /still has stock/);
 assert.throws(() => m.saveInventoryLocation(store, { id: 'main', name: 'Main Store', active: false }), /must stay active/);
});
test('location reorder thresholds validate their location references and preserve product defaults', () => {
 const store = m.saveInventoryLocation(fixture(), { id: 'west', name: 'West Store', active: true });
 const configured = m.saveProduct(store, { ...store.products[0], low: 2, maximum: 20, locationThresholds: { west: { low: 4, maximum: 12 } } });
 assert.deepEqual(configured.products[0].locationThresholds.west, { low: 4, maximum: 12 });
 assert.equal(configured.products[0].low, 2);
 w.verifyChange(store, configured, 'Inventory', context(clerk));
 assert.throws(() => m.saveProduct(store, { ...store.products[0], locationThresholds: { missing: { low: 2 } } }), /location that no longer exists/);
 assert.throws(() => m.saveProduct(store, { ...store.products[0], locationThresholds: { west: { low: -1 } } }), /positive stock threshold/);
 assert.throws(() => m.saveProduct(store, { ...store.products[0], low: 4, locationThresholds: { west: { maximum: 3 } } }), /maximum stock threshold must be at least its low-stock threshold/);
 assert.throws(() => w.verifyChange(store, { ...configured, products: configured.products.map(product => ({ ...product, locationThresholds: { west: { low: -1 } } })) }, 'Inventory', context(clerk)), /positive stock threshold/);
});
test('stock transfers atomically preserve aggregate stock and pair location movements', () => {
 const base = m.saveInventoryLocation(fixture(), { id: 'west', name: 'West Store', active: true });
 const next = m.recordStockTransfer(base, { id: 'transfer-1', date: day, productId: 'p', fromLocationId: 'main', toLocationId: 'west', qty: 7.25, reason: 'Restock branch' });
 assert.equal(m.stock(next, 'p'), m.stock(base, 'p'));
 assert.equal(m.stockAt(next, 'p', 'main'), 12.75);
 assert.equal(m.stockAt(next, 'p', 'west'), 7.25);
 assert.equal(next.movements.at(-2).qty, -7.25);
 assert.equal(next.movements.at(-1).qty, 7.25);
 w.verifyChange(base, next, 'Inventory', context(clerk));
 assert.throws(() => w.verifyChange(base, next, 'Billing', context(clerk)), /cannot change those records/);
});
test('stock transfers reject invalid routes, dates, quantities, and source shortages', () => {
 const base = m.saveInventoryLocation(fixture(), { id: 'west', name: 'West Store', active: true });
 const transfer = input => m.recordStockTransfer(base, { id: 'attempt', date: day, productId: 'p', fromLocationId: 'main', toLocationId: 'west', qty: 2, reason: 'Rebalance', ...input });
 assert.throws(() => transfer({ fromLocationId: 'main', toLocationId: 'main' }), /different locations/);
 assert.throws(() => transfer({ qty: 21 }), /not have enough stock/);
 assert.throws(() => transfer({ qty: 0 }), /positive transfer quantity/);
 assert.throws(() => transfer({ qty: 0.0001 }), /positive transfer quantity/);
 assert.throws(() => transfer({ date: 'not-a-date' }), /valid date/);
 assert.throws(() => transfer({ reason: '  ' }), /transfer reason/);
 assert.throws(() => transfer({ fromLocationId: 'missing' }), /active source and destination/);
 const inactive = m.saveInventoryLocation(base, { id: 'closed', name: 'Closed Store', active: true });
 const deactivated = m.saveInventoryLocation(inactive, { id: 'closed', name: 'Closed Store', active: false });
 assert.throws(() => m.recordStockTransfer(deactivated, { id: 'inactive-target', date: day, productId: 'p', fromLocationId: 'main', toLocationId: 'closed', qty: 1, reason: 'Inactive target' }), /active source and destination/);
 const saved = transfer({ id: 'same-transfer' });
 assert.throws(() => m.recordStockTransfer(saved, { id: 'same-transfer', date: day, productId: 'p', fromLocationId: 'main', toLocationId: 'west', qty: 1, reason: 'Duplicate identity' }), /Transfer ID must be unique/);
});
test('stock transfer history cannot be forged without its matched movements', () => {
 const base = m.saveInventoryLocation(fixture(), { id: 'west', name: 'West Store', active: true });
 const next = m.recordStockTransfer(base, { id: 'transfer-2', date: day, productId: 'p', fromLocationId: 'main', toLocationId: 'west', qty: 2, reason: 'Rebalance' });
 const forged = { ...next, movements: next.movements.filter(movement => movement.id !== next.stockTransfers[0].inMovementId) };
 assert.throws(() => w.verifyChange(base, forged, 'Inventory', context(clerk)), /two linked movements/);
 assert.throws(() => w.verifyChange(next, { ...next, stockTransfers: [] }, 'Inventory', context(clerk)), /cannot be changed or deleted/);
});
function linked(s) {
 s = a.saveAccount(s, { id: 'ledger', name: 'HBL ledger', code: '1000', parentId: '', type: 'Asset', nature: 'Debit', openingBalance: 0, openingDate: before, description: '' });
 return b.saveFinancialAccount(s, { id: 'hbl', name: 'HBL', type: 'Bank', ledgerAccountId: 'ledger' });
}
test('draft bills have no stock, cash, balance or profit effect; posting applies once', () => {
 const s = fixture(), draft = m.recordTrade(s, 'Sale', bill({ date: day, status: 'draft', paid: 20, createdBy: clerk.id }));
 assert.match(draft.invoices[0].number, /^SL-\d{5}$/);
 assert.equal(m.stock(draft, 'p'), 20); assert.equal(m.balance(draft, draft.invoices[0]), 0);
 assert.deepEqual(m.financialRows(draft), m.financialRows(s)); assert.equal(m.profit(draft).revenue, 0);
 assert.equal(r.createReportData(draft, opts('Receivables report')).rows.length, 0);
 assert.equal(r.createReportData(draft, opts('Unposted bills')).rows.length, 1);
 w.verifyChange(s, draft, 'Billing', context(clerk));
 const post = o.postTrade(draft, 'Sale', 'bill');
 assert.equal(post.invoices[0].number, 'INV-00001');
 assert.equal(m.stock(post, 'p'), 18); assert.equal(m.financialRows(post).find(row => row.type === 'Sale').cash, 20);
 assert.throws(() => w.verifyChange(draft, post, 'Billing', context(clerk)), /Only the workspace owner/);
 w.verifyChange(draft, post, 'Billing', context(owner));
 assert.throws(() => o.postTrade(post, 'Sale', 'bill'), /draft/);
});
test('draft IDs follow the five-digit sales and purchase prefixes and official IDs remain separate', () => {
 const s = fixture();
 const sale = m.recordTrade(s, 'Sale', bill({ date: day, status: 'draft' }));
 const purchase = m.recordTrade(s, 'Purchase', bill({ id: 'purchase-draft', date: day, status: 'draft', contactId: 'supplier', head: 'Purchases' }));
 assert.equal(sale.invoices[0].number, 'SL-00001');
 assert.equal(purchase.purchases[0].number, 'PRO-00001');
 assert.equal(o.postTrade(sale, 'Sale', sale.invoices[0].id).invoices[0].number, 'INV-00001');
 assert.equal(o.postTrade(purchase, 'Purchase', purchase.purchases[0].id).purchases[0].number, 'PUR-00001');
});
test('posting a bill can apply a saved customer advance without treating it as cash twice', () => {
 const s = fixture();
 const advance = m.recordPayment(s, { id: 'customer-advance', date: before, kind: 'Customer', contactId: 'customer', tradeId: '', advance: true, amount: 15, method: 'Cash', head: 'Customer payments', notes: 'Advance' });
 const draft = m.recordTrade(advance, 'Sale', bill({ id: 'advance-sale', date: day, status: 'draft', paid: 5 }));
 const unpaidDraft = o.updateDraft(draft, 'Sale', { ...draft.invoices[0], paid: 0 }, owner);
 const unpaid = o.postTrade(unpaidDraft, 'Sale', 'advance-sale', false);
 assert.equal(m.balance(unpaid, unpaid.invoices[0]), 20);
 assert.equal(m.advanceAppliedToTrade(unpaid, 'advance-sale'), 0);
 assert.equal(m.unappliedAdvanceBalance(unpaid, 'Customer', 'customer'), 15);
 const posted = o.postTrade(draft, 'Sale', 'advance-sale', true);
 const invoice = posted.invoices.find(item => item.id === 'advance-sale');
 assert.equal(m.advanceAppliedToTrade(posted, invoice.id), 15);
 assert.equal(m.paid(posted, invoice), 20);
 assert.equal(m.balance(posted, invoice), 0);
 assert.equal(m.unappliedAdvanceBalance(posted, 'Customer', 'customer'), 0);
 assert.equal(m.financialRows(posted).reduce((sum, row) => sum + row.cash, 0), 20);
});
test('supplier account payments and advances reconcile separately after an allocation', () => {
 const purchase = m.recordTrade(fixture(), 'Purchase', bill({ contactId: 'supplier', head: 'Purchases' }));
 const accountPaid = m.recordPayment(purchase, { id: 'account-pay', date: before, kind: 'Supplier', contactId: 'supplier', tradeId: '', accountLevel: true, amount: 5, method: 'Cash', head: 'Supplier payments', notes: 'On account' });
 const prepaid = m.recordPayment(accountPaid, { id: 'prepaid', date: before, kind: 'Supplier', contactId: 'supplier', tradeId: '', advance: true, amount: 3, method: 'Cash', head: 'Supplier payments', notes: 'Advance' });
 const posted = prepaid.purchases[0];
 assert.equal(m.balance(prepaid, posted), 20);
 const after = m.applyHeldCreditToTrade(prepaid, 'Supplier', posted, 5);
 assert.equal(m.balance(after, posted), 15);
 assert.equal(m.unappliedAdvanceBalance(after, 'Supplier', 'supplier'), 3);
 const payables = r.createReportData(after, opts('Payables report'));
 assert.equal(payables.rows.reduce((sum, row) => sum + row[9], 0), 12);
 assert.ok(!payables.rows.some(row => row[0] === 'ACCOUNT PAYMENT'));
 const ledger = r.createReportData(after, { ...opts('Supplier ledger'), reportContact: 'supplier' });
 assert.deepEqual(ledger.contactSummary, { business: 20, payments: 8, outstanding: 12 });
});
test('payments can allocate once across multiple partially paid customer bills', () => {
 const s = fixture();
 let withFirst = m.recordTrade(s, 'Sale', bill({ id: 'first-partial', contactId: 'customer', head: 'Sales' }));
 withFirst = m.recordTrade(withFirst, 'Sale', bill({ id: 'second-partial', contactId: 'customer', head: 'Sales' }));
 const paid = m.recordPayment(withFirst, { id: 'multi-bill-payment', date: day, kind: 'Customer', contactId: 'customer', tradeId: '', allocations: [{ tradeId: 'first-partial', amount: 10 }, { tradeId: 'second-partial', amount: 10 }], amount: 20, method: 'Cash', head: 'Customer payments', notes: 'Two bills' });
 assert.equal(m.balance(paid, paid.invoices.find(item => item.id === 'first-partial')), 10);
 assert.equal(m.balance(paid, paid.invoices.find(item => item.id === 'second-partial')), 10);
 assert.equal(m.financialRows(paid).reduce((sum, row) => sum + row.cash, 0), 20);
 w.verifyChange(withFirst, paid, 'Payments', context(clerk));
 let purchases = m.recordTrade(s, 'Purchase', bill({ id: 'first-supplier-due', contactId: 'supplier', head: 'Purchases' }));
 purchases = m.recordTrade(purchases, 'Purchase', bill({ id: 'second-supplier-due', contactId: 'supplier', head: 'Purchases' }));
 const supplierPaid = m.recordPayment(purchases, { id: 'multi-purchase-payment', date: day, kind: 'Supplier', contactId: 'supplier', tradeId: '', allocations: [{ tradeId: 'first-supplier-due', amount: 10 }, { tradeId: 'second-supplier-due', amount: 10 }], amount: 20, method: 'Cash', head: 'Supplier payments', notes: 'Two purchases' });
 assert.equal(m.balance(supplierPaid, supplierPaid.purchases.find(item => item.id === 'first-supplier-due')), 10);
 assert.equal(m.balance(supplierPaid, supplierPaid.purchases.find(item => item.id === 'second-supplier-due')), 10);
 w.verifyChange(purchases, supplierPaid, 'Payments', context(clerk));
});
test('customer and supplier invoice credits can be transferred across selected unpaid bills without cash movement', () => {
 for (const supplier of [false, true]) {
  const kind = supplier ? 'Supplier' : 'Customer';
  const tradeKind = supplier ? 'Purchase' : 'Sale';
  const contactId = supplier ? 'supplier' : 'customer';
  const head = supplier ? 'Purchases' : 'Sales';
  const base = fixture();
  const sourceId = `${kind.toLowerCase()}-credit-source`;
  let s = m.recordTrade(base, tradeKind, bill({ id: sourceId, contactId, head, paid: 20 }));
  s = m.recordReturn(s, { id: `${sourceId}-return`, date: day, kind: supplier ? 'Purchase return' : 'Sales return', tradeId: sourceId, productId: 'p', qty: 2, amount: 20, cost: 10, reason: 'Credit to transfer' });
  const firstId = `${kind.toLowerCase()}-first-invoice`, secondId = `${kind.toLowerCase()}-second-invoice`;
  s = m.recordTrade(s, tradeKind, bill({ id: firstId, contactId, head, lines: [{ productId: 'p', qty: 1, price: 10, cost: 5 }], paid: 0 }));
  s = m.recordTrade(s, tradeKind, bill({ id: secondId, contactId, head, lines: [{ productId: 'p', qty: 1, price: 10, cost: 5 }], paid: 0 }));
  const targetTrades = supplier ? s.purchases : s.invoices;
  assert.equal(m.balance(s, targetTrades.find(item => item.id === sourceId)), -20);
  const cashBefore = m.financialRows(s).reduce((sum, row) => sum + row.cash + row.bank, 0);
  const applied = m.recordPayment(s, {
   id: `${kind.toLowerCase()}-credit-application`, date: day, kind, contactId, tradeId: '',
   allocations: [{ tradeId: firstId, amount: 10 }, { tradeId: secondId, amount: 10 }],
   creditApplication: true, creditSources: [{ tradeId: sourceId, amount: 20 }], amount: 20,
   method: 'Credit adjustment', head: supplier ? 'Supplier payments' : 'Customer payments', notes: 'Credit applied to two invoices',
  });
  w.verifyChange(s, applied, 'Payments', context(clerk));
  const updatedTrades = supplier ? applied.purchases : applied.invoices;
  assert.equal(m.balance(applied, updatedTrades.find(item => item.id === sourceId)), 0);
  for (const invoiceId of [firstId, secondId]) {
   const invoice = updatedTrades.find(item => item.id === invoiceId);
   assert.equal(m.balance(applied, invoice), 0);
   assert.equal(m.paid(applied, invoice), 10);
  }
  assert.equal(m.contactBalance(applied, kind, contactId), 0);
  assert.equal(m.financialRows(applied).reduce((sum, row) => sum + row.cash + row.bank, 0), cashBefore);
  const headReport = r.createReportData(applied, opts('Accounts Head report'));
  const paymentHead = headReport.rows.find(row => row[0] === (supplier ? 'Supplier payments' : 'Customer payments'));
  assert.equal(paymentHead[2], 0);
  const ledger = r.createReportData(applied, opts(supplier ? 'Supplier ledger' : 'Customer ledger'));
  assert.ok(ledger.rows.some(row => row.includes('Credit source reallocated')));
 }
});
test('posting with Rs 55 advance preserves a previous credit application after a refund', () => {
 const payment = { date: day, kind: 'Customer', contactId: 'customer', tradeId: '', method: 'Cash', head: 'Customer payments', notes: '' };
 let s = m.recordTrade(fixture(), 'Sale', bill({ id: 'older-bill', date: day, lines: [{ productId: 'p', qty: 1, price: 35, cost: 5 }] }));
 s = m.recordPayment(s, { ...payment, id: 'credit-30', accountLevel: true, amount: 30 });
 s = m.recordPayment(s, { ...payment, id: 'advance-55', advance: true, amount: 55 });
 s = m.applyHeldCreditToTrade(s, 'Customer', s.invoices.at(-1), 30);
 s = m.refundContactCredit(s, 'Customer', 'customer', 10, 'Cash', 'Customer payments', day, 'Credit refund');
 assert.equal(m.contactBalance(s, 'Customer', 'customer'), -40);
 assert.equal(m.unappliedAdvanceBalance(s, 'Customer', 'customer'), 45);

 let posted = m.recordTrade(s, 'Sale', bill({ id: 'new-bill', date: day, lines: [{ productId: 'p', qty: 10, price: 20, cost: 5 }] }));
 const invoice = posted.invoices.at(-1);
 posted = m.applyAdvanceToTrade(posted, invoice, 45);
 w.verifyChange(s, posted, 'Billing', context(clerk));
 assert.equal(m.balance(posted, invoice), 155);
 assert.equal(m.contactBalance(posted, 'Customer', 'customer'), 160);
 assert.equal(m.unappliedAdvanceBalance(posted, 'Customer', 'customer'), 0);

 const original = s.payments.find(item => item.creditApplication);
 const reused = { ...original, id: 'reused-credit', allocations: [{ tradeId: invoice.id, amount: 30 }] };
 assert.throws(() => w.verifyChange(posted, { ...posted, payments: [...posted.payments, reused] }, 'Payments', context(clerk)), /selected credit source no longer has enough/);
});
test('credit application errors identify the voucher or bill instead of the payment UUID', () => {
 const { validateStore } = require(path.join(process.env.STOCKWELL_TEST_DIR, 'operation-validation.js'));
 const s = posted();
 const invoice = s.invoices[0];
 const payment = {
  id: '5a41893b-1c65-4541-9884-6c714aee8336', kind: 'Customer', contactId: invoice.contactId,
  tradeId: '', date: invoice.date, method: 'Credit adjustment', head: 'Sales', amount: 10,
  creditApplication: true, allocations: [{ tradeId: invoice.id, amount: 10 }], creditSources: [],
 };
 for (const [voucherNumber, label] of [
  ['CRV-00042', 'Credit application CRV-00042.'],
  [undefined, `Credit application for ${invoice.number}.`],
 ]) {
  assert.throws(() => validateStore({ ...s, payments: [{ ...payment, voucherNumber }] }), error => {
   assert.equal(error.message, `${label} Its credit sources must add up to the adjustment amount.`);
   return true;
  });
 }
});
test('existing customer and supplier credits absorb advances, hide them as available, and support account refunds', () => {
 for (const supplier of [false, true]) {
  const kind = supplier ? 'Supplier' : 'Customer';
  const tradeKind = supplier ? 'Purchase' : 'Sale';
  const contactId = supplier ? 'supplier' : 'customer';
  const head = supplier ? 'Purchases' : 'Sales';
  const sourceId = `${kind.toLowerCase()}-large-credit`;
  let s = m.recordPayment(fixture(), { id: `${sourceId}-advance`, date: before, kind, contactId, tradeId: '', advance: true, amount: 100, method: 'Cash', head: supplier ? 'Supplier payments' : 'Customer payments', notes: 'Previously paid advance' });
  s = m.recordTrade(s, tradeKind, bill({ id: sourceId, contactId, head, lines: [{ productId: 'p', qty: 2, price: 19000, cost: 5 }], paid: 38000 }));
  s = m.recordReturn(s, { id: `${sourceId}-return`, date: day, kind: supplier ? 'Purchase return' : 'Sales return', tradeId: sourceId, productId: 'p', qty: 2, amount: 38000, cost: 10, reason: 'Full credit returned' });
  assert.equal(m.contactBaseBalance(s, kind, contactId), -38000);
  assert.equal(m.contactBalance(s, kind, contactId), -37900);
  assert.equal(m.availableAdvancePayments(s, kind, contactId).length, 0);
  assert.equal(m.unappliedAdvanceBalance(s, kind, contactId), 0);
  assert.equal(m.availableContactCredit(s, kind, contactId), 37900);
  assert.throws(() => m.recordPayment(s, { id: `${sourceId}-bad-advance`, date: day, kind, contactId, tradeId: '', advance: true, amount: 50, method: 'Cash', head: supplier ? 'Supplier payments' : 'Customer payments', notes: 'Must settle credit first' }), /Settle the existing account credit/);
  const report = r.createReportData(s, { ...opts(supplier ? 'Supplier ledger' : 'Customer ledger'), reportContact: contactId });
  assert.equal(report.contactSummary.outstanding, -37900);
  const aging = r.createReportData(s, opts('Account aging report'));
  assert.equal(aging.rows.find(row => row[0] === kind && row[1] === (supplier ? 'Supplier' : 'Buyer'))[7], -37900);
  const paymentBack = m.refundContactCredit(s, kind, contactId, 100, 'Cash', supplier ? 'Supplier payments' : 'Customer payments', day, 'Credit paid back');
  w.verifyChange(s, paymentBack, 'Payments', context(clerk));
  assert.equal(m.contactBalance(paymentBack, kind, contactId), -37800);
  const updatedReport = r.createReportData(paymentBack, { ...opts(supplier ? 'Supplier ledger' : 'Customer ledger'), reportContact: contactId });
  assert.equal(updatedReport.contactSummary.outstanding, -37800);
  const updatedAging = r.createReportData(paymentBack, opts('Account aging report'));
  assert.equal(updatedAging.rows.find(row => row[0] === kind && row[1] === (supplier ? 'Supplier' : 'Buyer'))[7], -37800);
  assert.ok(updatedReport.rows.some(row => row.includes(supplier ? 'Supplier credit paid back' : 'Customer credit refunded')));
 }
});
test('owner can re-edit a saved expense while original creator and creation time remain intact', () => {
 const s = fixture();
 const expense = o.saveExpense(s, { id: 'expense-edit', date: day, category: 'General', head: 'Expenses', amount: 5, method: 'Cash', notes: 'First', createdBy: clerk.id, createdByName: 'Clerk' }, clerk, `${day}T10:00:00.000Z`);
 const createdAt = expense.expenses[0].createdAt;
 const edited = o.saveExpense(expense, { ...expense.expenses[0], amount: 8, notes: 'Corrected' }, owner, `${day}T11:00:00.000Z`);
 assert.equal(edited.expenses[0].amount, 8);
 assert.equal(edited.expenses[0].notes, 'Corrected');
 assert.equal(edited.expenses[0].createdBy, clerk.id);
 assert.equal(edited.expenses[0].createdAt, createdAt);
 assert.throws(() => o.saveExpense(expense, { ...expense.expenses[0], amount: 9 }, clerk), /Only the owner/);
});
test('sales draft deletion is limited to its creator and the owner and leaves the invoice sequence free', () => {
 const s = fixture();
 const draft = m.recordTrade(s, 'Sale', bill({ date: day, status: 'draft', createdBy: clerk.id }));
 const deleted = o.deleteDraft(draft, 'Sale', 'bill');
 w.verifyChange(draft, deleted, 'Billing', context(clerk));
 w.verifyChange(draft, deleted, 'Billing', context(owner));
 assert.throws(() => w.verifyChange(draft, deleted, 'Billing', context({ ...clerk, id: 'other-clerk' })), /Only the draft creator or workshop admin/);
 assert.equal(m.recordTrade(deleted, 'Sale', bill()).invoices[0].number, 'INV-00001');
});
test('new bills enforce the minimum quantity and rate', () => {
 const s = fixture();
 // Count unit ("piece") requires whole numbers >= 1.
 assert.throws(() => m.recordTrade(s, 'Sale', bill({ lines: [{ productId: 'p', qty: 0.5, price: 10, cost: 5 }] })), /Quantities/);
 assert.throws(() => m.recordTrade(s, 'Sale', bill({ lines: [{ productId: 'p', qty: 1, price: 0.99, cost: 5 }] })), /Quantities/);
 assert.doesNotThrow(() => m.recordTrade(s, 'Sale', bill({ lines: [{ productId: 'p', qty: 1, price: 1, cost: 5 }] })));
 // Decimal unit ("kg") allows any 0.01+ decimal quantity including 0.45, 5.25, 13.35, 13.32, and 109.5.
 const kgStore = m.saveProduct(s, { id: 'p-kg', name: 'Rib', sku: 'KG1', barcode: '', category: 'General', unit: 'kg', cost: 5, price: 10, low: 0 }, 200);
 assert.throws(() => m.recordTrade(kgStore, 'Sale', bill({ lines: [{ productId: 'p-kg', unit: 'kg', qty: 0.005, price: 10, cost: 5 }] })), /Quantities/);
 for (const qty of [0.01, 0.45, 5.25, 13.35, 13.32, 109.5]) {
   assert.doesNotThrow(() => m.recordTrade(kgStore, 'Sale', bill({ lines: [{ productId: 'p-kg', unit: 'kg', qty, price: 10, cost: 5 }] })));
 }
});
test('contact opening balances or credits require a valid date and cent-accurate signed amount', () => {
 const s = fixture();
 assert.throws(() => m.saveContact(s, 'Customer', { id: 'opening', name: 'Opening customer', openingBalance: 5 }), /date/);
 assert.throws(() => m.saveContact(s, 'Customer', { id: 'opening-credit', name: 'Opening credit', openingBalance: -5 }), /date/);
 assert.throws(() => m.saveContact(s, 'Supplier', { id: 'opening', name: 'Opening supplier', openingBalance: 5.001, openingBalanceDate: day }), /two decimals/);
 assert.throws(() => m.saveContact(s, 'Customer', { id: 'opening-credit', name: 'Opening credit', openingBalance: -5.001, openingBalanceDate: day }), /two decimals/);
 assert.doesNotThrow(() => m.saveContact(s, 'Customer', { id: 'opening', name: 'Opening customer', openingBalance: 5, openingBalanceDate: day }));
 assert.doesNotThrow(() => m.saveContact(s, 'Customer', { id: 'opening-credit', name: 'Opening credit', openingBalance: -5, openingBalanceDate: day }));
 const withOpeningCredit = m.saveContact(s, 'Customer', { id: 'opening-credit', name: 'Opening credit', openingBalance: -5, openingBalanceDate: day });
 assert.doesNotThrow(() => w.verifyChange(s, withOpeningCredit, 'Customers', context(owner)));
 const invalidAddition = { ...s, customers: [...s.customers, { id: 'no-opening-date', name: 'No date', phone: '', email: '', address: '', openingBalance: 5 }] };
 assert.throws(() => w.verifyChange(s, invalidAddition, 'Customers', context(owner)), /opening balance date/);
 const staffOpening = { ...s, customers: [...s.customers, { id: 'staff-opening', name: 'Staff opening', phone: '', email: '', address: '', openingBalance: 5, openingBalanceDate: day }] };
 assert.throws(() => w.verifyChange(s, staffOpening, 'Customers', context(clerk)), /workspace owner/);
 const withOpening = m.saveContact(s, 'Customer', { id: 'opening', name: 'Opening customer', openingBalance: 5, openingBalanceDate: day });
 const withTrade = m.recordTrade(withOpening, 'Sale', bill({ id: 'opening-sale', date: day, contactId: 'opening', paid: 0 }));
 const changedOpening = { ...withTrade, customers: withTrade.customers.map(contact => contact.id === 'opening' ? { ...contact, openingBalance: 6 } : contact) };
 assert.throws(() => w.verifyChange(withTrade, changedOpening, 'Customers', context(owner)), /locked after transactions/);
});
test('purchase drafts preserve costs; posting updates only the cost and stock', () => {
 const s = fixture(), draft = m.recordTrade(s, 'Purchase', bill({ status: 'draft', createdBy: clerk.id, contactId: 'supplier', head: 'Purchases', lines: [{ productId: 'p', qty: 2, price: 8, cost: 8 }] }));
 assert.match(draft.purchases[0].number, /^PRO-\d{5}$/);
 assert.equal(draft.products[0].cost, 5);
 w.verifyChange(s, draft, 'Purchases', context(clerk));
 const post = o.postTrade(draft, 'Purchase', 'bill');
 assert.equal(post.purchases[0].number, 'PUR-00001');
 assert.equal(m.stock(post, 'p'), 22); assert.equal(post.products[0].cost, 8);
 assert.throws(() => w.verifyChange(draft, post, 'Purchases', context(clerk)), /Only the workspace owner/);
 w.verifyChange(draft, post, 'Purchases', context(owner));
});
test('posted purchases cannot be deleted and must be reduced through a return debit note', () => {
 const base = fixture();
 const posted = m.recordTrade(base, 'Purchase', bill({ id: 'paid-purchase', date: day, contactId: 'supplier', head: 'Purchases', paid: 4, lines: [{ productId: 'p', qty: 2, price: 8, cost: 8 }] }));
 const purchase = posted.purchases[0];
 assert.equal(m.stock(posted, 'p'), 22);
 assert.throws(() => o.deletePaidPurchase(posted, purchase.id, clerk), /workspace owner/);
 assert.throws(() => o.deletePaidPurchase(posted, purchase.id, owner), /Create a purchase return debit note/);
 assert.equal(posted.purchases.some(item => item.id === purchase.id), true);
 assert.equal(m.stock(posted, 'p'), 22);
 assert.equal(m.unappliedAdvanceBalance(posted, 'Supplier', 'supplier'), 0);
});
test('cash and bank payment voucher numbers use four-digit type sequences', () => {
 const s = fixture();
 assert.equal(m.nextContactVoucherNumber(s, 'CPV', '2026-06-30'), 'CPV-0001');
 assert.equal(m.nextContactVoucherNumber(s, 'CRV', '2026-07-01'), 'CRV-0001');
 assert.equal(m.nextContactVoucherNumber(s, 'BPV', '2026-07-01'), 'BPV-0001');
 assert.equal(m.nextContactVoucherNumber(s, 'BRV', '2026-07-01'), 'BRV-0001');
 assert.equal(m.nextContactVoucherNumber({ ...s, payments: [{ id: 'old-cpv', kind: 'Supplier', contactId: 'supplier', tradeId: '', amount: 10, date: '2026-10-01', method: 'Cash', head: 'Cash', voucherNumber: 'CPV-0007' }] }, 'CPV', '2026-07-01'), 'CPV-0008');
});
test('staff can edit their own aged purchase drafts while finalized purchases remain locked', () => {
 const s = fixture(), oldDate = o.previousDate(day, 10), saved = m.recordTrade(s, 'Purchase', { ...bill({ id: 'aged-purchase', date: oldDate, number: 'PD-OLD', createdBy: clerk.id, status: 'draft', contactId: 'supplier', head: 'Purchases' }), createdAt: 1700000000000, reference: 'BOOK-42', attachments: [{ id: 'purchase-copy', key: 'purchase-copy-key', name: 'supplier-bill.pdf', contentType: 'application/pdf', size: 42, status: 'uploaded' }], lines: [{ ...bill({ id: 'aged-purchase-line', date: oldDate, status: 'draft', contactId: 'supplier', head: 'Purchases' }).lines[0], packageCount: 7 }] });
 const changed = o.updateDraft(saved, 'Purchase', { ...saved.purchases[0], lines: [{ ...saved.purchases[0].lines[0], qty: 3 }] });
 assert.equal(changed.purchases[0].lines[0].qty, 3);
 assert.equal(changed.purchases[0].createdAt, 1700000000000);
 assert.equal(changed.purchases[0].contactId, 'supplier');
 assert.equal(changed.purchases[0].reference, 'BOOK-42');
 assert.equal(changed.purchases[0].lines[0].packageCount, 7);
 assert.deepEqual(changed.purchases[0].attachments, saved.purchases[0].attachments);
 const metadataOmitted = o.updateDraft(saved, 'Purchase', { ...saved.purchases[0], reference: undefined, attachments: undefined, discount: 1 });
 assert.equal(metadataOmitted.purchases[0].reference, 'BOOK-42');
 assert.deepEqual(metadataOmitted.purchases[0].attachments, saved.purchases[0].attachments);
 w.verifyChange(saved, changed, 'Purchases', context(clerk));
 const closed = o.closeDay(saved, oldDate, 0, '', owner);
 const changedInClosedPeriod = o.updateDraft(closed, 'Purchase', changed.purchases[0]);
 w.verifyChange(closed, changedInClosedPeriod, 'Purchases', context(clerk));
 assert.throws(() => o.postTrade(closed, 'Purchase', 'aged-purchase'), /date is closed/);
 const posted = o.postTrade(changed, 'Purchase', 'aged-purchase');
 assert.throws(() => o.updateDraft(posted, 'Purchase', posted.purchases[0]), /Only drafts/);
 const alteredPosted = { ...posted, purchases: posted.purchases.map(p => p.id === 'aged-purchase' ? { ...p, lines: [{ ...p.lines[0], qty: p.lines[0].qty + 1 }] } : p) };
 assert.throws(() => w.verifyChange(posted, alteredPosted, 'Purchases', context(clerk)), /Posted bills are locked/);
});
test('Purchases can create a product, opening stock, and post a linked purchase', () => {
 const base = fixture();
 const newProduct = { id: 'lining', name: 'Lining', sku: 'LINING', barcode: '', category: 'General', unit: 'yard', cost: 8, price: 12, low: 0, active: true };
 const created = m.saveProduct(base, newProduct, 3);
 assert.doesNotThrow(() => w.verifyChange(base, created, 'Purchases', context(clerk)));
 assert.equal(m.stock(created, 'lining'), 3);
 const purchase = m.recordTrade(created, 'Purchase', bill({ id: 'purchase-lining', number: '', date: day, contactId: 'supplier', head: 'Purchases', lines: [{ productId: 'lining', qty: 2, price: 8, cost: 8 }] }));
 assert.doesNotThrow(() => w.verifyChange(created, purchase, 'Purchases', context(clerk)));
 assert.equal(purchase.purchases.at(-1).lines[0].productId, 'lining');
 assert.equal(purchase.purchases.at(-1).lines[0].productId, 'lining');
 assert.equal(m.stock(purchase, 'lining'), 5);
});
test('product variant ancestry rejects circular relationships but allows an acyclic chain', () => {
 const root = { id: 'root', name: 'Cloth', sku: 'ROOT', barcode: '', category: 'Fabric', cost: 5, price: 10, low: 0 };
 let s = m.saveProduct(m.emptyStore(), root);
 const child = { ...root, id: 'child', sku: 'CHILD', variantOf: 'root' };
 s = m.saveProduct(s, child);
 const grandchild = { ...root, id: 'grandchild', sku: 'GRANDCHILD', variantOf: 'child' };
 s = m.saveProduct(s, grandchild);
 assert.equal(s.products.find(product => product.id === 'grandchild').variantOf, 'child');
 assert.throws(() => m.saveProduct(s, { ...root, variantOf: 'grandchild' }), /Variant relationships cannot contain a cycle/);
 assert.throws(() => m.saveProduct(s, { ...root, variantOf: 'root' }), /existing different product/);
});
test('walk-ins match unique normalized phone; names alone and anonymous visits remain separate', () => {
 const s = fixture();
 const matched = m.recordTrade(s, 'Sale', bill({ date: day, contactId: '', paid: 20, walkInName: 'Buyer', walkInPhone: '+92300123' }));
 assert.equal(matched.customers.length, 1); assert.equal(matched.invoices[0].contactId, 'customer');
 const separate = m.recordTrade(s, 'Sale', bill({ date: day, contactId: '', paid: 20, walkInName: 'Buyer' }));
 assert.equal(separate.customers.length, 2); assert.notEqual(separate.invoices[0].contactId, 'customer');
 w.verifyChange(s, separate, 'Billing', context(clerk));
 const anonymous = m.recordTrade(s, 'Sale', bill({ date: day, contactId: '', paid: 20 }));
 w.verifyChange(s, anonymous, 'Billing', context(clerk));
 assert.equal(anonymous.customers[1].name, `Walk-in ${anonymous.invoices[0].number}`);
 const ambiguous = structuredClone(s); ambiguous.customers.push({ ...s.customers[0], id: 'duplicate' });
 assert.throws(() => m.recordTrade(ambiguous, 'Sale', bill({ date: day, contactId: '', paid: 20, walkInPhone: '+92300123' })), /multiple/);
});
test('owner corrections update stock and preserve historical reports and audit snapshots', () => {
 const s = posted(), original = s.invoices[0];
 const corrected = o.correctTrade(s, 'Sale', { ...original, lines: [{ ...original.lines[0], qty: 3 }] }, 'Wrong quantity', owner, yesterday);
 assert.equal(m.stock(corrected, 'p'), 17); assert.equal(m.balance(corrected, corrected.invoices[0]), 30);
 assert.equal(r.createReportData(corrected, opts('Receivables report', before)).rows[0][9], 20);
 assert.equal(r.createReportData(corrected, opts('Receivables report', yesterday)).rows[0][9], 30);
 assert.equal(m.profit(corrected, before, before).revenue, 20);
 assert.equal(m.profit(corrected, yesterday, yesterday).revenue, 10);
 w.verifyChange(s, corrected, 'Billing', context(owner));
 const synced = w.prepareSyncChange(s, { store: corrected, module: 'Billing' }, context(owner)).store;
 assert.deepEqual(synced.corrections[0].after, synced.invoices[0]);
 assert.equal(corrected.corrections[0].before.lines[0].qty, 2);
 assert.throws(() => o.correctTrade(s, 'Sale', original, 'Reason', clerk), /owner/);
 const forged = { ...s, invoices: [{ ...original, paid: 20 }] };
 assert.throws(() => w.prepareSyncChange(s, { store: forged, module: 'Billing' }, context(owner)), /locked/);
});
test('profit corrections include before and after line discounts on their action dates', () => {
 const s = m.recordTrade(fixture(), 'Sale', bill({ lines: [{ productId: 'p', qty: 2, price: 10, cost: 5, discount: 2 }] }));
 const corrected = o.correctTrade(s, 'Sale', { ...s.invoices[0], lines: [{ productId: 'p', qty: 3, price: 10, cost: 5, discount: 3 }] }, 'Correct quantity and line discount', owner, yesterday);
 assert.deepEqual(m.profit(corrected, before, before), { revenue: 18, otherIncome: 0, cogs: 10, expenses: 0, otherExpenses: 0, damage: 0, net: 8 });
 assert.deepEqual(m.profit(corrected, yesterday, yesterday), { revenue: 9, otherIncome: 0, cogs: 5, expenses: 0, otherExpenses: 0, damage: 0, net: 4 });
 assert.deepEqual(m.profit(corrected), { revenue: 27, otherIncome: 0, cogs: 15, expenses: 0, otherExpenses: 0, damage: 0, net: 12 });
});
test('posted bill corrections preserve the original balance-after snapshot', () => {
 const snapshot = { cash: 1250, bank: 800, bankAccounts: [{ id: 'bank-1', name: 'HBL', balance: 800 }] };
 let s = m.recordTrade(fixture(), 'Sale', bill({ paid: 10 }));
 s = { ...s, invoices: s.invoices.map(trade => ({ ...trade, balanceAfter: snapshot })) };
 const corrected = o.correctTrade(s, 'Sale', { ...s.invoices[0], lines: [{ ...s.invoices[0].lines[0], qty: 1 }] }, 'Correct quantity after posting', owner, day);
 assert.deepEqual(corrected.invoices[0].balanceAfter, snapshot);
 assert.equal(corrected.corrections[0].date, day);
});
test('bill reversals preserve historical cash and restore stock without deleting originals', () => {
 const s = m.recordTrade(fixture(), 'Sale', bill({ paid: 20 }));
 const reversed = o.correctTrade(s, 'Sale', { ...s.invoices[0], status: 'void' }, 'Wrong bill', owner, yesterday, { disposition: 'incorrect' });
 assert.equal(m.stock(reversed, 'p'), 20); assert.equal(m.balance(reversed, reversed.invoices[0]), 0);
 assert.equal(o.cashStatement(reversed, '', before).closing, 20);
 assert.equal(o.cashStatement(reversed, '', yesterday).closing, 0);
 w.verifyChange(s, reversed, 'Billing', context(owner));
});
test('paid reversals distinguish incorrect receipts, retained credit, and partial actual refunds', () => {
 for (const supplier of [false, true]) for (const disposition of ['incorrect', 'retained-credit', 'refunded']) {
  const kind = supplier ? 'Purchase' : 'Sale', collection = supplier ? 'purchases' : 'invoices', contactId = supplier ? 'supplier' : 'customer';
  const s = m.recordTrade(fixture(), kind, bill({ id: `reverse-${kind}-${disposition}`, contactId, head: supplier ? 'Purchases' : 'Sales', paid: 20 }));
  const choice = disposition === 'refunded' ? { disposition, refundAmount: 7, date: day, method: 'Cash' } : { disposition };
  const reversed = o.correctTrade(s, kind, { ...s[collection][0], status: 'void' }, `Reverse: ${disposition}`, owner, day, choice);
  w.verifyChange(s, reversed, supplier ? 'Purchases' : 'Billing', context(owner));
  const cash = m.financialRows(reversed).reduce((sum, row) => sum + row.cash, 0) * (supplier ? -1 : 1) || 0;
  assert.equal(cash, disposition === 'incorrect' ? 0 : disposition === 'retained-credit' ? 20 : 13);
  assert.equal(reversed.payments.filter(payment => payment.reversalOfCorrectionId).length, disposition === 'incorrect' ? 0 : disposition === 'retained-credit' ? 1 : 2);
 }
});
test('linked payments and returns block uncontrolled bill correction', () => {
 let s = posted(); s = m.recordPayment(s, { id: 'pay', date: yesterday, kind: 'Customer', contactId: 'customer', tradeId: 'bill', amount: 5, method: 'Cash', head: 'Customer payments', notes: '' });
 assert.throws(() => o.correctTrade(s, 'Sale', s.invoices[0], 'Edit', owner), /linked/);
});
test('expense policy uses Karachi calendar dates, rejects future dates and preserves late offline review', () => {
 const time = `${day}T08:00:00Z`, s = fixture();
 assert.equal(o.expenseDateAllowed(before, clerk, time), true); assert.equal(o.expenseDateAllowed(o.previousDate(day, 3), clerk, time), false);
 assert.equal(o.expenseDateAllowed(o.previousDate(day, -1), owner, time), false);
 assert.equal(o.expenseDateAllowed(o.previousDate(day, 10), owner, time), true);
 const dateAtMidnight = '2026-10-08T20:30:00Z';
 assert.equal(o.expenseDateAllowed('2026-10-07', clerk, dateAtMidnight), true);
 assert.equal(o.expenseDateAllowed('2026-10-06', clerk, dateAtMidnight), false);
 const occurredAt = new Date().toISOString(), expense = { id: 'expense', date: day, category: 'General', head: 'Expenses', amount: 5, method: 'Cash', notes: '' }, namedClerk = { ...clerk, name: 'Staff member' };
 const next = o.saveExpense(s, expense, namedClerk, occurredAt);
 assert.equal(next.expenses[0].createdBy, namedClerk.id); assert.equal(next.expenses[0].createdByName, namedClerk.name);
 w.verifyChange(s, next, 'Expenses', { actor: namedClerk, occurredAt });
 assert.throws(() => w.verifyChange(s, next, 'Expenses', { actor: namedClerk, occurredAt, receivedAt: `${o.previousDate(day, -5)}T08:00:00Z` }), /owner review/);
 w.verifyChange(s, next, 'Expenses', { actor: namedClerk, occurredAt, receivedAt: `${o.previousDate(day, -5)}T08:00:00Z`, allowLateExpense: true });
});
test('financial balance snapshot includes cash and bank balances after a new transaction', () => {
 const s = fixture();
 const sale = m.recordTrade(s, 'Sale', { id: 'snapshot-sale', number: '', date: day, contactId: 'customer', lines: [{ productId: 'p', qty: 1, price: 10, cost: 5 }], discount: 0, tax: 0, paid: 4, method: 'Cash', head: 'Sales' });
 assert.deepEqual(o.financialBalanceSnapshot(sale), { cash: 4, bank: 0, bankAccounts: [] });
 const receipt = m.recordPayment(sale, { id: 'snapshot-receipt', date: day, kind: 'Customer', contactId: 'customer', tradeId: 'snapshot-sale', amount: 6, method: 'Cash', head: 'Customer payments', notes: '' });
 assert.deepEqual(o.financialBalanceSnapshot(receipt), { cash: 10, bank: 0, bankAccounts: [] });
});
test('financial balance snapshots retain each bank account balance after the transaction', () => {
 const s = linked(fixture());
 const sale = m.recordTrade(s, 'Sale', bill({ date: day, paid: 10, method: 'HBL' }));
 assert.deepEqual(o.financialBalanceSnapshot(sale), { cash: 0, bank: 10, bankAccounts: [{ id: 'hbl', name: 'HBL', balance: 10 }] });
});
test('members may select heads but cannot create or alter them through API snapshots', () => {
 const s = fixture(), changed = { ...s, heads: [...s.heads, 'Private head'] };
 assert.throws(() => w.verifyChange(s, changed, 'Accounts Heads', context(clerk)), /owner/);
 w.verifyChange(s, changed, 'Accounts Heads', context(owner));
});
test('employee and holiday setup is validated, owner-only, and hidden from member snapshots', () => {
 const s = fixture(), employee = { id: 'employee-1', name: 'Ayesha Khan', jobTitle: 'Sales assistant', phone: '', mobile: '03001234567', address: '', hireDate: day, monthlySalary: 35000, machineId: 'BIO-01', active: true, notes: '' };
 const withEmployee = m.saveEmployee(s, employee);
 assert.throws(() => m.saveEmployee(withEmployee, { ...employee, id: 'employee-2', machineId: 'BIO-01' }), /unique/);
 const withHoliday = m.saveHoliday(withEmployee, { id: 'holiday-1', date: day, name: 'Store holiday', notes: '' });
 assert.throws(() => m.saveHoliday(withHoliday, { id: 'holiday-2', date: day, name: 'Duplicate', notes: '' }), /already saved/);
 w.verifyChange(s, withHoliday, 'Employees', context(owner));
 assert.throws(() => w.verifyChange(s, withHoliday, 'Employees', context(clerk)), /changed by the owner/);
 assert.throws(() => w.verifyChange(s, withEmployee, 'Inventory', context(owner)), /cannot change those records/);
 assert.throws(() => w.verifyChange(withEmployee, { ...withEmployee, employees: [] }, 'Employees', context(owner)), /cannot be deleted/);
 assert.equal(w.canAccessModule(clerk, 'Employees'), false);
 const privateCache = w.memberStore(withHoliday, clerk);
 assert.deepEqual(privateCache.employees, []); assert.deepEqual(privateCache.holidays, []);
 const occurredAt = new Date().toISOString(), candidate = { ...privateCache, categories: [...privateCache.categories, 'Member category'] };
 const synced = w.prepareSyncChange(withHoliday, { id: 'member-inventory-change', actorId: clerk.id, module: 'Inventory', action: 'Inventory update', occurredAt, store: candidate }, { actor: clerk, occurredAt });
 assert.deepEqual(synced.store.employees, withHoliday.employees); assert.deepEqual(synced.store.holidays, withHoliday.holidays);
 assert.deepEqual(m.normalizeStore({ ...s, employees: undefined, holidays: undefined }).employees, []);
});
function pendingCheque() {
 const s = linked(posted());
 return m.recordPayment(s, { id: 'cheque', date: before, kind: 'Customer', contactId: 'customer', tradeId: 'bill', amount: 20, method: 'Cheque', head: 'Customer payments', notes: '', chequeNumber: '000001', chequeBank: 'HBL', chequeDate: o.previousDate(day, -4) });
}
test('expected cheque date never settles bills; clearance and bounce use separate dated effects', () => {
 const s = pendingCheque(); assert.equal(m.balance(s, s.invoices[0]), 20);
 assert.equal(r.createReportData(s, opts('Customer ledger')).rows.at(-1)[6], 20);
 const clear = o.changeCheque(s, 'cheque', 'cleared', yesterday, 'hbl', 'Bank confirmed', clerk);
 w.verifyChange(s, clear, 'Payments', context(clerk));
 assert.equal(m.balance(clear, clear.invoices[0]), 0); assert.equal(b.bankStatement(clear, clear.financialAccounts.find(a => a.id === 'hbl')).closing, 20);
 assert.equal(r.createReportData(clear, opts('Receivables report', before)).rows[0][9], 20);
 assert.equal(r.createReportData(clear, opts('Receivables report', yesterday)).rows.length, 0);
 const bounce = o.changeCheque(clear, 'cheque', 'bounced', day, '', 'Insufficient funds', clerk);
 w.verifyChange(clear, bounce, 'Payments', context(clerk));
 assert.equal(m.balance(bounce, bounce.invoices[0]), 20);
 assert.equal(b.bankStatement(bounce, bounce.financialAccounts.find(a => a.id === 'hbl'), '', yesterday).closing, 20);
 assert.equal(b.bankStatement(bounce, bounce.financialAccounts.find(a => a.id === 'hbl'), '', day).closing, 0);
 assert.equal(r.createReportData(bounce, opts('Receivables report', yesterday)).rows.length, 0);
 assert.equal(r.createReportData(bounce, opts('Receivables report', day)).rows[0][9], 20);
 const ledger = r.createReportData(bounce, opts('Customer ledger')).rows;
 assert.equal(ledger.at(-1)[6], 20);
 assert.throws(() => o.changeCheque(bounce, 'cheque', 'cleared', day, 'hbl', 'Retry', clerk), /transition/);
});
test('forwarded supplier cheques settle without creating a bank movement', () => {
 let s = pendingCheque();
 s = m.recordTrade(s, 'Purchase', bill({ id: 'forwarded-purchase', contactId: 'supplier', head: 'Purchases' }));
 s.crossCheques = [{ id: 'forwarded', sourcePaymentId: 'cheque', date: before, customerId: 'customer', destinationKind: 'Supplier', destinationId: 'supplier', destinationName: 'Supplier', amount: 20, allocations: [{ tradeId: 'forwarded-purchase', amount: 20 }], status: 'pending', notes: '' }];
 const clear = o.changeCheque(s, 'cheque', 'cleared', yesterday, '', 'Supplier confirmed receipt', clerk);
 w.verifyChange(s, clear, 'Payments', context(clerk));
 assert.equal(clear.crossCheques[0].status, 'cleared');
 assert.equal(clear.payments[0].financialAccountId, undefined);
 assert.equal(m.financialRows(clear).find(row => row.type === 'Customer payment').bank, 0);
 assert.equal(m.balance(clear, clear.invoices[0]), 0);
 assert.equal(m.balance(clear, clear.purchases.find(item => item.id === 'forwarded-purchase')), 0);
 assert.equal(b.bankBalanceSummary(clear).total, b.bankBalanceSummary(s).total);
});
test('pending cheque cancellation leaves bill due and immutable history rejects direct status edits', () => {
 const s = pendingCheque(), cancel = o.changeCheque(s, 'cheque', 'cancelled', yesterday, '', 'Cancelled by customer', owner);
 w.verifyChange(s, cancel, 'Payments', context(owner)); assert.equal(m.balance(cancel, cancel.invoices[0]), 20);
 const direct = { ...s, payments: s.payments.map(p => ({ ...p, chequeStatus: 'cleared', clearedDate: yesterday })) };
 assert.throws(() => w.verifyChange(s, direct, 'Payments', context(owner)), /locked/);
});
test('cash flow excludes bank transfers while bank statements retain both sides', () => {
 let s = linked(fixture());
 s = a.saveAccount(s, { id: 'other-ledger', name: 'Wallet ledger', code: '1001', parentId: '', type: 'Asset', nature: 'Debit', openingBalance: 0, openingDate: before, description: '' });
 s = b.saveFinancialAccount(s, { id: 'wallet', name: 'Business wallet', type: 'Wallet', ledgerAccountId: 'other-ledger' });
 s = b.saveBankVoucher(s, { id: 'transfer', number: '', date: day, kind: 'Transfer', accountId: 'hbl', toAccountId: 'wallet', counterAccountId: '', amount: 10, reference: '', notes: '', status: 'draft', createdAt: 1 }, true);
 const flow = o.cashFlow(s, day, day); assert.equal(flow.receipts, 0); assert.equal(flow.payments, 0); assert.equal(flow.net, 0);
});
test('daily close saves counted cash and variance; closed dates lock entries until owner reopening', () => {
 const s = m.recordTrade(fixture(), 'Sale', bill({ date: day, paid: 20 }));
 assert.throws(() => o.closeDay(s, day, 19, '', owner), /Explain/);
 assert.throws(() => o.closeDay(s, day, 20, '', clerk), /owner/);
 const closed = o.closeDay(s, day, 19, 'Drawer short', owner);
 w.verifyChange(s, closed, 'Closing', context(owner)); assert.equal(closed.dailyCloses[0].variance, -1);
 assert.throws(() => m.recordTrade(closed, 'Sale', bill({ id: 'new', date: day })), /closed/);
 assert.throws(() => o.correctTrade(closed, 'Sale', closed.invoices[0], 'Edit', owner), /closed/);
 const reopened = o.reopenDay(closed, closed.dailyCloses[0].id, 'Review receipt', owner);
 w.verifyChange(closed, reopened, 'Closing', context(owner));
 assert.equal(reopened.dailyCloses[0].expected, 20); assert.equal(reopened.dailyCloses[0].counted, 19);
 assert.doesNotThrow(() => m.recordTrade(reopened, 'Sale', bill({ id: 'new', date: day })));
});
test('forged closing figures and changes to stock movements are rejected', () => {
 const s = posted(), close = o.closeDay(s, day, 0, '', owner);
 const bad = { ...close, dailyCloses: close.dailyCloses.map(c => ({ ...c, expected: 10, variance: -10 })) };
 assert.throws(() => w.verifyChange(s, bad, 'Closing', context(owner)), /figures/);
 const moved = structuredClone(s); moved.movements[0].qty = 100;
 assert.throws(() => w.verifyChange(s, moved, 'Inventory', context(owner)), /cannot be changed/);
});
test('historical walk-in linking needs reviewed owner action and preserves stock and financial amounts', () => {
 const s = posted(); s.invoices[0].contactId = ''; s.invoices[0].walkInName = 'Legacy buyer';
 const linked = o.linkLegacyWalkIn(s, 'bill', 'customer', 'Reviewed by owner', owner);
 w.verifyChange(s, linked, 'Billing', context(owner));
 assert.equal(m.stock(linked, 'p'), m.stock(s, 'p')); assert.equal(m.balance(linked, linked.invoices[0]), 20);
 assert.equal(linked.invoices[0].contactId, 'customer');
 assert.throws(() => o.linkLegacyWalkIn(s, 'bill', 'customer', 'Review', clerk), /owner/);
});
test('complete backup checksum validates full audit history and rejects corrupt or cross-workspace files', async () => {
 const store = posted(), audit = Array.from({ length: 350 }, (_, i) => ({ id: String(i), actor: 'Owner', module: 'Billing', action: 'Post', records: '{}', occurredAt: new Date().toISOString(), receivedAt: new Date().toISOString(), emailStatus: 'sent' }));
 const backup = { format: 'stockwell-backup', version: 1, workspaceId: 'workspace', workspaceName: 'Shop', revision: 1, exportedAt: new Date().toISOString(), store, audit, checksum: '' };
 backup.checksum = await recovery.backupChecksum(backup);
 assert.equal((await recovery.validateRecoveryBackup(backup, 'workspace')).audit.length, 350);
 await assert.rejects(recovery.validateRecoveryBackup(backup, 'other'), /workspace/);
 const corrupt = structuredClone(backup); corrupt.store.invoices[0].paid = 20;
 await assert.rejects(recovery.validateRecoveryBackup(corrupt, 'workspace'), /checksum/);
});

test('legacy purchase drafts are migrated to valid PRO references in backups without changing posted PUR references', async () => {
 const store = fixture();
 store.purchases = [
  { ...bill({ id: 'legacy-draft', number: 'PUR-00003', status: 'draft', contactId: 'supplier', head: 'Purchases' }), paid: 0 },
  { ...bill({ id: 'posted-purchase', number: 'PUR-00004', status: 'posted', contactId: 'supplier', head: 'Purchases' }), status: 'posted' },
 ];
 const backup = { format: 'stockwell-backup', version: 1, workspaceId: 'workspace', workspaceName: 'Shop', revision: 1, exportedAt: new Date().toISOString(), store, audit: [], checksum: '' };
 backup.checksum = await recovery.backupChecksum(backup);
 const migrated = await recovery.validateRecoveryBackup(backup, 'workspace');
 assert.equal(migrated.store.purchases.find(p => p.id === 'legacy-draft').number, 'PRO-00003');
 assert.equal(migrated.store.purchases.find(p => p.id === 'posted-purchase').number, 'PUR-00004');
 assert.equal(migrated.checksum, await recovery.backupChecksum(migrated));
 assert.equal(backup.store.purchases[0].number, 'PUR-00003');
});

test('legacy purchase draft migration avoids an existing PRO reference', () => {
 const store = fixture();
 store.purchases = [
  { ...bill({ id: 'legacy-draft', number: 'PUR-00003', status: 'draft', contactId: 'supplier', head: 'Purchases' }), paid: 0 },
  { ...bill({ id: 'existing-draft', number: 'PRO-00003', status: 'draft', contactId: 'supplier', head: 'Purchases' }), paid: 0 },
 ];
 const normalized = m.normalizeStore(store);
 assert.equal(normalized.purchases.find(p => p.id === 'existing-draft').number, 'PRO-00003');
 assert.notEqual(normalized.purchases.find(p => p.id === 'legacy-draft').number, 'PRO-00003');
 assert.doesNotThrow(() => require(path.join(process.env.STOCKWELL_TEST_DIR, 'operation-validation.js')).validateStore(normalized));
});

test('full backup integrity metadata must exactly cover uploaded expense and purchase files', async () => {
 const expense = o.saveExpense(fixture(), { id: 'expense-file', date: day, category: 'General', head: 'Expenses', amount: 5, method: 'Cash', notes: '' }, owner, `${day}T12:00:00.000Z`);
 expense.expenses[0].attachments = [{ id: 'attachment', key: 'workspace/expense/expense-file/attachment', name: 'receipt.pdf', contentType: 'application/pdf', size: 4, status: 'uploaded' }];
 const backup = { format: 'stockwell-backup', version: 1, workspaceId: 'workspace', workspaceName: 'Shop', revision: 1, exportedAt: new Date().toISOString(), store: expense, audit: [], attachments: [{ key: 'workspace/expense/expense-file/attachment', size: 4, contentType: 'application/pdf', sha256: 'a'.repeat(64) }], checksum: '' };
 backup.checksum = await recovery.backupChecksum(backup);
 await recovery.validateRecoveryBackup(backup, 'workspace');
 const missing = { ...backup, attachments: [] }; missing.checksum = await recovery.backupChecksum(missing);
 await assert.rejects(recovery.validateRecoveryBackup(missing, 'workspace'), /do not match the uploaded attachments/);
 const wrong = { ...backup, attachments: [{ ...backup.attachments[0], size: 5 }] }; wrong.checksum = await recovery.backupChecksum(wrong);
 await assert.rejects(recovery.validateRecoveryBackup(wrong, 'workspace'), /do not match the uploaded attachments/);
});

test('purchase corrections and reversals keep the latest item cost consistent', () => {
 const base = fixture();
 const s = m.recordTrade(base, 'Purchase', bill({ contactId: 'supplier', head: 'Purchases', lines: [{ productId: 'p', qty: 2, price: 8, cost: 8 }] }));
 const corrected = o.correctTrade(s, 'Purchase', { ...s.purchases[0], lines: [{ productId: 'p', qty: 2, price: 9, cost: 9 }] }, 'Incorrect supplier rate', owner, yesterday);
 assert.equal(corrected.products[0].cost, 9); w.verifyChange(s, corrected, 'Purchases', context(owner));
 assert.equal(corrected.purchases[0].lines[0].locationId, 'main');
 assert.deepEqual(corrected.corrections.at(-1).after, corrected.purchases[0]);
 const legacyBill = { ...corrected.purchases[0], lines: [{ ...corrected.purchases[0].lines[0], locationId: undefined }] };
 const legacyStore = {
   ...corrected,
   purchases: [legacyBill],
   corrections: [{ ...corrected.corrections.at(-1), after: legacyBill }],
 };
 const synced = w.prepareSyncChange(s, { store: legacyStore, module: 'Purchases' }, context(owner)).store;
 assert.deepEqual(synced.purchases[0], corrected.purchases[0]);
 assert.deepEqual(synced.corrections.at(-1).after, synced.purchases[0]);
 const reversed = o.correctTrade(corrected, 'Purchase', { ...corrected.purchases[0], status: 'void' }, 'Cancelled purchase', owner, day, { disposition: 'incorrect' });
 assert.equal(reversed.products[0].cost, 5); w.verifyChange(corrected, reversed, 'Purchases', context(owner));
});
test('legacy cleared cheques preserve their original settlement when a later bounce is recorded', () => {
 const s = pendingCheque(); s.payments[0] = { ...s.payments[0], chequeStatus: 'cleared', date: yesterday };
 const bounced = o.changeCheque(s, 'cheque', 'bounced', day, '', 'Legacy cheque bounced', owner);
 assert.equal(r.createReportData(bounced, opts('Receivables report', yesterday)).rows.length, 0);
 assert.equal(r.createReportData(bounced, opts('Receivables report', day)).rows[0][9], 20);
 w.verifyChange(s, bounced, 'Payments', context(owner));
});
test('voucher reversals exactly reverse original entries, retain history, and reject duplicates', () => {
 let s = linked(fixture());
 s = a.saveAccount(s, { id: 'equity', name: 'Capital', code: '3000', parentId: '', type: 'Equity', nature: 'Credit', openingBalance: 0, openingDate: before, description: '' });
 const original = j.saveJournal(s, { id: 'journal', number: '', date: before, reference: '', notes: '', status: 'draft', createdAt: 1, lines: [{ id: 'debit', accountId: 'ledger', debit: 5, credit: 0, description: '' }, { id: 'credit', accountId: 'equity', debit: 0, credit: 5, description: '' }] }, true);
 const reversed = o.reverseVoucher(original, 'Journal', 'journal', yesterday, 'Wrong journal', owner);
 w.verifyChange(original, reversed, 'Accounts Heads', context(owner));
 assert.equal(j.journalAccountBalance(reversed, reversed.accounts.find(a => a.id === 'ledger')), 0);
 assert.equal(reversed.journals[0].status, 'posted'); assert.equal(reversed.journals[1].reversalOf, 'journal');
 assert.throws(() => o.reverseVoucher(reversed, 'Journal', 'journal', day, 'Again', owner), /reversed/);
 assert.throws(() => o.reverseVoucher(original, 'Journal', 'journal', yesterday, 'Wrong', clerk), /owner/);
});

test('unposting retains a reversal and a replacement draft without duplicate stock or cash', () => {
 const s = m.recordTrade(fixture(), 'Sale', bill({ paid: 20 }));
 const unposted = o.unpostTrade(s, 'Sale', s.invoices[0], 'Re-enter bill', owner, yesterday, { disposition: 'incorrect' });
 w.verifyChange(s, unposted, 'Billing', context(owner));
 assert.equal(unposted.invoices[0].status, 'void'); assert.equal(unposted.invoices[1].status, 'draft');
 assert.equal(unposted.invoices[1].replacementOf, 'bill');
 assert.equal(m.stock(unposted, 'p'), 20); assert.equal(o.cashStatement(unposted, '', day).closing, 0);
 const reposted = o.postTrade(unposted, 'Sale', unposted.invoices[1].id);
 w.verifyChange(unposted, reposted, 'Billing', context(owner));
 assert.equal(m.stock(reposted, 'p'), 18); assert.equal(o.cashStatement(reposted, '', day).closing, 0);
});

test('historical purchase lines below current minimums do not block inventory, expenses, or draft posting', () => {
 const legacy = m.recordTrade(fixture(), 'Purchase', bill({ id: 'legacy', contactId: 'supplier', head: 'Purchases' }));
 legacy.purchases[0].lines[0] = { ...legacy.purchases[0].lines[0], qty: 0.25, price: 0.5 };
 legacy.movements.at(-1).qty = 0.25;
 const inventory = m.saveProduct(legacy, { id: 'new', name: 'New cloth', sku: 'P2', barcode: '', category: 'General', cost: 5, price: 10, low: 0 });
 w.verifyChange(legacy, inventory, 'Inventory', context(owner));
 const ctx = context(owner);
 const expense = o.saveExpense(inventory, { id: 'expense', date: day, category: 'Transport', head: 'Expenses', amount: 50, method: 'Cash', notes: '' }, owner, ctx.occurredAt);
 w.verifyChange(inventory, expense, 'Expenses', ctx);
 const draft = m.recordTrade(expense, 'Purchase', bill({ contactId: 'supplier', head: 'Purchases', status: 'draft' }));
 const posted = o.postTrade(draft, 'Purchase', 'bill');
 w.verifyChange(draft, posted, 'Purchases', ctx);
 const tampered = { ...draft, purchases: draft.purchases.map(t => t.id === 'bill' ? { ...t, lines: t.lines.map(l => ({ ...l, qty: 0.25 })) } : t) };
 assert.throws(() => w.verifyChange(draft, tampered, 'Purchases', ctx), /Decimal-unit quantities|whole numbers/);
});

test('an existing purchase overpayment does not block posting another purchase', () => {
 const purchase = patch => bill({ contactId: 'supplier', head: 'Purchases', ...patch });
 const original = m.recordTrade(fixture(), 'Purchase', purchase({ id: 'legacy' }));
 original.purchases[0].paid = 30;
 const draft = m.recordTrade(original, 'Purchase', purchase({ id: 'draft', status: 'draft' }));
 const next = o.postTrade(draft, 'Purchase', 'draft');
 w.verifyChange(draft, next, 'Purchases', context(owner));
 assert.deepEqual(next.purchases[0], original.purchases[0]);
 const overpaid = { ...next, purchases: next.purchases.map(t => t.id === 'draft' ? { ...t, paid: 25 } : t) };
 assert.throws(() => w.verifyChange(draft, overpaid, 'Purchases', context(owner)), /PUR-00002: Paid amount .* exceeds the bill total/);
});

test('an unchanged legacy purchase overpayment does not block unrelated edits', () => {
 const original = m.recordTrade(fixture(), 'Purchase', bill({ id: 'legacy', contactId: 'supplier', head: 'Purchases' }));
 original.purchases[0].paid = 30;
 const expenseContext = context(owner);
 const expense = o.saveExpense(original, { id: 'expense', date: day, category: 'Transport', head: 'Expenses', amount: 5, method: 'Cash', notes: '' }, owner, expenseContext.occurredAt);
 assert.doesNotThrow(() => w.verifyChange(original, expense, 'Expenses', expenseContext));
 const unrelatedDraft = m.recordTrade(original, 'Purchase', bill({ id: 'draft', status: 'draft', contactId: 'supplier', head: 'Purchases' }));
 assert.doesNotThrow(() => w.verifyChange(original, unrelatedDraft, 'Purchases', context(owner)));
 const changedLegacy = { ...original, purchases: original.purchases.map(t => t.id === 'legacy' ? { ...t, paid: 31 } : t) };
 assert.throws(() => w.verifyChange(original, changedLegacy, 'Purchases', context(owner)), /Paid amount .* exceeds the bill total.*old saved bill.*reload the purchase/i);
});

test('owner can unpost another user’s historical purchase using corrected lines for the replacement', () => {
 const original = m.recordTrade(fixture(), 'Purchase', bill({ contactId: 'supplier', head: 'Purchases', createdBy: clerk.id, previousNumbers: ['OLD-PUR'] }));
 original.purchases[0].lines[0] = { ...original.purchases[0].lines[0], qty: 0.25 };
 original.movements.at(-1).qty = 0.25;
 const corrected = { ...original.purchases[0], lines: [{ productId: 'p', qty: 1, price: 10, cost: 10 }] };
 const next = o.unpostTrade(original, 'Purchase', corrected, 'Correct old quantity', owner, day);
 w.verifyChange(original, next, 'Purchases', context(owner));
 assert.equal(next.purchases[0].status, 'void');
 assert.equal(next.purchases[0].lines[0].qty, 0.25);
 assert.deepEqual(next.purchases[0].previousNumbers, ['OLD-PUR']);
 assert.equal(next.purchases[1].status, 'draft');
 assert.equal(next.purchases[1].createdBy, owner.id);
 assert.equal(next.purchases[1].replacementOf, original.purchases[0].id);
 assert.equal(next.purchases[1].lines[0].qty, 1);
 assert.equal(m.stock(next, 'p'), 20);
});

test('unposting an overpaid historical purchase creates a zero-paid replacement draft', () => {
 const original = m.recordTrade(fixture(), 'Purchase', bill({ contactId: 'supplier', head: 'Purchases' }));
 original.purchases[0].paid = 30;
 const replacement = { ...original.purchases[0], lines: [{ productId: 'p', qty: 2, price: 12, cost: 12 }] };
 const next = o.unpostTrade(original, 'Purchase', replacement, 'Correct purchase amount', owner, day, { disposition: 'incorrect' });
 w.verifyChange(original, next, 'Purchases', context(owner));
 assert.equal(next.purchases[0].status, 'void');
 assert.equal(next.purchases[0].paid, 30);
 assert.equal(next.purchases[1].status, 'draft');
 assert.equal(next.purchases[1].paid, 0);
});

test('new Excel backups contain a complete validated JSON recovery snapshot', async () => {
 const { createBackupWorkbook } = require(path.join(process.env.STOCKWELL_TEST_DIR, 'backup.js'));
 const store = posted(), now = new Date().toISOString();
 const backup = { format: 'stockwell-backup', version: 1, workspaceId: 'workspace', workspaceName: 'Shop', revision: 1, exportedAt: now, store, audit: [], checksum: '' };
 backup.checksum = await recovery.backupChecksum(backup);
 const cache = { workspace: { id: 'workspace', name: 'Shop', revision: 1, store, member: { ...owner, name: 'Owner', email: 'owner@example.test', modules: [] }, members: [], audit: [], image: '', emailConfigured: false }, queue: [], revision: 1, recovery: backup };
 const bytes = await createBackupWorkbook(cache);
 const parsed = await recovery.readRecoveryFile(new File([bytes], 'backup.xlsx'), 'workspace');
 assert.deepEqual(parsed, JSON.parse(JSON.stringify(backup)));
});

test('server rejects future expense dates even within allowed device-clock drift', () => {
 const base = fixture();
 const occurredAt = '2026-10-08T19:01:00Z', receivedAt = '2026-10-08T18:59:00Z';
 const next = { ...base, expenses: [{ id: 'future', date: '2026-10-09', category: 'General', head: 'Expenses', amount: 1, method: 'Cash', notes: '', createdAt: occurredAt }] };
 assert.throws(() => w.verifyChange(base, next, 'Expenses', { actor: clerk, occurredAt, receivedAt }), /Future expense/);
});
test('future bills may be planned as drafts but cannot affect stock before their date', () => {
 const base = fixture(), future = o.previousDate(day, -1);
 assert.throws(() => m.recordTrade(base, 'Sale', bill({ date: future })), /Future bills/);
 const draft = m.recordTrade(base, 'Sale', bill({ date: future, status: 'draft' }));
 assert.equal(m.stock(draft, 'p'), m.stock(base, 'p'));
 assert.throws(() => o.postTrade(draft, 'Sale', 'bill'), /Future bills/);
});

test('new sale costs come from the product at posting and forged line costs are rejected', () => {
 const base = fixture(), created = m.recordTrade(base, 'Sale', bill({ date: day, lines: [{ productId: 'p', qty: 2, price: 10, cost: 0 }] }));
 assert.equal(created.invoices[0].lines[0].cost, 5);
 const forged = structuredClone(created); forged.invoices[0].lines[0].cost = 0;
 assert.throws(() => w.verifyChange(base, forged, 'Billing', context(clerk)), /posting calculations/);
});
test('financial reports reconcile to the canonical ledger fixture', () => {
 const s = m.recordTrade(fixture(), 'Sale', bill({ paid: 20 }));
 const purchase = m.recordTrade(s, 'Purchase', bill({ id: 'purchase', number: '', contactId: 'supplier', head: 'Purchases', lines: [{ productId: 'p', qty: 2, price: 8, cost: 8 }], paid: 16 }));
 const expense = { id: 'expense', date: day, category: 'General', head: 'Expenses', amount: 3, method: 'Cash', notes: '' };
 const final = { ...purchase, expenses: [...purchase.expenses, expense] };
 const income = r.createReportData(final, opts('Profit & Loss Report')).rows;
 assert.deepEqual(income, [['Sales revenue', 20], ['Other income', 0], ['Cost of goods sold', 10], ['Operating expenses', 3], ['Other expenses', 0], ['Damaged stock', 0], ['Net income', 7]]);
 const cash = r.createReportData(final, opts('Cash-in-hand report', day, '')).rows;
 assert.equal(cash.find(row => row[0] === 'Receipts')[1], 20);
 assert.equal(cash.find(row => row[0] === 'Payments')[1], 19);
 const aging = r.createReportData(final, opts('Account aging report', day, day)).rows;
 assert.equal(aging.some(row => row[1] === 'Buyer'), false);
});

test('P&L stays separate from supplier settlements and investor withdrawals; fund movement reconciles each balance', () => {
 let s = linked(m.recordTrade(fixture(), 'Sale', bill({ date: day, paid: 20 })));
 s = m.recordTrade(s, 'Purchase', bill({ id: 'settled-purchase', date: day, number: '', contactId: 'supplier', head: 'Purchases', lines: [{ productId: 'p', qty: 2, price: 8, cost: 8 }], paid: 0 }));
 s = m.recordPayment(s, { id: 'supplier-settlement', date: day, kind: 'Supplier', contactId: 'supplier', tradeId: 'settled-purchase', amount: 8, method: 'HBL', head: 'Purchases', notes: '' });
 s = { ...s, expenses: [...s.expenses, { id: 'electricity', date: day, category: 'Utilities', head: 'Electricity', amount: 3, method: 'Cash', notes: '' }], partners: [{ id: 'drawing', date: day, partner: 'Investor A', kind: 'Withdrawal', amount: 2, method: 'Cash' }] };
 const pnl = r.createReportData(s, opts('Profit & Loss Report')).rows;
 assert.deepEqual(pnl, [['Sales revenue', 20], ['Other income', 0], ['Cost of goods sold', 10], ['Operating expenses', 3], ['Other expenses', 0], ['Damaged stock', 0], ['Net income', 7]]);
 const fund = r.createReportData(s, opts('Cash Flow / Fund Movement Report', day, day));
 assert.deepEqual(fund.columns, ['Movement', 'Cash in drawer', 'HBL (Bank)', 'Unassigned bank / wallet']);
 const row = label => fund.rows.find(entry => entry[0] === label);
 assert.deepEqual(row('Opening balances'), ['Opening balances', 0, 0, 0]);
 assert.deepEqual(row('Money received'), ['Money received', 20, 0, 0]);
 assert.deepEqual(row('Business expenses paid'), ['Business expenses paid', 3, 0, 0]);
 assert.deepEqual(row('Investor withdrawals'), ['Investor withdrawals', 2, 0, 0]);
 assert.deepEqual(row('Other payments and fund movements'), ['Other payments and fund movements', 0, 8, 0]);
 assert.deepEqual(row('Closing balances'), ['Closing balances', 15, -8, 0]);
});

test('P&L includes posted journal and bank voucher income and expenses exactly once', () => {
 let s = linked(fixture());
 const journal = { id: 'manual-expense', number: '', date: day, reference: '', notes: '', status: 'draft', createdAt: 1, lines: [
  { id: 'expense', accountId: 'legacy:Expenses', debit: 4, credit: 0, description: 'Financing charge' },
  { id: 'cash', accountId: 'legacy:Cash', debit: 0, credit: 4, description: 'Financing charge' },
 ] };
 s = j.saveJournal(s, journal, true);
 const income = { id: 'other-income', number: '', date: day, kind: 'Receipt', accountId: 'hbl', toAccountId: '', counterAccountId: 'legacy:Other income', amount: 12, reference: '', notes: '', status: 'draft', createdAt: 2 };
 s = b.saveBankVoucher(s, income, true);
 const expense = { ...income, id: 'bank-expense', kind: 'Payment', counterAccountId: 'legacy:Other expenses', amount: 3 };
 s = b.saveBankVoucher(s, expense, true);
 const p = m.profit(s, day, day);
 assert.equal(p.otherIncome, 12);
 assert.equal(p.otherExpenses, 7);
 assert.equal(p.net, 5);
 const pnl = r.createReportData(s, opts('Profit & Loss Report', day, day)).rows;
 assert.equal(pnl.find(row => row[0] === 'Other income')[1], 12);
 assert.equal(pnl.find(row => row[0] === 'Other expenses')[1], 7);
 assert.equal(pnl.at(-1)[1], 5);
});

test('fractional stock corrections preserve decimal increments and duplicate lines do not oversell', () => {
 const base = m.saveProduct(fixture(), { id: 'p-yard', name: 'Yard Cloth', sku: 'PY1', barcode: '', category: 'General', unit: 'yard', cost: 5, price: 10, low: 0 }, 20);
 const fractional = m.recordTrade(base, 'Sale', bill({ lines: [{ productId: 'p-yard', unit: 'yard', qty: 1.05, price: 10, cost: 5 }] }));
 assert.equal(m.stock(fractional, 'p-yard'), 18.95);
 const corrected = o.correctTrade(fractional, 'Sale', { ...fractional.invoices[0], lines: [{ productId: 'p-yard', unit: 'yard', qty: 1.15, price: 10, cost: 5 }] }, 'Small quantity adjustment', owner, yesterday);
 assert.equal(m.stock(corrected, 'p-yard'), 18.85);
 w.verifyChange(fractional, corrected, 'Billing', context(owner));
 const small = { ...base, movements: [{ id: 'small-stock', productId: 'p-yard', qty: 0.3, date: before, type: 'Opening stock', reference: 'PY1', reason: 'Opening' }] };
 assert.throws(() => m.recordTrade(small, 'Sale', bill({ lines: [{ productId: 'p-yard', unit: 'yard', qty: 0.25, price: 10, cost: 5 }, { productId: 'p-yard', unit: 'yard', qty: 0.25, price: 10, cost: 5 }] })), /Insufficient stock/);
});
test('drafts cannot be issued as invoice PDFs', () => {
 const pdf = require(path.join(process.env.STOCKWELL_TEST_DIR, 'invoice-pdf.js'));
 const draft = m.recordTrade(fixture(), 'Sale', bill({ status: 'draft' }));
 assert.throws(() => pdf.createInvoicePdf(draft, draft.invoices[0], 'A4'), /Post the bill/);
});


test('800 cash sale can close with 750 or 850 without inventing an expense or profit', () => {
 const s = m.recordTrade(fixture(), 'Sale', bill({ date: day, paid: 800, lines: [{ productId: 'p', qty: 2, price: 400, cost: 5 }] }));
 for (const counted of [750, 850]) {
  const explanation = `Unexplained cash ${counted < 800 ? 'shortage' : 'overage'}; pending investigation.`;
  const closed = o.closeDay(s, day, counted, explanation, owner);
  w.verifyChange(s, closed, 'Closing', context(owner));
  assert.equal(closed.dailyCloses[0].expected, 800);
  assert.equal(closed.dailyCloses[0].variance, counted - 800);
  assert.equal(closed.dailyCloses[0].explanation, explanation);
  assert.deepEqual(m.profit(closed), m.profit(s));
  assert.deepEqual(closed.expenses, s.expenses);
  assert.equal(o.cashStatement(closed, '', day).closing, 800);
 }
});

test('supplier rename preserves the historical recipient of a forwarded cheque', () => {
 const s = pendingCheque();
 s.crossCheques = [{ id: 'forwarded', sourcePaymentId: 'cheque', date: before, customerId: 'customer', destinationKind: 'Supplier', destinationId: 'supplier', destinationName: 'Supplier', amount: 20, status: 'pending', notes: '' }];
 const renamed = m.saveContact(s, 'Supplier', { ...s.suppliers[0], name: 'Renamed Supplier' });
 w.verifyChange(s, renamed, 'Suppliers', context(owner));
 assert.equal(renamed.crossCheques[0].destinationName, 'Supplier');
});

test('later returns restore full available credit after an account receipt was applied', () => {
 for (const supplier of [false, true]) {
  const kind = supplier ? 'Supplier' : 'Customer', contactId = supplier ? 'supplier' : 'customer';
  const head = supplier ? 'Supplier payments' : 'Customer payments';
  let s = m.recordTrade(fixture(), supplier ? 'Purchase' : 'Sale', bill({ contactId, head: supplier ? 'Purchases' : 'Sales', lines: [{ productId: 'p', qty: 12, price: 200, cost: 5 }], paid: 2100 }));
  s = m.recordPayment(s, { id: 'account-receipt', date: day, kind, contactId, tradeId: '', accountLevel: true, amount: 100, method: 'Cash', head, notes: 'Account receipt' });
  s = m.recordPayment(s, { id: 'apply-receipt', date: day, kind, contactId, tradeId: '', creditApplication: true, creditSources: [{ accountPaymentId: 'account-receipt', amount: 100 }], allocations: [{ tradeId: 'bill', amount: 100 }], amount: 100, method: 'Credit adjustment', head, notes: '' });
  s = m.recordPayment(s, { id: 'final-receipt', date: day, kind, contactId, tradeId: '', allocations: [{ tradeId: 'bill', amount: 200 }], amount: 200, method: 'Cash', head, notes: '' });
  assert.equal(m.contactBalance(s, kind, contactId), 0);
  assert.equal(m.availableContactCredit(s, kind, contactId), 0);
  s = m.recordReturn(s, { id: 'later-return', date: day, kind: supplier ? 'Purchase return' : 'Sales return', tradeId: 'bill', productId: 'p', qty: 6, amount: 1200, cost: 5, reason: 'Return after full settlement' });
  assert.equal(m.contactBalance(s, kind, contactId), -1200);
  assert.equal(m.availableContactCredit(s, kind, contactId), 1200);
  s = m.recordTrade(s, supplier ? 'Purchase' : 'Sale', bill({ id: 'next-bill', contactId, head: supplier ? 'Purchases' : 'Sales', lines: [{ productId: 'p', qty: 6, price: 200, cost: 5 }] }));
  s = m.recordPayment(s, { id: 'reuse-return-credit', date: day, kind, contactId, tradeId: '', creditApplication: true, creditSources: [{ tradeId: 'bill', amount: 1200 }], allocations: [{ tradeId: 'next-bill', amount: 1200 }], amount: 1200, method: 'Credit adjustment', head, notes: '' });
  assert.equal(m.contactBalance(s, kind, contactId), 0);
  assert.equal(m.availableContactCredit(s, kind, contactId), 0);
 }
});

test('credit stays consistent through repeated returns, partial reuse and refund cheque lifecycle', () => {
 for (const supplier of [false, true]) {
  const kind = supplier ? 'Supplier' : 'Customer', contactId = supplier ? 'supplier' : 'customer';
  const tradeKind = supplier ? 'Purchase' : 'Sale', head = supplier ? 'Supplier payments' : 'Customer payments';
  const tradeHead = supplier ? 'Purchases' : 'Sales';
  let s = m.recordTrade(fixture(), tradeKind, bill({ contactId, head: tradeHead, paid: 20 }));
  const check = (net, available, reserved = 0) => {
   const credit = m.contactCreditBreakdown(s, kind, contactId);
   assert.equal(m.contactBalance(s, kind, contactId), net);
   assert.equal(credit.availableAmount, available);
   assert.equal(credit.reservedAmount, reserved);
   assert.equal(m.availableContactCredit(s, kind, contactId), available);
   assert.ok(credit.sources.every(source => source.amount > 0));
  };
  for (let i = 0; i < 2; i++) {
   s = m.recordReturn(s, { id: `return-${i}`, date: day, kind: supplier ? 'Purchase return' : 'Sales return', tradeId: 'bill', productId: 'p', qty: 1, amount: 10, cost: 5, reason: 'Partial return' });
   check(-10 * (i + 1), 10 * (i + 1));
  }
  s = m.recordTrade(s, tradeKind, bill({ id: 'target', contactId, head: tradeHead, lines: [{ productId: 'p', qty: 1, price: 10, cost: 5 }] }));
  check(-10, 10);
  s = m.applyHeldCreditToTrade(s, kind, (supplier ? s.purchases : s.invoices).find(t => t.id === 'target'), 10);
  check(-10, 10);
  s = m.refundContactCredit(s, kind, contactId, 5, 'Cash', head, day, 'Partial refund', 'multiple');
  check(-5, 5);
  s = m.refundContactCredit(s, kind, contactId, 5, 'Cheque', head, day, 'Reserve remaining credit', 'multiple', { chequeNumber: 'CREDIT-5', chequeBank: 'HBL', chequeDate: day });
  const pending = s, paymentId = s.payments.at(-1).id;
  check(-5, 0, 5);
  assert.throws(() => m.refundContactCredit(s, kind, contactId, 1, 'Cash', head, day, 'Cannot reuse reserved credit', 'multiple'));
  s = o.changeCheque(pending, paymentId, 'cancelled', day, '', 'Release reservation', owner);
  check(-5, 5);
  s = o.changeCheque(pending, paymentId, 'cleared', day, o.cashChequeSettlement, 'Refund cleared', owner);
  check(0, 0);
  assert.throws(() => m.refundContactCredit(s, kind, contactId, 1, 'Cash', head, day, 'Cannot refund spent credit', 'multiple'));
  s = o.changeCheque(s, paymentId, 'bounced', day, '', 'Refund bounced', owner);
  check(-5, 5);
 }
});

test('MM3 / INV-00039 reconciliation keeps paid amount, Rs 295.02 customer credit, and same-timestamp ledger order accurate', () => {
 let s = m.emptyStore();
 s.customers.push({ id: 'mm3', name: 'mm3', phone: '', email: '', address: '' });
 s = m.saveProduct(s, { id: 'p1', name: 'mm3', sku: '33', barcode: '', category: 'Fabric', unit: 'yard', cost: 30, price: 40, low: 0 }, 60);
 s = m.recordTrade(s, 'Sale', {
  id: 'inv-39', number: 'INV-00039', date: before, contactId: 'mm3',
  lines: [{ productId: 'p1', unit: 'yard', qty: 60, price: 40, cost: 30 }],
  discount: 0, tax: 0, paid: 2100, method: 'Cash', head: 'Sales', createdAt: 1796131964296,
 });
 s = {
  ...s,
  returns: [
   { id: 'r48', number: 'RTN-00048', date: before, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 20, amount: 800, cost: 30, reason: 'Demo', createdAt: 1796132690781 },
   { id: 'r49', number: 'RTN-00049', date: before, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 5, amount: 200, cost: 30, reason: 'Demo', createdAt: 1796132690781 },
   { id: 'r50', number: 'RTN-00050', date: before, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 5, amount: 200, cost: 30, reason: 'Demo', createdAt: 1796132690781 },
   { id: 'r51', number: 'RTN-00051', date: before, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 1, amount: 40, cost: 30, reason: 'Excess', createdAt: 1796143166502 },
   { id: 'r52', number: 'RTN-00052', date: before, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 1, amount: 40, cost: 30, reason: 'Excess', createdAt: 1796143166502 },
   { id: 'r53', number: 'RTN-00053', date: before, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 1, amount: 40, cost: 30, reason: 'Excess', createdAt: 1796143166502 },
   { id: 'r54', number: 'RTN-00054', date: before, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 4, amount: 160, cost: 30, reason: 'Demo', createdAt: 1796143407337 },
   { id: 'r55', number: 'RTN-00055', date: before, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 1, amount: 40, cost: 30, reason: 'Demo', createdAt: 1796143407337 },
   { id: 'r56', number: 'RTN-00056', date: before, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 1, amount: 40, cost: 30, reason: 'Demo', createdAt: 1796143407337 },
   { id: 'r61', number: 'RTN-00061', date: day, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 5, amount: 200, cost: 30, reason: 'Demo', createdAt: 1796200434252 },
   { id: 'r62', number: 'RTN-00062', date: day, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 1, amount: 40, cost: 30, reason: 'Demo', createdAt: 1796200434252 },
   { id: 'r63', number: 'RTN-00063', date: day, kind: 'Sales return', tradeId: 'inv-39', productId: 'p1', qty: 1, amount: 40, cost: 30, reason: 'Demo', createdAt: 1796200434253 },
  ],
  payments: [
   { id: 'crv-28', date: before, kind: 'Customer', contactId: 'mm3', tradeId: '', accountLevel: true, amount: 100, method: 'Cash', head: 'Customer payments', voucherNumber: 'CRV-0028', notes: 'check', createdAt: 1796132126378 },
   { id: 'alloc-28', date: before, kind: 'Customer', contactId: 'mm3', tradeId: '', allocations: [{ tradeId: 'inv-39', amount: 100 }], creditApplication: true, creditSources: [{ accountPaymentId: 'crv-28', amount: 100 }], amount: 100, method: 'Credit adjustment', head: 'Customer payments', notes: 'Credit from account payment applied across 1 invoice', createdAt: 1796132154211 },
   { id: 'crv-29', date: before, kind: 'Customer', contactId: 'mm3', tradeId: '', allocations: [{ tradeId: 'inv-39', amount: 200 }], amount: 200, method: 'Cash', head: 'Customer payments', voucherNumber: 'CRV-0029', notes: '', createdAt: 1796132321868 },
   { id: 'cpv-42', date: before, kind: 'Customer', contactId: 'mm3', tradeId: '', accountLevel: true, amount: -1200, method: 'Cash', head: 'Customer payments', voucherNumber: 'CPV-0042', refundSources: [{ tradeId: 'inv-39', amount: 1200 }], notes: '', createdAt: 1796143003464 },
   { id: 'cpv-43', date: before, kind: 'Customer', contactId: 'mm3', tradeId: '', accountLevel: true, amount: -115, method: 'Cash', head: 'Customer payments', voucherNumber: 'CPV-0043', refundSources: [{ tradeId: 'inv-39', amount: 115 }], notes: 'Automatic refund for return RTN-00051, RTN-00052, RTN-00053', createdAt: 1796143166504 },
   { id: 'restore-5-out', date: before, kind: 'Customer', contactId: 'mm3', tradeId: 'inv-39', amount: -5, method: 'Credit adjustment', head: 'Customer payments', notes: 'Return credit restored from INV-00039', createdAt: 1796143166512 },
   { id: 'restore-5-in', date: before, kind: 'Customer', contactId: 'mm3', tradeId: '', advance: true, amount: 5, method: 'Credit adjustment', head: 'Customer payments', notes: 'Return credit restored as advance from INV-00039', createdAt: 1796143166512 },
   { id: 'cpv-44', date: before, kind: 'Customer', contactId: 'mm3', tradeId: '', accountLevel: true, amount: -229.98, method: 'Cash', head: 'Customer payments', voucherNumber: 'CPV-0044', refundSources: [{ tradeId: 'inv-39', amount: 229.98 }], notes: 'Automatic refund for return RTN-00054, RTN-00055, RTN-00056', createdAt: 1796143407340 },
   { id: 'restore-10-out', date: before, kind: 'Customer', contactId: 'mm3', tradeId: 'inv-39', amount: -10.02, method: 'Credit adjustment', head: 'Customer payments', notes: 'Return credit restored from INV-00039', createdAt: 1796143407348 },
   { id: 'restore-10-in', date: before, kind: 'Customer', contactId: 'mm3', tradeId: '', advance: true, amount: 10.02, method: 'Credit adjustment', head: 'Customer payments', notes: 'Return credit restored as advance from INV-00039', createdAt: 1796143407348 },
  ],
 };
 const invoice = s.invoices[0];
 assert.equal(m.paid(s, invoice), 2400);
 assert.equal(m.balance(s, invoice), -280);
 assert.equal(m.unappliedAdvanceBalance(s, 'Customer', 'mm3'), 15.02);
 assert.equal(m.contactBalance(s, 'Customer', 'mm3'), -295.02);
 assert.equal(m.availableContactCredit(s, 'Customer', 'mm3'), 295.02);
 assert.equal(m.returnCreditFunding(s, 'Customer', invoice), 0);
 assert.deepEqual(m.returnCreditSplit(s, 'Customer', invoice, 280), { total: 280, cash: 280, credit: 0 });

 const ledger = r.createReportData(s, { ...opts('Customer ledger'), reportContact: 'mm3' });
 assert.deepEqual(ledger.contactSummary, { business: 560, payments: 855.02, outstanding: -295.02 });
 const detailRows = ledger.rows.filter(row => row[2] !== 'Totals');
 // Verify every adjacent row reconciles in chronological double-entry order.
 let running = 0;
 for (const row of detailRows) {
  const debit = Number(row[3] || 0);
  const credit = Number(row[4] || 0);
  assert.ok(debit >= 0 && credit >= 0, 'Debits and credits must be non-negative');
  assert.ok(!(debit > 0 && credit > 0), 'A single ledger entry must not post both debit and credit');
  running = m.round(running + debit - credit);
  assert.equal(Number(row[5]), Math.abs(running), `Running balance mismatch at ${row[1]} (${row[2]})`);
  assert.equal(row[6], running > 0 ? 'Dr' : running < 0 ? 'Cr' : '');
 }
 assert.equal(running, -295.02);
 assert.equal(r.createReportData(s, opts('Account aging report')).rows.find(row => row[1] === 'mm3')[7], -295.02);
 const receivables = r.createReportData(s, opts('Receivables report'));
 assert.equal(receivables.rows.find(row => row[0] === 'INV-00039')[8], 2400);
 assert.equal(m.round(receivables.rows.reduce((sum, row) => sum + Number(row[9]), 0)), -295.02);
});
