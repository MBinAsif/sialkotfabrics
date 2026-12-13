import "./env";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { recordTrade, type Store, type Trade } from "../lib/stockwell/model";
import { verifyChange } from "../lib/stockwell/workspace";
import type { Actor } from "../lib/stockwell/operations";

const WORKSPACE_ID = "228b094f-5aa1-47a7-80bd-4d6b2070ffab";
const WORKSPACE_NAME = "Sialkot Fabrics";
const SOURCE_ACTOR_ID = "ULZ85m9V2MZFro71AxJWUvOD3d72oKy5";
const SOURCE_ACTOR_EMAIL = "abdulmuqeet233@gmail.com";
const EXPECTED_OWNER_EMAIL = "abdulmz2296@outlook.com";
const BACKUP_PATH = resolve(process.cwd(), "../stockwell-device-changes.json");
const apply = process.argv.includes("--apply");
const json = (value: unknown) => JSON.stringify(value);
const parseStore = (value: unknown): Store =>
  (typeof value === "string" ? JSON.parse(value) : value) as Store;
const seq = (number: string, prefix: "INV" | "PUR") => {
  const match = new RegExp(`^${prefix}-(\\d+)$`).exec(number);
  return match ? Number(match[1]) : 0;
};
const withoutNumber = (trade: Trade) => {
  const { number: _number, ...rest } = trade;
  return rest;
};

