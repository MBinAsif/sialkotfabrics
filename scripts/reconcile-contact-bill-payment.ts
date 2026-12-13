import "./env";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { balance, contactBalance, isPosted, isSettledPayment, paid, round, type Store } from "../lib/stockwell/model";

const [workspaceId, invoiceNumber, mode] = process.argv.slice(2);
const apply = mode === "--apply";

async function main() {
  if (!workspaceId || !invoiceNumber || (mode && !apply)) {
    throw new Error("Usage: pnpm exec tsx scripts/reconcile-contact-bill-payment.ts <workspace-id> <PUR-or-INV-number> [--apply]");
  }
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL in .env.local first.");
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT id, revision, store FROM workspaces WHERE id=$1 FOR UPDATE", [workspaceId]);
    if (rows.length !== 1) throw new Error("Workspace not found.");
    const workspace = rows[0];
    const store: Store = JSON.parse(workspace.store);
    const isPurchase = invoiceNumber.startsWith("PUR-");
    const trades = isPurchase ? store.purchases : store.invoices;
    const trade = trades.find(item => item.number === invoiceNumber);
    if (!trade || !isPosted(trade) || !trade.contactId) throw new Error("Posted supplier purchase or customer invoice was not found.");
    const kind = isPurchase ? "Supplier" : "Customer";
    const linked = store.payments.filter(payment => payment.advanceApplication && payment.tradeId === trade.id && isSettledPayment(payment));
    const linkedAmount = round(linked.reduce((sum, payment) => sum + payment.amount, 0));
    const stale = linked.filter(payment => !store.payments.some(source => source.id === payment.sourceAdvanceId && source.advance && source.kind === kind && source.contactId === trade.contactId && isSettledPayment(source)));
    if (stale.length) throw new Error(`Invoice has ${stale.length} invalid advance applications. Review manually before repair.`);
    if (paid(store, trade) > trade.paid + linkedAmount && linkedAmount === 0) {
      throw new Error("Other linked payments or credits affect this invoice. This script only reconciles advance applications and will not rewrite unrelated payment history.");
    }
    const before = { storedPaid: trade.paid, effectivePaid: paid(store, trade), linkedAdvance: linkedAmount, balance: balance(store, trade), contactBalance: contactBalance(store, kind, trade.contactId) };
    if (!linked.length) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ applied: false, reason: "No linked advance applications to reconcile", invoice: invoiceNumber, ...before }, null, 2));
      return;
    }
    const keepAmount = trade.paid;
    const correctedTrade = { ...trade, paid: keepAmount };
    const linkedIds = new Set(linked.map(payment => payment.id));
    const correctedPayments = store.payments.filter(payment => !linkedIds.has(payment.id));
    let next: Store = {
      ...store,
      ...(isPurchase ? { purchases: store.purchases.map(item => item.id === trade.id ? correctedTrade : item) } : { invoices: store.invoices.map(item => item.id === trade.id ? correctedTrade : item) }),
      payments: correctedPayments,
    };
    const restoredSources = new Map<string, number>();
    for (const payment of linked) restoredSources.set(payment.sourceAdvanceId!, round((restoredSources.get(payment.sourceAdvanceId!) || 0) + payment.amount));
    const at = new Date().toISOString();
    const history = { type: "contact-bill-advance-reconciliation", invoice: invoiceNumber, removedApplications: linked, before, after: { storedPaid: keepAmount, effectivePaid: keepAmount }, at, restoredSources: Array.from(restoredSources) };
    if (apply) {
      for (const [sourceId, amount] of restoredSources) {
        const source = store.payments.find(payment => payment.id === sourceId)!;
        const usedElsewhere = correctedPayments.filter(payment => payment.advanceApplication && payment.sourceAdvanceId === sourceId && isSettledPayment(payment)).reduce((sum, payment) => sum + payment.amount, 0);
        if (usedElsewhere + amount > source.amount) throw new Error("Restoring these advance amounts would exceed the source payment. Review overlapping applications manually.");
      }
      next = { ...next, payments: [...next.payments, {
        id: randomUUID(), date: trade.date, kind, contactId: trade.contactId, tradeId: "", amount: 0,
        method: "Credit adjustment", head: trade.head, notes: `Audit: reconciled advance applications for ${invoiceNumber}`,
      }] };
      const updated = await client.query("UPDATE workspaces SET store=$1, revision=revision+1 WHERE id=$2 AND revision=$3", [JSON.stringify({ ...next, payments: next.payments.filter(payment => payment.amount !== 0) }), workspaceId, workspace.revision]);
      if (updated.rowCount !== 1) throw new Error("Workspace changed during reconciliation. Rerun the script.");
      await client.query('INSERT INTO events(id,workspace,actor,module,action,records,"occurredAt","receivedAt",location) VALUES($1,$2,$3,$4,$5,$6,$7,$7,$8)', [randomUUID(), workspaceId, "Owner requested database reconciliation", "Payments", `Reconciled advance applications for ${invoiceNumber}`, JSON.stringify(history), at, "Administrative repair"]);
      await client.query("COMMIT");
    } else await client.query("ROLLBACK");
    console.log(JSON.stringify({ applied: apply, invoice: invoiceNumber, ...before, correctedStoredPaid: keepAmount, restoredAdvances: Array.from(restoredSources, ([sourceAdvanceId, amount]) => ({ sourceAdvanceId, amount })) }, null, 2));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { await client.end(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Reconciliation failed."); process.exitCode = 1; });
