const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { backupDue, BACKUP_WEEK, createBackupWorkbook, createCompleteBackupArchive, readCompleteBackupArchive } = require(path.join(process.env.STOCKWELL_TEST_DIR, 'backup.js'));
const archive = require(path.join(process.env.STOCKWELL_TEST_DIR, 'backup-archive.js'));
const { emptyStore } = require(process.env.STOCKWELL_MODEL);
const recovery = require(path.join(process.env.STOCKWELL_TEST_DIR, 'recovery.js'));
const { Workbook } = require('exceljs');

test('weekly backup stays due after snooze expires and resets after download', () => {
  const now = BACKUP_WEEK * 3;
  assert.equal(backupDue(null, null, now), true);
  assert.equal(backupDue(String(now - BACKUP_WEEK + 1), null, now), false);
  assert.equal(backupDue(String(now - BACKUP_WEEK), null, now), true);
  assert.equal(backupDue(null, String(now + 1000), now), false);
  assert.equal(backupDue(null, String(now), now), true);
  assert.equal(backupDue('invalid', null, now), true);
});

test('Excel preserves collections, literal strings and a lossless large snapshot', async () => {
  const store = emptyStore();
  store.categories = ['=1+1', 'اردو', 'x'.repeat(40000)];
  store.bankVouchers = [{ id: 'bank-voucher', number: 'BV-00001', date: '2026-10-09', kind: 'Receipt', accountId: 'jazzcash', toAccountId: '', counterAccountId: 'account', amount: 10, reference: 'Preserve voucher', notes: '', status: 'draft', createdAt: 1 }];
  store.accounts = [{ id: 'account', code: '1000', name: 'Cash', parentId: '', type: 'Asset', nature: 'Debit', openingBalance: 25, openingDate: '2026-10-01', description: '' }];
  store.journals = [{ id: 'journal', number: 'JV-00001', date: '2026-10-09', status: 'draft', reference: '=literal reference', notes: 'Backup journal', createdAt: 1, lines: [{ id: 'line', accountId: 'account', debit: 10, credit: 0, description: 'Preserve line' }] }];
  const member = { id: 'owner', name: 'Owner', email: 'owner@example.test', role: 'owner', modules: [] };
  const audit = Array.from({ length: 340 }, (_, index) => ({ id: `event-${index}`, actor: 'Owner', module: 'Inventory', action: 'Adjustment', records: `record-${index}`, occurredAt: '2026-10-10T12:00:00Z', receivedAt: '2026-10-10T12:00:01Z' }));
  const cache = { workspace: { id: 'test', name: 'Store', revision: 1, store, member, members: [member], audit, image: '', emailConfigured: false }, queue: [{ id: 'pending', store }], revision: 1 };
  const data = await createBackupWorkbook(cache);
  const book = new Workbook();
  await book.xlsx.load(data);
  for (const key of Object.keys(store)) if (Array.isArray(store[key])) assert.ok(book.getWorksheet(key));
  assert.equal(book.getWorksheet('categories').getCell('A2').value, '=1+1');
  assert.equal(book.getWorksheet('categories').getCell('A3').value, 'اردو');
  const snapshot = book.getWorksheet('Backup snapshot');
  let raw = '';
  snapshot.eachRow((row, number) => { if (number > 1) raw += row.getCell(2).value; });
  assert.deepEqual(JSON.parse(raw), cache);
  assert.equal(book.getWorksheet('Pending changes').rowCount, 2);
  assert.equal(book.getWorksheet('Audit').rowCount, audit.length + 1);
  assert.equal(book.getWorksheet('Audit').getCell(audit.length + 1, 1).value, `event-${audit.length - 1}`);
});

