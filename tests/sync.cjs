const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const m = require(process.env.STOCKWELL_MODEL);
const w = require(path.join(process.env.STOCKWELL_TEST_DIR, "workspace.js"));
const actor = { id: "owner", name: "Owner", role: "owner", email: "owner@example.test", modules: [] };
const now = new Date().toISOString();
const contactStore = (s, id = "customer") => m.saveContact(s, "Customer", { id, name: id, phone: "", email: "", address: "", ntn: "" });
const change = (store, module = "Customers", id = "change") => ({ store, module, id, actorId: actor.id, action: "Customer saved", occurredAt: now });
const workspace = (store = m.normalizeStore(m.emptyStore()), revision = 0) => ({ id: "workspace", name: "Test", store, revision, member: actor, members: [], audit: [], image: "", emailConfigured: false });
const response = (value, status = 200) => ({ ok: status === 200, status, json: async () => value });

// Run the real hook with deterministic hook, storage, timer and network adapters.
function device(cache, fetcher, { failCacheWrite = false, rawCache, online = true } = {}) {
  const slots = [], effects = [], timers = [], requests = [];
  const listeners = new Map();
  const navigatorState = { onLine: online };
  let cursor = 0;
  const storage = new Map([["stockwell.active", cache.workspace.id], [w.cacheKey(cache.workspace.id), rawCache ?? JSON.stringify(cache)]]);
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => { slots[index] = value; }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useEffect(effect) { const index = cursor++; if (!(index in slots)) { slots[index] = true; effects.push(effect); } },
  };
  const exported = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(process.env.STOCKWELL_TEST_DIR, "use-workspace.js"), "utf8"), {
    exports: exported.exports,
    process: { env: process.env },
    Error,
    AbortSignal,
    require(name) {
      if (name === "react") return react;
      if (name === "./service-worker-client") return { configureServiceWorker: async () => {} };
      return require(path.join(process.env.STOCKWELL_TEST_DIR, name));
    },
    fetch: async (_, options) => { const body = options.body ? JSON.parse(options.body) : undefined; requests.push(body); return fetcher(body); },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => { if (failCacheWrite && key === w.cacheKey(cache.workspace.id)) throw new Error("QuotaExceededError"); storage.set(key, value); } },
    navigator: navigatorState,
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    window: {
      addEventListener(type, handler) { listeners.set(type, handler); },
      removeEventListener(type) { listeners.delete(type); },
      location: { replace() {} },
    },
    crypto: { randomUUID: () => `change-${requests.length}` },
    setTimeout: fn => { timers.push(fn); }, clearTimeout() {}, setInterval() {}, clearInterval() {}, queueMicrotask,
  });
  const render = () => { cursor = 0; return exported.exports.useWorkspace(); };
  render();
  effects.forEach(effect => effect());
  return {
    render,
    requests,
    timers,
    storage,
    setOnline(value) {
      navigatorState.onLine = value;
    },
    fire(type) { listeners.get(type)?.(); },
  };
}
// Drain the current promise chains through an event-loop turn, including nested
// conflict recovery, without depending on a fixed number of internal awaits.
const flush = () => new Promise(resolve => setImmediate(resolve));

test("sync schema migration does not count old wallet defaults as unrelated edits", () => {
  const old = { ...m.emptyStore(), financialAccounts: [{ id: "jazzcash", name: "JazzCash" }] };
  const next = contactStore(m.normalizeStore(old));
  const result = w.prepareSyncChange(old, change(next), { actor, occurredAt: now });
  assert.match(result.records, /customers:/);
  assert.doesNotMatch(result.records, /financialAccounts:/);
  assert.equal(result.store.financialAccounts.length, 0);
  assert.throws(() => w.prepareSyncChange(old, change({ ...next, suppliers: [{ id: "supplier", name: "Supplier" }] }), { actor, occurredAt: now }), /Customers cannot update suppliers/);
});

test("offline bills stay queued and drain immediately on reconnect", async () => {
  const base = workspace();
  const stocked = m.saveProduct(base.store, { id: "offline-cloth", name: "Offline cloth", sku: "OFFLINE-1", barcode: "", category: "Fabric", cost: 50, price: 80, low: 0 }, 10);
  const server = workspace(stocked);
  const d = device({ workspace: server, revision: 0, queue: [] }, body => body
    ? response({ ...workspace(body.changes[0].store, 1), accepted: [body.changes[0].id] })
    : response(server), { online: false });

  const next = m.recordTrade(stocked, "Sale", {
    id: "offline-bill", number: "", date: m.today(), contactId: "", walkInName: "Offline buyer", walkInCompany: "", walkInPhone: "", walkInAddress: "", email: "",
    lines: [{ productId: "offline-cloth", unit: "piece", qty: 1, price: 80, cost: 50, discount: 0 }], discount: 0, tax: 0, paid: 80, method: "Cash", head: stocked.heads.find(head => head.includes("Sales")) || stocked.heads[0], notes: "", status: "posted",
  });
  const saved = await d.render().commit(next, "Billing", "Offline bill saved");
  assert.equal(saved.synced, false);
  assert.equal(d.requests.length, 0);
  assert.equal(d.render().cache.queue.length, 1);

  d.setOnline(true);
  d.fire("online");
  await flush();
  assert.equal(d.requests.filter(body => body?.action === "sync").length, 1);
  assert.equal(d.render().cache.queue.length, 0);
  assert.equal(d.render().syncStatus, "Synced");
});