async function main() {
  const backup = JSON.parse(await readFile(BACKUP_PATH, "utf8"));
  if (backup.workspace?.id !== WORKSPACE_ID || backup.workspace?.name !== WORKSPACE_NAME)
    throw new Error("The selected device backup is not for Sialkot Fabrics.");
  if (backup.queue?.[0]?.actorId !== SOURCE_ACTOR_ID || backup.queue.some((c: any) => c.actorId !== SOURCE_ACTOR_ID))
    throw new Error("The backup queue actor does not match Abdul's verified account.");

  const source = parseStore(backup.workspace.store);
  const baseline = parseStore(backup.baseStore);
  const baseInvoiceIds = new Set(baseline.invoices.map((t) => t.id));
  const basePurchaseIds = new Set(baseline.purchases.map((t) => t.id));
  const sourceInvoices = source.invoices.filter((t) => !baseInvoiceIds.has(t.id) && t.status === "posted");
  const sourcePurchases = source.purchases.filter((t) => !basePurchaseIds.has(t.id) && t.status === "posted");
  if (sourceInvoices.length !== 4 || sourcePurchases.length !== 1)
    throw new Error(`Expected the final backup to contain 4 new invoices and 1 new purchase; found ${sourceInvoices.length} and ${sourcePurchases.length}.`);

  const inventoryProductId = "95af5806-45b8-4f80-933b-de2be7660073";
  const initialProduct = backup.queue
    .find((c: any) => c.module === "Inventory" && c.action === "Product saved.")
    ?.store?.products?.find((p: any) => p.id === inventoryProductId);
  const purchase = sourcePurchases[0];
  const purchaseMovementSource = source.movements.filter((m) =>
    m.type === "Purchase" && m.reference === purchase.number && m.date === purchase.date,
  );
  if (!initialProduct || purchaseMovementSource.length !== purchase.lines.length)
    throw new Error("The backup is missing the original product or purchase movement needed to restore the invoices.");

  const c = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  await c.connect();
  try {
    await c.query("BEGIN");
    const { rows } = await c.query(
      "select id,name,revision,owner,store from workspaces where id=$1 for update",
      [WORKSPACE_ID],
    );
    if (!rows.length || rows[0].name !== WORKSPACE_NAME) throw new Error("Sialkot Fabrics workspace not found.");
    const workspace = rows[0];
    const live = parseStore(workspace.store);
    const { rows: sourceActorRows } = await c.query(
      `select u.id,u.name,u.email,m.modules,w.owner
       from users u join members m on m."user"=u.id
       join workspaces w on w.id=m.workspace
       where m.workspace=$1 and u.id=$2`,
      [WORKSPACE_ID, SOURCE_ACTOR_ID],
    );
    if (!sourceActorRows.length || sourceActorRows[0].email.toLowerCase() !== SOURCE_ACTOR_EMAIL)
      throw new Error("The queued actor could not be verified as Abdul's account.");
    const { rows: ownerRows } = await c.query(
      "select u.id,u.name,u.email from workspaces w join users u on u.id=w.owner where w.id=$1",
      [WORKSPACE_ID],
    );
    if (!ownerRows.length || ownerRows[0].email.toLowerCase() !== EXPECTED_OWNER_EMAIL)
      throw new Error("The workspace owner identity changed; verify the owner before recovery. Nothing was written.");
    if (apply && !process.argv.includes("--owner-approved"))
      throw new Error("Owner review is required. After the owner approves the dry-run mapping, rerun with --apply --owner-approved.");

    const actor: Actor = { id: ownerRows[0].id, name: ownerRows[0].name, role: "owner" };
    const receivedAt = new Date().toISOString();
    const eventRows: Array<{ module: string; action: string; records: string; occurredAt: string }> = [];
    const addedInvoiceNumbers: Array<{ id: string; old: string; next: string }> = [];
    let next = live;

    const categoryAdded = source.categories.filter((x) => !baseline.categories.includes(x) && !next.categories.includes(x));
    const productOnServer = next.products.find((p) => p.id === inventoryProductId);
    if (productOnServer && !initialProduct) throw new Error("Backup product recovery record is missing.");
    if (productOnServer && ![
      "id", "name", "sku", "barcode", "category", "unit", "price", "low", "color", "gsm", "packing", "store", "size", "active",
    ].every((key) => (productOnServer as any)[key] === (initialProduct as any)[key]))
      throw new Error("The Denim 124 product ID already exists with different details; nothing was written.");
    if (categoryAdded.length || !productOnServer) {
      const inventoryAt = backup.queue.find((x: any) => x.module === "Inventory" && x.action === "Product saved.")?.occurredAt || receivedAt;
      const after: Store = {
        ...next,
        categories: [...next.categories, ...categoryAdded],
        products: productOnServer ? next.products : [...next.products, initialProduct],
      };
      const records = verifyChange(next, after, "Inventory", {
        actor,
        occurredAt: inventoryAt,
        receivedAt,
      });
      eventRows.push({ module: "Inventory", action: "Recovered offline backup product and category", records, occurredAt: inventoryAt });
      next = after;
    }

    const existingPurchase = next.purchases.find((t) => t.id === purchase.id);
    let purchaseNumber = purchase.number;
    if (existingPurchase) {
      if (json(withoutNumber(existingPurchase)) !== json(withoutNumber(purchase)))
        throw new Error("The backup purchase ID already exists with different details; nothing was written.");
      purchaseNumber = existingPurchase.number;
      const matchingMovements = purchaseMovementSource.every((m) => next.movements.some((current) =>
        current.id === m.id && current.productId === m.productId && current.qty === m.qty && current.date === m.date && current.type === m.type && current.reference === existingPurchase.number,
      ));
      if (!matchingMovements) throw new Error("The backup purchase exists but its inventory movements do not match; nothing was written.");
    } else {
      const max = next.purchases.reduce((n, t) => Math.max(n, seq(t.number, "PUR")), 0);
      purchaseNumber = `PUR-${String(max + 1).padStart(5, "0")}`;
    }

    const remapMovements = (generated: Store["movements"], originals: Store["movements"], oldNumber: string, newNumber: string) => {
      if (generated.length !== originals.length) throw new Error(`Movement count mismatch for ${oldNumber}.`);
      const remaining = [...originals];
      return generated.map((m) => {
        const index = remaining.findIndex((o) => o.productId === m.productId && o.qty === m.qty && o.date === m.date && o.type === m.type && o.reference === oldNumber);
        if (index < 0) throw new Error(`Could not match a saved inventory movement for ${oldNumber}.`);
        const [original] = remaining.splice(index, 1);
        if (next.movements.some((old) => old.id === original.id))
          throw new Error(`Movement ${original.id} exists without its matching recovery transaction; nothing was written.`);
        return { ...m, id: original.id, reference: newNumber };
      });
    };

    if (!existingPurchase) {
      const purchaseTrade = { ...purchase, number: purchaseNumber } as Trade;
      const calculated = recordTrade(next, "Purchase", purchaseTrade);
      const generated = calculated.movements.slice(next.movements.length);
      const mapped = remapMovements(generated, purchaseMovementSource, purchase.number, purchaseNumber);
      const canonicalPurchase = calculated.purchases.find((t) => t.id === purchase.id)!;
      const savedPurchase = { ...canonicalPurchase, ...purchaseTrade, number: purchaseNumber, financialAccountId: canonicalPurchase.financialAccountId };
      const after: Store = {
        ...calculated,
        purchases: calculated.purchases.map((t) => t.id === purchase.id ? savedPurchase : t),
        movements: [...next.movements, ...mapped],
      };
      const records = verifyChange(next, after, "Purchases", { actor, occurredAt: purchase.postedAt || receivedAt, receivedAt });
      eventRows.push({ module: "Purchases", action: `Recovered offline backup purchase ${purchaseNumber}`, records, occurredAt: purchase.postedAt || receivedAt });
      next = after;
    }

    const orderedInvoices = [...sourceInvoices].sort((a, b) => seq(a.number, "INV") - seq(b.number, "INV") || (a.createdAt ?? 0) - (b.createdAt ?? 0));
    const initialMaxInvoice = next.invoices.reduce((n, t) => Math.max(n, seq(t.number, "INV")), 0);
    let nextInvoiceNumber = initialMaxInvoice;
    for (const invoice of orderedInvoices) {
      const existing = next.invoices.find((t) => t.id === invoice.id);
      const originalMovements = source.movements.filter((m) =>
        m.type === "Sale" && m.reference === invoice.number && m.date === invoice.date,
      );
      if (originalMovements.length !== invoice.lines.length)
        throw new Error(`Backup sale movement is incomplete for ${invoice.number}; nothing was written.`);
      if (existing) {
        if (json(withoutNumber(existing)) !== json(withoutNumber(invoice)))
          throw new Error(`Invoice ${invoice.id} already exists with different details; nothing was written.`);
        const matches = originalMovements.every((m) => next.movements.some((liveMovement) =>
          liveMovement.id === m.id && liveMovement.productId === m.productId && liveMovement.qty === m.qty && liveMovement.date === m.date && liveMovement.type === m.type && liveMovement.reference === existing.number,
        ));
        if (!matches) throw new Error(`Invoice ${invoice.id} exists but its movements do not match; nothing was written.`);
        continue;
      }
      const number = `INV-${String(++nextInvoiceNumber).padStart(5, "0")}`;
      const trade = { ...invoice, number } as Trade;
      const calculated = recordTrade(next, "Sale", trade);
      const generated = calculated.movements.slice(next.movements.length);
      const mapped = remapMovements(generated, originalMovements, invoice.number, number);
      const canonicalInvoice = calculated.invoices.find((t) => t.id === invoice.id)!;
      const savedInvoice = { ...canonicalInvoice, ...trade, number, financialAccountId: canonicalInvoice.financialAccountId };
      const after: Store = {
        ...calculated,
        invoices: calculated.invoices.map((t) => t.id === invoice.id ? savedInvoice : t),
        movements: [...next.movements, ...mapped],
      };
      const records = verifyChange(next, after, "Billing", { actor, occurredAt: invoice.postedAt || receivedAt, receivedAt });
      eventRows.push({ module: "Billing", action: `Recovered offline backup invoice ${invoice.number} as ${number}`, records, occurredAt: invoice.postedAt || receivedAt });
      addedInvoiceNumbers.push({ id: invoice.id, old: invoice.number, next: number });
      next = after;
    }

    if (!eventRows.length) {
      console.log("No missing final-backup records to add; the DB already contains them.");
      await c.query("ROLLBACK");
      return;
    }

    console.log(JSON.stringify({
      mode: apply ? "APPLY" : "DRY RUN — no changes committed",
      workspace: workspace.name,
      oldRevision: workspace.revision,
      newRevision: Number(workspace.revision) + 1,
      ownerReviewer: `${ownerRows[0].name} <${ownerRows[0].email}>`,
      sourceActor: `${sourceActorRows[0].name} <${sourceActorRows[0].email}>`,
      recoveredInvoiceNumbers: addedInvoiceNumbers,
      purchaseNumber: existingPurchase ? `already present as ${purchaseNumber}` : purchaseNumber,
      actions: eventRows.map((e) => ({ module: e.module, action: e.action })),
      note: "Existing records and the DB's void INV-00015 were left untouched.",
    }, null, 2));

    if (!apply) {
      await c.query("ROLLBACK");
      return;
    }

    const update = await c.query(
      "update workspaces set store=$1,revision=revision+1 where id=$2 and revision=$3",
      [JSON.stringify(next), WORKSPACE_ID, workspace.revision],
    );
    if (update.rowCount !== 1) throw new Error("Workspace revision changed during recovery; rolled back.");
    for (const event of eventRows) {
      await c.query(
        `insert into events(id,workspace,actor,module,action,records,"occurredAt","receivedAt",location)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [randomUUID(), WORKSPACE_ID, `${ownerRows[0].name} <${ownerRows[0].email}>`, event.module, `${event.action} (source actor: ${sourceActorRows[0].email})`, event.records, event.occurredAt, receivedAt, "Owner-reviewed device backup recovery"],
      );
    }
    await c.query("COMMIT");
    console.log("Recovery committed. Re-run without --apply to verify there are no remaining missing final-backup records.");
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    await c.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Device invoice recovery failed.");
  process.exitCode = 1;
});