test("backup settings show a downloadable development cleanup recovery point", () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const ts = require("typescript");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { createElement } = require("react");
  const source = ts.transpileModule(fs.readFileSync("components/stockwell/workspace-backup.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports,
    require(name) {
      if (name.endsWith("/backup")) return { backupKey: () => "backup" };
      if (name === "./ui" || name.endsWith("/recovery")) return {};
      return require(name);
    },
  });
  const cache = { queue: [], workspace: { id: "workspace", member: { id: "owner" },
    audit: [{ id: "cleanup", action: "Development cleanup pre-reset snapshot", receivedAt: "2026-10-10T12:00:00Z" }] } };
  const html = renderToStaticMarkup(createElement(exports.WorkspaceBackup, { cache, settings: true }));
  assert.match(html, /2026-10-10T12:00:00Z.*Download recovery point/);
});

test('full backup ZIP preserves records and binary attachments byte-for-byte', () => {
  const original = { 'stockhale-backup.json': new TextEncoder().encode('{"revision":7}'), 'attachments/workspace/expense/record/00000000-0000-0000-0000-000000000001.pdf': new Uint8Array([0, 1, 2, 255, 8, 13]) };
  const zipped = archive.createBackupArchive(original), restored = archive.readBackupArchive(zipped);
  assert.deepEqual(Object.keys(restored).sort(), Object.keys(original).sort());
  assert.deepEqual(restored['stockhale-backup.json'], original['stockhale-backup.json']);
  assert.deepEqual(restored['attachments/workspace/expense/record/00000000-0000-0000-0000-000000000001.pdf'], original['attachments/workspace/expense/record/00000000-0000-0000-0000-000000000001.pdf']);
});

test('full backup ZIP rejects traversal and detects corruption or invalid archives', () => {
  assert.throws(() => archive.createBackupArchive({ '../escape': new Uint8Array([1]) }), /invalid or oversized/);
  const valid = archive.createBackupArchive({ 'stockhale-backup.json': new Uint8Array([1, 2, 3]) });
  const damaged = valid.slice(), nameLength = new DataView(damaged.buffer).getUint16(26, true); damaged[30 + nameLength] ^= 0xff;
  assert.throws(() => archive.readBackupArchive(damaged), /incomplete or corrupted/);
  assert.throws(() => archive.readBackupArchive(new Uint8Array([1, 2, 3])), /supported Stockwell backup directory/);
});

