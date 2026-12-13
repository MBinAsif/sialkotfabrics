import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { balance, emptyStore, recordPayment, recordReturn, recordStockTransfer, recordTrade, refundContactCredit, saveContact, saveInventoryLocation, stockAt, today, type Store } from "../lib/stockwell/model";
import { correctTrade, closeDay, saveExpense, updateDraft } from "../lib/stockwell/operations";
import { validateRecoveryBackup } from "../lib/stockwell/recovery";

test("document numbering migration seeds active and archived legacy references without rewriting stores", async () => {
  const adminURL = process.env.STOCKWELL_TEST_DATABASE_URL || "postgresql://localhost/postgres";
  const endpoint = new URL(adminURL);
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(endpoint.hostname), "integration tests must use a local PostgreSQL endpoint");
  const admin = new Client({ connectionString: adminURL });
  await admin.connect();
  const name = `stockwell_migration_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE "${name}"`);
  const targetURL = new URL(adminURL); targetURL.pathname = `/${name}`;
  const client = new Client({ connectionString: targetURL.toString() });
  try {
    await client.connect();
    // Build a representative legacy database using the repository's actual 001-003 migrations.
    await client.query("CREATE TABLE users (id TEXT PRIMARY KEY)");
    for (const file of ["001-workspace.sql", "002-event-location.sql", "003-deleted-records.sql"]) {
      await client.query(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    }
    await client.query("CREATE TABLE stockwell_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
    await client.query("INSERT INTO stockwell_migrations(id) VALUES('001-workspace.sql'),('002-event-location.sql'),('003-deleted-records.sql')");
    const sialkot = { invoices: [{ number: "INV-00058" }, { number: "INV-00059" }, { number: "SL-00007", status: "draft" }], purchases: [{ number: "PUR-00060" }, { number: "PRO-00003", status: "draft" }] };
    const demo = { invoices: [{ number: "INV-00003" }, { number: "INV-00004" }], purchases: [{ number: "PUR-00001" }, { number: "PUR-00002" }] };
    await client.query("INSERT INTO users(id) VALUES('sialkot-owner'),('demo-owner')");
    await client.query("INSERT INTO workspaces(id,name,owner,store) VALUES($1,'Sialkot Fabrics','sialkot-owner',$2),($3,'Demo Store','demo-owner',$4)", ["sialkot-fixture", JSON.stringify(sialkot), "demo-fixture", JSON.stringify(demo)]);
    await client.query("INSERT INTO deleted_records(workspace,change_id,collection,record_id,record,actor,deleted_at) VALUES($1,'legacy-archive','invoices','legacy-inv-61',$2::jsonb,'fixture',NOW()),($1,'legacy-archive','purchases','legacy-pur-64',$3::jsonb,'fixture',NOW())", ["sialkot-fixture", JSON.stringify({ number: "INV-00061" }), JSON.stringify({ number: "PUR-00064" })]);
    const migration = await readFile(new URL("../migrations/004-document-numbering.sql", import.meta.url), "utf8");
    await client.query(migration);
    const counters = await client.query("SELECT workspace,series,last_value FROM document_sequences ORDER BY workspace,series");
    assert.deepEqual(counters.rows, [
      { workspace: "demo-fixture", series: "official_bill", last_value: "4" },
      { workspace: "sialkot-fixture", series: "official_bill", last_value: "64" },
      { workspace: "sialkot-fixture", series: "purchase_draft", last_value: "3" },
      { workspace: "sialkot-fixture", series: "sales_draft", last_value: "7" },
    ]);
    assert.deepEqual((await client.query("SELECT id,store FROM workspaces ORDER BY id")).rows, [
      { id: "demo-fixture", store: JSON.stringify(demo) },
      { id: "sialkot-fixture", store: JSON.stringify(sialkot) },
    ]);
    await client.query("UPDATE document_sequences SET last_value=1 WHERE workspace='sialkot-fixture' AND series='official_bill'");
    await client.query(migration);
    assert.equal((await client.query("SELECT last_value FROM document_sequences WHERE workspace='sialkot-fixture' AND series='official_bill'")).rows[0].last_value, "64", "rerunning the additive seed must not lower a counter");
    assert.equal((await client.query("SELECT count(*) FROM document_number_reservations")).rows[0].count, "0");
  } finally {
    await client.end();
    await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

test("migration connection prefers explicit migration URL, then direct URL", async () => {
  const { configureMigrationConnection } = await import("../scripts/env");
  const previous = {
    database: process.env.DATABASE_URL,
    direct: process.env.DATABASE_URL_UNPOOLED,
    migration: process.env.DATABASE_MIGRATION_URL,
  };
  try {
    process.env.DATABASE_URL = "postgresql://pooled.example/db?sslmode=disable";
    process.env.DATABASE_URL_UNPOOLED = "postgresql://direct.example/db?sslmode=verify-full";
    delete process.env.DATABASE_MIGRATION_URL;
    configureMigrationConnection();
    assert.equal(process.env.DATABASE_URL, process.env.DATABASE_URL_UNPOOLED);

    process.env.DATABASE_MIGRATION_URL = "postgresql://migration.example/db?sslmode=verify-full";
    configureMigrationConnection();
    assert.equal(process.env.DATABASE_URL, process.env.DATABASE_MIGRATION_URL);

    delete process.env.DATABASE_MIGRATION_URL;
    process.env.DATABASE_URL = "postgresql://same.example:5433/db?sslmode=disable";
    process.env.DATABASE_URL_UNPOOLED = "postgresql://same.example:5433/db?sslmode=verify-full";
    configureMigrationConnection();
    assert.equal(process.env.DATABASE_URL, "postgresql://same.example:5433/db?sslmode=disable");
  } finally {
    if (previous.database === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous.database;
    if (previous.direct === undefined) delete process.env.DATABASE_URL_UNPOOLED;
    else process.env.DATABASE_URL_UNPOOLED = previous.direct;
    if (previous.migration === undefined) delete process.env.DATABASE_MIGRATION_URL;
    else process.env.DATABASE_MIGRATION_URL = previous.migration;
  }
});

test("P1 API controls and recoverable backup/restore", async t => {
  const adminURL = process.env.STOCKWELL_TEST_DATABASE_URL || "postgresql://localhost/postgres";
  const admin = new Client({ connectionString: adminURL });
  const name = `stockwell_p1_${randomUUID().replaceAll("-", "")}`;
  await admin.connect(); await admin.query(`CREATE DATABASE "${name}"`);
  const url = new URL(adminURL); url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.toString(); process.env.BETTER_AUTH_SECRET = "stockwell-p1-local-test-secret-at-least-32-characters"; process.env.BETTER_AUTH_URL = "http://localhost:3000";
  delete process.env.RESEND_API_KEY; delete process.env.RESEND_FROM; delete process.env.DISABLE_PUBLIC_SIGNUP;
  const server = await import("../lib/stockwell/server"), { migrate } = await import("../scripts/migrate"), { query, closeDatabase } = await import("../lib/stockwell/database");
  const { saveEmployee, saveProduct, saveHoliday } = await import("../lib/stockwell/model");
  const request = () => new Request("http://localhost:3000/api/workspace", { headers: { Origin: "http://localhost:3000" } });
  let owner: any, clerk: any, identity: any;
  const sync = async (user: any, store: Store, module: string, occurredAt = new Date().toISOString()) => {
    const current = await server.snapshot(owner);
    const change = { id: randomUUID(), actorId: user.id, occurredAt, module, action: `P1 ${module} change`, store };
    await server.mutate(user, { action: "sync", revision: current.revision, changes: [change] }); return change;
  };
  try {
    await migrate();
    owner = (await server.authenticate({ action: "signup", email: "p1-owner@example.test", password: "p1-owner-test-password", name: "Owner", storeName: "P1 Test Shop" }, request())).user;
    const invite = await server.mutate(owner, { action: "invite", email: "p1-clerk@example.test", modules: ["Inventory", "Billing", "Purchases", "Payments", "Expenses", "Reports", "Accounts Heads"] });
    clerk = (await server.authenticate({ action: "team-signup", email: "p1-clerk@example.test", password: "p1-clerk-test-password", name: "Clerk", invite: invite.invite }, request())).user;
    const w = await server.snapshot(owner); identity = w.id;
    const stocked = saveProduct(w.store, { id: "product", name: "Cloth", sku: "CLOTH", barcode: "", category: "General", cost: 5, price: 10, low: 0 }, 20);
    await sync(owner, stocked, "Inventory");
    await t.test("employee profiles and holidays stay private while member sync preserves them", async () => {
      const ownerBefore = await server.snapshot(owner);
      let employeeStore = saveEmployee(ownerBefore.store, { id: "private-employee", name: "Private employee", jobTitle: "Clerk", phone: "", mobile: "", address: "", monthlySalary: 50000, machineId: "M-01", active: true, notes: "" });
      employeeStore = saveHoliday(employeeStore, { id: "holiday", date: today(), name: "Test holiday", notes: "" });
      await sync(owner, employeeStore, "Employees");
      const memberSnapshot = await server.snapshot(clerk);
      assert.deepEqual(memberSnapshot.store.employees, []); assert.deepEqual(memberSnapshot.store.holidays, []);
      await assert.rejects(server.mutate(clerk, { action: "sync", revision: memberSnapshot.revision, changes: [{ id: randomUUID(), actorId: clerk.id, occurredAt: new Date().toISOString(), module: "Employees", action: "Forged employee edit", store: memberSnapshot.store }] }), /permission was revoked/);
      await sync(clerk, { ...memberSnapshot.store, categories: [...memberSnapshot.store.categories, "Member category"] }, "Inventory");
      const ownerAfter = await server.snapshot(owner);
      assert.deepEqual(ownerAfter.store.employees, employeeStore.employees); assert.deepEqual(ownerAfter.store.holidays, employeeStore.holidays);
    });
    await t.test("members cannot edit heads even when Accounts Heads is enabled", async () => {
      const before = await server.snapshot(owner);
      await assert.rejects(sync(clerk, { ...before.store, heads: [...before.store.heads, "Forged head"] }, "Accounts Heads"), /owner/);
      assert.equal((await server.snapshot(owner)).revision, before.revision);
    });
    await t.test("draft posting creates a walk-in and applies stock once", async () => {
      const before = await server.snapshot(owner);
      const draft = recordTrade(before.store, "Sale", { id: "bill", number: "", date: today(), contactId: "", lines: [{ productId: "product", qty: 2, price: 10, cost: 5 }], paid: 20, method: "Cash", head: "Sales", discount: 0, tax: 0, status: "draft", walkInName: "Walk-in Buyer", walkInPhone: "03001234567" });
      await sync(clerk, draft, "Billing");
      const { postTrade } = await import("../lib/stockwell/operations");
      const posted = postTrade((await server.snapshot(owner)).store, "Sale", "bill");
      const change = await sync(owner, posted, "Billing");
      const current = await server.snapshot(owner);
      assert.equal(current.store.customers.length, 1); assert.equal(current.store.movements.length, 2);
      await server.mutate(owner, { action: "sync", revision: current.revision - 1, changes: [change] });
      assert.equal((await server.snapshot(owner)).store.movements.length, 2);
    });
    await t.test("persistent draft counters survive deletion and official sale/purchase postings share one sequence", async () => {
      const { deleteDraft, postTrade } = await import("../lib/stockwell/operations");
      let current = await server.snapshot(owner);
      const saleDraft = recordTrade(current.store, "Sale", { id: "number-sale-deleted", number: "", date: today(), contactId: "", lines: [{ productId: "product", qty: 1, price: 10, cost: 5 }], paid: 10, method: "Cash", head: "Sales", discount: 0, tax: 0, status: "draft", walkInName: "Draft buyer" });
      await sync(owner, saleDraft, "Billing"); current = await server.snapshot(owner);
      const assignedSaleDraft = current.store.invoices.find(item => item.id === "number-sale-deleted")!;
      assert.equal(assignedSaleDraft.number, "SL-00002");
      await sync(owner, deleteDraft(current.store, "Sale", assignedSaleDraft.id, { id: owner.id, role: "owner" }), "Billing");
      current = await server.snapshot(owner);
      const nextSale = recordTrade(current.store, "Sale", { ...saleDraft.invoices[0], id: "number-sale-next", number: "", status: "draft" });
      await sync(owner, nextSale, "Billing"); current = await server.snapshot(owner);
      const reservedSale = current.store.invoices.find(item => item.id === "number-sale-next")!;
      assert.equal(reservedSale.number, "SL-00003");

      const supplierStore = { ...current.store, suppliers: [...current.store.suppliers, { id: "number-supplier", name: "Number supplier", phone: "", address: "", email: "" }] };
      await sync(owner, supplierStore, "Suppliers"); current = await server.snapshot(owner);
      const purchaseBase = current.store;
      const purchaseDraft = recordTrade(purchaseBase, "Purchase", { id: "number-purchase-deleted", number: "", date: today(), contactId: "number-supplier", lines: [{ productId: "product", qty: 1, price: 8, cost: 8 }], paid: 0, method: "Cash", head: "Purchases", discount: 0, tax: 0, status: "draft" });
      await sync(owner, purchaseDraft, "Purchases"); current = await server.snapshot(owner);
      const assignedPurchaseDraft = current.store.purchases.find(item => item.id === "number-purchase-deleted")!;
      assert.equal(assignedPurchaseDraft.number, "PRO-00001");
      await sync(owner, deleteDraft(current.store, "Purchase", assignedPurchaseDraft.id, { id: owner.id, role: "owner" }), "Purchases"); current = await server.snapshot(owner);
      const nextPurchase = recordTrade(current.store, "Purchase", { ...purchaseDraft.purchases[0], id: "number-purchase-next", number: "", status: "draft" });
      await sync(owner, nextPurchase, "Purchases"); current = await server.snapshot(owner);
      assert.equal(current.store.purchases.find(item => item.id === "number-purchase-next")!.number, "PRO-00002");

      const postedSale = postTrade(current.store, "Sale", "number-sale-next");
      await sync(owner, postedSale, "Billing"); current = await server.snapshot(owner);
      const saleNumber = current.store.invoices.find(item => item.id === "number-sale-next")!.number;
      assert.equal(saleNumber, "INV-00002");
      const postedPurchase = postTrade(current.store, "Purchase", "number-purchase-next");
      const acceptedPurchaseChange = await sync(owner, postedPurchase, "Purchases"); current = await server.snapshot(owner);
      assert.equal(current.store.purchases.find(item => item.id === "number-purchase-next")!.number, "PUR-00003");
      const duplicate = await server.mutate(owner, { action: "sync", revision: current.revision - 1, changes: [acceptedPurchaseChange] });
      assert.ok(duplicate.accepted.includes(acceptedPurchaseChange.id));
      assert.equal((await server.snapshot(owner)).store.purchases.find(item => item.id === "number-purchase-next")!.number, "PUR-00003");

      current = await server.snapshot(owner);
      const concurrentA = recordTrade(current.store, "Sale", { ...saleDraft.invoices[0], id: "number-concurrent-a", number: "", status: "draft" });
      const concurrentB = recordTrade(current.store, "Sale", { ...saleDraft.invoices[0], id: "number-concurrent-b", number: "", status: "draft" });
      const eventA = { id: "number-concurrent-event-a", actorId: owner.id, occurredAt: new Date().toISOString(), module: "Billing", action: "Concurrent draft A", store: concurrentA };
      const eventB = { id: "number-concurrent-event-b", actorId: owner.id, occurredAt: new Date().toISOString(), module: "Billing", action: "Concurrent draft B", store: concurrentB };
      const race = await Promise.allSettled([
        server.mutate(owner, { action: "sync", revision: current.revision, changes: [eventA] }),
        server.mutate(owner, { action: "sync", revision: current.revision, changes: [eventB] }),
      ]);
      assert.equal(race.filter(result => result.status === "fulfilled").length, 1);
      const winner = race[0].status === "fulfilled" ? "number-concurrent-a" : "number-concurrent-b";
      const loser = winner === "number-concurrent-a" ? concurrentB.invoices.find(item => item.id === "number-concurrent-b")! : concurrentA.invoices.find(item => item.id === "number-concurrent-a")!;
      current = await server.snapshot(owner);
      const rebasedLoser = recordTrade(current.store, "Sale", { ...loser, number: "", status: "draft" });
      await sync(owner, rebasedLoser, "Billing"); current = await server.snapshot(owner);
      const concurrentNumbers = ["number-concurrent-a", "number-concurrent-b"].map(id => current.store.invoices.find(item => item.id === id)!.number);
      assert.equal(new Set(concurrentNumbers).size, 2);
      // A durable counter can be ahead of the numbers in a device snapshot.
      await query("UPDATE document_sequences SET last_value=40 WHERE workspace=$1 AND series='official_bill'", [identity]);
      const movementIds = new Set(current.store.movements.map(move => move.id));
      const pendingPost = postTrade(current.store, "Sale", winner);
      await sync(owner, pendingPost, "Billing");
      const confirmed = await server.snapshot(owner);
      assert.equal(confirmed.store.invoices.find(item => item.id === winner)?.number, "INV-00041");
      assert.deepEqual(confirmed.store.movements.filter(move => !movementIds.has(move.id)).map(move => move.reference), ["INV-00041"]);

    });
    await t.test("direct bill edits reject; owner corrections retain complete before/after history", async () => {
      const before = await server.snapshot(owner), bill = before.store.invoices[0];
      await assert.rejects(sync(clerk, { ...before.store, invoices: [{ ...bill, paid: 0 }] }, "Billing"), /locked|owner/);
      const corrected = correctTrade(before.store, "Sale", { ...bill, paid: 10 }, "Wrong paid amount", { id: owner.id, role: "owner" });
      await sync(owner, corrected, "Billing");
      const current = await server.snapshot(owner);
      assert.equal((current.store.corrections || []).length, 1);
      assert.ok(current.audit[0].records.includes('"before"'));
      assert.ok(current.audit[0].records.includes('"after"'));
    });
    await t.test("late offline expense stays rejected until owner reviews the original pending change", async () => {
      const before = await server.snapshot(owner), occurredAt = new Date(Date.now() - 5 * 86400000).toISOString();
      const store = saveExpense(before.store, { id: "offline-expense", date: today(new Date(occurredAt)), category: "General", head: "Expenses", amount: 1, method: "Cash", notes: "Created offline" }, { id: clerk.id, role: "member" }, occurredAt);
      const change = { id: randomUUID(), actorId: clerk.id, occurredAt, module: "Expenses", action: "Offline expense", store };
      await assert.rejects(server.mutate(clerk, { action: "sync", revision: before.revision, changes: [change] }), /owner review/);
      assert.equal((await server.snapshot(owner)).store.expenses.length, 0);
      await server.mutate(owner, { action: "approve-offline-expense", revision: before.revision, change, reason: "Reviewed original receipt" });
      await server.mutate(clerk, { action: "sync", revision: before.revision, changes: [change] });
      assert.equal((await server.snapshot(owner)).store.expenses.length, 1);
    });
    await t.test("daily close locks new writes and forged closing figures", async () => {
      const before = await server.snapshot(owner);
      const close = closeDay(before.store, today(), 9, "Test variance explanation", { id: owner.id, role: "owner", name: owner.name });
      const bill = before.store.invoices.find(item => item.id === "bill")!;
      const stagedPayment = recordPayment(before.store, { id: "payment-blocked-by-close", date: today(), kind: "Customer", contactId: bill.contactId, tradeId: bill.id, amount: 1, method: "Cash", head: "Customer payments", notes: "Must be rejected while closed" }).payments.at(-1)!;
      await sync(owner, close, "Closing");
      await assert.rejects(sync(clerk, { ...close, expenses: [...close.expenses, { id: "blocked", date: today(), category: "General", head: "Expenses", amount: 1, method: "Cash", notes: "", createdAt: new Date().toISOString() }] }, "Expenses"), /closed/);
      const locked = (await server.snapshot(owner)).store;
      const beforePaymentCount = locked.payments.length;
      const forgedSettlement = { ...locked, payments: [...locked.payments, stagedPayment] };
      await assert.rejects(sync(owner, forgedSettlement, "Payments"), /closed/);
      assert.equal((await server.snapshot(owner)).store.payments.length, beforePaymentCount, "a failed closed-date settlement must not persist");
      const { reopenDay } = await import("../lib/stockwell/operations");
      const afterClose = await server.snapshot(owner);
      await sync(owner, reopenDay(afterClose.store, close.dailyCloses![0].id, "QA reopening", { id: owner.id, role: "owner" }), "Closing");
    });
    await t.test("complete backup exceeds the UI audit limit; restore is owner-only and creates recovery points", async () => {
      await query(`INSERT INTO events(id,workspace,actor,module,action,records,"occurredAt","receivedAt","emailStatus") SELECT 'qa-p1-'||n::text,$1,'QA','Billing','QA event','{}',$2,$2,'sent' FROM generate_series(1,325) n`, [identity, new Date().toISOString()]);
      const snapshot = await server.snapshot(owner); assert.equal(snapshot.audit.length, 300);
      const { backup } = await server.mutate(owner, { action: "backup" }); assert.ok(backup); assert.ok(backup.audit.length > 325);
      await validateRecoveryBackup(backup, identity);
      await assert.rejects(server.mutate(clerk, { action: "backup" }), /owner/);
      await assert.rejects(server.mutate(clerk, { action: "restore", revision: snapshot.revision, backup, confirmation: snapshot.name, reason: "Test" }), /owner/);
      await assert.rejects(server.mutate(owner, { action: "restore", revision: snapshot.revision - 1, backup, confirmation: snapshot.name, reason: "Test" }), /changed/);
      await assert.rejects(server.mutate(owner, { action: "restore", revision: snapshot.revision, backup, confirmation: "wrong", reason: "Test" }), /exact/);
      const current = await server.snapshot(owner), expense = saveExpense(current.store, { id: "new-expense", date: today(), category: "General", head: "Expenses", amount: 1, method: "Cash", notes: "After backup" }, { id: owner.id, role: "owner" });
      await sync(owner, expense, "Expenses", expense.expenses.at(-1)!.createdAt!);
      const revision = (await server.snapshot(owner)).revision;
      await query("DELETE FROM events WHERE workspace=$1 AND id=$2", [identity, "qa-p1-1"]);
      await server.mutate(owner, { action: "restore", revision, backup, confirmation: snapshot.name, reason: "QA restore" });
      const restored = await server.snapshot(owner);
      assert.equal(restored.store.expenses.length, backup.store.expenses.length);
      assert.equal(restored.revision, revision + 1);
      const full = (await server.mutate(owner, { action: "backup" })).backup; assert.ok(full);
      assert.ok(full.audit.length > backup.audit.length);
      assert.ok(full.audit.some((a: any) => a.id === "qa-p1-1" && a.emailStatus === "sent"));
      const point = full.audit.find((event: any) => event.action === "Pre-restore safety snapshot");
      assert.ok(point); assert.equal(JSON.parse(point.records).store.expenses.length, expense.expenses.length);
      const recovered = (await server.mutate(owner, { action: "backup-recovery", eventId: point.id })).backup; assert.ok(recovered);
      assert.equal(recovered.store.expenses.length, expense.expenses.length);
      await validateRecoveryBackup(recovered, identity);
    });
    await t.test("development cleanup is development-only, owner-only, confirmed, recoverable, and returns a fresh cache", async () => {
      const before = await server.snapshot(owner);
      assert.ok(before.store.products.length);
      const mutableEnvironment = process.env as Record<string, string | undefined>;
      const originalEnvironment = mutableEnvironment.NODE_ENV;
      try {
        mutableEnvironment.NODE_ENV = "production";
        await assert.rejects(server.mutate(owner, { action: "development-reset", confirmation: before.name, revision: before.revision }), /development server/);
        mutableEnvironment.NODE_ENV = "development";
        await assert.rejects(server.mutate(clerk, { action: "development-reset", confirmation: before.name, revision: before.revision }), /workspace admin/);
        await assert.rejects(server.mutate(owner, { action: "development-reset", confirmation: "wrong", revision: before.revision }), /exact workspace name/);
        await assert.rejects(server.mutate(owner, { action: "development-reset", confirmation: before.name, revision: before.revision - 1 }), /Workspace changed/);
        const result = await server.mutate(owner, { action: "development-reset", confirmation: before.name, revision: before.revision });
        assert.equal(result.workspace.revision, before.revision + 1);
        assert.deepEqual(result.workspace.store.products, []);
        assert.deepEqual(result.workspace.store.expenses, []);
        assert.equal(result.queue.length, 0);
        assert.equal(result.workspace.name, before.name);
        const visibleSummary = result.workspace.audit.find((event: any) => event.action === "Development workspace records cleared");
        assert.ok(visibleSummary);
        const persistedSummary = (await server.snapshot(owner)).audit.find((event: any) => event.id === visibleSummary.id);
        assert.ok(persistedSummary, "cleanup response must use the persisted event ID");
        const full = (await server.mutate(owner, { action: "backup" })).backup;
        const recoveryEvent = full.audit.find((event: any) => event.action === "Development cleanup pre-reset snapshot");
        assert.ok(recoveryEvent);
        assert.ok(JSON.parse(recoveryEvent.records).store.products.length);
        const recovered = (await server.mutate(owner, { action: "backup-recovery", eventId: recoveryEvent.id })).backup;
        assert.ok(recovered.store.products.length);
        await validateRecoveryBackup(recovered, identity);
      } finally {
        if (originalEnvironment === undefined) delete mutableEnvironment.NODE_ENV;
        else mutableEnvironment.NODE_ENV = originalEnvironment;
      }
    });
    await t.test("hidden notifications retain sync receipts, workspace data and backup recovery", async () => {
      const before = await server.snapshot(owner);
      const visible = before.audit.find((event: any) => event.action === "Development workspace records cleared");
      assert.ok(visible);
      const receipt = await query('SELECT records FROM events WHERE id=$1 AND workspace=$2', [visible.id, identity]);
      await query('UPDATE events SET "notificationHidden"=TRUE WHERE id=$1 AND workspace=$2', [visible.id, identity]);
      const after = await server.snapshot(owner);
      assert.equal(after.revision, before.revision);
      assert.deepEqual(after.store, before.store);
      assert.ok(!after.audit.some((event: any) => event.id === visible.id));
      const preserved = await query('SELECT records FROM events WHERE id=$1 AND workspace=$2', [visible.id, identity]);
      assert.equal(preserved.rows[0].records, receipt.rows[0].records);
      const backup = (await server.mutate(owner, {action:"backup"})).backup;
      assert.equal(backup.audit.find((event: any) => event.id === visible.id).notificationHidden, true);
      await validateRecoveryBackup(backup, identity);
      const syncReceipt = backup.audit.find((event: any) => event.action === "P1 Inventory change" && event.actor.includes(owner.email));
      assert.ok(syncReceipt);
      await query('UPDATE events SET "notificationHidden"=TRUE WHERE id=$1 AND workspace=$2', [syncReceipt.id, identity]);
      const staleStore = saveProduct(before.store, {id:"must-not-return",name:"Old offline product",sku:"STALE-REPLAY",barcode:"",category:"General",cost:1,price:2,low:0},0);
      const replay = await server.mutate(owner, {action:"sync",revision:before.revision,changes:[{id:syncReceipt.id,actorId:owner.id,module:"Inventory",action:"Old queued change",occurredAt:new Date().toISOString(),store:staleStore}]});
      assert.ok(replay.accepted.includes(syncReceipt.id));
      assert.equal(replay.revision,before.revision);
      assert.deepEqual(replay.store,before.store);
      // Simulate recovering missing history in this disposable integration DB.
      await query('DELETE FROM events WHERE id=$1 AND workspace=$2',[visible.id,identity]);
      const current=await server.snapshot(owner);
      await server.mutate(owner,{action:"restore",revision:current.revision,confirmation:current.name,reason:"Test hidden audit recovery",backup});
      const restored=(await query('SELECT "notificationHidden" FROM events WHERE id=$1 AND workspace=$2',[visible.id,identity])).rows[0];
      assert.equal(restored.notificationHidden,true);
      assert.ok(!(await server.snapshot(owner)).audit.some((event:any)=>event.id===visible.id));
    });
    await t.test("location transfers persist as matched movements and reject a forged pair", async () => {
      const before = await server.snapshot(owner);
      const { saveProduct: createProduct } = await import("../lib/stockwell/model");
      let store = createProduct(before.store, { id: "transfer-product", name: "Transfer item", sku: "TRANSFER", barcode: "", category: "General", cost: 5, price: 10, low: 0 }, 20);
      store = saveInventoryLocation(store, { id: "west", name: "West Store", active: true });
      await sync(owner, store, "Inventory");
      const latest = await server.snapshot(owner);
      const staleTransfer = recordStockTransfer(latest.store, { id: "stale-branch-transfer", date: today(), productId: "transfer-product", fromLocationId: "main", toLocationId: "west", qty: 15, reason: "Offline transfer from old stock snapshot" });
      const transfer = recordStockTransfer(latest.store, { id: "branch-transfer", date: today(), productId: "transfer-product", fromLocationId: "main", toLocationId: "west", qty: 6, reason: "Branch replenishment" });
      await sync(clerk, transfer, "Inventory");
      const accepted = await server.snapshot(owner);
      assert.equal(stockAt(accepted.store, "transfer-product", "main"), 14);
      assert.equal(stockAt(accepted.store, "transfer-product", "west"), 6);
      assert.equal(accepted.store.stockTransfers?.length, 1);
      await assert.rejects(server.mutate(clerk, { action: "sync", revision: latest.revision, changes: [{ id: randomUUID(), actorId: clerk.id, occurredAt: new Date().toISOString(), module: "Inventory", action: "Stale offline location transfer", store: staleTransfer }] }), (error: any) => error.status === 409);
      assert.equal(stockAt((await server.snapshot(owner)).store, "transfer-product", "main"), 14);
      const forged = { ...accepted.store, movements: accepted.store.movements.filter(movement => movement.id !== accepted.store.stockTransfers?.[0].inMovementId) };
      await assert.rejects(sync(clerk, forged, "Inventory"), /two linked movements/);
    });
    await t.test("customer and supplier profile refunds require Payments at the server boundary", async () => {
      for (const kind of ["Customer", "Supplier"] as const) {
        const isSupplier = kind === "Supplier", contactId = `profile-refund-${kind.toLowerCase()}`;
        let current = await server.snapshot(owner);
        const contactStore = saveContact(current.store, kind, { id: contactId, name: `Profile refund ${kind}`, phone: "", address: "", email: "" });
        await sync(owner, contactStore, isSupplier ? "Suppliers" : "Customers");
        current = await server.snapshot(owner);
        const productId = `${contactId}-product`;
        const productStore = saveProduct(current.store, { id: productId, name: `Profile refund ${kind} product`, sku: `${kind}-PROFILE-REFUND`, barcode: "", category: "General", cost: 5, price: 10, low: 0 }, 10);
        await sync(owner, productStore, "Inventory");
        current = await server.snapshot(owner);
        const billStore = recordTrade(current.store, isSupplier ? "Purchase" : "Sale", {
          id: `${contactId}-bill`, number: "", date: today(), contactId,
          lines: [{ productId, qty: 2, price: 10, cost: 5 }],
          discount: 0, tax: 0, paid: 20, method: "Cash", head: isSupplier ? "Purchases" : "Sales",
        });
        await sync(owner, billStore, isSupplier ? "Purchases" : "Billing");
        current = await server.snapshot(owner);
        const billId = `${contactId}-bill`;
        const returned = recordReturn(current.store, {
          id: `${contactId}-return`, date: today(), kind: isSupplier ? "Purchase return" : "Sales return",
          tradeId: billId, productId, qty: 1, amount: 10, cost: 5, reason: "Profile refund module test",
        });
        await sync(owner, returned, "Returns & Damage");
        current = await server.snapshot(owner);
        const refund = refundContactCredit(current.store, kind, contactId, 5, "Cash", isSupplier ? "Supplier payments" : "Customer payments", today(), "Contact profile refund", `trade:${billId}`);
        const changeId = randomUUID(), occurredAt = new Date().toISOString();
        const wrongModule = isSupplier ? "Suppliers" : "Customers";
        await assert.rejects(server.mutate(owner, { action: "sync", revision: current.revision, changes: [{ id: changeId, actorId: owner.id, occurredAt, module: wrongModule, action: "Contact profile refund", store: refund }] }), /cannot change those records.*payments/i);
        assert.equal((await server.snapshot(owner)).store.payments.filter(payment => payment.contactId === contactId && payment.amount < 0).length, 0);
        const acceptedId = randomUUID();
        const accepted = await server.mutate(owner, { action: "sync", revision: current.revision, changes: [{ id: acceptedId, actorId: owner.id, occurredAt, module: "Payments", action: "Contact profile refund", store: refund }] });
        assert.ok(accepted.accepted.includes(acceptedId));
        assert.equal((await server.snapshot(owner)).store.payments.filter(payment => payment.contactId === contactId && payment.amount < 0).length, 1);
      }
    });
    await t.test("competing refunds for one credit source accept one winner and make retries idempotent", async () => {
      let before = await server.snapshot(owner);
      const contactStore = saveContact(before.store, "Customer", { id: "refund-race-customer", name: "Refund race customer", phone: "", address: "", email: "" });
      await sync(owner, contactStore, "Customers");
      before = await server.snapshot(owner);
      const raceProduct = saveProduct(before.store, { id: "refund-race-product", name: "Refund race item", sku: "REFUND-RACE", barcode: "", category: "General", cost: 5, price: 10, low: 0 }, 5);
      await sync(owner, raceProduct, "Inventory");
      before = await server.snapshot(owner);
      const sale = recordTrade(before.store, "Sale", { id: "refund-race-invoice", number: "", date: today(), contactId: "refund-race-customer", lines: [{ productId: "refund-race-product", qty: 2, price: 10, cost: 5 }], discount: 0, tax: 0, paid: 20, method: "Cash", head: "Sales" });
      await sync(owner, sale, "Billing");
      before = await server.snapshot(owner);
      const returned = recordReturn(before.store, { id: "refund-race-return", date: today(), kind: "Sales return", tradeId: "refund-race-invoice", productId: "refund-race-product", qty: 1, amount: 10, cost: 5, reason: "Concurrent refund integration test" });
      await sync(owner, returned, "Returns & Damage");
      before = await server.snapshot(owner);
      const refundA = refundContactCredit(before.store, "Customer", "refund-race-customer", 7, "Cash", "Customer payments", today(), "Concurrent refund A", "trade:refund-race-invoice");
      const refundB = refundContactCredit(before.store, "Customer", "refund-race-customer", 7, "Cash", "Customer payments", today(), "Concurrent refund B", "trade:refund-race-invoice");
      const eventA = { id: randomUUID(), actorId: owner.id, occurredAt: new Date().toISOString(), module: "Payments", action: "Concurrent source refund A", store: refundA };
      const eventB = { id: randomUUID(), actorId: owner.id, occurredAt: new Date().toISOString(), module: "Payments", action: "Concurrent source refund B", store: refundB };
      const outcomes = await Promise.allSettled([
        server.mutate(owner, { action: "sync", revision: before.revision, changes: [eventA] }),
        server.mutate(owner, { action: "sync", revision: before.revision, changes: [eventB] }),
      ]);
      assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
      const accepted = outcomes[0].status === "fulfilled" ? eventA : eventB;
      const committed = await server.snapshot(owner);
      assert.equal(committed.store.payments.filter(payment => payment.contactId === "refund-race-customer" && payment.amount < 0).length, 1);
      assert.equal(balance(committed.store, committed.store.invoices.find(invoice => invoice.id === "refund-race-invoice")!), -3);
      await server.mutate(owner, { action: "sync", revision: before.revision, changes: [accepted] });
      assert.equal((await server.snapshot(owner)).store.payments.filter(payment => payment.contactId === "refund-race-customer" && payment.amount < 0).length, 1);
    });
    await t.test("post-migration Demo Store references with missing counters allocate safely and roll back atomically", async () => {
      const demoOwner = (await server.authenticate({ action: "signup", email: "number-demo@example.test", password: "number-demo-test-password", name: "Demo Owner", storeName: "Demo Store" }, request())).user;
      const initial = await server.snapshot(demoOwner);
      let fixture = emptyStore();
      fixture = saveContact(fixture, "Customer", { id: "demo-number-customer", name: "444 demo", phone: "", address: "", email: "" });
      fixture = saveContact(fixture, "Supplier", { id: "demo-number-supplier", name: "444 demo", phone: "", address: "", email: "" });
      fixture = saveProduct(fixture, { id: "demo-number-product", name: "Demo cloth", sku: "DEMO-NUMBER", barcode: "", category: "General", cost: 10, price: 20, low: 0 }, 100);
      const addBill = (store: Store, kind: "Sale" | "Purchase", id: string, number: string) => recordTrade(store, kind, {
        id, number, date: today(), contactId: kind === "Sale" ? "demo-number-customer" : "demo-number-supplier",
        lines: [{ productId: "demo-number-product", qty: 1, price: 20, cost: 10, unit: "piece" }],
        discount: 0, tax: 0, paid: 20, method: "Cash", head: kind === "Sale" ? "Sales" : "Purchases", status: "posted", postedAt: new Date().toISOString(),
      });
      fixture = addBill(fixture, "Purchase", "demo-pur-1", "PUR-00001");
      fixture = addBill(fixture, "Purchase", "demo-pur-2", "PUR-00002");
      fixture = addBill(fixture, "Sale", "demo-inv-3", "INV-00003");
      fixture = addBill(fixture, "Sale", "demo-inv-4", "INV-00004");
      assert.deepEqual(fixture.purchases.map(bill => bill.number), ["PUR-00001", "PUR-00002"]);
      assert.deepEqual(fixture.invoices.map(bill => bill.number), ["INV-00003", "INV-00004"]);
      await query("UPDATE workspaces SET store=$1,revision=revision+1 WHERE id=$2", [JSON.stringify(fixture), initial.id]);
      await query("DELETE FROM document_number_reservations WHERE workspace=$1", [initial.id]);
      await query("DELETE FROM document_sequences WHERE workspace=$1", [initial.id]);
      assert.equal((await query("SELECT count(*) FROM document_sequences WHERE workspace=$1", [initial.id])).rows[0].count, "0");
      const move = async (store: Store, module: string, eventId: string) => {
        const snapshot = await server.snapshot(demoOwner);
        const change = { id: eventId, actorId: demoOwner.id, occurredAt: new Date().toISOString(), module, action: "Simulated legacy Demo numbering recovery", store };
        return server.mutate(demoOwner, { action: "sync", revision: snapshot.revision, changes: [change] });
      };
      const demoDraft = recordTrade(fixture, "Sale", { id: "demo-new-sale", number: "", date: today(), contactId: "demo-number-customer", lines: [{ productId: "demo-number-product", qty: 1, price: 20, cost: 10 }], discount: 0, tax: 0, paid: 20, method: "Cash", head: "Sales", status: "posted" });
      const beforeSale = await server.snapshot(demoOwner);
      const saleChange = { id: "demo-new-sale-event", actorId: demoOwner.id, occurredAt: new Date().toISOString(), module: "Billing", action: "Simulated legacy Demo numbering recovery", store: demoDraft };
      await query("CREATE FUNCTION reject_demo_number_reservation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.document_id='demo-new-sale' THEN RAISE EXCEPTION 'test allocation rollback'; END IF; RETURN NEW; END $$");
      await query("CREATE TRIGGER reject_demo_number_reservation BEFORE INSERT ON document_number_reservations FOR EACH ROW EXECUTE FUNCTION reject_demo_number_reservation()");
      try {
        await assert.rejects(server.mutate(demoOwner, { action: "sync", revision: beforeSale.revision, changes: [saleChange] }), /test allocation rollback/);
        assert.equal((await query("SELECT count(*) FROM document_sequences WHERE workspace=$1", [initial.id])).rows[0].count, "0", "counter initialization must roll back with the failed reservation");
        assert.equal((await query("SELECT count(*) FROM events WHERE id='demo-new-sale-event' AND workspace=$1", [initial.id])).rows[0].count, "0");
      } finally {
        await query("DROP TRIGGER reject_demo_number_reservation ON document_number_reservations");
        await query("DROP FUNCTION reject_demo_number_reservation()");
      }
      const saleEvent = await server.mutate(demoOwner, { action: "sync", revision: beforeSale.revision, changes: [saleChange] });
      assert.ok(saleEvent.accepted.includes("demo-new-sale-event"));
      let current = await server.snapshot(demoOwner);
      assert.equal(current.store.invoices.find(bill => bill.id === "demo-new-sale")?.number, "INV-00005");
      assert.ok(current.store.movements.some(movement => movement.reference === "INV-00005" && movement.type === "Sale"));
      const purchase = recordTrade(current.store, "Purchase", { id: "demo-new-purchase", number: "", date: today(), contactId: "demo-number-supplier", lines: [{ productId: "demo-number-product", qty: 1, price: 20, cost: 20 }], discount: 0, tax: 0, paid: 20, method: "Cash", head: "Purchases", status: "posted" });
      const purchaseEvent = await move(purchase, "Purchases", "demo-new-purchase-event");
      assert.ok(purchaseEvent.accepted.includes("demo-new-purchase-event"));
      current = await server.snapshot(demoOwner);
      assert.equal(current.store.purchases.find(bill => bill.id === "demo-new-purchase")?.number, "PUR-00006", "sales and purchases share the official sequence");
      assert.ok(current.store.movements.some(movement => movement.reference === "PUR-00006" && movement.type === "Purchase"));
      const retry = await server.mutate(demoOwner, { action: "sync", revision: beforeSale.revision, changes: [saleChange] });
      assert.ok(retry.accepted.includes("demo-new-sale-event"));
      current = await server.snapshot(demoOwner);
      assert.equal(current.store.invoices.filter(bill => bill.id === "demo-new-sale").length, 1, "an accepted event retry must not duplicate a posted document");
    });
    await t.test("stale numbering counters reconcile archived references and retired draft reservations per workspace", async () => {
      const sialkotOwner = (await server.authenticate({ action: "signup", email: "number-sialkot@example.test", password: "number-sialkot-test-password", name: "Sialkot Owner", storeName: "Sialkot Fabrics" }, request())).user;
      const initial = await server.snapshot(sialkotOwner);
      let fixture = emptyStore();
      fixture = saveContact(fixture, "Customer", { id: "sialkot-number-customer", name: "Sialkot customer", phone: "", address: "", email: "" });
      fixture = saveContact(fixture, "Supplier", { id: "sialkot-number-supplier", name: "Sialkot supplier", phone: "", address: "", email: "" });
      fixture = saveProduct(fixture, { id: "sialkot-number-product", name: "Sialkot cloth", sku: "SIALKOT-NUMBER", barcode: "", category: "General", cost: 10, price: 20, low: 0 }, 100);
      const add = (store: Store, kind: "Sale" | "Purchase", id: string, number: string, status: "draft" | "posted" = "posted") => recordTrade(store, kind, {
        id, number, date: today(), contactId: kind === "Sale" ? "sialkot-number-customer" : "sialkot-number-supplier",
        lines: [{ productId: "sialkot-number-product", qty: 1, price: 20, cost: 10 }],
        discount: 0, tax: 0, paid: status === "posted" ? 20 : 0, method: "Cash", head: kind === "Sale" ? "Sales" : "Purchases", status,
      });
      fixture = add(fixture, "Purchase", "sialkot-pur-58", "PUR-00058");
      fixture = add(fixture, "Sale", "sialkot-inv-59", "INV-00059");
      fixture = add(fixture, "Sale", "sialkot-draft-7", "SL-00007", "draft");
      fixture = add(fixture, "Purchase", "sialkot-draft-3", "PRO-00003", "draft");
      await query("UPDATE workspaces SET store=$1,revision=revision+1 WHERE id=$2", [JSON.stringify(fixture), initial.id]);
      await query("DELETE FROM document_number_reservations WHERE workspace=$1", [initial.id]);
      await query("DELETE FROM document_sequences WHERE workspace=$1", [initial.id]);
      await query("INSERT INTO document_sequences(workspace,series,last_value) VALUES($1,'official_bill',59),($1,'sales_draft',1),($1,'purchase_draft',2)", [initial.id]);
      await query("INSERT INTO deleted_records(workspace,change_id,collection,record_id,record,actor,deleted_at) VALUES($1,'archive-numbering','purchases','archived-pur-64',$2::jsonb,'fixture',NOW()),($1,'archive-numbering','invoices','archived-sl-8',$3::jsonb,'fixture',NOW())", [initial.id, JSON.stringify({ id: "archived-pur-64", number: "PUR-00064" }), JSON.stringify({ id: "archived-sl-8", number: "SL-00008", status: "draft" })]);
      await query("INSERT INTO document_number_reservations(workspace,series,sequence_no,prefix,change_id,document_id,state) VALUES($1,'official_bill',60,'INV','prior-official','prior-official-60','posted'),($1,'sales_draft',9,'SL','retired-sales','retired-sales-9','retired'),($1,'purchase_draft',4,'PRO','retired-purchase','retired-purchase-4','retired')", [initial.id]);
      const move = async (store: Store, module: string, id: string) => {
        const snapshot = await server.snapshot(sialkotOwner);
        const change = { id, actorId: sialkotOwner.id, occurredAt: new Date().toISOString(), module, action: "Verify stale counter recovery", store };
        return server.mutate(sialkotOwner, { action: "sync", revision: snapshot.revision, changes: [change] });
      };
      let current = await server.snapshot(sialkotOwner);
      const salesDraft = recordTrade(current.store, "Sale", { id: "sialkot-new-sales-draft", number: "", date: today(), contactId: "sialkot-number-customer", lines: [{ productId: "sialkot-number-product", qty: 1, price: 20, cost: 10 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Sales", status: "draft" });
      await move(salesDraft, "Billing", "sialkot-new-sales-draft-event");
      current = await server.snapshot(sialkotOwner);
      assert.equal(current.store.invoices.find(bill => bill.id === "sialkot-new-sales-draft")?.number, "SL-00010", "archived references and retired reservations remain unavailable");
      const purchaseDraft = recordTrade(current.store, "Purchase", { id: "sialkot-new-purchase-draft", number: "", date: today(), contactId: "sialkot-number-supplier", lines: [{ productId: "sialkot-number-product", qty: 1, price: 20, cost: 20 }], discount: 0, tax: 0, paid: 0, method: "Cash", head: "Purchases", status: "draft" });
      await move(purchaseDraft, "Purchases", "sialkot-new-purchase-draft-event");
      current = await server.snapshot(sialkotOwner);
      assert.equal(current.store.purchases.find(bill => bill.id === "sialkot-new-purchase-draft")?.number, "PRO-00005", "purchase drafts retain an independent sequence");
      const reservedDraft = current.store.purchases.find(bill => bill.id === "sialkot-new-purchase-draft")!;
      const editedDraft = updateDraft(current.store, "Purchase", { ...reservedDraft, discount: 1 }, { ...sialkotOwner, role: "owner" });
      await move(editedDraft, "Purchases", "sialkot-new-purchase-draft-edit-event");
      current = await server.snapshot(sialkotOwner);
      const refreshedDraft = current.store.purchases.find(bill => bill.id === "sialkot-new-purchase-draft")!;
      assert.equal(refreshedDraft.number, "PRO-00005", "saving an existing purchase draft must retain its reserved reference");
      assert.deepEqual(refreshedDraft.previousNumbers, reservedDraft.previousNumbers, "refreshing a draft must not add spurious previous references");
      const sale = recordTrade(current.store, "Sale", { id: "sialkot-new-invoice", number: "", date: today(), contactId: "sialkot-number-customer", lines: [{ productId: "sialkot-number-product", qty: 1, price: 20, cost: 10 }], discount: 0, tax: 0, paid: 20, method: "Cash", head: "Sales", status: "posted" });
      await move(sale, "Billing", "sialkot-new-invoice-event");
      current = await server.snapshot(sialkotOwner);
      assert.equal(current.store.invoices.find(bill => bill.id === "sialkot-new-invoice")?.number, "INV-00065", "Sialkot continues above its retained archived high-water mark");
      const purchase = recordTrade(current.store, "Purchase", { id: "sialkot-new-official-purchase", number: "", date: today(), contactId: "sialkot-number-supplier", lines: [{ productId: "sialkot-number-product", qty: 1, price: 20, cost: 20 }], discount: 0, tax: 0, paid: 20, method: "Cash", head: "Purchases", status: "posted" });
      await move(purchase, "Purchases", "sialkot-new-official-purchase-event");
      current = await server.snapshot(sialkotOwner);
      assert.equal(current.store.purchases.find(bill => bill.id === "sialkot-new-official-purchase")?.number, "PUR-00066", "official sales and purchases share a workspace-local sequence");
    });
  } finally { await closeDatabase(); await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`); await admin.end(); }
});