test("stale offline bills with duplicate references are renumbered during recovery", () => {
  const base = workspace();
  const stocked = m.saveProduct(base.store, { id: "collision-cloth", name: "Collision cloth", sku: "COLLISION-1", barcode: "", category: "Fabric", cost: 50, price: 80, low: 0 }, 10);
  const bill = id => ({ id, number: "INV-00001", date: m.today(), contactId: "", walkInName: id, walkInCompany: "", walkInPhone: "", walkInAddress: "", email: "", lines: [{ productId: "collision-cloth", unit: "piece", qty: 1, price: 80, cost: 50, discount: 0 }], discount: 0, tax: 0, paid: 80, method: "Cash", head: "Sales", notes: "", status: "posted" });
  const serverStore = m.recordTrade(stocked, "Sale", bill("server-bill"));
  const localStore = m.recordTrade(stocked, "Sale", bill("offline-bill"));
  const recovered = w.recoverPendingQueue({ workspace: { ...base, store: localStore }, baseStore: stocked, revision: 0, queue: [change(localStore, "Billing")] }, workspace(serverStore, 1));
  assert.equal(recovered.queue.length, 1);
  assert.equal(recovered.queue[0].store.invoices.find(invoice => invoice.id === "offline-bill").number, "INV-00002");
});

test("pending review is stable while reconnect sync is requested", async () => {
  const base = workspace(), next = contactStore(base.store);
  let releaseRead;
  const d = device({ workspace: { ...base, store: next }, revision: 0, baseStore: base.store, queue: [change(next)] }, body => {
    if (!body) return new Promise(resolve => { releaseRead = resolve; });
    return response({ ...workspace(body.changes[0].store, 1), accepted: [body.changes[0].id] });
  }, { online: false });

  const review = d.render().inspectPending();
  d.setOnline(true);
  d.fire("online");
  releaseRead(response(base));
  await review;
  await flush();
  assert.equal(d.render().cache.queue.length, 0);
  assert.equal(d.render().syncStatus, "Synced");
});

test("saving while an online refresh is in flight immediately submits the new queue", async () => {
  const server = workspace();
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const d = device({ workspace: server, revision: 0, queue: [] }, body => body
    ? response({ ...workspace(body.changes[0].store, 1), accepted: [body.changes[0].id] })
    : pending);
  const hook = d.render();
  hook.commit(contactStore(server.store), "Customers", "Customer saved");
  release(response(server));
  await flush();
  assert.equal(d.requests.length, 2);
  assert.equal(d.requests[1].action, "sync");
  assert.equal(d.render().cache?.queue.length || 0, 0);
  assert.equal(d.render().syncStatus, "Synced");
});

test("a rejected save retains the server baseline without confirming the pending record", async () => {
  const server = workspace();
  const d = device({ workspace: server, revision: 0, queue: [] }, body => body
    ? response({ error: "Staff sales must use today's server date." }, 400)
    : response(server));
  await flush();
  const result = await d.render().commit(contactStore(server.store), "Customers", "Customer saved");
  assert.equal(result.synced, false);
  const cache = d.render().cache;
  assert.equal(cache.queue.length, 1);
  assert.equal(cache.workspace.store.customers.length, 1);
  assert.equal(cache.baseStore.customers.length, 0);
  assert.match(d.render().syncError, /server date/);
});

test("a valid offline staff sale remains valid when it syncs after reconnecting", () => {
  const { verifyChange } = w;
  const base = m.saveProduct(m.normalizeStore(m.emptyStore()), { id: "p", name: "P", sku: "P", barcode: "", category: "Fabric", cost: 1, price: 2, low: 0 }, 5);
  const sale = m.recordTrade(base, "Sale", { id: "sale", number: "INV-00001", date: m.today(new Date(now)), contactId: "", walkInName: "Buyer", walkInCompany: "", walkInPhone: "", walkInAddress: "", email: "", lines: [{ productId: "p", unit: "piece", qty: 1, price: 2, cost: 1, discount: 0 }], discount: 0, tax: 0, paid: 2, method: "Cash", head: "Sales", notes: "", status: "posted" });
  assert.doesNotThrow(() => verifyChange(base, sale, "Billing", { actor: { id: "staff", name: "Staff", role: "member" }, occurredAt: now, receivedAt: new Date(Date.parse(now) + 86400000).toISOString() }));
});

