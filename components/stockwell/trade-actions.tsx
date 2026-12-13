"use client";
import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { canCorrectTrade, canViewTrade, correctTrade, deleteDraft, postTrade, updateDraft, updatePostedTradeMetadata, type Actor } from "@/lib/stockwell/operations";
import { applyHeldCreditToTrade, availableContactCreditSources, balance, contactBalance, isPosted, money, nextContactVoucherNumber, orderedUnits, unitAllowsDecimals, recordPayment, round, stock, subtotal, supplierPayableBalance, today, total, uid, type Product, type Store, type Trade } from "@/lib/stockwell/model";
import { Field, Modal, Table, NumericInput } from "./ui";
import { GlassSelect } from "./glass-select";
import { getPaymentStatus, matchesProductQuery } from "@/lib/stockwell/record-selectors";
import { TradeProductSearch } from "./trade-product-search";
import { useRecoverableState } from "./ui-state-recovery";

export function TradeActions({ s, trade, kind, actor, commit, openProduct }: { s: Store; trade: Trade; kind: "Sale" | "Purchase"; actor: Actor; commit: (s: Store, message: string, draft?: boolean) => void | Promise<void>; openProduct?: (productId: string) => void }) {
  const [open, setOpen] = useRecoverableState(`trade-actions.${trade.id}.open`, false), [draft, setDraft] = useRecoverableState<Trade>(`trade-actions.${trade.id}.draft`, trade), [error, setError] = useState(""), [query, setQuery] = useRecoverableState(`trade-actions.${trade.id}.query`, ""), [category, setCategory] = useRecoverableState(`trade-actions.${trade.id}.category`, ""), [color, setColor] = useRecoverableState(`trade-actions.${trade.id}.color`, ""), [gsm, setGsm] = useRecoverableState(`trade-actions.${trade.id}.gsm`, ""), [unit, setUnit] = useRecoverableState(`trade-actions.${trade.id}.unit`, ""), [heldCredit, setHeldCredit] = useState(false), [useAdvance, setUseAdvance] = useState(false), [settlementPrompt, setSettlementPrompt] = useState(false), [paidNow, setPaidNow] = useState(0), [paymentMethod, setPaymentMethod] = useState("Cash"), [selectedOlderInvoices, setSelectedOlderInvoices] = useState<string[]>([]), [confirmReverse, setConfirmReverse] = useState(false), [notice, setNotice] = useState("");

  const paidAdjustmentTotal = useRef(total(trade));
  const wasOpen = useRef(false);

  useEffect(() => {
    if (!open) { wasOpen.current = false; return; }
    if (!wasOpen.current) {
      paidAdjustmentTotal.current = total(draft);
      wasOpen.current = true;
      return;
    }
    const nextTotal = total(draft);
    const adjustment = round(nextTotal - paidAdjustmentTotal.current);
    paidAdjustmentTotal.current = nextTotal;
    if (adjustment) setDraft(current => ({ ...current, paid: round(Math.max(0, current.paid + adjustment)) }));
  }, [draft.lines, draft.discount, draft.tax]);

  const history = (s.corrections || []).filter(c => c.tradeId === trade.id).slice().reverse().sort((a, b) => b.date.localeCompare(a.date) || b.occurredAt.localeCompare(a.occurredAt));
  const saveInProgress = useRef(false);

  async function perform(fn: () => Store, message: string, syncDraft = trade.status === "draft") {
    if (saveInProgress.current) return;
    saveInProgress.current = true;
    try { await commit(fn(), message, syncDraft); setNotice(message); setError(""); setConfirmReverse(false); setSettlementPrompt(false); } catch (e) { setError(e instanceof Error ? e.message : `Bill ${trade.number} could not be updated. Check its product lines, quantities, rates, discount, tax, paid amount, correction date, and reason.`); } finally { saveInProgress.current = false; }
  }

  const posted = isPosted(trade);
  const canManageDraft = trade.status === "draft" && canViewTrade(trade, actor);
  const editable = canManageDraft || canCorrectTrade(trade, kind, actor);
  const draftContactKind = kind === "Sale" ? "Customer" : "Supplier";
  const draftContactName = kind === "Sale"
    ? (() => { const contact = s.customers.find(c => c.id === trade.contactId); return contact?.name || contact?.company; })()
    : s.suppliers.find(c => c.id === trade.contactId)?.name;
  const draftAdvanceAvailable = !posted && trade.contactId
    ? round(availableContactCreditSources(s, draftContactKind, trade.contactId).filter(source => source.advanceId).reduce((sum, source) => sum + source.amount, 0))
    : 0;
  const draftCreditAvailable = !posted && trade.contactId
    ? round(availableContactCreditSources(s, draftContactKind, trade.contactId).filter(source => !source.advanceId).reduce((sum, source) => sum + source.amount, 0))
    : 0;
  const draftAdvanceApplied = useAdvance ? round(Math.min(total(draft), draftAdvanceAvailable)) : 0;
  const draftCreditApplied = heldCredit ? round(Math.min(draftCreditAvailable, total(draft) - draftAdvanceApplied)) : 0;
  const dueAfterCredit = round(Math.max(0, total(draft) - draftAdvanceApplied - draftCreditApplied));

  const unpaidOlderInvoices = trade.contactId ? (kind === "Purchase" ? s.purchases : s.invoices).filter(item => item.id !== trade.id && item.contactId === trade.contactId && isPosted(item) && item.date <= draft.date && balance(s, item) > 0).map(item => {
    const pending = s.payments.reduce((sum, payment) => {
      if (payment.chequeStatus !== "pending") return sum;
      return sum + (payment.tradeId === item.id ? Math.abs(payment.amount) :
        payment.allocations?.find(allocation => allocation.tradeId === item.id)?.amount || 0);
    }, 0);
    return { trade: item, due: round(balance(s, item) - pending) };
  }).filter(item => item.due > 0).sort((a, b) => a.trade.date.localeCompare(b.trade.date) || (a.trade.createdAt || 0) - (b.trade.createdAt || 0)) : [];

  const olderInvoiceSelectionDue = round(unpaidOlderInvoices.filter(item => selectedOlderInvoices.includes(item.trade.id)).reduce((sum, item) => sum + item.due, 0));

  useEffect(() => {
    if (settlementPrompt) setPaidNow(round(dueAfterCredit + olderInvoiceSelectionDue));
  }, [useAdvance, heldCredit, olderInvoiceSelectionDue]);

  const paidAboveDraftTotal = round(Math.max(0, paidNow - dueAfterCredit));
  const deleteDraftButton = <button type="button" className="secondary" disabled={s.payments.some(payment => payment.tradeId === trade.id)} onClick={() => { if (window.confirm(`Delete unpaid draft ${trade.number}? This cannot be undone.`)) void perform(() => deleteDraft(s, kind, trade.id, actor), "Unpaid draft deleted."); }}>Delete draft</button>;

  const products = s.products.filter(p => p.active !== false), categories = [...new Set(products.map(p => p.category).filter(Boolean))].sort(), colors = [...new Set(products.map(p => p.color).filter(Boolean))].sort(), gsms = [...new Set(products.map(p => p.gsm).filter((v): v is number => v != null))].sort((a,b)=>a-b), units = [...new Set(products.map(p=>p.unit||"piece"))].sort();
  const reversalDefaultMethod = trade.method === "Cash" ? "Cash" : (s.financialAccounts || []).find(account => account.id === trade.financialAccountId && account.active !== false)?.name || (s.financialAccounts || []).find(account => account.name === trade.method && account.active !== false)?.name || "Cash";

  const matching = products.filter(p => {
    return matchesProductQuery(query, p) && (!category||p.category===category) && (!color||p.color===color) && (!gsm||String(p.gsm)===gsm) && (!unit||(p.unit||"piece")===unit);
  });

  function addDraftProduct(product: Product) {
    setDraft(current => ({
      ...current,
      lines: [...current.lines, {
        productId: product.id,
        qty: 1,
        price: kind === "Sale" ? product.price : product.cost,
        cost: product.cost,
        unit: product.unit,
      }],
    }));
  }

  return <>{editable && <button type="button" className="icon-button" title={`Manage ${trade.number}`} onClick={() => { paidAdjustmentTotal.current = total(trade); setDraft(structuredClone(trade)); setUseAdvance(false); setHeldCredit(false); setError(""); setNotice(""); setConfirmReverse(false); setQuery(""); setCategory(""); setColor(""); setGsm(""); setUnit(""); setPaidNow(0); setPaymentMethod("Cash"); setSelectedOlderInvoices([]); setSettlementPrompt(false); setOpen(true); }} aria-label={`Manage ${trade.number}`}><MoreHorizontal size={18} /></button>}{open && editable && <Modal title={settlementPrompt ? `Post ${kind.toLowerCase()} payment` : `${trade.number} · ${getPaymentStatus(s, trade)}`} close={() => { setUseAdvance(false); setHeldCredit(false); setSettlementPrompt(false); setConfirmReverse(false); setOpen(false); }}>
    {notice && <p className="selected-contact" role="status">{notice}</p>}
    {confirmReverse && <section className="trade-settlement-prompt" role="alertdialog" aria-label="Confirm bill reversal"><p>Reverse {trade.number}? This cancels the bill and reverses its stock and accounting effects.</p><div className="form-foot"><button type="button" className="secondary" onClick={() => setConfirmReverse(false)}>Cancel</button><button type="button" className="primary" onClick={() => { setConfirmReverse(false); const form = document.querySelector<HTMLFormElement>(`form[data-trade-id="${trade.id}"]`); const button = form?.querySelector<HTMLButtonElement>('button[value="void"]'); if (form && button) form.requestSubmit(button); }}>Confirm reverse</button></div></section>}
    {!settlementPrompt && <form data-trade-id={trade.id} onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget), reason = String(f.get("reason") || "").trim(), date = String(f.get("correctionDate") || ""); const action = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
      if (posted && action === "void" && !confirmReverse) { setConfirmReverse(true); return; }
      if (!posted && action === "post") { setHeldCredit(false); setUseAdvance(false); setPaidNow(total(draft)); setSettlementPrompt(true); return; }
      if (!posted) void perform(() => updateDraft(s, kind, draft, actor), "Draft updated.");
      else { const disposition = String(f.get("reversalDisposition") || "") as "incorrect" | "retained-credit" | "refunded"; const refundAmount = Number(f.get("refundAmount") || draft.paid); const method = String(f.get("refundMethod") || reversalDefaultMethod); void perform(() => correctTrade(s, kind, { ...draft, status: action === "void" ? "void" : "posted" }, reason, actor, date, action === "void" && trade.paid > 0 ? { disposition, refundAmount, date, method, financialAccountId: (s.financialAccounts || []).find(account => account.name === method)?.id } : undefined), action === "void" ? "Bill reversed with stock and payment effects." : "Bill corrected with full history."); }
    }}>
      <p>{posted ? "You can update Reference / book no. and notes anytime with Save reference & notes (even if payments or returns exist). To change items, totals, or reverse the bill, enter a correction reason; bills with linked payments, cheques, or returns cannot be rewritten here and closed periods must be reopened first." : "Drafts do not reserve stock or settle balances. Posting applies the bill once."}</p>
      {!posted && <Field label="Bill date"><input type="date" value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value })} required /></Field>}
      <Field label="Reference / book no."><input maxLength={120} placeholder="Optional" value={draft.reference || ""} onChange={e => setDraft({ ...draft, reference: e.target.value })} /></Field>
      {!posted && kind === "Purchase" && !!draft.attachments?.length && <p className="field-help">Attached supplier copies: {draft.attachments.map(item => item.name).join(", ")}. Attachments remain linked when this draft is saved.</p>}
      <div className="contact-table-scroll trade-lines-table"><Table headers={["Product", "GSM", "Colour", "UOM", "Quantity", ...(kind === "Purchase" ? ["Number of rolls"] : []), "Rate", "Line discount", "Line total", ""]} rows={draft.lines.map((line, index) => { const product = s.products.find(p => p.id === line.productId); return [openProduct && product ? <button type="button" className="link" onClick={() => openProduct(line.productId)}>{product.name}</button> : product?.name || "Product no longer available — remove this line and choose an active product", product?.gsm ?? "—", product?.color || "—", <GlassSelect aria-label={`UOM line ${index + 1}`} value={line.unit || product?.unit || "piece"} onValueChange={unit => setDraft({ ...draft, lines: draft.lines.map((l, i) => i === index ? { ...l, unit } : l) })} disabled>{orderedUnits(s.units).map(unit => <option key={unit}>{unit}</option>)}</GlassSelect>, <NumericInput aria-label={`Quantity line ${index + 1}`}  min={unitAllowsDecimals(line.unit || product?.unit) ? "0.01" : "1"} step={unitAllowsDecimals(line.unit || product?.unit) ? "0.01" : "1"} required value={line.qty} onChange={e => setDraft({ ...draft, lines: draft.lines.map((l, i) => i === index ? { ...l, qty: Number(e.target.value), discount: Math.min(l.discount || 0, Number(e.target.value) * l.price) } : l) })} />, ...(kind === "Purchase" ? [<NumericInput aria-label={`Number of rolls for line ${index + 1}`} min="0" step="1" value={line.packageCount ?? ""} onChange={e => setDraft({ ...draft, lines: draft.lines.map((l, i) => i === index ? { ...l, packageCount: e.target.value ? Number(e.target.value) : undefined } : l) })} />] : []), <NumericInput aria-label={`Rate line ${index + 1}`}  min="1" step="0.01" required value={line.price} onChange={e => setDraft({ ...draft, lines: draft.lines.map((l, i) => i === index ? { ...l, price: Number(e.target.value), discount: Math.min(l.discount || 0, l.qty * Number(e.target.value)), ...(kind === "Purchase" ? { cost: Number(e.target.value) } : {}) } : l) })} />, <NumericInput aria-label={`Discount line ${index + 1}`}  min="0" step="0.01" max={line.qty * line.price} value={line.discount || 0} onChange={e => setDraft({ ...draft, lines: draft.lines.map((l, i) => i === index ? { ...l, discount: Math.min(Number(e.target.value), l.qty * l.price) } : l) })} />, money(line.qty * line.price - (line.discount || 0)), <button type="button" className="link" disabled={draft.lines.length <= 1} onClick={() => setDraft({ ...draft, lines: draft.lines.filter((_, i) => i !== index) })}>Remove</button>]; })} /></div>
      {!posted && <div className="product-picker-search"><TradeProductSearch query={query} onQueryChange={setQuery} products={matching} onSelect={addDraftProduct} getAvailability={product => ({ quantity: stock(s, product.id), unit: product.unit || "piece" })} /><div className="product-filter-grid"><Field label="Category"><GlassSelect aria-label="Filter products by category" value={category} onValueChange={setCategory}><option value="">All categories</option>{categories.map(v=><option key={v}>{v}</option>)}</GlassSelect></Field><Field label="Colour"><GlassSelect aria-label="Filter products by colour" value={color} onValueChange={setColor}><option value="">All colours</option>{colors.map(v=><option key={v}>{v}</option>)}</GlassSelect></Field><Field label="GSM"><GlassSelect aria-label="Filter products by GSM" value={gsm} onValueChange={setGsm}><option value="">All GSM</option>{gsms.map(v=><option key={v}>{v}</option>)}</GlassSelect></Field><Field label="UOM"><GlassSelect aria-label="Filter products by unit" value={unit} onValueChange={setUnit}><option value="">All units</option>{units.map(v=><option key={v}>{v}</option>)}</GlassSelect></Field></div><div className="product-filter-summary"><span>{matching.length} matching products</span><button type="button" className="link" onClick={()=>{setQuery("");setCategory("");setColor("");setGsm("");setUnit("");}}>Clear filters</button></div></div>}
      {posted && <Field label="Add product"><GlassSelect value="" onValueChange={id => { const p = s.products.find(p => p.id === id && p.active !== false && !draft.lines.some(line => line.productId === id)); if (p) setDraft({ ...draft, lines: [...draft.lines, { productId: p.id, qty: 1, price: kind === "Sale" ? p.price : p.cost, cost: p.cost, unit: p.unit }] }); }}><option value="">Select product</option>{s.products.filter(p => p.active !== false && !draft.lines.some(line => line.productId === p.id)).map(p => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</GlassSelect></Field>}
      <div className="form-grid"><Field label="Discount"><NumericInput  min="0" max={Math.max(0, subtotal(draft) - draft.lines.reduce((sum, line) => sum + (line.discount || 0), 0))} step="0.01" value={draft.discount} required onChange={e => setDraft({ ...draft, discount: Number(e.target.value) })} /></Field><Field label="Tax %"><NumericInput  min="0" max="100" step="0.01" value={draft.tax} required onChange={e => setDraft({ ...draft, tax: Number(e.target.value) })} /></Field>{!posted && <Field label="Account head"><GlassSelect value={draft.head} onValueChange={head => setDraft({ ...draft, head })} required>{s.heads.map(h => <option key={h}>{h}</option>)}</GlassSelect></Field>}
        <div className="form-wide"><Field label="Notes (optional)"><textarea maxLength={2000} rows={2} value={draft.notes || ""} onChange={e => setDraft({ ...draft, notes: e.target.value })} placeholder="Optional notes shown on invoice / purchase record" /></Field></div>
        {posted && <Field label="Paid amount"><NumericInput  min="0" step="0.01" value={draft.paid} required onChange={e => setDraft({ ...draft, paid: Number(e.target.value) })} /></Field>}
        {posted && <><Field label="Correction date"><input type="date" name="correctionDate" defaultValue={today()} min={trade.date} max={today()} required /></Field><Field label="Correction reason"><textarea name="reason" required maxLength={2000} /></Field>{trade.paid > 0 && <><Field label="Original payment disposition"><GlassSelect name="reversalDisposition" defaultValue=""><option value="">Choose a disposition</option><option value="incorrect">Incorrect original entry</option><option value="retained-credit">Money received and retained as party credit</option><option value="refunded">Money actually refunded</option></GlassSelect></Field><Field label="Actual refund amount (PKR)"><NumericInput name="refundAmount"  min="0.01" max={trade.paid} step="0.01" defaultValue={trade.paid} /></Field><Field label="Refund account"><GlassSelect name="refundMethod" defaultValue={reversalDefaultMethod}><option>Cash</option>{(s.financialAccounts || []).filter(account => account.active !== false).map(account => <option key={account.id}>{account.name}</option>)}</GlassSelect></Field><p className="field-help">For a partial refund, the remaining amount becomes retained party credit. Incorrect entry reverses the original receipt and does not issue a refund.</p></>}</>}
      </div>
      {!posted && <>
        <p>Bill total {money(total(draft))}</p>
        {draftContactName && <div className="payment-balance-summary"><div><span>{kind === "Sale" ? "Customer balance" : "Supplier payable balance"}</span><strong>{money(contactBalance(s, draftContactKind, trade.contactId!))}</strong></div><div><span>{kind === "Sale" ? "Customer credit available" : "Available supplier advance"}</span><strong>{money(draftAdvanceAvailable + (kind === "Sale" ? draftCreditAvailable : 0))}</strong></div></div>}
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-foot">{posted ? <>{kind === "Purchase" && actor.role === "owner" && <button type="button" className="secondary" onClick={() => { window.dispatchEvent(new CustomEvent("stockwell:open-purchase-debit-note", { detail: { tradeId: trade.id } })); setOpen(false); }}>Create debit note</button>}{actor.role === "owner" && <button type="button" value="void" className="secondary" onClick={() => setConfirmReverse(true)}>Reverse bill</button>}<button type="button" className="secondary" disabled={(draft.reference || "").trim() === (trade.reference || "").trim() && (draft.notes || "").trim() === (trade.notes || "").trim()} onClick={() => void perform(() => updatePostedTradeMetadata(s, kind, trade.id, { reference: draft.reference, notes: draft.notes }, actor), "Reference and notes updated.")}>Save reference &amp; notes</button><button value="correct" className="primary">Save correction</button></> : <>{deleteDraftButton}<button value="draft" className="secondary">Save draft</button>{actor.role === "owner" && <button value="post" className="primary">Post bill</button>}</>}</div>
    </form>}
    {settlementPrompt && <section className="trade-settlement-prompt"><p>Enter how much is paid now and choose the payment method. Any unpaid amount stays on this bill.</p>{trade.contactId && <div className="payment-balance-summary"><div><span>{kind === "Purchase" ? "Net amount owed to supplier" : "Customer account balance"}</span><strong>{money(Math.max(0, kind === "Purchase" ? supplierPayableBalance(s, trade.contactId) : contactBalance(s, "Customer", trade.contactId)))}</strong></div><div><span>Advance applied to this bill</span><strong>{money(draftAdvanceApplied + draftCreditApplied)}</strong></div><div><span>Advance remaining after posting</span><strong>{money(Math.max(0, draftAdvanceAvailable + (kind === "Sale" ? draftCreditAvailable : 0) - draftAdvanceApplied - (kind === "Sale" ? draftCreditApplied : 0)))}</strong></div>{(draftAdvanceAvailable + (kind === "Sale" ? draftCreditAvailable : 0)) > 0 && total(draft) > 0 && <label className="checkbox-row payment-advance-toggle">
      <input type="checkbox" checked={useAdvance} onChange={event => {
        const enabled = event.target.checked;
        setUseAdvance(enabled);
        const advanceApplied = enabled ? Math.min(draftAdvanceAvailable, total(draft)) : 0;
        if (kind === "Sale") setHeldCredit(enabled);
        const otherCreditApplied = (kind === "Sale" ? enabled : heldCredit)
          ? Math.min(draftCreditAvailable, Math.max(0, total(draft) - advanceApplied))
          : 0;
        setPaidNow(round(Math.max(0, total(draft) - advanceApplied - otherCreditApplied)));
      }} /> Apply {draftContactKind.toLowerCase()} advance · {money(draftAdvanceAvailable + (kind === "Sale" ? draftCreditAvailable : 0))} available
    </label>}</div>}<div className="form-grid"><Field label="Amount paid now (PKR)"><NumericInput  min="0" step="0.01" value={paidNow} onChange={e => setPaidNow(Number(e.target.value))} /></Field><Field label="Payment method"><GlassSelect value={paymentMethod} onValueChange={setPaymentMethod}><option>Cash</option><option>Bank</option>{(s.financialAccounts || []).filter(account => account.active !== false).map(account => <option key={account.id}>{account.name}</option>)}</GlassSelect></Field></div>
      {kind === "Purchase" && draftCreditAvailable > 0 && total(draft) > draftAdvanceApplied && <label>
        <input type="checkbox" checked={heldCredit} onChange={event => {
          const checked = event.target.checked;
          const amount = round(Math.min(draftCreditAvailable, total(draft) - draftAdvanceApplied));
          setHeldCredit(checked);
          setPaidNow(current => Math.max(0, round(current + (checked ? -amount : amount))));
        }} />
        Use other {draftContactKind.toLowerCase()} credit already held · {money(draftCreditAvailable)} available
      </label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {kind === "Purchase" && draftCreditApplied > 0 && <p>Held credit applied to this bill: {money(draftCreditApplied)}</p>}
      {unpaidOlderInvoices.length > 0 && <div className="supplier-invoice-allocation"><h3>Outstanding invoices to settle</h3><p className="field-help">{money(paidAboveDraftTotal)} remains after settling this bill. Select one or more invoices to pay, or leave it as an advance.</p><div className="supplier-invoice-options">{unpaidOlderInvoices.map(({ trade: invoice, due }) => <label className="supplier-invoice-option" key={invoice.id}><input type="checkbox" checked={selectedOlderInvoices.includes(invoice.id)} onChange={event => setSelectedOlderInvoices(current => event.target.checked ? [...new Set([...current, invoice.id])] : current.filter(id => id !== invoice.id))} /><span><strong>{invoice.number}</strong><small>{invoice.date}</small></span><b>{money(due)} due</b></label>)}</div>{selectedOlderInvoices.length > 0 && <p className="field-help">Applying {money(Math.min(paidAboveDraftTotal, olderInvoiceSelectionDue))}; {money(Math.max(0, paidAboveDraftTotal - olderInvoiceSelectionDue))} remains as an advance.</p>}</div>}<div className="form-foot"><button type="button" className="secondary" onClick={() => { setUseAdvance(false); setHeldCredit(false); setSettlementPrompt(false); }}>Back</button><button type="button" className="primary" disabled={!Number.isFinite(paidNow) || paidNow < 0 || round(paidNow) !== paidNow} onClick={() => { setError(""); const voucherPrefix = kind === "Purchase" ? (paymentMethod === "Cash" ? "CPV" : "BPV") : (paymentMethod === "Cash" ? "CRV" : "BRV"); const voucherNumber = paidNow > 0 ? nextContactVoucherNumber(s, voucherPrefix, draft.date) : undefined; const nextDraft = { ...draft, paid: Math.min(paidNow, dueAfterCredit), method: paymentMethod, paymentVoucherNumber: voucherNumber }; void perform(() => { let result = postTrade(updateDraft(s, kind, nextDraft, actor), kind, trade.id, useAdvance); const saved = (kind === "Purchase" ? result.purchases : result.invoices).find(item => item.id === trade.id)!; result = applyHeldCreditToTrade(result, draftContactKind, saved, draftCreditApplied); if (trade.contactId) { let remaining = paidAboveDraftTotal; const allocations = unpaidOlderInvoices.filter(item => selectedOlderInvoices.includes(item.trade.id)).map(item => { const amount = round(Math.min(item.due, remaining)); remaining = round(remaining - amount); return { tradeId: item.trade.id, amount }; }).filter(item => item.amount > 0); const applied = round(allocations.reduce((sum, item) => sum + item.amount, 0)); if (applied > 0) result = recordPayment(result, { id: uid(), date: draft.date, kind: draftContactKind, contactId: trade.contactId, tradeId: "", allocations, amount: applied, method: paymentMethod, voucherNumber, head: draft.head, notes: `Excess payment from ${saved.number} applied to older invoices` }); const advance = round(Math.max(0, paidAboveDraftTotal - applied)); if (advance > 0) result = recordPayment(result, { id: uid(), date: draft.date, kind: draftContactKind, contactId: trade.contactId, tradeId: "", advance: true, amount: advance, method: paymentMethod, voucherNumber, head: draft.head, notes: `Excess paid with ${saved.number}` }); } return result; }, "Draft posted. Stock and balances updated."); }}>Post {kind.toLowerCase()}</button></div></section>}
    {!settlementPrompt && !!history.length && <><h3>Correction history</h3><Table headers={["Date", "Reason", "Before total", "After total", "Actor"]} rows={history.map(c => [c.date, c.reason, money(total(c.before)), money(isPosted(c.after) ? total(c.after) : 0), c.actorId])} />{process.env.NODE_ENV === "development" && history.map(c => <details key={c.id}><summary>{c.date} · before / after details</summary><pre className="audit-details">{JSON.stringify({ before: c.before, after: c.after }, null, 2)}</pre></details>)}</>}
  </Modal>}</>;
}
