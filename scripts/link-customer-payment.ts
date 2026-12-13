import "./env";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { balance, contactBalance, financialRows, isPosted, isSettledPayment, paid, round, type Store } from "../lib/stockwell/model";

// Explicitly link an existing receipt; never create another cash movement.
// Dry-run by default. The audit event retains the original payment for recovery.
async function main() {
  const [workspaceId, invoiceNumber, paymentId, mode] = process.argv.slice(2);
  if (!workspaceId || !invoiceNumber || !paymentId || (mode && mode !== "--apply"))
    throw new Error("Usage: link-customer-payment <workspace-id> <invoice-number> <payment-id> [--apply]");
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT id, revision, store FROM workspaces WHERE id=$1 FOR UPDATE", [workspaceId]);
    if (rows.length !== 1) throw new Error("Workspace not found.");
    const workspace = rows[0];
    const store: Store = JSON.parse(workspace.store);
    const invoices = store.invoices.filter(t => t.number === invoiceNumber);
    const payments = store.payments.filter(p => p.id === paymentId);
    if (invoices.length !== 1 || payments.length !== 1) throw new Error("Select exactly one saved invoice and payment.");
    const invoice = invoices[0], payment = payments[0];
    if (!isPosted(invoice) || !invoice.contactId || payment.kind !== "Customer" || payment.contactId !== invoice.contactId)
      throw new Error("The posted invoice and customer receipt must belong to the same customer.");
    if (payment.tradeId === invoice.id && !payment.advance) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ applied: false, alreadyLinked: true, invoice: invoiceNumber, paid: paid(store, invoice), balance: balance(store, invoice) }));
      return;
    }
    if (payment.tradeId || !payment.advance || payment.accountLevel || payment.amount <= 0 || !isSettledPayment(payment) || payment.amount > balance(store, invoice))
      throw new Error("Only an unapplied, settled customer advance within the invoice balance can be linked.");
    const linkedPayment = { ...payment, tradeId: invoice.id, advance: false };
    const next: Store = { ...store, payments: store.payments.map(p => p.id === payment.id ? linkedPayment : p) };
    const ledgerBefore = contactBalance(store, "Customer", invoice.contactId);
    const ledgerAfter = contactBalance(next, "Customer", invoice.contactId);
    const movements = (s: Store) => {
      const rows = financialRows(s);
      return [round(rows.reduce((sum, row) => sum + row.cash, 0)), round(rows.reduce((sum, row) => sum + row.bank, 0))];
    };
    if (ledgerBefore !== ledgerAfter || JSON.stringify(movements(store)) !== JSON.stringify(movements(next)))
      throw new Error("Repair would change the customer ledger or cash/bank totals.");
    if (mode === "--apply") {
      const at = new Date().toISOString();
      await client.query("UPDATE workspaces SET store=$1, revision=revision+1 WHERE id=$2 AND revision=$3", [JSON.stringify(next), workspaceId, workspace.revision]);
      await client.query('INSERT INTO events(id,workspace,actor,module,action,records,"occurredAt","receivedAt",location) VALUES($1,$2,$3,$4,$5,$6,$7,$7,$8)', [
        randomUUID(), workspaceId, "Database repair requested by workspace user", "Payments", `Existing customer payment linked to ${invoiceNumber}`,
        JSON.stringify({ invoiceId: invoice.id, paymentId, before: payment, after: linkedPayment, ledgerBefore, ledgerAfter, previousRevision: workspace.revision }), at, "Administrative repair",
      ]);
      await client.query("COMMIT");
    } else await client.query("ROLLBACK");
    console.log(JSON.stringify({ applied: mode === "--apply", invoice: invoiceNumber, paymentAmount: payment.amount, paid: paid(next, invoice), balance: balance(next, invoice), customerLedger: ledgerAfter, cashAndBankUnchanged: true }));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { await client.end(); }
}

main().catch(error => { console.error(error instanceof Error ? error.message : "Payment repair failed."); process.exitCode = 1; });