test("retry after a lost acknowledgement deduplicates the accepted event ID", async () => {
  const base = workspace();
  let server = base, acceptedId = "";
  const d = device({ workspace: base, revision: 0, queue: [] }, body => {
    if (!body) return response(server);
    const submitted = body.changes[0];
    if (acceptedId === submitted.id) return response({ ...server, accepted: [submitted.id] });
    acceptedId = submitted.id;
    server = workspace(submitted.store, server.revision + 1);
    return response({ error: "Response lost after commit" }, 503);
  });
  await flush();
  const next = contactStore(base.store, "committed-once");
  await d.render().commit(next, "Customers", "Customer saved");
  assert.equal(d.render().cache.queue.length, 1);
  await d.render().sync(true);
  assert.equal(d.render().cache.queue.length, 0);
  assert.equal(server.revision, 1);
  assert.equal(server.store.customers.filter(c => c.id === "committed-once").length, 1);
});

test("a response without the accepted event ID never acknowledges a queued change", async () => {
  const base = workspace(), next = contactStore(base.store, "unconfirmed");
  const d = device({ workspace: { ...base, store: next }, revision: 0, baseStore: base.store, queue: [change(next)] }, body => body
    ? response({ ...workspace(next, 1) })
    : response(base));
  await flush();
  assert.equal(d.render().cache.queue.length, 1);
  assert.match(d.render().syncError, /Server records changed during retry/);
});

test("a persisted blocked head stays quiet across reload-style initialization", async () => {
  const base = workspace(), local = contactStore(base.store, "pending");
  const cache = { workspace: { ...base, store: local }, revision: 0, baseStore: base.store, queue: [change(local)], blockedChangeIds: ["change"] };
  const d = device(cache, () => { throw new Error("A blocked queue must not poll-sync repeatedly."); });
  await flush();
  assert.equal(d.requests.length, 0);
  assert.deepEqual(Array.from(d.render().cache.blockedChangeIds), ["change"]);
});

test("a save during refresh remains unconfirmed until the server accepts it", async () => {
  const server = workspace();
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const d = device({ workspace: server, revision: 0, queue: [] }, body => body
    ? response({ ...workspace(body.changes[0].store, 1), accepted: [body.changes[0].id] })
    : pending);
  const save = d.render().commit(contactStore(server.store), "Customers", "Customer saved");
  await flush();
  assert.ok(d.timers.length);
  d.timers.shift()();
  const result = await save;
  assert.equal(result.synced, false);
  assert.equal(d.render().cache.baseStore.customers.length, 0);
  release(response(server));
  await flush();
  assert.equal(d.render().cache.queue.length, 0);
  assert.equal(d.render().cache.workspace.store.customers.length, 1);
});

test("partial queue sync uses the returned server store as its confirmed baseline", async () => {
  const base = workspace();
  const first = contactStore(base.store, "first"), second = contactStore(first, "second");
  const confirmed = contactStore(first, "remote");
  const d = device({ workspace: { ...base, store: second }, revision: 0, baseStore: base.store,
    queue: [change(first, "Customers", "first"), change(second, "Customers", "second")] }, () =>
    response({ ...workspace(confirmed, 1), accepted: ["first"] }));
  await flush();
  const cache = d.render().cache;
  assert.equal(cache.queue.length, 1);
  assert.deepEqual(Array.from(cache.baseStore.customers, c => c.id), ["first", "remote"]);
  assert.equal(cache.baseStore.customers.some(c => c.id === "second"), false);
});

test("legacy pending-module migration is persisted before acknowledgement", async () => {
  const server = workspace();
  const next = { ...server.store, partners: [{ id: "partner", date: now.slice(0, 10), partner: "Owner", kind: "Capital", amount: 100, method: "Cash", notes: "" }] };
  const d = device({ workspace: { ...server, store: next }, revision: 0, queue: [change(next, "Settings")] }, body => response({ ...workspace(next, 1), accepted: [body.changes[0].id] }));
  await flush();
  assert.equal(d.requests[0].changes[0].module, "Accounts Heads");
  assert.equal(d.render().cache.queue.length, 0);
  assert.equal(d.render().syncError, "");
});

test("legacy Reports closing changes migrate to Closing before sync", async () => {
  const base = workspace();
  const close = { id: "close", date: now.slice(0, 10), status: "closed", expected: 0, counted: 0, variance: 0, explanation: "", actorId: actor.id, closedAt: now };
  const next = { ...base.store, dailyCloses: [close] };
  const sent = [];
  const d = device({ workspace: { ...base, store: next }, revision: 0, queue: [change(next, "Reports", "legacy-close")] }, body => {
    if (body) sent.push(body);
    return response({ ...workspace(next, 1), accepted: ["legacy-close"] });
  });
  await flush();
  assert.equal(sent[0].changes[0].module, "Closing");
  assert.equal(d.render().cache.queue.length, 0);
  assert.equal(d.render().cache.version, 3);
});

