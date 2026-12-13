"use client";
import { useState, type FormEvent } from "react";
import { chartAccounts } from "@/lib/stockwell/accounts";
import { nextBankVoucherNumber, saveBankVoucher, type BankVoucher } from "@/lib/stockwell/bank-vouchers";
import { today, uid, type Store } from "@/lib/stockwell/model";
import { Field, NumericInput } from "@/components/stockwell/ui";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { useRecoverableState } from "../ui-state-recovery";
export function BankVoucherForm({ s, voucher, commit, depositOnly = false }: { s: Store; voucher?: BankVoucher; commit: (s: Store, message: string) => Promise<void>; depositOnly?: boolean }) {
  const recoveryId = depositOnly ? "deposit" : voucher?.id || "new";
  const [kind, setKind] = useRecoverableState<BankVoucher["kind"]>(`form.bank-voucher.kind.${recoveryId}`, voucher?.kind || "Receipt");
  const [accountId, setAccountId] = useRecoverableState(`form.bank-voucher.account.${recoveryId}`, voucher?.accountId || "");
  const [error, setError] = useState("");
  const banks = (s.financialAccounts || []).filter(a => a.active !== false);
  const chart = chartAccounts(s);
  const cashAccount = chart.find(a => a.name === "Cash" && a.type === "Asset" && !chart.some(child => child.parentId === a.id));
  const counterAccounts = chart.filter(a => a.type !== "Unclassified" && !chart.some(child => child.parentId === a.id) && (!(s.financialAccounts || []).some(bank => bank.ledgerAccountId === a.id) || a.name === "Cash" && a.type === "Asset"));
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (key: string) => String(f.get(key) || "").trim();
    const post = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "post";
    try {
      if (!accountId) throw new Error("Select a bank or wallet.");
      if (depositOnly && !cashAccount) throw new Error("Create or classify a Cash asset account before recording a bank deposit.");
      if (!depositOnly && kind === "Transfer" && !text("toAccountId")) throw new Error("Select a destination bank or wallet.");
      if (!depositOnly && kind !== "Transfer" && !text("counterAccountId")) throw new Error("Select a counter-account.");
      const next = saveBankVoucher(s, { id: voucher?.id || uid(), number: voucher?.number || nextBankVoucherNumber(s), createdAt: voucher?.createdAt || Date.now(),
        date: text("date"), kind: depositOnly ? "Receipt" : kind, accountId, toAccountId: depositOnly ? "" : kind === "Transfer" ? text("toAccountId") : "", counterAccountId: depositOnly ? cashAccount?.id || "" : kind !== "Transfer" ? text("counterAccountId") : "",
        amount: Number(text("amount")), reference: text("reference"), notes: text("notes"), status: "draft",
      }, post);
      try {
        await commit(next, post ? "Bank voucher posted. Account balances updated." : "Bank voucher draft saved.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "The voucher could not be saved. Check your connection and try again.");
      }
    } catch (err) { setError(err instanceof Error ? err.message : "The voucher could not be saved. Check the date, accounts, amount, and your connection, then try again."); }
  }
  return <form onSubmit={save}>
    <p>{depositOnly ? "Record cash physically deposited from the drawer into a bank or wallet. This reduces cash in hand and increases the selected account balance." : "Use bank vouchers for receipts, payments, and transfers. To deposit drawer cash, record a Receipt voucher with Cash as the counter-account; this reduces cash in hand and increases the bank balance. For income received, select the income account as the counter-account. Settle customer or supplier bills through Record payment. Drafts have no balance effect."}</p>
    <div className="form-grid">
      <Field label="Voucher number"><input value={voucher?.number || nextBankVoucherNumber(s)} readOnly /></Field>
      {!depositOnly && <Field label="Voucher type"><GlassSelect value={kind} onValueChange={value => setKind(value as BankVoucher["kind"])}><option>Receipt</option><option>Payment</option><option>Transfer</option></GlassSelect></Field>}
      <Field label="Date"><input name="date" type="date" defaultValue={voucher?.date || today()} required /></Field>
      <Field label={!depositOnly && kind === "Transfer" ? "From account" : "Bank / wallet"}><GlassSelect value={accountId} onValueChange={setAccountId} required><option value="">Select account</option>{banks.map(a => <option key={a.id} value={a.id}>{a.name}{a.ledgerAccountId ? "" : " (link ledger in Settings)"}</option>)}</GlassSelect></Field>
      {depositOnly ? <Field label="Counter-account"><input value={cashAccount ? `${cashAccount.code} · ${cashAccount.name}` : "Cash asset account is not configured"} readOnly aria-invalid={!cashAccount} /></Field> : kind === "Transfer" ? <Field label="To account"><GlassSelect key="destination" name="toAccountId" defaultValue={voucher?.toAccountId || ""} required><option value="">Select destination</option>{banks.filter(a => a.id !== accountId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</GlassSelect></Field> : <Field label="Counter-account"><GlassSelect key="counter" name="counterAccountId" defaultValue={voucher?.counterAccountId || ""} required><option value="">Select account</option>{counterAccounts.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</GlassSelect></Field>}
      <Field label="Amount (PKR)"><NumericInput name="amount"  min="0.01" step="0.01" defaultValue={voucher?.amount} required /></Field>
      <Field label="Reference"><input name="reference" defaultValue={voucher?.reference || ""} maxLength={200} /></Field>
      <Field label="Notes"><textarea name="notes" defaultValue={voucher?.notes || ""} maxLength={2000} /></Field>
    </div>
    {error && <p role="alert">{error}</p>}
    {!cashAccount && depositOnly && <p className="form-error" role="alert">Create or classify a Cash asset account before recording a bank deposit.</p>}
    <div className="form-foot"><button className="secondary" value="draft" disabled={depositOnly && !cashAccount}>Save draft</button><button className="primary" value="post" disabled={depositOnly && !cashAccount}>Post voucher</button></div>
  </form>;
}
