"use client";
import { useState } from "react";
import { Badge, Modal, Table } from "@/components/stockwell/ui";
import { chartAccounts } from "@/lib/stockwell/accounts";
import { csv } from "@/lib/stockwell/downloads";
import { journalTotals, type JournalVoucher } from "@/lib/stockwell/journals";
import { expenseVoucherDetails } from "@/lib/stockwell/voucher-register";
import { compareDatedNewestFirst, isPosted, isSettledPayment, money, round, subtotal, total, type Store, type Trade } from "@/lib/stockwell/model";

type VoucherReference = { trade: Trade; purchase: boolean };
type VoucherRow = {
  key: string;
  number: string;
  date: string;
  createdAt: number;
  type: string;
  contact: string;
  contactId?: string;
  contactKind?: "Customer" | "Supplier";
  method: string;
  amount: number;
  status: string;
  notes: string;
  references: VoucherReference[];
  journal?: JournalVoucher;
  entries: { account: string; description: string; debit: number; credit: number }[];
  allocations: { reference: string; amount: number }[];
};
type Props = {
  s: Store;
  inRange: (date: string) => boolean;
  matches: (...values: unknown[]) => boolean;
  openTrade: (trade: Trade) => void;
  canAccessParty: (kind: "Customer" | "Supplier") => boolean;
  openPartyEntries?: (kind: "Customer" | "Supplier", contactId: string) => void;
};
const voucherType = (number: string) => ({ CPV: "Cash payment", CRV: "Cash receipt", BPV: "Bank payment", BRV: "Bank receipt", DN: "Purchase debit note", JV: "Journal" }[number.split("-")[0]] || "Voucher");