test("storage quota failure does not publish an unsaved local change", async () => {
  const base = workspace();
  const d = device({ workspace: base, revision: 0, queue: [] }, () => response(base), { failCacheWrite: true });
  await flush();
  await assert.rejects(d.render().commit(contactStore(base.store), "Customers", "Customer saved"), /NOT saved/);
  assert.equal(d.render().cache.queue.length, 0);
});

test("a cache from a newer app version pauses sync without overwriting its queue", async () => {
  const base = workspace(), queued = { ...change(base.store), module: "Customers" };
  const raw = JSON.stringify({ workspace: base, revision: 0, queue: [queued], version: 99 });
  const d = device({ workspace: base, revision: 0, queue: [queued], version: 99 }, () => response(base));
  await flush();
  assert.equal(d.requests.length, 0);
  assert.equal(d.storage.get(w.cacheKey(base.id)), raw);
  assert.match(d.render().syncStatus, /sync paused/);
});

test("a corrupt cache pauses sync and preserves the raw storage value", async () => {
  const base = workspace(), raw = "{unreadable";
  const d = device({ workspace: base, revision: 0, queue: [] }, () => response(base), { rawCache: raw });
  await flush();
  assert.equal(d.requests.length, 0);
  assert.equal(d.storage.get(w.cacheKey(base.id)), raw);
  assert.match(d.render().syncError, /could not be read or migrated/);
});

test("online server failures are shown as server failures rather than offline", async () => {
  const d = device({ workspace: workspace(), revision: 0, queue: [] }, () => response({ error: "Database unavailable" }, 503));
  await flush();
  assert.equal(d.render().syncStatus, "Server unavailable · retrying automatically");
  assert.equal(d.render().syncError, "Database unavailable");
});

test("expired session stops background polling and preserves queued edits", async () => {
  const base = workspace(), next = contactStore(base.store);
  const queued = { ...change(next), id: "pending-after-401" };
  const d = device({ workspace: { ...base, store: next }, revision: 0, baseStore: base.store, queue: [queued] }, () => response({ error: "Sign in to continue." }, 401));
  await flush();
  assert.equal(d.requests.length, 1);
  assert.equal(d.render().cache.queue.length, 1);
  assert.match(d.render().syncStatus, /Session expired/);
  d.fire("focus"); d.fire("online");
  await flush();
  assert.equal(d.requests.length, 1);
  assert.equal(d.render().cache.queue.length, 1);
});

test("review corrects a validated module without losing later pending changes", async () => {
  const base = workspace();
  const first = contactStore(base.store), second = contactStore(first, "second");
  let server = base;
  const d = device({ workspace: { ...base, store: second }, revision: 0, queue: [change(first, "Inventory", "first"), change(second, "Customers", "second")] }, body => {
    if (!body) return response(server);
    const submitted = body.changes[0];
    if (submitted.module === "Inventory") return response({ error: "This module cannot change those records." }, 400);
    server = workspace(submitted.store, server.revision + 1);
    return response({ ...server, accepted: [submitted.id] });
  });
  await flush();
  await d.render().inspectPending();
  assert.deepEqual(Array.from(d.render().review.collections), ["customers"]);
  assert.ok(d.render().review.candidates.includes("Customers"));
  assert.ok(!d.render().review.candidates.includes("Inventory"));
  await d.render().resolvePending("Customers");
  assert.equal(d.render().cache.queue.length, 1);
  assert.equal(d.render().cache.queue[0].id, "second");
  assert.equal(d.render().cache.workspace.store.customers.length, 2);
  await flush();
  assert.equal(d.render().cache.queue.length, 0);
  assert.equal(server.store.customers.length, 2);
});

test("review blocks module correction when another device has changed the revision", async () => {
  const base = workspace(), next = contactStore(base.store);
  const d = device({ workspace: { ...base, store: next }, revision: 0, queue: [change(next, "Inventory")] }, body => body ? response({ error: "Conflict" }, 409) : response(workspace(base.store, 1)));
  await flush();
  await d.render().inspectPending();
  assert.equal(d.render().review.candidates.length, 0);
  assert.equal(d.render().review.conflict, true);
  assert.equal(d.render().review.canRecover, false);
  assert.match(d.render().review.message, /outside Inventory/);
  await assert.rejects(d.render().resolvePending("Customers"), /Review this pending change again/);
  assert.equal(d.render().cache.queue.length, 1);
});

