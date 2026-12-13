const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const files = new Map();
const local = new Map();
const database = {
  createObjectStore() {},
  transaction() {
    return { objectStore() {
      return {
        put(value, key) { const request = {}; queueMicrotask(() => { files.set(key, value); request.onsuccess?.(); }); return request; },
        get(key) { const request = {}; queueMicrotask(() => { request.result = files.get(key); request.onsuccess?.(); }); return request; },
        delete(key) { const request = {}; queueMicrotask(() => { files.delete(key); request.onsuccess?.(); }); return request; },
      };
    } };
  },
  close() {},
};
global.indexedDB = { open() {
  const request = { result: database };
  queueMicrotask(() => { request.onupgradeneeded?.(); request.onsuccess?.(); });
  return request;
} };
global.localStorage = { getItem: key => local.get(key) ?? null, setItem: (key, value) => local.set(key, value) };
global.navigator = { onLine: false, locks: { request: async (_name, callback) => callback() } };
const client = require(path.join(process.env.STOCKWELL_TEST_DIR, "attachment-client.js"));
const { canAccessAttachment, canDeleteAttachment } = require(path.join(process.env.STOCKWELL_TEST_DIR, "attachments.js"));

test("attachment downloads require module access and an exact saved record reference", () => {
  const expenseKey = "workspace/expense/expense-1/file-1";
  const purchaseKey = "workspace/purchase/purchase-1/file-2";
  const store = {
    expenses: [{ attachments: [{ key: expenseKey }] }],
    purchases: [{ attachments: [{ key: purchaseKey }] }],
  };
  const inventoryOnly = { role: "member", modules: ["Inventory"] };
  assert.equal(canAccessAttachment(inventoryOnly, store, expenseKey), false);
  assert.equal(canAccessAttachment(inventoryOnly, store, purchaseKey), false);
  assert.equal(canAccessAttachment({ role: "member", modules: ["Expenses"] }, store, expenseKey), true);
  assert.equal(canAccessAttachment({ role: "member", modules: ["Purchases"] }, store, purchaseKey), true);
  assert.equal(canAccessAttachment({ role: "member", modules: ["Expenses"] }, store, "workspace/expense/other/file-3"), false);
  assert.equal(canAccessAttachment({ role: "owner", modules: [] }, store, expenseKey), true);
  assert.equal(canAccessAttachment({ role: "owner", modules: [] }, store, "workspace/expense/other/file-3"), false);
  assert.equal(canAccessAttachment({ role: "owner", modules: [] }, store, "workspace/expense/expense-1/file-1/extra"), false);
  assert.equal(canDeleteAttachment(inventoryOnly, store, "workspace", "workspace/expense/expense-1/file-1"), false);
  assert.equal(canDeleteAttachment({ role: "member", modules: ["Expenses"] }, store, "workspace", expenseKey), false);
  assert.equal(canDeleteAttachment({ role: "member", modules: ["Expenses"] }, store, "workspace", "workspace/expense/unsaved/file-3"), true);
  assert.equal(canDeleteAttachment({ role: "member", modules: ["Expenses"] }, store, "other-workspace", "workspace/expense/unsaved/file-3"), false);
  assert.equal(canDeleteAttachment({ role: "owner", modules: [] }, store, "workspace", expenseKey), true);
});

test("offline attachment retries are single-flight and retain files until acknowledged", async () => {
  const file = new File(["receipt"], "receipt.pdf", { type: "application/pdf" });
  const identity = { workspaceId: "workspace", actorId: "actor" };
  const pending = await client.uploadAttachment(file, "expense", "expense-1", identity);
  navigator.onLine = true;
  let requests = 0;
  global.fetch = async (url, _options) => {
    requests++;
    if (url === "/api/attachments") return { ok: true, json: async () => ({ id: "server-id", key: "workspace/expense/expense-1/stable", uploadUrl: "https://storage.test/upload" }) };
    return { ok: true };
  };
  const [first, second] = await Promise.all([client.retryAttachmentQueue(undefined, identity), client.retryAttachmentQueue(undefined, identity)]);
  assert.equal(requests, 2);
  assert.equal(first[0].key, second[0].key);
  assert.equal(files.has(pending.id), true);
  assert.equal(JSON.parse(local.get("stockwell.pending-attachments")).length, 1);

  await assert.rejects(client.retryAttachmentQueue(async () => { throw new Error("workspace storage full"); }, identity), /workspace storage full/);
  assert.equal(files.has(pending.id), true);
  await client.acknowledgeAttachmentQueue([pending.id]);
  assert.equal(files.has(pending.id), false);
  assert.deepEqual(JSON.parse(local.get("stockwell.pending-attachments")), []);
});

test("concurrent offline enqueues and acknowledgements preserve unrelated queue entries", async () => {
  navigator.onLine = false;
  const identity = { workspaceId: "workspace", actorId: "actor" };
  const [first, second] = await Promise.all([
    client.uploadAttachment(new File(["one"], "one.pdf", { type: "application/pdf" }), "expense", "expense-1", identity),
    client.uploadAttachment(new File(["two"], "two.pdf", { type: "application/pdf" }), "expense", "expense-2", identity),
  ]);
  assert.deepEqual(JSON.parse(local.get("stockwell.pending-attachments")).map(entry => entry.pendingId).sort(), [first.id, second.id].sort());
  await Promise.all([client.acknowledgeAttachmentQueue([first.id]), client.acknowledgeAttachmentQueue([second.id])]);
  assert.deepEqual(JSON.parse(local.get("stockwell.pending-attachments")), []);
  assert.equal(files.has(first.id) || files.has(second.id), false);
});