export function VouchersView({ s, inRange, matches, openTrade, canAccessParty = () => false, openPartyEntries }: Props) {
  const [selectedKey, setSelectedKey] = useState("");
  const byId = new Map<string, VoucherReference>([
    ...s.purchases.map(trade => [trade.id, { trade, purchase: true }] as const),
    ...s.invoices.map(trade => [trade.id, { trade, purchase: false }] as const),
  ]);
  const rows = new Map<string, VoucherRow>();
  const rowKey = (number: string, identity: string) => `${number}\u0000${identity}`;
  const ensure = (number: string, identity: string, date: string, contact: string, method: string, status: string, notes = "", createdAt = 0, contactId?: string, contactKind?: "Customer" | "Supplier") => {
    const key = rowKey(number, identity);
    let row = rows.get(key);
    if (!row) {
      row = { key, number, date, createdAt, type: voucherType(number), contact, contactId, contactKind, method, amount: 0, status, notes, references: [], entries: [], allocations: [] };
      rows.set(key, row);
    }
    if (contactId) { row.contactId = contactId; row.contactKind = contactKind; }
    row.createdAt = Math.max(row.createdAt, createdAt);
    return row;
  };
  const addEntry = (row: VoucherRow, debit: string, credit: string, amount: number, description: string) => {
    if (!amount) return;
    row.entries.push(
      { account: debit, description, debit: amount, credit: 0 },
      { account: credit, description, debit: 0, credit: amount },
    );
  };
  const settlementAccount = (method: string, accountId?: string) =>
    s.financialAccounts?.find(account => account.id === accountId)?.name || method;
  const journaledPurchases = new Set((s.journals || []).filter(journal => journal.status === "posted").map(journal => journal.sourcePurchaseId));
  for (const purchase of s.purchases) {
    if (!isPosted(purchase)) continue;
    const contact = s.suppliers.find(item => item.id === purchase.contactId)?.name || "Supplier";
    const purchaseTotal = total(purchase);
    if (!journaledPurchases.has(purchase.id)) {
      const accrual = ensure(`ACCRUAL · ${purchase.number}`, `purchase-accrual:${purchase.id}`, purchase.date, contact, "On account", "posted", "", purchase.createdAt || 0, purchase.contactId, "Supplier");
      accrual.type = "Purchase accrual";
      accrual.amount = purchaseTotal;
      accrual.references.push({ trade: purchase, purchase: true });
      const netInventory = round(purchase.lines.reduce((sum, line) => sum + line.qty * line.cost - (line.discount || 0), 0) - purchase.discount);
      const inputTax = round(purchaseTotal - netInventory);
      addEntry(accrual, "Inventory", "Accounts payable", netInventory, purchase.number);
      addEntry(accrual, "Input tax asset", "Accounts payable", inputTax, purchase.number);
    }
    if (!purchase.paymentVoucherNumber) continue;
    const row = ensure(purchase.paymentVoucherNumber, `trade:${purchase.id}`, purchase.date, contact, purchase.method, purchase.status || "posted", "", purchase.createdAt || 0, purchase.contactId, "Supplier");
    row.amount += Math.abs(purchase.paid || 0);
    row.references.push({ trade: purchase, purchase: true });
    addEntry(row, "Accounts payable", settlementAccount(purchase.method, purchase.financialAccountId), Math.abs(purchase.paid), purchase.number);
    row.allocations.push({ reference: purchase.number, amount: Math.abs(purchase.paid) });
  }
  for (const invoice of s.invoices) {
    if (!invoice.paymentVoucherNumber || !isPosted(invoice)) continue;
    const row = ensure(invoice.paymentVoucherNumber, `trade:${invoice.id}`, invoice.date, invoice.contactId ? s.customers.find(contact => contact.id === invoice.contactId)?.name || "Customer" : invoice.walkInCompany || invoice.walkInName || "Walk-in customer", invoice.method, invoice.status || "posted", "", invoice.createdAt || 0, invoice.contactId, "Customer");
    row.amount += Math.abs(invoice.paid || 0);
    row.references.push({ trade: invoice, purchase: false });
    addEntry(row, settlementAccount(invoice.method, invoice.financialAccountId), "Accounts receivable", Math.abs(invoice.paid), invoice.number);
    row.allocations.push({ reference: invoice.number, amount: Math.abs(invoice.paid) });
  }
  for (const invoice of s.invoices) {
    const trade = s.corrections?.find(correction => correction.tradeId === invoice.id)?.before || invoice;
    if (!isPosted(trade)) continue;
    const contact = trade.contactId ? s.customers.find(item => item.id === trade.contactId)?.name || "Customer" : trade.walkInCompany || trade.walkInName || "Walk-in customer";
    const revenue = round(subtotal(trade) - trade.lines.reduce((sum, line) => sum + (line.discount || 0), 0) - trade.discount);
    const salesTax = round(total(trade) - revenue);
    const accrual = ensure(`ACCRUAL · ${trade.number}`, `sale-accrual:${trade.id}`, trade.date, contact, "On account", "posted", "", trade.createdAt || 0, trade.contactId, "Customer");
    accrual.type = "Sales accrual";
    accrual.amount = total(trade);
    accrual.references.push({ trade, purchase: false });
    addEntry(accrual, "Accounts receivable", "Sales", revenue, trade.number);
    addEntry(accrual, "Accounts receivable", "Sales tax payable", salesTax, trade.number);
    const cogs = round(trade.lines.reduce((sum, line) => sum + line.qty * line.cost, 0));
    if (cogs) {
      const costVoucher = ensure(`COGS · ${trade.number}`, `sale-cogs:${trade.id}`, trade.date, contact, "Inventory posting", "posted", "", trade.createdAt || 0, trade.contactId, "Customer");
      costVoucher.type = "Cost of goods sold";
      costVoucher.amount = cogs;
      costVoucher.references.push({ trade, purchase: false });
      addEntry(costVoucher, "Cost of goods sold", "Inventory", cogs, trade.number);
    }
  }
  for (const payment of s.payments) {
    if (payment.advanceApplication) {
      const reference = byId.get(payment.tradeId);
      if (!reference || !isPosted(reference.trade) || !isSettledPayment(payment)) continue;
      const supplier = payment.kind === "Supplier";
      const contact = (supplier ? s.suppliers : s.customers).find(item => item.id === payment.contactId)?.name || payment.kind;
      const number = reference.trade.number;
      const row = ensure(`ADV · ${number}`, `advance:${payment.tradeId}:${payment.date}`, payment.date, contact, "Credit adjustment", "posted", "", payment.createdAt || 0, payment.contactId, payment.kind);
      row.type = "Advance application";
      row.amount = round(row.amount + payment.amount);
      if (!row.references.length) row.references.push(reference);
      const source = s.payments.find(item => item.id === payment.sourceAdvanceId);
      const description = source?.voucherNumber ? `Advance from ${source.voucherNumber}` : "Advance applied";
      addEntry(row, supplier ? "Accounts payable" : "Customer advances", supplier ? "Supplier advances" : "Accounts receivable", payment.amount, description);
      row.allocations.push({ reference: source?.voucherNumber || number, amount: payment.amount });
      continue;
    }
    if (!payment.voucherNumber || !/^(CPV|CRV|BPV|BRV)-/.test(payment.voucherNumber)) continue;
    const linkedTrade = [...s.purchases, ...s.invoices].find(trade =>
      trade.paymentVoucherNumber === payment.voucherNumber &&
      (trade.id === payment.tradeId || (!!payment.notes && payment.notes.includes(trade.number)))
    );
    const row = ensure(payment.voucherNumber, linkedTrade ? `trade:${linkedTrade.id}` : `payment:${payment.id}`, payment.date, payment.contactId ? (payment.kind === "Supplier" ? s.suppliers : s.customers).find(contact => contact.id === payment.contactId)?.name || payment.kind : payment.kind, payment.method, payment.chequeStatus || "posted", payment.notes || "", payment.createdAt || 0, payment.contactId, payment.kind);
    if (payment.chequeStatus === "pending") row.status = "pending cheque";
    else if (payment.chequeStatus === "bounced") row.status = "bounced cheque";
    else if (payment.chequeStatus === "cancelled") row.status = "cancelled cheque";
    row.amount += Math.abs(payment.amount);
    if (payment.notes && !row.notes) row.notes = payment.notes;
    const bankOrCash = settlementAccount(payment.method, payment.financialAccountId);
    const contactAccount = payment.advance
      ? (payment.kind === "Supplier" ? "Supplier advances" : "Customer advances")
      : (payment.kind === "Supplier" ? "Accounts payable" : "Accounts receivable");
    const outflow = (payment.kind === "Supplier") === (payment.amount > 0);
    if (payment.amount < 0 && payment.refundSources?.length) {
      for (const source of payment.refundSources) {
        const sourceAccount = source.advanceId
          ? (payment.kind === "Supplier" ? "Supplier advances" : "Customer advances")
          : contactAccount;
        const sourcePayment = source.advanceId ? s.payments.find(item => item.id === source.advanceId) : undefined;
        const description = sourcePayment?.voucherNumber
          ? `Advance from ${sourcePayment.voucherNumber}`
          : payment.notes || row.type;
        addEntry(row, outflow ? sourceAccount : bankOrCash, outflow ? bankOrCash : sourceAccount, source.amount, description);
      }
    } else {
      addEntry(row, outflow ? contactAccount : bankOrCash, outflow ? bankOrCash : contactAccount, Math.abs(payment.amount), payment.notes || row.type);
    }
    for (const allocation of payment.allocations || []) {
      row.allocations.push({ reference: byId.get(allocation.tradeId)?.trade.number || "Bill", amount: allocation.amount });
    }
    if (!payment.allocations?.length) {
      row.allocations.push({ reference: byId.get(payment.tradeId)?.trade.number || (payment.advance ? "Advance" : "On account"), amount: Math.abs(payment.amount) });
    }
    const linked = [payment.tradeId, ...(payment.allocations || []).map(allocation => allocation.tradeId)].filter(Boolean);
    for (const id of linked) {
      const reference = byId.get(id);
      if (reference && !row.references.some(item => item.trade.id === id)) row.references.push(reference);
    }
  }
  for (const entry of s.returns) {
    const reference = byId.get(entry.tradeId);
    const number = entry.number || entry.debitNoteNumber || `RTN-${entry.id.slice(0, 8).toUpperCase()}`;
    const contact = reference?.trade.contactId
      ? (reference.purchase ? s.suppliers : s.customers).find(item => item.id === reference.trade.contactId)?.name || (reference.purchase ? "Supplier" : "Customer")
      : reference ? "Walk-in customer" : "—";
    const contactId = reference?.trade.contactId;
    const contactKind = reference ? reference.purchase ? "Supplier" as const : "Customer" as const : undefined;
    const row = ensure(number, `return:${entry.id}`, entry.date, contact, "—", "posted", "", entry.createdAt || 0, contactId, contactKind);
    row.type = entry.kind === "Purchase return" ? "Purchase debit note" : entry.kind;
    row.amount += Math.abs(entry.amount);
    const refund = s.payments.find(payment =>
      payment.tradeId === entry.tradeId && payment.amount < 0 && payment.notes?.startsWith("Automatic refund for return ") &&
      payment.notes.slice("Automatic refund for return ".length).split(/,\s*/).includes(entry.number || entry.id)
    );
    if (refund) {
      row.method = `Refund · ${refund.method} · ${refund.balanceAfter ? "balance snapshot recorded" : "balance not recorded"}`;
      row.notes = refund.notes;
    }
    const product = s.products.find(item => item.id === entry.productId)?.name || "Product";
    const detail = `${product} · ${entry.qty} · ${entry.reason}`;
    if (entry.kind === "Purchase return") {
      const inventoryCost = round(entry.qty * entry.cost);
      addEntry(row, "Accounts payable", "Inventory", inventoryCost, detail);
      addEntry(row, "Accounts payable", "Input tax asset", round(Math.abs(entry.amount) - inventoryCost), detail);
    }
    if (entry.kind === "Sales return") {
      const taxRate = reference?.trade.tax || 0;
      const revenue = round(Math.abs(entry.amount) / (1 + taxRate / 100));
      addEntry(row, "Sales", "Accounts receivable", revenue, detail);
      addEntry(row, "Sales tax payable", "Accounts receivable", round(Math.abs(entry.amount) - revenue), detail);
      addEntry(row, "Inventory", "Cost of goods sold", round(entry.qty * entry.cost), detail);
    }
    if (entry.kind === "Damaged stock") addEntry(row, "Damaged stock", "Inventory", round(entry.qty * entry.cost), detail);
    row.notes = row.notes ? `${row.notes}; ${detail}` : detail;
    if (reference && !row.references.some(item => item.trade.id === reference.trade.id)) row.references.push(reference);
  }
  for (const movement of s.movements) {
    if (!["Opening stock", "Stock in", "Stock out"].includes(movement.type)) continue;
    const product = s.products.find(item => item.id === movement.productId);
    const amount = round(Math.abs(movement.qty) * (movement.unitCost ?? product?.cost ?? 0));
    if (!amount) continue;
    const opening = movement.type === "Opening stock";
    const number = opening ? `OPEN · ${product?.sku || movement.reference}` : `${movement.type === "Stock in" ? "STKIN" : "STKOUT"} · ${movement.reference}`;
    const row = ensure(number, `inventory-movement:${movement.id}`, movement.date, product?.name || "Inventory", "Inventory posting", "posted", movement.reason, movement.createdAt || 0);
    row.type = opening ? "Opening stock" : "Inventory adjustment";
    row.amount = round(row.amount + amount);
    const adjustmentAccount = opening ? "Opening inventory equity" : "Inventory adjustments";
    if (movement.qty > 0) addEntry(row, "Inventory", adjustmentAccount, amount, movement.reason);
    else addEntry(row, adjustmentAccount, "Inventory", amount, movement.reason);
  }
  for (const expense of s.expenses) {
    const details = expenseVoucherDetails(expense, settlementAccount(expense.method, expense.financialAccountId));
    const row = ensure(details.number, `expense:${expense.id}`, details.date, details.category, details.method, "posted", details.notes, details.createdAt);
    row.type = "Expense";
    row.amount = details.amount;
    row.entries.push(...details.entries);
  }
  for (const voucher of s.journals || []) {
    if (!/^JV-/.test(voucher.number)) continue;
    const source = voucher.sourcePurchaseId ? byId.get(voucher.sourcePurchaseId) : undefined;
    const total = journalTotals(voucher.lines);
    rows.set(rowKey(voucher.number, `journal:${voucher.id}`), {
      key: rowKey(voucher.number, `journal:${voucher.id}`),
      number: voucher.number,
      date: voucher.date,
      createdAt: voucher.createdAt || 0,
      type: "Journal",
      contact: source?.trade.contactId ? s.suppliers.find(contact => contact.id === source.trade.contactId)?.name || "Supplier" : "—",
      contactId: source?.trade.contactId,
      contactKind: source?.trade.contactId ? "Supplier" : undefined,
      method: "—",
      amount: total.debit,
      status: voucher.status,
      notes: voucher.notes,
      references: source ? [source] : [],
      journal: voucher,
      entries: [],
      allocations: [],
    });
  }
  const visible = [...rows.values()].filter(row => inRange(row.date) && matches(row.number, row.type, row.contact, row.method, row.status, row.notes, ...row.references.flatMap(reference => [reference.trade.number, reference.trade.reference || ""]))).sort((a, b) => compareDatedNewestFirst({ date: a.date, createdAt: a.createdAt, number: a.number }, { date: b.date, createdAt: b.createdAt, number: b.number }));
  const accounts = chartAccounts(s);
  const selected = rows.get(selectedKey);
  const contactLink = (row: VoucherRow) => row.contactId && row.contactKind && canAccessParty(row.contactKind) && openPartyEntries
    ? <button type="button" className="link" onClick={() => openPartyEntries(row.contactKind!, row.contactId!)}>{row.contact}</button>
    : row.contact;
  const entries = selected?.journal ? selected.journal.lines.map(line => ({
    account: accounts.find(account => account.id === line.accountId)?.name || "Account unavailable",
    description: line.description,
    debit: line.debit,
    credit: line.credit,
  })) : selected?.entries || [];
  function downloadVoucher() {
    if (!selected) return;
    csv(selected.number, ["Section", "Field or account", "Value or description", "Debit (PKR)", "Credit (PKR)", "Amount (PKR)"], [
      ["Voucher", "Number", selected.number],
      ["Voucher", "Type", selected.type],
      ["Voucher", "Date", selected.date],
      ["Voucher", "Status", selected.status],
      ["Voucher", "Contact", selected.contact],
      ["Voucher", "Method", selected.method],
      ["Voucher", "Notes", selected.notes || selected.journal?.reference || ""],
      ["Voucher", "Total", "", "", "", selected.amount],
      ...selected.references.map(({ trade, purchase }) => ["Linked bill", purchase ? "Purchase order" : "Sales invoice", trade.reference?.trim() ? `${trade.number} (Ref: ${trade.reference.trim()})` : trade.number]),
      ...entries.map(line => ["Accounting", line.account, line.description, line.debit, line.credit]),
      ...(entries.length ? [[
        "Accounting", "Totals", "",
        round(entries.reduce((sum, line) => sum + line.debit, 0)),
        round(entries.reduce((sum, line) => sum + line.credit, 0)),
      ]] : []),
      ...selected.allocations.map(line => ["Payment allocation", line.reference, "", "", "", line.amount]),
    ]);
  }
  return <>
    <section className="card voucher-register-card">
      <div className="section-head"><div><h2>Voucher register</h2><p>Cash and bank receipts and payments, expenses, advance applications, returns, and journal vouchers. Select a bill reference to open it.</p></div><Badge>{visible.length} vouchers</Badge></div>
      <Table headers={["Date", "Voucher", "Type", "Contact / category", "Purchase order / sales invoice", "Amount", "Method", "Status", "Details"]} empty="No matching vouchers" rows={visible.map(row => [
        row.date,
        <button className="link" type="button" onClick={() => setSelectedKey(row.key)}>{row.number}</button>,
        row.type,
        contactLink(row),
        row.references.length ? <div className="voucher-invoice-links">{row.references.map(({ trade, purchase }) => <button key={trade.id} className="link" type="button" onClick={() => openTrade(trade)}>{purchase ? "PO" : "Invoice"} {trade.number}{trade.reference?.trim() ? ` · Ref: ${trade.reference.trim()}` : ""}</button>)}</div> : row.notes || "—",
        money(row.amount),
        row.method,
        <Badge tone={row.status === "posted" ? "green" : "amber"}>{row.status}</Badge>,
        <button className="link" type="button" onClick={() => setSelectedKey(row.key)}>View details</button>,
      ])} />
    </section>
    {selected && <Modal title={selected.number} eyebrow="Voucher register" close={() => setSelectedKey("")}>
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 break-words">
          <p>{selected.type} · {selected.date} · {selected.status}</p>
          <p>{contactLink(selected)} · {selected.method} · {money(selected.amount)}</p>
          {(selected.notes || selected.journal?.reference) && <p>{selected.notes || selected.journal?.reference}</p>}
          {!!selected.references.length && <div className="voucher-invoice-links">{selected.references.map(({ trade }) =>
            <button key={trade.id} className="link" type="button" onClick={() => { setSelectedKey(""); openTrade(trade); }}>{trade.number}{trade.reference?.trim() ? ` · Ref: ${trade.reference.trim()}` : ""}</button>)}</div>}
        </div>
        <button type="button" className="secondary ml-auto shrink-0" onClick={downloadVoucher}>Download CSV</button>
      </div>
      {!!entries.length && <>
        <h3>{selected.journal ? "Journal entries" : "Debit and credit breakdown"}</h3>
        {!selected.journal && <p className="field-help">This breakdown is derived from the voucher’s source records. Check the voucher status for settlement.</p>}
        <Table headers={["Account", "Description", "Debit", "Credit"]} rows={entries.map(line => [
          line.account, line.description || "—", money(line.debit), money(line.credit),
        ])} />
        <p className="voucher-journal-total">Debit total {money(round(entries.reduce((sum, line) => sum + line.debit, 0)))} · Credit total {money(round(entries.reduce((sum, line) => sum + line.credit, 0)))}</p>
      </>}
      {!!selected.allocations.length && <>
        <h3>Payment breakdown</h3>
        <Table headers={["Bill or allocation", "Amount"]} rows={selected.allocations.map(line => [line.reference, money(line.amount)])} />
      </>}
    </Modal>}
  </>;
}