test("review never offers a correction for someone else's pending change", async () => {
  const base = workspace(), next = contactStore(base.store);
  const saved = { ...change(next, "Inventory"), actorId: "other-user" };
  const d = device({ workspace: { ...base, store: next }, revision: 0, queue: [saved] }, body => body ? response({ error: "Sign in as the original user" }, 403) : response(base));
  await flush();
  await d.render().inspectPending();
  assert.equal(d.render().review.candidates.length, 0);
  assert.match(d.render().review.message, /person who saved/);
  assert.equal(d.render().cache.queue[0].actorId, "other-user");
});

test("sync preserves the queue if the session now points to a different workspace", async () => {
  const base = workspace(), next = contactStore(base.store);
  const d = device({ workspace: { ...base, store: next }, revision: 0, queue: [change(next)] }, () => response({ ...workspace(next, 1), id: "another-workspace", accepted: ["change"] }));
  await flush();
  assert.equal(d.render().cache.workspace.id, base.id);
  assert.equal(d.render().cache.queue.length, 1);
  assert.match(d.render().syncError, /workspace that created/);
});

test("recovery replays every queued edit and keeps unrelated server records", () => {
  const base = workspace();
  const first = contactStore(base.store, "first"), second = contactStore(first, "second");
  const remote = contactStore(base.store, "server-only");
  const recovered = w.recoverPendingQueue({ workspace: { ...base, store: second }, revision: 0, baseStore: base.store, queue: [change(first, "Customers", "first"), change(second, "Customers", "second")] }, workspace(remote, 4));
  assert.equal(recovered.revision, 4);
  assert.equal(recovered.queue.length, 2);
  assert.deepEqual(recovered.queue[0].store.customers.map(c => c.id), ["server-only", "first"]);
  assert.deepEqual(recovered.workspace.store.customers.map(c => c.id), ["server-only", "first", "second"]);
});

test("recovery refuses overlapping edits and leaves the original queue untouched", () => {
  const base = workspace(contactStore(m.normalizeStore(m.emptyStore())));
  const local = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Local" })) };
  const remote = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Remote" })) };
  const cache = { workspace: { ...base, store: local }, revision: 0, baseStore: base.store, queue: [change(local)] };
  const saved = JSON.stringify(cache);
  assert.throws(() => w.recoverPendingQueue(cache, workspace(remote, 1)), /different customers/);
  assert.equal(JSON.stringify(cache), saved);
});

test("recovery treats an already matching server record as applied", () => {
  const base = workspace(contactStore(m.normalizeStore(m.emptyStore()), "shared"));
  const local = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Agreed value" })) };
  const cache = { workspace: { ...base, store: local }, baseStore: base.store, revision: 0, queue: [change(local)] };
  const recovered = w.recoverIndependentPendingQueue(cache, workspace(local, 3));
  assert.equal(recovered.queue.length, 0);
  assert.deepEqual(recovered.blockedChangeIds, []);
});

test("delete-versus-edit and reused record IDs stay blocked", () => {
  const base = workspace(contactStore(m.normalizeStore(m.emptyStore()), "shared"));
  const deleted = { ...base.store, customers: [] };
  const remoteEdit = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Remote" })) };
  const cache = { workspace: { ...base, store: deleted }, baseStore: base.store, revision: 0, queue: [change(deleted)] };
  assert.throws(() => w.recoverPendingQueue(cache, workspace(remoteEdit, 1)), /different customers/);
  const reused = { ...base.store, customers: [{ id: "shared", name: "New identity", company: "", phone: "", email: "", address: "" }] };
  assert.throws(() => w.recoverPendingQueue({ ...cache, workspace: { ...base, store: reused }, queue: [change(reused)] }, workspace(remoteEdit, 1)), /different customers/);
});

test("several conflicts do not prevent later independent changes from being isolated", () => {
  const empty = m.normalizeStore(m.emptyStore());
  const baseStore = contactStore(contactStore(empty, "one"), "two");
  const base = workspace(baseStore);
  const first = { ...baseStore, customers: baseStore.customers.map(c => c.id === "one" ? { ...c, name: "Local one" } : c) };
  const second = contactStore(first, "independent");
  const third = { ...second, customers: second.customers.map(c => c.id === "two" ? { ...c, name: "Local two" } : c) };
  const remote = { ...baseStore, customers: baseStore.customers.map(c => c.id === "one" ? { ...c, name: "Remote one" } : c.id === "two" ? { ...c, name: "Remote two" } : c) };
  const cache = { workspace: { ...base, store: third }, baseStore, revision: 0, queue: [change(first, "Customers", "conflict-one"), change(second, "Customers", "independent"), change(third, "Customers", "conflict-two")] };
  const recovered = w.recoverIndependentPendingQueue(cache, workspace(remote, 4));
  assert.deepEqual(recovered.queue.map(c => c.id), ["independent", "conflict-one", "conflict-two"]);
  assert.deepEqual(recovered.blockedChangeIds, ["conflict-one", "conflict-two"]);
  assert.equal(recovered.queue[0].store.customers.find(c => c.id === "one").name, "Remote one");
  assert.equal(recovered.queue[0].store.customers.find(c => c.id === "two").name, "Remote two");
});

