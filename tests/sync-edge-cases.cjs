const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");
const m = require(process.env.STOCKWELL_MODEL);
const w = require(path.join(process.env.STOCKWELL_TEST_DIR, "workspace.js"));
const actor = { id: "owner", name: "Owner", role: "owner", email: "owner@example.test", modules: [] };
const at = "2026-10-22T08:00:00.000Z";
const empty = () => m.normalizeStore(m.emptyStore());
const contact = (s, id, fields = {}) => m.saveContact(s, "Customer", { id, name: id, phone: "", email: "", address: "", ntn: "", ...fields });
const change = (store, id, module = "Customers", actorId = actor.id) => ({ id, store, module, actorId, action: id, occurredAt: at });
const ws = (store = empty(), revision = 0, member = actor) => ({ id: "w", name: "W", image: "", revision, store, member, members: [], audit: [], emailConfigured: false });
const response = (value, status = 200) => ({ ok: status === 200, status, json: async () => value });
const rebase = (base, changes, remote = base, revision = 1, member = actor) => w.recoverIndependentPendingQueue({ workspace: { ...ws(base), store: changes.at(-1).store }, revision: 0, baseStore: base, queue: changes }, ws(remote, revision, member));

test("concurrent return-number assignments recover with unique numbers", () => {
  const base = m.saveProduct(empty(), { id: "return-product", name: "Return product", sku: "RET-1", barcode: "", category: "General", cost: 1, price: 2, low: 0 }, 10);
  const input = { id: "return", date: "2026-10-22", kind: "Damaged stock", tradeId: "", productId: "return-product", qty: 1, amount: 0, cost: 0, reason: "damage" };
  const remote = m.recordReturn(base, { ...input, id: "remote-return" });
  const local = m.recordReturn(base, { ...input, id: "local-return" });
  const cache = { workspace: { ...ws(base), store: local }, baseStore: base, revision: 0, queue: [change(local, "local-return", "Returns & Damage")] };
  const result = w.recoverPendingQueue(cache, ws(remote, 1));
  assert.deepEqual(result.workspace.store.returns.map(entry => entry.number).sort(), ["RTN-00001", "RTN-00002"]);
  assert.equal(result.queue[0].store.returns.find(entry => entry.id === "local-return").number, "RTN-00002");
});

test("owner backfill rebases when a new return claims the same number", () => {
  const stocked = m.saveProduct(empty(), { id: "p", name: "Fabric", sku: "P", barcode: "", category: "Fabric", cost: 1, price: 2, low: 0 }, 10);
  const input = { date: m.today(), kind: "Damaged stock", tradeId: "", productId: "p", qty: 1, amount: 0, cost: 0, reason: "damage" };
  const initial = m.recordReturn(stocked, { ...input, id: "legacy" });
  const base = { ...initial, returns: initial.returns.map(entry => ({ ...entry, number: undefined })) };
  const local = { ...base, returns: m.assignReturnNumbers(base.returns) };
  const remote = m.recordReturn(base, { ...input, id: "new" });
  const result = rebase(base, [change(local, "backfill", "Returns & Damage")], remote);
  assert.deepEqual(result.blockedChangeIds, []);
  assert.equal(result.queue[0].store.returns.find(entry => entry.id === "legacy").number, "RTN-00002");
  assert.equal(result.queue[0].store.returns.find(entry => entry.id === "new").number, "RTN-00001");
});