test("a failed save removes an online upload that was never attached to a record", async () => {
  navigator.onLine = true;
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push([url, options.method || "GET", options.headers]);
    if (url === "/api/attachments") return { ok: true, json: async () => ({ id: "online-id", key: "workspace/expense/new-expense/online-id", uploadUrl: "https://storage.test/upload" }) };
    if (url === "https://storage.test/upload") return { ok: true };
    return { ok: true, json: async () => ({ ok: true }) };
  };
  await assert.rejects(client.uploadAndSaveAttachment(
    new File(["receipt"], "receipt.pdf", { type: "application/pdf" }),
    "expense",
    "new-expense",
    async () => { throw new Error("workspace save failed"); },
  ), /workspace save failed/);
  assert.deepEqual(calls.map(call => call[1]), ["POST", "PUT", "DELETE"]);
  assert.equal(calls[1][2]["If-None-Match"], "*");
});

test("a failed save discards an offline attachment queue item and its local file", async () => {
  navigator.onLine = false;
  let pendingId;
  await assert.rejects(client.uploadAndSaveAttachment(
    new File(["receipt"], "offline.pdf", { type: "application/pdf" }),
    "expense",
    "offline-expense-2",
    async attachment => { pendingId = attachment.id; throw new Error("workspace save failed"); },
    { workspaceId: "workspace", actorId: "actor" },
  ), /workspace save failed/);
  assert.equal(files.has(pendingId), false);
  assert.deepEqual(JSON.parse(local.get("stockwell.pending-attachments")), []);
});

test("reconnect never uploads queued files before checking the active workspace and actor", async () => {
  navigator.onLine = false;
  const original = { workspaceId: "workspace-a", actorId: "actor-a" };
  const file = new File(["private receipt"], "receipt.pdf", { type: "application/pdf" });
  const pending = await client.uploadAttachment(file, "expense", "expense-1", original);
  let requests = 0;
  global.fetch = async () => { requests++; throw new Error("Unexpected upload"); };
  navigator.onLine = true;
  try {
    await client.retryAttachmentQueue(undefined, { workspaceId: "workspace-b", actorId: "actor-b" });
    assert.equal(requests, 0);
    assert.equal(files.has(pending.id), true);
  } finally {
    await client.acknowledgeAttachmentQueue([pending.id]);
  }
});

test("a lost save response does not delete a file the server already attached", async () => {
  navigator.onLine = true;
  const key = "workspace/expense/expense-1/file-1";
  const objects = new Set();
  let savedRecord;
  global.fetch = async (_url, { method }) => {
    if (method === "POST") return { ok: true, json: async () => ({ id: "file-1", key, uploadUrl: "https://storage.test/upload" }) };
    if (method === "PUT") { objects.add(key); return { ok: true }; }
    if (method === "DELETE") { objects.delete(key); return { ok: true, json: async () => ({ ok: true }) }; }
    throw new Error("Unexpected request");
  };
  await assert.rejects(client.uploadAndSaveAttachment(
    new File(["receipt"], "receipt.pdf", { type: "application/pdf" }), "expense", "expense-1",
    async attachment => {
      savedRecord = { attachments: [attachment] };
      throw new TypeError("Failed to fetch");
    },
  ), /Failed to fetch/);
  assert.equal(objects.has(savedRecord.attachments[0].key), true);
});

for (const [label, identity] of [
  ["another actor in the same workspace", { workspaceId: "original-workspace", actorId: "other-actor" }],
  ["the same actor in another workspace", { workspaceId: "other-workspace", actorId: "original-actor" }],
]) {
  test(`attachment retry skips ${label}`, async () => {
    navigator.onLine = false;
    const pending = await client.uploadAttachment(
      new File(["receipt"], "receipt.pdf", { type: "application/pdf" }),
      "expense", "expense-1", { workspaceId: "original-workspace", actorId: "original-actor" },
    );
    const requests = [];
    global.fetch = async url => { requests.push(url); throw new Error("Unexpected upload"); };
    navigator.onLine = true;
    try {
      await client.retryAttachmentQueue(undefined, identity);
      assert.deepEqual(requests, []);
    } finally {
      await client.acknowledgeAttachmentQueue([pending.id]);
    }
  });
}

test("a legacy attachment without identity stays on the device during retry", async () => {
  const id = "legacy-attachment";
  files.set(id, new File(["receipt"], "legacy.pdf", { type: "application/pdf" }));
  local.set("stockwell.pending-attachments", JSON.stringify([{ pendingId: id, recordType: "expense", recordId: "expense-1" }]));
  navigator.onLine = true;
  try {
    await client.retryAttachmentQueue(undefined, { workspaceId: "workspace", actorId: "actor" });
    assert.equal(files.has(id) && JSON.parse(local.get("stockwell.pending-attachments"))[0]?.pendingId, id);
  } finally {
    await client.acknowledgeAttachmentQueue([id]);
  }
});