test("a blocked change is reevaluated and clears when the server reaches the same value", () => {
  const base = workspace(contactStore(m.normalizeStore(m.emptyStore()), "shared"));
  const local = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Agreed later" })) };
  const cache = { workspace: { ...base, store: local }, baseStore: base.store, revision: 0, queue: [change(local)] };
  const initiallyBlocked = w.recoverIndependentPendingQueue(cache, workspace({ ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Remote" })) }, 1));
  assert.deepEqual(initiallyBlocked.blockedChangeIds, ["change"]);
  const resolved = w.recoverIndependentPendingQueue({ ...initiallyBlocked, revision: 1 }, workspace(local, 2));
  assert.equal(resolved.queue.length, 0);
  assert.deepEqual(resolved.blockedChangeIds, []);
});

test("legacy recovery preserves unrelated server additions and refuses ambiguous changes", () => {
  const base = workspace();
  const local = contactStore(base.store, "local");
  const cache = { workspace: { ...base, store: local }, revision: 0, queue: [change(local)] };
  const remote = m.saveContact(base.store, "Supplier", { id: "remote", name: "Remote supplier", phone: "", email: "", address: "" });
  const recovered = w.recoverPendingQueue(cache, workspace(remote, 1));
  assert.deepEqual(recovered.workspace.store.customers.map(c => c.id), ["local"]);
  assert.deepEqual(recovered.workspace.store.suppliers.map(c => c.id), ["remote"]);
  assert.throws(() => w.recoverPendingQueue(cache, workspace(contactStore(base.store, "remote"), 1)), /local deletions/);
  const remoteEdit = { ...local, customers: local.customers.map(c => ({ ...c, name: "Changed elsewhere" })) };
  assert.throws(() => w.recoverPendingQueue(cache, workspace(remoteEdit, 2)), /different customers/);
  assert.throws(() => w.recoverPendingQueue({ ...cache, queue: [change(local, "Inventory")] }, workspace(base.store, 1)), /outside Inventory/);
});

test("independent recovery isolates a valid first change from a malformed later change", () => {
  const base = workspace();
  const first = contactStore(base.store, "local");
  const invalid = contactStore(first, "second");
  const recovered = w.recoverIndependentPendingQueue({
    workspace: { ...base, store: invalid }, revision: 0, baseStore: base.store,
    queue: [change(first, "Customers", "first"), change(invalid, "Inventory", "second")],
  }, workspace(base.store, 2));
  assert.deepEqual(recovered.queue.map(item => item.id), ["first", "second"]);
  assert.deepEqual(recovered.blockedChangeIds, ["second"]);
  assert.equal(recovered.queue[0].store.customers.length, 1);
  assert.equal(recovered.queue[0].store.customers.some(c => c.id === "second"), false);
});

test("sync automatically recovers a stale revision without user interaction", async () => {
  const base = workspace(), local = contactStore(base.store, "local");
  let server = workspace(contactStore(base.store, "remote"), 2);
  const d = device({ workspace: { ...base, store: local }, revision: 0, baseStore: base.store, queue: [change(local)] }, body => {
    if (!body) return response(server);
    if (body.revision !== server.revision) return response({ error: "Conflict" }, 409);
    server = workspace(body.changes[0].store, server.revision + 1);
    return response({ ...server, accepted: [body.changes[0].id] });
  });
  await flush();
  assert.equal(d.render().review, null);
  assert.deepEqual(d.requests.filter(body => body?.action === "sync").map(body => body.revision), [0, 2]);
  assert.equal(d.render().cache.queue.length, 0);
  assert.equal(d.render().syncStatus, "Synced");
  assert.equal(server.store.customers.length, 2);
});

test("baseline recovery can edit a record while keeping another device's customer", () => {
  const base = workspace(contactStore(m.normalizeStore(m.emptyStore()), "existing"));
  const local = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Updated locally" })) };
  const server = workspace(contactStore(base.store, "remote"), 3);
  const recovered = w.recoverPendingQueue({ workspace: { ...base, store: local }, baseStore: base.store, revision: 0, queue: [change(local)] }, server);
  assert.equal(recovered.workspace.store.customers.find(c => c.id === "existing").name, "Updated locally");
  assert.ok(recovered.workspace.store.customers.some(c => c.id === "remote"));
});

test("recovery preserves string collections and merges distinct new categories", () => {
  const base = workspace();
  const local = { ...base.store, categories: [...base.store.categories, "Local category"] };
  const server = workspace({ ...base.store, categories: [...base.store.categories, "Server category"] }, 2);
  const recovered = w.recoverPendingQueue({ workspace: { ...base, store: local }, baseStore: base.store, revision: 0, queue: [change(local, "Inventory")] }, server);
  assert.deepEqual(recovered.workspace.store.categories, ["General", "Server category", "Local category"]);
  assert.deepEqual(recovered.workspace.store.units, base.store.units);
  assert.deepEqual(recovered.workspace.store.heads, base.store.heads);
});

test("recovery rejects a revoked permission or different workspace", () => {
  const base = workspace(), local = contactStore(base.store);
  const cache = { workspace: { ...base, store: local }, baseStore: base.store, revision: 0, queue: [change(local)] };
  assert.throws(() => w.recoverPendingQueue(cache, { ...base, member: { ...actor, role: "member", modules: [] } }), /restore your Customers permission/);
  assert.throws(() => w.recoverPendingQueue(cache, { ...base, id: "other" }), /workspace that created/);
});


test("dropping a blocked head keeps an independent later change", () => {
  const base = workspace();
  const head = contactStore(base.store, "blocked-customer");
  const later = { ...head, categories: [...head.categories, "Independent category"] };
  const cache = {
    workspace: { ...base, store: later }, baseStore: base.store, revision: 0,
    queue: [change(head, "Customers", "blocked"), change(later, "Inventory", "category")],
  };
  const planned = w.planHeadDrop(cache, base);
  assert.deepEqual(planned.dropped.map(change => change.id), ["blocked"]);
  assert.equal(planned.cache.queue.length, 1);
  assert.deepEqual(planned.cache.workspace.store.categories, ["General", "Independent category"]);
  assert.equal(planned.cache.workspace.store.customers.length, 0);
});

test("automatic recovery keeps overlapping edits and does not loop on the same conflict", async () => {
  const base = workspace(contactStore(m.normalizeStore(m.emptyStore())));
  const local = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Local" })) };
  const remote = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Remote" })) };
  const saved = { workspace: { ...base, store: local }, baseStore: base.store, revision: 0, queue: [change(local)] };
  const d = device(saved, body => body ? response({ error: "Conflict" }, 409) : response(workspace(remote, 2)));
  await flush();
  assert.equal(d.requests.length, 2);
  assert.equal(d.render().cache.queue.length, 1);
  assert.equal(d.render().cache.workspace.store.customers[0].name, "Local");
  assert.match(d.render().syncStatus, /Conflict/);
  assert.match(d.render().syncError, /overlaps records changed on the server/);
  assert.equal(d.timers.length, 0);
});

test("an independent later change is moved ahead of a blocked change without copying blocked edits", () => {
  const base = workspace(contactStore(m.normalizeStore(m.emptyStore()), "shared"));
  const localConflict = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Local edit" })) };
  const laterIndependent = contactStore(localConflict, "independent");
  const remote = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Server edit" })) };
  const cache = {
    workspace: { ...base, store: laterIndependent }, baseStore: base.store, revision: 0,
    queue: [change(localConflict, "Customers", "blocked-edit"), change(laterIndependent, "Customers", "independent-add")],
  };
  const recovered = w.recoverIndependentPendingQueue(cache, workspace(remote, 4));
  assert.deepEqual(recovered.queue.map(item => item.id), ["independent-add", "blocked-edit"]);
  const outgoing = recovered.queue[0].store;
  assert.equal(outgoing.customers.find(c => c.id === "shared").name, "Server edit");
  assert.ok(outgoing.customers.some(c => c.id === "independent"));
  assert.deepEqual(recovered.blockedChangeIds, ["blocked-edit"]);
  assert.equal(recovered.workspace.store.customers.find(c => c.id === "shared").name, "Local edit");
});

test("sync posts an isolated later change and leaves the conflicting edit queued", async () => {
  const base = workspace(contactStore(m.normalizeStore(m.emptyStore()), "shared"));
  const localConflict = { ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Local edit" })) };
  const laterIndependent = contactStore(localConflict, "independent");
  let server = workspace({ ...base.store, customers: base.store.customers.map(c => ({ ...c, name: "Server edit" })) }, 2);
  const d = device({ workspace: { ...base, store: laterIndependent }, revision: 0, baseStore: base.store,
    queue: [change(localConflict, "Customers", "blocked-edit"), change(laterIndependent, "Customers", "independent-add")] }, body => {
    if (!body) return response(server);
    if (body.revision !== server.revision) return response({ error: "Conflict", reason: "revision-mismatch" }, 409);
    const submitted = body.changes[0];
    assert.equal(submitted.id, "independent-add");
    assert.equal(submitted.store.customers.find(c => c.id === "shared").name, "Server edit");
    assert.ok(submitted.store.customers.some(c => c.id === "independent"));
    server = workspace(submitted.store, server.revision + 1);
    return response({ ...server, accepted: [submitted.id] });
  });
  await flush();
  while (d.timers.length) { d.timers.shift()(); await flush(); }
  assert.equal(server.store.customers.find(c => c.id === "shared").name, "Server edit");
  assert.ok(server.store.customers.some(c => c.id === "independent"));
  assert.deepEqual(d.render().cache.queue.map(item => item.id), ["blocked-edit"]);
  assert.deepEqual(d.render().cache.blockedChangeIds, ["blocked-edit"]);
  assert.equal(d.render().syncStatus, "Conflict · other changes need review");
});

test("a later change that requires a blocked record stays blocked with it", () => {
  const base = workspace();
  const product = { id: "parent-product", name: "Parent", sku: "PARENT", barcode: "", category: "Fabric", cost: 10, price: 20, low: 0, unit: "piece" };
  const localFirst = m.saveProduct(base.store, product);
  const localSecond = m.saveProduct(localFirst, { ...product, id: "dependent-variant", name: "Variant", sku: "VARIANT", variantOf: product.id });
  const serverProduct = { ...product, id: "server-product", name: "Server product" };
  const server = workspace(m.saveProduct(base.store, serverProduct), 2);
  const cache = {
    workspace: { ...base, store: localSecond }, baseStore: base.store, revision: 0,
    queue: [change(localFirst, "Inventory", "blocked-product"), change(localSecond, "Inventory", "dependent-variant")],
  };
  const recovered = w.recoverIndependentPendingQueue(cache, server);
  assert.deepEqual(recovered.queue.map(item => item.id), ["blocked-product", "dependent-variant"]);
  assert.deepEqual(recovered.blockedChangeIds, ["blocked-product", "dependent-variant"]);
  assert.equal(recovered.workspace.store.products.find(p => p.id === product.id).name, "Parent");
  assert.ok(recovered.workspace.store.products.some(p => p.id === "dependent-variant"));
});

test("automatic recovery retries a rapidly changing server up to three times", async () => {
  const base = workspace(), local = contactStore(base.store);
  const d = device({ workspace: { ...base, store: local }, baseStore: base.store, revision: 0, queue: [change(local)] }, body => body ? response({ error: "Conflict" }, 409) : response(workspace(base.store, 2)));
  await flush();
  while (d.timers.length) { d.timers.shift()(); await flush(); }
  assert.equal(d.requests.length, 7); // four sync attempts, with three intervening snapshots
  assert.equal(d.requests.filter(Boolean).length, 4);
  assert.equal(d.render().cache.queue.length, 1);
  assert.equal(d.render().cache.revision, 2);
  assert.match(d.render().syncStatus, /Conflict/);
  assert.equal(d.timers.length, 0);
});

test("automatic recovery keeps new changes saved while fetching the latest records", async () => {
  const base = workspace(), local = contactStore(base.store, "first");
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let server = workspace(base.store, 2);
  const d = device({ workspace: { ...base, store: local }, baseStore: base.store, revision: 0, queue: [change(local)] }, body => {
    if (!body) return pending;
    if (body.revision !== server.revision) return response({ error: "Conflict" }, 409);
    server = workspace(body.changes[0].store, server.revision + 1);
    return response({ ...server, accepted: [body.changes[0].id] });
  });
  await flush();
  d.render().commit(contactStore(local, "second"), "Customers", "Second saved");
  release(response(server));
  await flush();
  assert.ok(d.render().cache.queue.some(c => c.action === "Second saved") || d.render().cache.workspace.store.customers.some(c => c.id === "second"));
  assert.equal(d.render().cache.workspace.store.customers.length, 2);
  for (let i = 0; i < 5; i++) {
    await flush();
    while (d.timers.length) { d.timers.shift()(); await flush(); }
  }
  assert.equal(d.render().cache.queue.length, 0);
  assert.equal(server.store.customers.length, 2);
});

test("partner names sync as Accounts Heads changes and survive recovery", () => {
  const base = workspace();
  const local = { ...base.store, partnerNames: ["Local partner"] };
  assert.doesNotThrow(() => w.prepareSyncChange(base.store, change(local, "Accounts Heads"), { actor, occurredAt: now }));
  const server = workspace({ ...base.store, partnerNames: ["Server partner"] }, 2);
  const recovered = w.recoverPendingQueue({ workspace: { ...base, store: local }, baseStore: base.store, revision: 0, queue: [change(local, "Accounts Heads")] }, server);
  assert.deepEqual(recovered.workspace.store.partnerNames, ["Server partner", "Local partner"]);
  assert.throws(() => w.prepareSyncChange(base.store, change(local, "Customers"), { actor, occurredAt: now }), /cannot update partner names/);
});