function makeDevice(cache, fetcher, { failCacheWrite = false, online = true, onStorageRead } = {}) {
  const slots = [], effects = [], requests = [], timers = [], storage = new Map([["stockwell.active", cache.workspace.id], [w.cacheKey(cache.workspace.id), JSON.stringify(cache)]]), clicks = [];
  let cursor = 0;
  const react = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = value; }]; },
    useRef(initial) { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
    useEffect(effect) { const i = cursor++; if (!(i in slots)) { slots[i] = true; effects.push(effect); } },
  };
  const exported = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(process.env.STOCKWELL_TEST_DIR, "use-workspace.js"), "utf8"), {
    exports: exported.exports, process: { env: process.env }, Error, AbortSignal, Blob,
    require(name) { if (name === "react") return react; if (name === "./service-worker-client") return { configureServiceWorker: async () => {} }; return require(path.join(process.env.STOCKWELL_TEST_DIR, name)); },
    fetch: async (_, options) => { const body = options.body ? JSON.parse(options.body) : undefined; requests.push(body); return fetcher(body); },
    localStorage: { getItem: key => { const value = storage.get(key) ?? null; return onStorageRead ? onStorageRead(key, value, storage) : value; }, setItem: (key, value) => { if (failCacheWrite && key === w.cacheKey(cache.workspace.id)) throw new Error("QuotaExceededError"); storage.set(key, value); }, removeItem: key => storage.delete(key) },
    navigator: { onLine: online }, document: { hidden: false, addEventListener() {}, removeEventListener() {}, createElement: () => ({ click() { clicks.push(this); } }) },
    window: { addEventListener() {}, removeEventListener() {}, location: { replace() {}, assign() {} } },
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    crypto: { randomUUID: () => `generated-${requests.length}` },
    setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {}, setInterval() {}, clearInterval() {}, queueMicrotask,
  });
  const render = () => { cursor = 0; return exported.exports.useWorkspace(); };
  render(); effects.forEach(effect => effect());
  return { render, requests, timers, storage, clicks };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test("01 Revision race, no data overlap", () => {
  const base = empty(), local = contact(base, "local"), remote = contact(base, "remote");
  const result = rebase(base, [change(local, "local")], remote, 2);
  assert.equal(result.queue.length, 1); assert.ok(result.queue[0].store.customers.some(c => c.id === "remote"));
});
test("02 Same record changed on both devices", () => {
  const base = contact(empty(), "c"), local = { ...base, customers: base.customers.map(c => ({ ...c, name: "local" })) }, remote = { ...base, customers: base.customers.map(c => ({ ...c, name: "remote" })) };
  assert.deepEqual(rebase(base, [change(local, "c")], remote).blockedChangeIds, ["c"]);
});
test("03 Same record already matches", () => {
  const base = contact(empty(), "c"), local = { ...base, customers: base.customers.map(c => ({ ...c, name: "same" })) };
  assert.equal(rebase(base, [change(local, "c")], local).queue.length, 0);
});
test("04 Independent later addition", () => {
  const base = contact(empty(), "c"), first = { ...base, customers: base.customers.map(c => ({ ...c, name: "local" })) }, second = contact(first, "new"), remote = { ...base, customers: base.customers.map(c => ({ ...c, name: "remote" })) };
  assert.deepEqual(rebase(base, [change(first, "conflict"), change(second, "new")], remote).queue.map(c => c.id), ["new", "conflict"]);
});
test("05 Later snapshot carries blocked edits", () => {
  const base = contact(empty(), "c"), first = { ...base, customers: base.customers.map(c => ({ ...c, name: "local" })) }, second = contact(first, "new"), remote = { ...base, customers: base.customers.map(c => ({ ...c, name: "remote" })) };
  const result = rebase(base, [change(first, "conflict"), change(second, "new")], remote), outgoing = result.queue[0].store;
  assert.equal(outgoing.customers.find(c => c.id === "c").name, "remote"); assert.ok(outgoing.customers.some(c => c.id === "new"));
});
test("06 Later edit depends on blocked addition", () => {
  const base = empty(), parent = { id: "parent", name: "Parent", sku: "DUP", barcode: "", category: "Fabric", unit: "piece", cost: 1, price: 2, low: 0 };
  const first = m.saveProduct(base, parent), later = m.saveProduct(first, { ...parent, id: "child", name: "Child", sku: "CHILD", variantOf: "parent" });
  const remote = m.saveProduct(base, { ...parent, id: "remote", name: "Remote" });
  const result = rebase(base, [change(first, "parent", "Inventory"), change(later, "child", "Inventory")], remote);
  assert.deepEqual(result.blockedChangeIds, ["parent", "child"]);
});
test("07 Later edit depends on blocked product", () => {
  const base = empty(), product = { id: "p", name: "Fabric", sku: "P", barcode: "", category: "Fabric", unit: "piece", cost: 1, price: 2, low: 0 };
  const first = m.saveProduct(base, product, 3), later = m.adjustStock(first, "p", 1, "later adjustment", "2026-10-22");
  const remote = m.saveProduct(base, { ...product, id: "other", sku: "P" });
  assert.deepEqual(rebase(base, [change(first, "product", "Inventory"), change(later, "movement", "Inventory")], remote).blockedChangeIds, ["product", "movement"]);
});
test("08 Later edit depends on blocked bill", () => {
  const base = m.saveProduct(empty(), { id: "p", name: "Fabric", sku: "P", barcode: "", category: "Fabric", unit: "piece", cost: 1, price: 2, low: 0 }, 10);
  const customerBase = contact(base, "buyer");
  const bill = m.recordTrade(customerBase, "Sale", { id: "bill", number: "INV-00001", date: "2026-10-22", contactId: "buyer", walkInName: "", walkInCompany: "", walkInPhone: "", walkInAddress: "", email: "", lines: [{ productId: "p", unit: "piece", qty: 1, price: 2, cost: 1, discount: 0 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Sales", notes: "", status: "posted" });
  const billOnly = { ...customerBase, invoices: bill.invoices, movements: bill.movements };
  const paid = m.recordPayment(billOnly, { id: "payment", kind: "Customer", contactId: "buyer", tradeId: "bill", date: "2026-10-22", amount: 1, method: "Cash", head: "Customer payments", notes: "" });
  const server = { ...billOnly, invoices: billOnly.invoices.map(t => ({ ...t, reference: "changed remotely" })) };
  const result = rebase(customerBase, [change(billOnly, "bill", "Billing"), change(paid, "payment", "Payments")], server);
  assert.ok(result.blockedChangeIds.includes("payment"));
});
test("09 Independent records, shared collection", () => {
  const base = contact(contact(empty(), "a"), "b"), local = { ...base, customers: base.customers.map(c => c.id === "a" ? { ...c, name: "A local" } : c) }, remote = { ...base, customers: base.customers.map(c => c.id === "b" ? { ...c, name: "B remote" } : c) };
  const result = rebase(base, [change(local, "local")], remote);
  assert.equal(result.queue[0].store.customers.find(c => c.id === "a").name, "A local"); assert.equal(result.queue[0].store.customers.find(c => c.id === "b").name, "B remote");
});
test("10 Shared record, distinct fields", () => {
  const base = contact(empty(), "c"), local = { ...base, customers: base.customers.map(c => ({ ...c, name: "local" })) }, remote = { ...base, customers: base.customers.map(c => ({ ...c, address: "remote" })) };
  assert.deepEqual(rebase(base, [change(local, "c")], remote).blockedChangeIds, ["c"]);
});
test("11 Shared global list", () => {
  const base = empty(), result = w.recoverPendingQueue({ workspace: ws({ ...base, categories: [...base.categories, "Local"] }), baseStore: base, revision: 0, queue: [change({ ...base, categories: [...base.categories, "Local"] }, "local", "Inventory")] }, ws({ ...base, categories: [...base.categories, "Remote"] }, 1));
  assert.ok(result.workspace.store.categories.includes("Local")); assert.ok(result.workspace.store.categories.includes("Remote"));
});
test("12 Concurrent deletion vs update", () => {
  const base = contact(empty(), "c"), local = { ...base, customers: [] }, remote = { ...base, customers: base.customers.map(c => ({ ...c, name: "remote" })) };
  assert.deepEqual(rebase(base, [change(local, "delete")], remote).blockedChangeIds, ["delete"]);
});
test("13 Deletion/addition ID reuse", () => {
  const base = contact(empty(), "c"), local = { ...base, customers: [{ ...base.customers[0], name: "replacement" }] }, remote = { ...base, customers: [] };
  assert.deepEqual(rebase(base, [change(local, "reuse")], remote).blockedChangeIds, ["reuse"]);
});
test("14 Append-only history overlap", () => {
  const base = empty(), one = { ...base, expenses: [{ id: "e1", date: "2026-10-22", amount: 1, head: "Expenses", category: "General", createdAt: at }] }, two = { ...base, expenses: [{ id: "e2", date: "2026-10-22", amount: 2, head: "Expenses", category: "General", createdAt: at }] };
  const result = w.recoverPendingQueue({ workspace: ws(one), baseStore: base, revision: 0, queue: [change(one, "e1", "Expenses")] }, ws(two, 1));
  assert.equal(result.workspace.store.expenses.length, 2);
});
test("15 Duplicate bill reference", () => {
  const base = m.saveProduct(empty(), { id: "p", name: "P", sku: "P", barcode: "", category: "Fabric", unit: "piece", cost: 1, price: 2, low: 0 }, 10);
  const bill = id => m.recordTrade(base, "Sale", { id, number: "INV-00001", date: "2026-10-22", contactId: "", walkInName: id, walkInCompany: "", walkInPhone: "", walkInAddress: "", email: "", lines: [{ productId: "p", unit: "piece", qty: 1, price: 2, cost: 1, discount: 0 }], discount: 0, tax: 0, paid: 2, method: "Cash", head: "Sales", notes: "", status: "posted" });
  const server = bill("server"), local = bill("local"), result = w.recoverPendingQueue({ workspace: ws(local), baseStore: base, revision: 0, queue: [change(local, "local", "Billing")] }, ws(server, 1));
  assert.equal(result.workspace.store.invoices.find(i => i.id === "local").number, "INV-00002");
  assert.deepEqual(result.workspace.store.invoices.find(i => i.id === "local").previousNumbers, ["INV-00001"]);
});
test("15a Direct server sync renumbers a duplicate invoice reference before validation", () => {
  const base = m.saveProduct(empty(), { id: "p", name: "P", sku: "P", barcode: "", category: "Fabric", unit: "piece", cost: 1, price: 2, low: 0 }, 10);
  const bill = (id, number = "INV-00015") => ({ id, number, date: "2026-10-22", contactId: "", walkInName: id, walkInCompany: "", walkInPhone: "", walkInAddress: "", email: "", lines: [{ productId: "p", unit: "piece", qty: 1, price: 2, cost: 1, discount: 0 }], discount: 0, tax: 0, paid: 2, method: "Cash", head: "Sales", notes: "", status: "posted" });
  const server = m.recordTrade(base, "Sale", bill("server-invoice"));
  const local = m.recordTrade(server, "Sale", bill("local-invoice", "INV-00016"));
  // Model a direct submission at the current server revision. The request
  // contains the server bill plus this device's invoice and local movements.
  const candidate = { ...local, invoices: local.invoices.map(invoice => invoice.id === "local-invoice" ? { ...invoice, number: "INV-00015" } : invoice), movements: local.movements.map((movement, index) => movement.type === "Sale" && movement.reference === "INV-00016" ? { ...movement, id: server.movements.some(existing => existing.id === movement.id) ? movement.id : `local-movement-${index}`, reference: "INV-00015" } : movement) };
  const accepted = w.prepareSyncChange(server, change(candidate, "direct-duplicate", "Billing"), { actor, occurredAt: at });
  assert.equal(accepted.store.invoices.find(i => i.id === "server-invoice").number, "INV-00015");
  assert.equal(accepted.store.invoices.find(i => i.id === "local-invoice").number, "INV-00016");
  assert.deepEqual(accepted.store.invoices.find(i => i.id === "local-invoice").previousNumbers, ["INV-00015"]);
  assert.ok(accepted.store.movements.some(movement => movement.type === "Sale" && movement.reference === "INV-00016"));
  assert.equal(new Set(accepted.store.invoices.map(i => i.number)).size, accepted.store.invoices.length);
  assert.match(accepted.records, /Invoice reference reassigned INV-00015 → INV-00016/);
});
test("15b Server-assigned invoice number is carried into later queued changes", async () => {
  const base = m.saveProduct(empty(), { id: "p", name: "P", sku: "P", barcode: "", category: "Fabric", unit: "piece", cost: 1, price: 2, low: 0 }, 10);
  const bill = (id, number) => ({ id, number, date: "2026-10-22", contactId: "", walkInName: id, walkInCompany: "", walkInPhone: "", walkInAddress: "", email: "", lines: [{ productId: "p", unit: "piece", qty: 1, price: 2, cost: 1, discount: 0 }], discount: 0, tax: 0, paid: 2, method: "Cash", head: "Sales", notes: "", status: "posted" });
  const serverStore = m.recordTrade(base, "Sale", bill("server-invoice", "INV-00015"));
  let server = ws(serverStore, 4);
  const local = m.recordTrade(serverStore, "Sale", bill("local-invoice", "INV-00016"));
  const first = { ...local, invoices: local.invoices.map(invoice => invoice.id === "local-invoice" ? { ...invoice, number: "INV-00015" } : invoice), movements: local.movements.map((movement, index) => movement.id !== serverStore.movements.find(old => old.id === movement.id)?.id ? { ...movement, id: `local-movement-${index}`, reference: "INV-00015" } : movement) };
  const extra = contact(first, "later-customer");
  const cache = { workspace: { ...server, store: extra }, baseStore: serverStore, revision: server.revision, queue: [change(first, "direct-invoice", "Billing"), change(extra, "later-customer", "Customers")] };
  const d = makeDevice(cache, body => {
    if (!body) return response(server);
    const submitted = body.changes[0];
    assert.equal(body.revision, server.revision);
    const accepted = w.prepareSyncChange(server.store, submitted, { actor, occurredAt: submitted.occurredAt, receivedAt: at });
    server = ws(accepted.store, server.revision + 1);
    return response({ ...server, accepted: [submitted.id] });
  });
  await flush();
  await d.render().sync(true);
  await flush();
  assert.equal(server.store.invoices.find(invoice => invoice.id === "local-invoice").number, "INV-00016");
  assert.ok(server.store.customers.some(customer => customer.id === "later-customer"));
  assert.equal(d.render().cache.queue.length, 0);
  assert.equal(d.render().syncStatus, "Synced");
  assert.match(d.render().syncNotice, /INV-00015 was renumbered to INV-00016/);
});
test("16 Duplicate event ID", async () => {
  const base = ws(), next = contact(base.store, "once"); let server = base, event = "", applications = 0;
  const d = makeDevice({ workspace: { ...base, store: next }, revision: 0, baseStore: base.store, queue: [change(next, "once")] }, body => {
    if (!body) return response(server);
    const submitted = body.changes[0];
    if (event === submitted.id) return response({ ...server, accepted: [submitted.id] });
    event = submitted.id; applications++; server = ws(submitted.store, server.revision + 1);
    return response({ error: "Response interrupted after commit" }, 503);
  });
  await flush(); await d.render().sync(true);
  assert.equal(applications, 1); assert.equal(server.revision, 1); assert.equal(d.render().cache.queue.length, 0);
});
test("17 Multiple blocked changes", () => {
  const base = contact(contact(empty(), "a"), "b"), first = { ...base, customers: base.customers.map(c => c.id === "a" ? { ...c, name: "local-a" } : c) }, second = contact(first, "new"), third = { ...second, customers: second.customers.map(c => c.id === "b" ? { ...c, name: "local-b" } : c) }, remote = { ...base, customers: base.customers.map(c => c.id === "a" ? { ...c, name: "remote-a" } : c.id === "b" ? { ...c, name: "remote-b" } : c) };
  assert.deepEqual(rebase(base, [change(first, "a"), change(second, "new"), change(third, "b")], remote).blockedChangeIds, ["a", "b"]);
});
test("18 A blocked change becomes mergeable", () => {
  const base = contact(empty(), "c"), local = { ...base, customers: base.customers.map(c => ({ ...c, name: "final" })) }, blocked = rebase(base, [change(local, "c")], { ...base, customers: base.customers.map(c => ({ ...c, name: "remote" })) });
  assert.deepEqual(rebase(blocked.baseStore, blocked.queue, local, 2).blockedChangeIds, []);
});
test("19 A previously independent change becomes invalid", () => {
  const base = m.saveProduct(empty(), { id: "p", name: "P", sku: "P", barcode: "", category: "Fabric", unit: "piece", cost: 1, price: 2, low: 0 }, 2), later = m.adjustStock(base, "p", -1, "offline", "2026-10-22"), exhausted = m.adjustStock(base, "p", -2, "server", "2026-10-22");
  const result = rebase(base, [change(later, "out", "Inventory")], exhausted);
  assert.deepEqual(result.blockedChangeIds, ["out"]);
});
test("20 Stock invariant", () => {
  const base = m.saveProduct(empty(), { id: "p", name: "P", sku: "P", barcode: "", category: "Fabric", unit: "piece", cost: 1, price: 2, low: 0 }, 1), invalid = { ...base, movements: [...base.movements, { id: "m", productId: "p", qty: -2, date: "2026-10-22", type: "Stock out", reason: "x" }] };
  assert.throws(() => w.verifyChange(base, invalid, "Inventory", { actor, occurredAt: at }), /negative/);
});
test("21 Balance/payment invariant", () => {
  const base = empty(), invalid = { ...base, payments: [{ id: "p", kind: "Customer", contactId: "missing", tradeId: "missing", date: "2026-10-22", amount: 1, method: "Cash", head: "Cash" }] };
  assert.throws(() => w.verifyChange(base, invalid, "Payments", { actor, occurredAt: at }), /Invalid payment link/);
});
test("22 Closed-period invariant", () => {
  const base = { ...empty(), dailyCloses: [{ id: "close", date: "2026-10-22", status: "closed", actorId: actor.id, closedAt: at, expected: 0, counted: 0, variance: 0, explanation: "" }] }, expense = { ...base, expenses: [{ id: "e", date: "2026-10-22", amount: 1, head: "Expenses", category: "General", createdAt: at }] };
  assert.throws(() => w.verifyChange(base, expense, "Expenses", { actor, occurredAt: at }), /closed/i);
});
test("23 Late offline expense policy", () => {
  const base = empty(), member = { ...actor, role: "member" }, occurredAt = "2026-10-17T08:00:00.000Z", expense = { id: "old-expense", date: "2026-10-17", amount: 1, head: "Expenses", category: "General", method: "Cash", createdAt: occurredAt };
  assert.throws(() => w.verifyChange(base, { ...base, expenses: [expense] }, "Expenses", { actor: member, occurredAt, receivedAt: "2026-10-22T08:00:00.000Z" }), /owner review/);
});
test("24 Permission revoked", () => {
  const base = empty(), next = contact(base, "c"), member = { ...actor, role: "member", modules: [] };
  assert.deepEqual(rebase(base, [change(next, "c")], base, 1, member).blockedChangeIds, ["c"]);
});
test("25 Actor/session changed", () => {
  const base = empty(), next = contact(base, "c"), other = change(next, "c", "Customers", "other");
  assert.deepEqual(rebase(base, [other]).blockedChangeIds, ["c"]);
});
test("26 Legacy cache lacks baseStore", () => {
  const base = empty(), local = { ...base, expenses: [{ id: "local", date: "2026-10-22", amount: 1, head: "Expenses", category: "General", method: "Cash", createdAt: at }] }, remote = { ...base, expenses: [{ id: "remote", date: "2026-10-22", amount: 2, head: "Expenses", category: "General", method: "Cash", createdAt: at }] };
  const result = w.recoverIndependentPendingQueue({ workspace: ws(local), revision: 0, queue: [change(local, "local", "Expenses")] }, ws(remote, 1));
  assert.ok(result.workspace.store.expenses.some(e => e.id === "remote")); assert.ok(result.workspace.store.expenses.some(e => e.id === "local"));
});
test("27 Migration changes normalized shape", () => {
  const old = { ...m.emptyStore(), financialAccounts: [{ id: "wallet", name: "Wallet" }] }, normalized = m.normalizeStore(old);
  assert.equal(w.changesBetween(normalized, normalizeAgain(normalized)).length, 0);
  function normalizeAgain(s) { return m.normalizeStore(JSON.parse(JSON.stringify(s))); }
});
test("28 Tabs edit concurrently", () => {
  const base = empty(), a = contact(base, "a"), b = contact(base, "b"), merged = w.recoverPendingQueue({ workspace: ws(b), baseStore: base, revision: 0, queue: [change(b, "b")] }, ws(a, 1));
  assert.deepEqual(merged.workspace.store.customers.map(c => c.id).sort(), ["a", "b"]);
});
test("28a a second tab appends an independent edit without losing shared queued records", async () => {
  const baseStore = empty(), base = ws(baseStore), first = contact(baseStore, "first"), second = contact(first, "second");
  const staleCache = { workspace: { ...base, store: first }, baseStore, revision: 0, queue: [change(first, "first")] };
  const d = makeDevice(staleCache, () => response(base), { online: false });
  const sharedTail = contact(first, "from-other-tab");
  const shared = { ...staleCache, workspace: { ...base, store: sharedTail }, queue: [change(first, "first"), change(sharedTail, "other-tab")] };
  d.storage.set(w.cacheKey(base.id), JSON.stringify(shared));
  assert.deepEqual(JSON.parse(d.storage.get(w.cacheKey(base.id))).queue.map(item => item.id), ["first", "other-tab"]);
  const result = await d.render().commit(second, "Customers", "second-tab");
  assert.equal(result.store.customers.map(c => c.id).sort().join(","), "first,from-other-tab,second");
  const durable = JSON.parse(d.storage.get(w.cacheKey(base.id)));
  assert.equal(durable.workspace.store.customers.map(c => c.id).sort().join(","), "first,from-other-tab,second");
  assert.deepEqual(durable.queue.map(item => item.id), ["first", "other-tab", "generated-0"]);
});
test("28b sync acknowledgement preserves another tab's newer queued event", async () => {
  const base = ws(), first = contact(base.store, "first"), second = contact(first, "second"), event = change(first, "first");
  let inject = true;
  const d = makeDevice({ workspace: { ...base, store: first }, baseStore: base.store, revision: 0, queue: [event] }, body => body ? response({ ...ws(first, 1), accepted: ["first"] }) : response(base), {
    onStorageRead(key, value, storage) {
      if (inject && key === w.cacheKey(base.id) && value && JSON.parse(value).queue.length === 1 && JSON.parse(value).queue[0].id === "first") {
        inject = false;
        const newer = { ...JSON.parse(value), workspace: { ...base, store: second }, queue: [event, change(second, "second")] };
        storage.set(key, JSON.stringify(newer));
      }
      return storage.get(key) ?? value;
    },
  });
  await flush();
  const saved = JSON.parse(d.storage.get(w.cacheKey(base.id)));
  assert.deepEqual(saved.queue.map(item => item.id), ["second"]);
  assert.deepEqual(saved.workspace.store.customers.map(c => c.id), ["first", "second"]);
  assert.equal(saved.revision, 1);
});
test("28c pending recovery preserves a cache update from another tab", async () => {
  const base = ws(), local = contact(base.store, "local"), newer = contact(local, "other-tab");
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let inject = false;
  const d = makeDevice({ workspace: { ...base, store: local }, baseStore: base.store, revision: 0, queue: [change(local, "local")] }, () => {
    inject = true;
    return pending;
  }, {
    online: false,
    onStorageRead(key, value, storage) {
      if (inject && key === w.cacheKey(base.id) && value) {
        inject = false;
        storage.set(key, JSON.stringify({ ...JSON.parse(value), workspace: { ...base, store: newer }, queue: [change(local, "local"), change(newer, "other-tab")] }));
      }
      return storage.get(key) ?? value;
    },
  });
  await flush();
  const recovery = d.render().recoverPending();
  await flush();
  const before = JSON.parse(d.storage.get(w.cacheKey(base.id)));
  d.storage.set(w.cacheKey(base.id), JSON.stringify({ ...before, workspace: { ...before.workspace, store: newer }, queue: [change(local, "local"), change(newer, "other-tab")] }));
  release(response(base));
  await assert.rejects(recovery, /Pending changes updated during recovery/);
  assert.deepEqual(JSON.parse(d.storage.get(w.cacheKey(base.id))).queue.map(item => item.id), ["local", "other-tab"]);
});
// Case 29 has a dedicated concurrent transaction test in workspace.test.ts.
test("30 User edits during recovery", async () => {
  const base = ws(), first = contact(base.store, "first"), second = contact(first, "second"); let release;
  const pendingRead = new Promise(resolve => { release = resolve; });
  const d = makeDevice({ workspace: { ...base, store: first }, revision: 0, baseStore: base.store, queue: [change(first, "first")] }, body => body ? response({ error: "Conflict", reason: "revision-mismatch" }, 409) : pendingRead);
  await Promise.resolve();
  const save = d.render().commit(second, "Customers", "Second customer");
  await flush();
  assert.ok(d.timers.length);
  d.timers.shift()();
  const result = await save;
  assert.equal(result.synced, false); release(response(ws(contact(base.store, "remote"), 2))); await flush();
  assert.ok(d.render().cache.workspace.store.customers.some(c => c.id === "second"));
});
test("31 Network drops before server commit", async () => {
  const base = ws(), next = contact(base.store, "offline"), d = makeDevice({ workspace: { ...base, store: next }, revision: 0, baseStore: base.store, queue: [change(next, "offline")] }, body => body ? response({ error: "Network unavailable" }, 503) : response(base));
  await flush(); assert.equal(d.render().cache.queue.length, 1); assert.equal(d.render().cache.workspace.store.customers.length, 1);
});
test("32 Network drops after server commit", async () => {
  const base = ws(), next = contact(base.store, "committed"); let server = base, applied = 0;
  const d = makeDevice({ workspace: { ...base, store: next }, revision: 0, baseStore: base.store, queue: [change(next, "event")] }, body => {
    if (!body) return response(server); applied++; server = ws(body.changes[0].store, 1); return response({ error: "Lost response" }, 503);
  });
  await flush(); assert.equal(d.render().cache.queue[0].id, "event"); assert.equal(server.revision, 1); assert.equal(applied, 1);
});
test("33 Server response omits accepted ID or revision", async () => {
  const base = ws(), next = contact(base.store, "not-acknowledged"), d = makeDevice({ workspace: { ...base, store: next }, revision: 0, baseStore: base.store, queue: [change(next, "event")] }, body => body ? response({ ...ws(next, 1) }) : response(base));
  await flush(); assert.equal(d.render().cache.queue.length, 1); assert.match(d.render().syncError, /Server records changed/);
});
test("34 Unknown 409 reason / older deployment", async () => {
  const base = ws(), local = contact(base.store, "local"), remote = contact(base.store, "remote"), server = ws(remote, 2); let posts = 0;
  const d = makeDevice({ workspace: { ...base, store: local }, revision: 0, baseStore: base.store, queue: [change(local, "local")] }, body => {
    if (!body) return response(server); posts++; return body.revision === server.revision ? response({ ...ws(body.changes[0].store, 3), accepted: [body.changes[0].id] }) : response({ error: "Conflict" }, 409);
  });
  await flush(); assert.equal(posts, 2); assert.equal(d.render().cache.queue.length, 0);
});
test("35 Non-conflict rejection (400/403/validation)", async () => {
  for (const status of [400, 403]) {
    const base = ws(), next = contact(base.store, `rejected-${status}`), d = makeDevice({ workspace: { ...base, store: next }, revision: 0, baseStore: base.store, queue: [change(next, "reject")] }, body => body ? response({ error: "Policy rejected" }, status) : response(base));
    await flush(); assert.equal(d.render().cache.queue.length, 1); assert.equal(d.requests.filter(body => body?.action === "sync").length, 1);
  }
});
test("36 Queue head blocked while later independent item syncs", () => {
  const base = contact(empty(), "c"), first = { ...base, customers: base.customers.map(c => ({ ...c, name: "local" })) }, second = contact(first, "independent"), remote = { ...base, customers: base.customers.map(c => ({ ...c, name: "remote" })) }, result = rebase(base, [change(first, "blocked"), change(second, "independent")], remote);
  assert.equal(result.queue[0].id, "independent"); assert.equal(result.blockedChangeIds[0], "blocked");
});
test("37 Queue exports during partial sync", async () => {
  const base = ws(), pending = contact(base.store, "blocked"), d = makeDevice({ workspace: { ...base, store: pending }, revision: 2, queue: [change(pending, "blocked")], blockedChangeIds: ["blocked"] }, () => response(base));
  d.render().exportPending();
  assert.equal(d.clicks[0].download, "stockwell-device-changes.json");
  const exported = JSON.parse(await new Blob([JSON.stringify(d.render().cache)]).text());
  assert.deepEqual(exported.blockedChangeIds, ["blocked"]); assert.equal(exported.queue[0].id, "blocked");
});
test("38 User chooses drop", () => {
  const base = empty(), first = contact(base, "blocked"), second = { ...first, categories: [...first.categories, "Independent"] }, plan = w.planHeadDrop({ workspace: ws(second), baseStore: base, revision: 0, queue: [change(first, "blocked"), change(second, "independent", "Inventory")] }, ws(base));
  assert.deepEqual(plan.dropped.map(c => c.id), ["blocked"]); assert.equal(plan.cache.queue.length, 1);
});
test("39 Browser reload / cache quota", async () => {
  const base = ws(), next = contact(base.store, "pending"), cache = { workspace: { ...base, store: next }, revision: 0, baseStore: base.store, queue: [change(next, "pending")], blockedChangeIds: ["pending"] }, raw = JSON.stringify(cache);
  const d = makeDevice(cache, () => response(base), { failCacheWrite: true }); await flush();
  assert.equal(d.requests.length, 0); assert.equal(d.storage.get(w.cacheKey(base.id)), raw); assert.match(d.render().syncStatus, /Device storage full/);
});
test("40 UI reports synced while unresolved work exists", async () => {
  const base = contact(empty(), "c"), local = { ...base, customers: base.customers.map(c => ({ ...c, name: "local" })) }, remote = { ...base, customers: base.customers.map(c => ({ ...c, name: "remote" })) };
  const d = makeDevice({ workspace: { ...ws(base), store: local }, revision: 0, baseStore: base, queue: [change(local, "blocked")] }, body => body ? response({ error: "Conflict", reason: "revision-mismatch" }, 409) : response(ws(remote, 1)));
  await flush(); assert.equal(d.render().cache.queue.length, 1); assert.match(d.render().syncStatus, /Conflict/); assert.notEqual(d.render().syncStatus, "Synced");
});