test('complete backup export fetches only referenced uploaded objects and hashes the archive entries', async () => {
  const previousFetch = global.fetch;
  const store = emptyStore(), bytes = new Uint8Array([37, 80, 68, 70, 45, 0, 255]);
  const key = 'workspace/expense/expense-1/00000000-0000-0000-0000-000000000001';
  store.expenses.push({ id: 'expense-1', date: '2026-10-09', category: store.expenseCategories[0], head: store.heads[0], amount: 1, method: 'Cash', notes: '', attachments: [{ id: '00000000-0000-0000-0000-000000000001', key, name: 'receipt.pdf', contentType: 'application/pdf', size: bytes.length, status: 'uploaded' }] });
  const backup = { format: 'stockwell-backup', version: 1, workspaceId: 'workspace', workspaceName: 'Store', revision: 4, exportedAt: new Date().toISOString(), store, audit: [], checksum: '' };
  backup.checksum = await recovery.backupChecksum(backup);
  global.fetch = async (url) => String(url).includes('/api/workspace') ? Response.json({ backup }) : new Response(bytes);
  try {
    const zip = await createCompleteBackupArchive({ workspace: { id: 'workspace', member: { role: 'owner' } }, revision: 4, queue: [] });
    const entries = archive.readBackupArchive(zip), snapshot = JSON.parse(new TextDecoder().decode(entries['stockhale-backup.json']));
    assert.deepEqual(entries[`attachments/${key}`], bytes);
    assert.equal(snapshot.attachments.length, 1);
    assert.equal(snapshot.attachments[0].size, bytes.length);
    assert.equal(snapshot.attachments[0].sha256, require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
    await recovery.validateRecoveryBackup(snapshot, 'workspace');
  } finally { global.fetch = previousFetch; }
});

test('full backup restore reader validates the snapshot and rejects unlisted archive files', async () => {
  const backup = { format: 'stockwell-backup', version: 1, workspaceId: 'workspace', workspaceName: 'Store', revision: 0, exportedAt: new Date().toISOString(), store: emptyStore(), audit: [], attachments: [], checksum: '' };
  backup.checksum = await recovery.backupChecksum(backup);
  const good = new File([archive.createBackupArchive({ 'stockhale-backup.json': new TextEncoder().encode(JSON.stringify(backup)) })], 'backup.zip');
  const parsed = await readCompleteBackupArchive(good, 'workspace');
  assert.equal(parsed.backup.workspaceName, 'Store');
  assert.equal(parsed.files.size, 0);
  const extra = new File([archive.createBackupArchive({ 'stockhale-backup.json': new TextEncoder().encode(JSON.stringify(backup)), 'attachments/workspace/extra': new Uint8Array([1]) })], 'backup.zip');
  await assert.rejects(readCompleteBackupArchive(extra, 'workspace'), /do not match the recovery snapshot/);
});

test('full ZIP restore returns the migrated legacy purchase draft reference', async () => {
  const model = require(process.env.STOCKWELL_MODEL);
  let store = model.saveProduct(emptyStore(), { id: 'p', name: 'Cloth', sku: 'C1', barcode: '', category: 'General', cost: 1, price: 2, low: 0 }, 5);
  store.suppliers.push({ id: 'supplier', name: 'Supplier', phone: '', email: '', address: '' });
  store.purchases.push({ id: 'legacy-draft', number: 'PUR-00003', status: 'draft', date: '2026-10-01', contactId: 'supplier', lines: [{ productId: 'p', qty: 1, price: 2, cost: 1 }], discount: 0, tax: 0, paid: 0, method: 'Cash', head: 'Purchases' });
  const backup = { format: 'stockwell-backup', version: 1, workspaceId: 'workspace', workspaceName: 'Store', revision: 0, exportedAt: new Date().toISOString(), store, audit: [], attachments: [], checksum: '' };
  backup.checksum = await recovery.backupChecksum(backup);
  const file = new File([archive.createBackupArchive({ 'stockhale-backup.json': new TextEncoder().encode(JSON.stringify(backup)) })], 'legacy.zip');
  const parsed = await readCompleteBackupArchive(file, 'workspace');
  assert.equal(parsed.backup.store.purchases[0].number, 'PRO-00003');
});

test('full backup restore preserves validated location transfers and paired movements', async () => {
  const model = require(process.env.STOCKWELL_MODEL);
  let store = model.saveProduct(emptyStore(), { id: 'p', name: 'Cloth', sku: 'C1', barcode: '', category: 'General', cost: 4, price: 8, low: 0 }, 5);
  store = model.saveInventoryLocation(store, { id: 'west', name: 'West Store', active: true });
  store = model.recordStockTransfer(store, { id: 'backup-transfer', date: model.today(), productId: 'p', fromLocationId: 'main', toLocationId: 'west', qty: 2, reason: 'Backup round trip' });
  const backup = { format: 'stockwell-backup', version: 1, workspaceId: 'workspace', workspaceName: 'Store', revision: 1, exportedAt: new Date().toISOString(), store, audit: [], attachments: [], checksum: '' };
  backup.checksum = await recovery.backupChecksum(backup);
  const file = new File([archive.createBackupArchive({ 'stockhale-backup.json': new TextEncoder().encode(JSON.stringify(backup)) })], 'backup.zip');
  const parsed = await readCompleteBackupArchive(file, 'workspace');
  assert.deepEqual(parsed.backup.store.stockTransfers, store.stockTransfers);
  assert.equal(parsed.backup.store.movements.length, 3);
  assert.equal(model.stock(parsed.backup.store, 'p'), 5);
});
