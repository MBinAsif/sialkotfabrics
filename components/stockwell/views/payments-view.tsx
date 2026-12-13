"use client";
import { useState, type JSX } from "react";
import { ChequeRegister } from "./cheque-register";
import type { Actor } from "@/lib/stockwell/operations";
import { financialBalanceSnapshot } from "@/lib/stockwell/operations";
import { BankVouchersView } from "./bank-vouchers-view";
import { Badge, Field, Modal, Stat, Table, NumericInput } from "@/components/stockwell/ui";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { bankStatement, saveFinancialAccount, sharedBankLedger } from "@/lib/stockwell/bank-vouchers";
import { downloadLedgerExcel } from "@/lib/stockwell/ledger-export";
import { FileSpreadsheet } from "lucide-react";
import { availableAdvancePayments, compareDatedNewestFirst, financialRows, isPurchaseTrade, money, returnNotesWithNumbers, round, today, uid, type Store } from "@/lib/stockwell/model";
import { useRecoverableState } from "../ui-state-recovery";
type Props = {
  actor: Actor;
  members: { id: string; name: string }[];
  receivables: number;
  payables: number;
  cash: number;
  bank: number;
  s: Store;
  cName: (id: string, supplier?: boolean) => string;
  canAccessParty: (kind: "Customer" | "Supplier") => boolean;
  openPartyEntries?: (kind: "Customer" | "Supplier", contactId: string) => void;
  inRange: (date: string) => boolean;
  matches: (...values: unknown[]) => boolean;
  commit: (next: Store, message: string) => void;
};
export function PaymentsView({
  actor,
  members,
  receivables,
  payables,
  cash,
  bank,
  s,
  cName,
  canAccessParty,
  openPartyEntries,
  inRange,
  matches,
  commit,
}: Props) {
  const [partner, setPartner] = useRecoverableState("payments.partner", "");
  const [partnerDraft, setPartnerDraft] = useRecoverableState("payments.partner-draft", "");
  const [partnerKind, setPartnerKind] = useRecoverableState<"Contribution" | "Withdrawal">("payments.partner-kind", "Withdrawal");
  const [partnerMethod, setPartnerMethod] = useRecoverableState("payments.partner-method", "Cash");
  const [partnerError, setPartnerError] = useState("");
  const [ledgerPartner, setLedgerPartner] = useRecoverableState("payments.ledger-partner", "");
  const [accountName, setAccountName] = useRecoverableState("payments.account-name", "");
  const [accountNumberInput, setAccountNumberInput] = useRecoverableState("payments.account-number", "");
  const [accountType, setAccountType] = useRecoverableState<"Bank" | "Wallet">("payments.account-type", "Bank");
  const [accountOpeningBalance, setAccountOpeningBalance] = useRecoverableState("payments.account-opening-balance", "0");
  const [accountOpeningDate, setAccountOpeningDate] = useRecoverableState("payments.account-opening-date", "");
  const [accountError, setAccountError] = useState("");
  const [historyAccountId, setHistoryAccountId] = useRecoverableState("payments.history-account", "");
  const [accountHistoryFrom, setAccountHistoryFrom] = useRecoverableState("payments.account-history-from", "");
  const [accountHistoryTo, setAccountHistoryTo] = useRecoverableState("payments.account-history-to", "");
  const [bankHistoryFrom, setBankHistoryFrom] = useRecoverableState("payments.bank-history-from", "");
  const [bankHistoryTo, setBankHistoryTo] = useRecoverableState("payments.bank-history-to", "");
  const [paymentHistoryPage, setPaymentHistoryPage] = useState(0);
  const partnerNames = Array.from(new Set([...(s.partnerNames || []), ...(s.partners || []).map(entry => entry.partner)].map(name => name.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const partnerAccounts = (s.financialAccounts || []).filter(account => account.active !== false);
  const partnerLedgerEntries = (s.partners || [])
    .filter(entry => !ledgerPartner || entry.partner === ledgerPartner)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0));
  const partnerBalances = new Map<string, number>();
  const partnerRunningBalances = new Map<string, number>();
  let ledgerContributions = 0;
  let ledgerWithdrawals = 0;
  for (const entry of partnerLedgerEntries) {
    const delta = entry.kind === "Contribution" ? entry.amount : -entry.amount;
    const balance = (partnerBalances.get(entry.partner) || 0) + delta;
    partnerBalances.set(entry.partner, balance);
    partnerRunningBalances.set(entry.id, balance);
    if (entry.kind === "Contribution") ledgerContributions += entry.amount;
    else ledgerWithdrawals += entry.amount;
  }
  const partnerLedgerRows = partnerLedgerEntries;
  const partnerNetCapital = round(ledgerContributions - ledgerWithdrawals);
  const partnerSide = (bal: number) => (bal === 0 ? "" : bal > 0 ? "Cr" : "Dr");
  const sharedLedger = sharedBankLedger(s);
  const trades = [...s.invoices, ...s.purchases];
  const bankHistory = financialRows(s)
    .filter((row) => row.financialAccountId && row.bank !== 0)
    .filter((row) => (!bankHistoryFrom || row.date >= bankHistoryFrom) && (!bankHistoryTo || row.date <= bankHistoryTo))
    .filter((row) => inRange(row.date) && matches(row.date, row.reference, row.type, row.head, row.method, row.contactId, row.bank))
    .map((row) => {
      const account = (s.financialAccounts || []).find((candidate) => candidate.id === row.financialAccountId);
      const trade = trades.find((candidate) => candidate.number === row.reference);
      const contact = trade
        ? cName(trade.contactId, isPurchaseTrade(trade))
        : row.contactId
          ? cName(row.contactId, row.type.toLowerCase().includes("supplier"))
          : "—";
      const contactId = trade?.contactId || row.contactId || "";
      const contactKind = trade ? isPurchaseTrade(trade) ? "Supplier" as const : "Customer" as const
        : row.type.toLowerCase().includes("supplier") ? "Supplier" as const : "Customer" as const;
      return { row, account, trade, contact, contactId, contactKind };
    })
    .sort((a, b) => b.row.date.localeCompare(a.row.date) || b.row.reference.localeCompare(a.row.reference, undefined, { numeric: true }));
  const historyAccount = (s.financialAccounts || []).find(account => account.id === historyAccountId);
  const accountLedgerStatement = historyAccount
    ? bankStatement(s, historyAccount, accountHistoryFrom, accountHistoryTo)
    : null;
  const accountLedgerOpening = accountLedgerStatement
    ? round(accountLedgerStatement.opening + accountLedgerStatement.openingAdjustment)
    : 0;
  const accountHistory = historyAccount ? financialRows(s)
    .filter(row => row.financialAccountId === historyAccount.id && row.bank !== 0)
    .filter(row => (!accountHistoryFrom || row.date >= accountHistoryFrom) && (!accountHistoryTo || row.date <= accountHistoryTo))
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference, undefined, { numeric: true })) : [];
  const paymentHistoryEntries = [
    ...s.invoices
      .filter(t => t.status !== "draft" && t.status !== "void" && t.paid > 0)
      .map(t => ({
        id: t.id,
        createdAt: t.createdAt || 0,
        date: t.date,
        contactId: t.contactId,
        contactKind: "Customer" as const,
        contact: t.contactId ? cName(t.contactId) : [t.walkInName, t.walkInCompany, t.walkInPhone].filter(Boolean).join(" · ") || "Walk-in customer",
        reference: t.number,
        kind: "Customer",
        amount: t.paid,
        balanceAfter: t.balanceAfter,
        method: t.method,
        cheque: "",
        chequeStatus: undefined as string | undefined,
        head: t.head,
      })),
    ...s.purchases
      .filter(t => t.status !== "draft" && t.status !== "void" && t.paid > 0)
      .map(t => ({
        id: t.id,
        createdAt: t.createdAt || 0,
        date: t.date, contactId: t.contactId, contactKind: "Supplier" as const, contact: cName(t.contactId, true), reference: t.number,
        kind: "Supplier", amount: t.paid, balanceAfter: t.balanceAfter, method: t.method, cheque: "",
        chequeStatus: undefined as string | undefined, head: t.head,
      })),
    ...s.payments.map(p => {
      const tradeReference = [...s.invoices, ...s.purchases].find(t => t.id === p.tradeId)?.number || "";
      const returnNotes = returnNotesWithNumbers(p, s.returns, true);
      const isReturnRefund = p.amount < 0 && returnNotes?.startsWith("Automatic refund for return ");
      const returnReferences = isReturnRefund ? returnNotes.slice("Automatic refund for return ".length) : "";
      const reference = p.advanceApplication ? `Advance applied · ${tradeReference || "bill"}` : p.accountLevel ? `${p.kind} account payment` : p.advance && !p.tradeId ? `${p.kind} advance payment · ${money(availableAdvancePayments(s, p.kind, p.contactId).find(advance => advance.payment.id === p.id)?.amount || 0)} remaining` : p.allocations?.length ? p.allocations.map(allocation => [...s.invoices, ...s.purchases].find(trade => trade.id === allocation.tradeId)?.number).filter(Boolean).join(", ") : tradeReference;
      return {
        id: p.id,
        createdAt: p.createdAt || 0,
        date: p.date, contactId: p.contactId, contactKind: p.kind, contact: cName(p.contactId, p.kind === "Supplier"),
        kind: p.kind, amount: p.amount, balanceAfter: p.balanceAfter,
        reference: isReturnRefund ? `${reference} · ${returnReferences}` : reference,
        method: p.advanceApplication ? "Advance applied" : p.chequeStatus ? `Cheque ${p.chequeStatus}` : isReturnRefund ? `Refund · ${p.method} · ${p.balanceAfter ? "balance snapshot recorded" : "balance not recorded"}` : p.method,
        cheque: p.chequeNumber ? `${p.chequeNumber} · ${p.chequeBank} · due ${p.chequeDate}${p.clearedDate ? ` · cleared ${p.clearedDate}` : ""}` : "",
        chequeStatus: p.chequeStatus, head: p.head,
      };
    }),
    ...(s.partners || []).map(entry => ({
      id: entry.id,
      createdAt: entry.createdAt || 0,
      date: entry.date, contact: entry.partner, contactId: undefined, contactKind: undefined, reference: entry.notes || "",
      kind: `Partner ${entry.kind}`,
      amount: entry.kind === "Contribution" ? entry.amount : -entry.amount,
      balanceAfter: entry.balanceAfter,
      method: entry.method, cheque: "", chequeStatus: undefined as string | undefined,
      head: "Partner capital",
    })),
  ].filter(p => inRange(p.date) && matches(p.contact, p.reference, p.kind, p.head, p.cheque, p.method))
    .reverse()
    .sort((a, b) => compareDatedNewestFirst({ date: a.date, createdAt: a.createdAt, number: a.reference }, { date: b.date, createdAt: b.createdAt, number: b.reference }));
  const paymentHistoryPageSize = 15;
  const paymentHistoryPageCount = Math.ceil(paymentHistoryEntries.length / paymentHistoryPageSize);
  const currentPaymentHistoryPage = Math.min(paymentHistoryPage, Math.max(0, paymentHistoryPageCount - 1));
  const visiblePaymentHistory = paymentHistoryEntries.slice(
    currentPaymentHistoryPage * paymentHistoryPageSize,
    (currentPaymentHistoryPage + 1) * paymentHistoryPageSize,
  );
  const partyName = (name: string, kind?: "Customer" | "Supplier", contactId?: string) =>
    kind && contactId && canAccessParty(kind) && openPartyEntries
      ? <button type="button" className="link" onClick={() => openPartyEntries(kind, contactId)}>{name}</button>
      : name;
  const accountLedgerData = (() => {
    if (!historyAccount) return { rows: [] as (string | JSX.Element)[][], exportRows: [] as (string | number)[][], totalDebit: 0, totalCredit: 0, closing: 0 };
    const side = (bal: number) => (bal === 0 ? "" : bal > 0 ? "Dr" : "Cr");
    let running = accountLedgerOpening;
    let totalDebit = 0;
    let totalCredit = 0;
    const rows: (string | JSX.Element)[][] = [];
    const exportRows: (string | number)[][] = [];
    if (accountLedgerOpening !== 0 || accountHistoryFrom) {
      rows.push([
        accountHistoryFrom || "Opening",
        "",
        "Balance b/f",
        "",
        "",
        money(Math.abs(accountLedgerOpening)),
        side(accountLedgerOpening),
      ]);
      exportRows.push([
        accountHistoryFrom || "Opening",
        "",
        "Balance b/f",
        "",
        "",
        Math.abs(accountLedgerOpening),
        side(accountLedgerOpening),
      ]);
    }
    for (const row of accountHistory) {
      const debit = row.bank > 0 ? round(row.bank) : 0;
      const credit = row.bank < 0 ? round(-row.bank) : 0;
      totalDebit = round(totalDebit + debit);
      totalCredit = round(totalCredit + credit);
      running = round(running + debit - credit);
      const trade = trades.find(candidate => candidate.number === row.reference);
      const contact = trade ? cName(trade.contactId, isPurchaseTrade(trade)) : row.contactId ? cName(row.contactId, row.type.toLowerCase().includes("supplier")) : "";
      const kind = trade ? isPurchaseTrade(trade) ? "Supplier" as const : "Customer" as const : row.type.toLowerCase().includes("supplier") ? "Supplier" as const : "Customer" as const;
      const label = trade ? (isPurchaseTrade(trade) ? "Purchase" : "Sale") : row.type;
      const particulars = contact
        ? <>{label} — {partyName(contact, kind, trade?.contactId || row.contactId)}</>
        : label;
      rows.push([
        row.date,
        row.reference || "",
        particulars,
        debit ? money(debit) : "",
        credit ? money(credit) : "",
        money(Math.abs(running)),
        side(running),
      ]);
      exportRows.push([
        row.date,
        row.reference || "",
        contact ? `${label} — ${contact}` : label,
        debit || "",
        credit || "",
        Math.abs(running),
        side(running),
      ]);
    }
    if (rows.length) {
      rows.push([
        "",
        "",
        "Totals",
        money(totalDebit),
        money(totalCredit),
        money(Math.abs(running)),
        side(running),
      ]);
      exportRows.push([
        "",
        "",
        "Totals",
        totalDebit,
        totalCredit,
        Math.abs(running),
        side(running),
      ]);
    }
    return { rows, exportRows, totalDebit, totalCredit, closing: running };
  })();
  const paymentHistorySection = <section className="card payment-history-card">
    <div className="section-head">
      <div><h2>Payment history</h2><p>Includes payments collected when a transaction was created. Cash and bank balances are shown as recorded at posting; later dated corrections appear in current and as-of balances.</p></div>
    </div>
    <div className="payment-history-desktop"><Table
      headers={[
        "Date", "Contact", "Reference", "Type", "Amount", "Method", "Cheque details", "Account head",
        "Cash balance recorded", "Bank balance recorded",
        ...(s.financialAccounts || []).map(account => `${account.name} balance recorded`), "Action",
      ]}
      rows={visiblePaymentHistory.map((p) => [
        p.date,
        partyName(p.contact, p.contactKind, p.contactId),
        p.reference,
        <Badge tone={p.kind === "Customer" || p.kind === "Partner Contribution" ? "green" : "amber"}>{p.kind}</Badge>,
        money(p.amount),
        p.method,
        p.cheque,
        p.head,
        p.balanceAfter ? money(p.balanceAfter.cash) : "Not recorded",
        p.balanceAfter ? money(p.balanceAfter.bank) : "Not recorded",
        ...(s.financialAccounts || []).map(account => {
          if (!p.balanceAfter?.bankAccounts) return "Not recorded";
          const snapshot = p.balanceAfter.bankAccounts.find(entry => entry.id === account.id);
          return snapshot ? money(snapshot.balance) : "Not configured";
        }),
        p.chequeStatus === "pending" ? "Use cheque register" : "",
      ])}
    /></div>
    <div className="payment-history-mobile" aria-label="Payment history">
      {visiblePaymentHistory.length ? visiblePaymentHistory.map((payment) => <article className="payment-history-mobile-entry" key={payment.id}>
        <div className="payment-history-mobile-heading">
          <div><strong>{partyName(payment.contact, payment.contactKind, payment.contactId)}</strong><small>{payment.date} · {payment.reference || "No reference"}</small></div>
          <Badge tone={payment.kind === "Customer" || payment.kind === "Partner Contribution" ? "green" : "amber"}>{payment.kind}</Badge>
        </div>
        <div className="payment-history-mobile-amount"><span>{payment.method}</span><strong>{money(payment.amount)}</strong></div>
        <div className="payment-history-mobile-meta">
          {payment.head && <span>Account head · {payment.head}</span>}
          {payment.cheque && <span>Cheque · {payment.cheque}</span>}
        </div>
        <div className="payment-history-mobile-balances">
          <div><small>Cash balance recorded</small><strong>{payment.balanceAfter ? money(payment.balanceAfter.cash) : "Not recorded"}</strong></div>
          <div><small>Total bank balance recorded</small><strong>{payment.balanceAfter ? money(payment.balanceAfter.bank) : "Not recorded"}</strong></div>
        </div>
        {!!(s.financialAccounts || []).length && <details className="payment-history-mobile-accounts">
          <summary>Bank and wallet balances ({s.financialAccounts!.length})</summary>
          <div>{s.financialAccounts!.map(account => {
            const snapshot = payment.balanceAfter?.bankAccounts?.find(entry => entry.id === account.id);
            return <div key={account.id}><span>{account.name}</span><strong>{!payment.balanceAfter?.bankAccounts ? "Not recorded" : snapshot ? money(snapshot.balance) : "Not configured"}</strong></div>;
          })}</div>
        </details>}
        {payment.chequeStatus === "pending" && <p className="payment-history-mobile-action">Pending cheque · use the cheque register to update its status.</p>}
      </article>) : <p className="payment-history-mobile-empty">No payments match these filters.</p>}
    </div>
    {paymentHistoryPageCount > 1 && <nav className="account-week-pagination" aria-label="Payment history pages">
      <button className="secondary" disabled={currentPaymentHistoryPage === 0} onClick={() => setPaymentHistoryPage(currentPaymentHistoryPage - 1)}>← Previous</button>
      <span aria-live="polite">Showing {currentPaymentHistoryPage * paymentHistoryPageSize + 1}–{Math.min((currentPaymentHistoryPage + 1) * paymentHistoryPageSize, paymentHistoryEntries.length)} of {paymentHistoryEntries.length} payments · Page {currentPaymentHistoryPage + 1} of {paymentHistoryPageCount}</span>
      <button className="secondary" disabled={currentPaymentHistoryPage >= paymentHistoryPageCount - 1} onClick={() => setPaymentHistoryPage(currentPaymentHistoryPage + 1)}>Next →</button>
    </nav>}
  </section>;
  return (
    <div className="payments-page">
      {paymentHistorySection}
      <div className="stats-grid three">
        <Stat
          label="Customer receivables"
          value={money(receivables)}
          detail="Net of settled customer advances"
          accent
        />
        <Stat
          label="Supplier payables"
          value={money(payables)}
          detail="Net of settled supplier advances"
        />
        <Stat
          label="Cash / Bank"
          value={money(cash)}
          detail={`Bank ${money(bank)}`}
        />
      </div>
      <ChequeRegister s={s} actor={actor} members={members} matches={matches} commit={commit} />
      {historyAccount && <Modal title={`${historyAccount.name} ledger`} close={() => setHistoryAccountId("")}>
        <div className="section-head">
          <p>Chronological bank account ledger in PKR.</p>
          <button
            type="button"
            className="secondary-button"
            disabled={!accountLedgerData.exportRows.length}
            onClick={() => void downloadLedgerExcel({
              title: `${historyAccount.name} Ledger (PKR)`,
              sheetName: "Bank Ledger",
              filename: `bank-ledger-${historyAccount.name}`,
              columns: ["Date", "Reference", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"],
              rows: accountLedgerData.exportRows,
            })}
          >
            <FileSpreadsheet size={16} /> Download Excel
          </button>
        </div>
        <div className="form-grid">
          <Field label="From date"><input type="date" value={accountHistoryFrom} onChange={event => setAccountHistoryFrom(event.target.value)} /></Field>
          <Field label="To date"><input type="date" value={accountHistoryTo} onChange={event => setAccountHistoryTo(event.target.value)} /></Field>
        </div>
        <Table
          headers={["Date", "Reference", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"]}
          empty="No transactions have been recorded for this account"
          rows={accountLedgerData.rows}
        />
      </Modal>}
      {actor.role === "owner" && <section className="card mt-8 partner-ledger-card">
        <div className="section-head">
          <div><h2>Partner ledger</h2><p>Chronological partner capital ledger in PKR.</p></div>
          <div className="journal-register-actions">
            <Badge>{partnerLedgerRows.length} entries</Badge>
            <button
              type="button"
              className="secondary-button"
              disabled={!partnerLedgerRows.length}
              onClick={() => {
                const columns = ledgerPartner
                  ? ["Date", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"]
                  : ["Date", "Partner", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"];
                const exportRows: (string | number)[][] = [
                  ...partnerLedgerRows.map(entry => {
                    const bal = round(partnerRunningBalances.get(entry.id) || 0);
                    const particulars = `${entry.kind === "Contribution" ? "Capital contribution" : "Partner drawing"} (${entry.method})${entry.notes ? ` — ${entry.notes}` : ""}`;
                    const debit = entry.kind === "Withdrawal" ? round(entry.amount) : "";
                    const credit = entry.kind === "Contribution" ? round(entry.amount) : "";
                    return ledgerPartner
                      ? [entry.date, particulars, debit, credit, Math.abs(bal), partnerSide(bal)]
                      : [entry.date, entry.partner, particulars, debit, credit, Math.abs(bal), partnerSide(bal)];
                  }),
                  ledgerPartner
                    ? ["", "Totals", round(ledgerWithdrawals), round(ledgerContributions), Math.abs(partnerNetCapital), partnerSide(partnerNetCapital)]
                    : ["", "", "Totals", round(ledgerWithdrawals), round(ledgerContributions), Math.abs(partnerNetCapital), partnerSide(partnerNetCapital)],
                ];
                void downloadLedgerExcel({
                  title: `Partner Ledger${ledgerPartner ? ` — ${ledgerPartner}` : ""} (PKR)`,
                  sheetName: "Partner Ledger",
                  filename: ledgerPartner ? `partner-ledger-${ledgerPartner}` : "partner-ledger",
                  columns,
                  rows: exportRows,
                });
              }}
            >
              <FileSpreadsheet size={16} /> Download Excel
            </button>
          </div>
        </div>
        <div className="form-grid">
          <Field label="Partner"><GlassSelect value={ledgerPartner} onValueChange={setLedgerPartner}><option value="">All partners</option>{partnerNames.map(name => <option key={name} value={name}>{name}</option>)}</GlassSelect></Field>
        </div>
        <div className="stats-grid three mt-8">
          <Stat label="Total credit (Contributions)" value={money(ledgerContributions)} detail={ledgerPartner || "All partners"} accent />
          <Stat label="Total debit (Drawings)" value={money(ledgerWithdrawals)} detail={ledgerPartner || "All partners"} />
          <Stat label="Closing capital balance" value={`${money(Math.abs(partnerNetCapital))}${partnerNetCapital ? ` ${partnerSide(partnerNetCapital)}` : ""}`} detail={ledgerPartner || "All partners"} />
        </div>
        <Table
          headers={ledgerPartner
            ? ["Date", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"]
            : ["Date", "Partner", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"]}
          empty={ledgerPartner ? "No capital movements for this partner" : "No partner capital movements recorded"}
          rows={[
            ...partnerLedgerRows.map(entry => {
              const bal = round(partnerRunningBalances.get(entry.id) || 0);
              const particulars = `${entry.kind === "Contribution" ? "Capital contribution" : "Partner drawing"} (${entry.method})${entry.notes ? ` — ${entry.notes}` : ""}`;
              const debit = entry.kind === "Withdrawal" ? money(entry.amount) : "";
              const credit = entry.kind === "Contribution" ? money(entry.amount) : "";
              return ledgerPartner
                ? [entry.date, particulars, debit, credit, money(Math.abs(bal)), partnerSide(bal)]
                : [entry.date, entry.partner, particulars, debit, credit, money(Math.abs(bal)), partnerSide(bal)];
            }),
            ...(partnerLedgerRows.length
              ? [ledgerPartner
                  ? ["", "Totals", money(round(ledgerWithdrawals)), money(round(ledgerContributions)), money(Math.abs(partnerNetCapital)), partnerSide(partnerNetCapital)]
                  : ["", "", "Totals", money(round(ledgerWithdrawals)), money(round(ledgerContributions)), money(Math.abs(partnerNetCapital)), partnerSide(partnerNetCapital)]]
              : []),
          ]}
        />
      </section>}
      {actor.role === "owner" && <section className="card mt-8">
        <div className="section-head">
          <div><h2>Partner capital movements</h2><p>Record cash or bank money introduced by a partner or taken from the business.</p></div>
        </div>
        <form className="partner-entry-form" onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const name = partner.trim();
          const amount = Number(form.get("partnerAmount"));
          const date = String(form.get("partnerDate") || "");
          const notes = String(form.get("partnerNotes") || "").trim();
          if (!name) { setPartnerError("Enter the partner name."); return; }
          if (!Number.isFinite(amount) || amount <= 0) { setPartnerError("Enter an amount greater than zero."); return; }
          const account = partnerAccounts.find(candidate => candidate.name === partnerMethod);
          const canonicalName = partnerNames.find(existing => existing.localeCompare(name, undefined, { sensitivity: "base" }) === 0) || name;
          const recorded = {
            ...s,
            partnerNames: partnerNames.some(existing => existing.localeCompare(name, undefined, { sensitivity: "base" }) === 0) ? s.partnerNames || [] : [...(s.partnerNames || []), name],
            partners: [...(s.partners || []), { id: uid(), createdAt: Date.now(), date, partner: canonicalName, kind: partnerKind, amount: round(amount), method: partnerMethod, financialAccountId: account?.id, notes }],
          };
          const entry = recorded.partners.at(-1)!;
          const snapshot = financialBalanceSnapshot(recorded);
          const next = { ...recorded, partners: recorded.partners.map(item => item.id === entry.id ? { ...item, balanceAfter: snapshot } : item) };
          commit(next, `Partner ${partnerKind.toLowerCase()} recorded.`);
          setPartner("");
          setPartnerError("");
          event.currentTarget.reset();
          setPartnerMethod("Cash");
          setPartnerKind("Withdrawal");
        }}>
          <div className="form-grid partner-form">
            <Field label="Partner (required)"><div className="partner-add-field"><GlassSelect value={partner} onValueChange={value => { setPartner(value); if (partnerError) setPartnerError(""); }} searchable searchPlaceholder="Search partners…" aria-label="Partner" aria-required={true}><option value="">Select partner</option>{partnerNames.map(name => <option key={name} value={name}>{name}</option>)}</GlassSelect><div className="partner-add"><input value={partnerDraft} onChange={event => setPartnerDraft(event.target.value)} placeholder="New partner name" maxLength={120} aria-label="New partner name" /><button className="secondary" type="button" disabled={!partnerDraft.trim() || partnerNames.some(name => name.localeCompare(partnerDraft.trim(), undefined, { sensitivity: "base" }) === 0)} onClick={() => {
              const name = partnerDraft.trim();
              if (!name || partnerNames.some(existing => existing.localeCompare(name, undefined, { sensitivity: "base" }) === 0)) return;
              commit({ ...s, partnerNames: [...(s.partnerNames || []), name] }, "Partner added.");
              setPartner(name);
              setPartnerDraft("");
              setPartnerError("");
            }}>Add partner</button></div></div></Field>
            <Field label="Movement"><GlassSelect value={partnerKind} onValueChange={value => setPartnerKind(value as typeof partnerKind)}><option>Contribution</option><option>Withdrawal</option></GlassSelect></Field>
            <Field label="Cash / bank account"><GlassSelect value={partnerMethod} onValueChange={setPartnerMethod} required><option value="Cash">Cash</option>{partnerAccounts.map(account => <option key={account.id} value={account.name}>{account.name} · {account.type}</option>)}</GlassSelect></Field>
            <Field label="Amount (PKR)"><NumericInput name="partnerAmount"  min="0.01" step="0.01" placeholder="0.00" required onChange={() => { if (partnerError) setPartnerError(""); }} /></Field>
            <Field label="Date"><input name="partnerDate" type="date" required defaultValue={today()} /></Field>
            <Field label="Notes"><input name="partnerNotes" maxLength={500} placeholder="Optional reference or note" /></Field>
          </div>
          <div className="partner-form-actions">
            <div><p className="form-hint">{partnerKind === "Contribution" ? "Increases the business cash or bank balance." : "Reduces the business cash or bank balance."}</p>{partnerError && <p className="form-error" id="partner-name-error" role="alert">{partnerError}</p>}</div>
            <button className="primary" type="submit">Record {partnerKind.toLowerCase()}</button>
          </div>
        </form>
        <Table headers={["Date", "Partner", "Movement", "Amount", "Cash / bank account", "Notes"]} rows={(s.partners || []).filter(entry => inRange(entry.date) && matches(entry.partner, entry.kind, entry.method, entry.notes)).slice().reverse().sort(compareDatedNewestFirst).map(entry => [entry.date, entry.partner, <Badge tone={entry.kind === "Contribution" ? "green" : "amber"}>{entry.kind}</Badge>, money(entry.amount), entry.method, entry.notes || "—"])} empty="No partner capital movements in this period" />
      </section>}
      <section className="card mt-8">
        <div className="section-head"><div><h2>Bank and wallet accounts</h2><p>All bank accounts and wallets post to the shared Bank asset ledger. Each account retains its own opening balance, statement, and transaction history.</p></div></div>
        {accountError && <p className="form-error" role="alert">{accountError}</p>}
        <form className="form-grid account-form" onSubmit={event => {
          event.preventDefault();
          const name = accountName.trim();
          if (!name) { setAccountError("Enter an account name."); return; }
          if ((s.financialAccounts || []).some(account => account.name.toLowerCase() === name.toLowerCase())) { setAccountError("That payment account already exists."); return; }
          try {
            const openingBalance = Number(accountOpeningBalance || 0);
            if (!Number.isFinite(openingBalance) || openingBalance < 0 || round(openingBalance) !== openingBalance || openingBalance > 0 && !accountOpeningDate) { setAccountError("Enter a valid opening balance and its date."); return; }
            commit(saveFinancialAccount(s, { id: uid(), name, accountNumber: accountNumberInput.trim() || undefined, type: accountType, active: true, openingBalance, openingDate: accountOpeningDate }), "Payment account added.");
            setAccountName(""); setAccountNumberInput(""); setAccountOpeningBalance("0"); setAccountOpeningDate(""); setAccountError("");
          } catch (error) { setAccountError(error instanceof Error ? error.message : "The payment account could not be added. Check its name, type, opening balance, and linked ledger."); }
        }}>
          <Field label="Account name"><input value={accountName} onChange={event => setAccountName(event.target.value)} placeholder="e.g. HBL Business Account" maxLength={120} required /></Field>
          <Field label="Account number (optional)"><input value={accountNumberInput} onChange={event => setAccountNumberInput(event.target.value)} placeholder="e.g. IBAN or account number" maxLength={80} /></Field>
          <Field label="Account type"><GlassSelect value={accountType} onValueChange={value => setAccountType(value as "Bank" | "Wallet")} required><option>Bank</option><option>Wallet</option></GlassSelect></Field>
          <Field label="Opening balance"><NumericInput  min="0" step="0.01" value={accountOpeningBalance} onChange={event => setAccountOpeningBalance(event.target.value)} required /></Field>
          <Field label="Opening balance date"><input type="date" value={accountOpeningDate} onChange={event => setAccountOpeningDate(event.target.value)} required={Number(accountOpeningBalance) > 0} /></Field>
          <button className="primary" type="submit">Add account</button>
        </form>
        <div className="permission-grid account-list">{(s.financialAccounts || []).map(account => <div key={account.id}>
          <b>{account.name} · {account.type}{account.accountNumber ? ` · ${account.accountNumber}` : ""}</b>
          <button type="button" className="link" onClick={() => setHistoryAccountId(account.id)}>View account history</button>
          <Field label="Shared Asset ledger"><div><input value={sharedLedger ? `${sharedLedger.code} · ${sharedLedger.name}` : "Bank asset head not configured"} readOnly /><small className="field-help">New accounts use the same Bank ledger; their balances remain separately tracked here.</small></div></Field>
          <button type="button" className="link" onClick={() => { try { commit(saveFinancialAccount(s, { ...account, active: account.active === false }), `${account.name} ${account.active === false ? "reactivated" : "deactivated"}.`); setAccountError(""); } catch (error) { setAccountError(error instanceof Error ? error.message : "The payment account could not be updated. Check its status and linked ledger."); } }}>{account.active === false ? "Reactivate" : "Deactivate"}</button>
        </div>)}</div>
      </section>
      <section className="card mt-8 bank-history-card">
        <div className="section-head">
          <div>
            <h2>Bank / wallet account history</h2>
            <p>Every bill receipt, supplier payment, expense, cheque settlement, and bank voucher posted to a named account.</p>
          </div>
          <Badge>{bankHistory.length} entries</Badge>
        </div>
        <div className="form-grid">
          <Field label="From date"><input type="date" value={bankHistoryFrom} max={bankHistoryTo || undefined} onChange={event => setBankHistoryFrom(event.target.value)} /></Field>
          <Field label="To date"><input type="date" value={bankHistoryTo} min={bankHistoryFrom || undefined} onChange={event => setBankHistoryTo(event.target.value)} /></Field>
        </div>
        <Table
          headers={["Date", "Bank / wallet", "Movement", "Bill / voucher", "Contact", "Amount", "Account head"]}
          empty="No bank-linked history in this period"
        rows={bankHistory.map(({ row, account, trade, contact, contactId, contactKind }) => [
            row.date,
            account?.name || "Account no longer in this workspace",
            <Badge tone={row.bank > 0 ? "green" : "amber"}>
              {row.bank > 0 ? "Received" : "Paid"}
            </Badge>,
            <div className="journal-register-reference">
              <span>{row.reference || "—"}</span>
              <small>{trade ? (isPurchaseTrade(trade) ? "Purchase" : "Sale") : row.type}</small>
            </div>,
            partyName(contact, contactKind, contactId),
            money(Math.abs(row.bank)),
            row.head || "—",
          ])}
        />
      </section>
      <BankVouchersView actor={actor} s={s} matches={matches} inRange={inRange} commit={commit} />
    </div>
  );
}
