"use client";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { Field, NumericInput } from "@/components/stockwell/ui";
import {
  balance,
  compareTradeNumbersNewestFirst,
  contactBalance,
  contactBaseBalance,
  isPosted,
  paid,
  money,
  unappliedCreditBalance,
  availableContactCredit,
  availableContactCreditSources,
  contactCreditBreakdown,
  supplierPayableBalance,
  recordPayment,
  refundContactCredit,
  round,
  total,
  today,
  uid,
  nextContactVoucherNumber,
  type Store,
} from "@/lib/stockwell/model";
import { financialBalanceSnapshot } from "@/lib/stockwell/operations";
import type { Dispatch, SetStateAction } from "react";
import { type FormEvent, useEffect } from "react";
import { useRecoverableState } from "../ui-state-recovery";
type Props = {
  submit: (e: FormEvent<HTMLFormElement>, fn: (data: FormData) => void | Promise<void>) => void;
  commit: (next: Store, message: string) => void | Promise<void>;
  s: Store;
  text: (f: FormData, key: string) => string;
  paymentKind: string;
  selectedContact: string;
  num: (f: FormData, key: string) => number;
  setPaymentKind: Dispatch<SetStateAction<string>>;
  setSelectedContact: Dispatch<SetStateAction<string>>;
  setSelectedTrade: Dispatch<SetStateAction<string>>;
  preset?: { key: string; mode: "normal" | "refund" | "adjust"; amount?: number; sourceId?: string; sourceNumber?: string } | null;
};
export function PaymentForm({
  submit,
  commit,
  s,
  text,
  paymentKind,
  selectedContact,
  num,
  setPaymentKind,
  setSelectedContact,
  setSelectedTrade,
  preset,
}: Props) {
  const [method, setMethod] = useRecoverableState("form.payment.method", "Cash");
  const [advance, setAdvance] = useRecoverableState("form.payment.advance", false);
  const [forwardCheque, setForwardCheque] = useRecoverableState("form.payment.forward-cheque", false);
  const [existingChequeId, setExistingChequeId] = useRecoverableState("form.payment.existing-cheque", "");
  const [destinationKind, setDestinationKind] = useRecoverableState<"Supplier" | "Partner">("form.payment.destination-kind", "Supplier");
  const [destinationId, setDestinationId] = useRecoverableState("form.payment.destination", "");
  const [selectedBillIds, setSelectedBillIds] = useRecoverableState<string[]>("form.payment.selected-bills", []);
  const [selectedForwardBillIds, setSelectedForwardBillIds] = useRecoverableState<string[]>("form.payment.forward-bills", []);
  const [supplierAccountLevel, setSupplierAccountLevel] = useRecoverableState("form.payment.account-level", false);
  const [creditAdjustment, setCreditAdjustment] = useRecoverableState("form.payment.credit-adjustment", false);
  const [fullCredit, setFullCredit] = useRecoverableState("form.payment.full-credit", false);
  const [partialCreditAmount, setPartialCreditAmount] = useRecoverableState("form.payment.partial-credit-amount", "");
  const [refundSourceKey, setRefundSourceKey] = useRecoverableState("form.payment.refund-source", "multiple");
  const receivedCustomerCheques = s.payments.filter((payment) =>
    payment.kind === "Customer" && payment.method === "Cheque" && payment.amount > 0 &&
    (payment.chequeStatus || "pending") === "pending" &&
    !(s.crossCheques || []).some((crossCheque) => crossCheque.sourcePaymentId === payment.id),
  );
  const selectedContactId = selectedContact.startsWith("walkin:") ? "" : selectedContact;
  const walkInCustomer = paymentKind === "Customer" && selectedContact.startsWith("walkin:");
  const customerLedgerPayment = paymentKind === "Customer" && !!selectedContactId;
  const contactKind = paymentKind === "Customer" ? "Customer" : "Supplier";
  const unappliedForContact = selectedContactId
    ? unappliedCreditBalance(s, contactKind, selectedContactId)
    : 0;
  const negativeAdvanceTotal = selectedContactId
    ? s.payments
        .filter((payment) => payment.kind === contactKind && payment.contactId === selectedContactId && payment.advance && !payment.tradeId && payment.amount < 0 && (!payment.chequeStatus || payment.chequeStatus === "cleared"))
        .reduce((sum, payment) => sum + Math.abs(payment.amount), 0)
    : 0;
  const supplierRemainingPayable = selectedContactId
    ? supplierPayableBalance(s, selectedContactId)
    : 0;
  const customerAccountBalance = selectedContactId ? contactBalance(s, "Customer", selectedContactId) : 0;
  const selectedAccountBalance = paymentKind === "Supplier" ? supplierRemainingPayable : customerAccountBalance;
  const canRecordAdvance = !!selectedContactId && contactBaseBalance(s, contactKind, selectedContactId) >= 0;
  const eligibleBills = (paymentKind === "Customer" ? s.invoices : s.purchases)
    .filter(trade => isPosted(trade) && (walkInCustomer ? `walkin:${trade.id}` === selectedContact : trade.contactId === selectedContactId) && balance(s, trade) > 0)
    .slice().sort(compareTradeNumbersNewestFirst);
  useEffect(() => {
    if (!preset) return;
    setAdvance(false);
    setForwardCheque(false);
    setExistingChequeId("");
    setSupplierAccountLevel(preset.mode === "refund");
    setCreditAdjustment(preset.mode === "adjust");
    setFullCredit(preset.mode === "adjust");
    setPartialCreditAmount("");
    setRefundSourceKey(preset.sourceId ? `trade:${preset.sourceId}` : "multiple");
    setSelectedBillIds(preset.mode === "adjust" ? eligibleBills.map(trade => trade.id) : []);
    setSelectedTrade("");
  }, [preset?.key]);
  const billAvailable = (tradeId: string) => {
    const trade = (paymentKind === "Customer" ? s.invoices : s.purchases).find(item => item.id === tradeId);
    if (!trade) return 0;
    const pendingPayments = s.payments.filter(payment => payment.chequeStatus === "pending" && (payment.tradeId === tradeId || payment.allocations?.some(allocation => allocation.tradeId === tradeId)))
      .reduce((sum, payment) => sum + (payment.allocations?.find(allocation => allocation.tradeId === tradeId)?.amount || (payment.tradeId === tradeId ? Math.abs(payment.amount) : 0)), 0);
    const pendingForwarded = (s.crossCheques || []).filter(cheque => cheque.destinationKind === "Supplier" && cheque.destinationId === trade.contactId && ["pending", "submitted"].includes(cheque.status))
      .reduce((sum, cheque) => sum + (cheque.allocations || []).filter(allocation => allocation.tradeId === tradeId).reduce((n, allocation) => n + allocation.amount, 0), 0);
    return Math.max(0, round(balance(s, trade) - pendingPayments - pendingForwarded));
  };
  const selectedBillTotal = round(selectedBillIds.reduce((sum, id) => sum + billAvailable(id), 0));
  const openSupplierInvoiceTotal = paymentKind === "Supplier"
    ? round(eligibleBills.reduce((sum, trade) => sum + billAvailable(trade.id), 0))
    : 0;
  const customerRemainingForPayment = selectedBillTotal;
  const creditSourcesForContact = availableContactCreditSources(s, contactKind, selectedContactId)
    .filter(source => !preset?.sourceId || source.tradeId === preset.sourceId);
  const availableCredit = preset?.sourceId
    ? creditSourcesForContact.reduce((sum, source) => sum + source.amount, 0)
    : selectedContactId ? availableContactCredit(s, contactKind, selectedContactId) : 0;
  const refundSourceOptions = selectedContactId ? availableContactCreditSources(s, contactKind, selectedContactId).map(source => ({
    key: source.tradeId ? `trade:${source.tradeId}` : source.advanceId ? `advance:${source.advanceId}` : source.accountPaymentId ? `account:${source.accountPaymentId}` : "balance",
    label: `${source.reference} · ${money(source.amount)} available`,
    amount: source.amount,
  })) : [];
  const selectedRefundSource = refundSourceOptions.find(source => source.key === refundSourceKey);
  const refundMaximum = preset?.mode === "refund" || selectedAccountBalance < 0
    ? Math.min(refundSourceKey === "multiple" ? refundSourceOptions.reduce((sum, source) => sum + source.amount, 0) : selectedRefundSource?.amount || 0, Math.max(0, -selectedAccountBalance))
    : Math.abs(selectedAccountBalance);
  const availableCreditBreakdown = selectedContactId ? contactCreditBreakdown(s, contactKind, selectedContactId) : null;
  const creditAmountPreview = creditAdjustment ? round(fullCredit ? Math.min(availableCredit, selectedBillTotal) : Number(partialCreditAmount || 0)) : 0;
  let previewRemaining = creditAmountPreview;
  const creditAllocationPreview = new Map(selectedBillIds.map(id => {
    const amount = round(Math.min(previewRemaining, billAvailable(id)));
    previewRemaining = round(previewRemaining - amount);
    return [id, amount] as const;
  }));
  return (
    <form
      onSubmit={(e) =>
        submit(e, async (f) => {
          if (forwardCheque) {
            const sourcePayment = s.payments.find((payment) => payment.id === existingChequeId);
            if (!sourcePayment || sourcePayment.kind !== "Customer" || sourcePayment.method !== "Cheque" || sourcePayment.amount <= 0 || (sourcePayment.chequeStatus || "pending") !== "pending" || (s.crossCheques || []).some((crossCheque) => crossCheque.sourcePaymentId === sourcePayment.id)) {
              throw new Error("Select an unforwarded pending customer cheque.");
            }
            const destinationId = text(f, "destination");
            const destinationName = destinationKind === "Supplier"
              ? s.suppliers.find(c => c.id === destinationId)?.name || ""
              : destinationId;
            if (!destinationName) throw new Error("Select the supplier or enter the partner name receiving this cheque.");
            const allocations: { tradeId: string; amount: number }[] = [];
            if (destinationKind === "Supplier") {
              let remaining = round(Math.abs(sourcePayment.amount));
              for (const tradeId of selectedForwardBillIds) {
                const trade = s.purchases.find(item => item.id === tradeId && item.contactId === destinationId && isPosted(item));
                if (!trade) continue;
                const pendingPayments = s.payments.filter(payment => payment.chequeStatus === "pending" && (payment.tradeId === tradeId || payment.allocations?.some(allocation => allocation.tradeId === tradeId)))
                  .reduce((sum, payment) => sum + (payment.allocations?.find(allocation => allocation.tradeId === tradeId)?.amount || (payment.tradeId === tradeId ? Math.abs(payment.amount) : 0)), 0);
                const pendingForwarded = (s.crossCheques || []).filter(cheque => cheque.destinationKind === "Supplier" && cheque.destinationId === destinationId && ["pending", "submitted"].includes(cheque.status))
                  .reduce((sum, cheque) => sum + (cheque.allocations || []).filter(allocation => allocation.tradeId === tradeId).reduce((n, allocation) => n + allocation.amount, 0), 0);
                const available = Math.max(0, round(balance(s, trade) - pendingPayments - pendingForwarded));
                const amount = round(Math.min(remaining, available));
                if (amount > 0) { allocations.push({ tradeId, amount }); remaining = round(remaining - amount); }
              }
              if (selectedForwardBillIds.length && !allocations.length) throw new Error("The selected purchase bills no longer have an available balance for this cheque.");
            }
            const next = {
              ...s,
              crossCheques: [...(s.crossCheques || []), {
                id: uid(),
                sourcePaymentId: sourcePayment.id,
                date: text(f, "date"),
                customerId: sourcePayment.contactId,
                destinationKind,
                destinationId,
                destinationName,
                amount: Math.abs(sourcePayment.amount),
                allocations,
                status: "pending" as const,
                notes: text(f, "destinationNotes"),
              }],
            };
            await commit(next, allocations.length ? `Customer cheque submitted to ${destinationName} and allocated across ${allocations.length} purchase bill${allocations.length === 1 ? "" : "s"}.` : "Existing customer cheque submitted for forwarding.");
            return;
          }
          if (!selectedContact) throw new Error(`Select a ${paymentKind.toLowerCase()} before recording this payment.`);
          if (creditAdjustment) {
            if (!selectedContactId || !selectedBillIds.length) throw new Error("Select one or more unpaid bills to apply the credit to.");
            const requested = round(num(f, "amount"));
            if (requested > availableCredit) throw new Error("The amount exceeds the available credit for this contact.");
            let creditRemaining = requested;
            const creditAllocations = selectedBillIds.map(id => {
              const amount = round(Math.min(creditRemaining, billAvailable(id)));
              creditRemaining = round(creditRemaining - amount);
              return { tradeId: id, amount };
            }).filter(allocation => allocation.amount > 0);
            if (creditRemaining > 0 || !creditAllocations.length) throw new Error("The credit amount exceeds the selected bills’ remaining balances.");
            let sourceRemaining = requested;
            const creditSources = creditSourcesForContact.flatMap(source => {
              const amount = round(Math.min(sourceRemaining, source.amount));
              sourceRemaining = round(sourceRemaining - amount);
              if (!amount) return [];
              return [{ ...("tradeId" in source ? { tradeId: source.tradeId } : {}), ...("advanceId" in source ? { advanceId: source.advanceId } : {}), ...("accountPaymentId" in source ? { accountPaymentId: source.accountPaymentId } : {}), ...("accountBalance" in source && source.accountBalance ? { accountBalance: true } : {}), amount }];
            });
            if (sourceRemaining > 0) throw new Error("The contact’s available credit changed. Refresh and try again.");
            const sourceDetails = creditSources.map(source => "tradeId" in source ? (paymentKind === "Customer" ? s.invoices : s.purchases).find(trade => trade.id === source.tradeId)?.number : "advanceId" in source ? "advance" : "accountPaymentId" in source ? "account payment" : "account credit").filter(Boolean).join(", ");
            const payment = { id: uid(), date: text(f, "date"), kind: paymentKind as "Customer" | "Supplier", contactId: selectedContactId, tradeId: "", allocations: creditAllocations, creditApplication: true, creditSources, amount: requested, method: "Credit adjustment", head: text(f, "head"), notes: text(f, "notes") || `Credit from ${sourceDetails} applied across ${creditAllocations.length} invoice${creditAllocations.length === 1 ? "" : "s"}` };
            const recorded = recordPayment(s, payment);
            const savedPayment = recorded.payments.at(-1)!;
            const snapshot = financialBalanceSnapshot(recorded);
            const next = { ...recorded, payments: recorded.payments.map(item => item.id === savedPayment.id ? { ...item, balanceAfter: snapshot } : item) };
            await commit(next, `Credit applied to ${creditAllocations.length} invoice${creditAllocations.length === 1 ? "" : "s"}. Ledger and invoice balances updated.`);
            return;
          }
          const contactAccountLevel = !advance && supplierAccountLevel;
          const useAdvance = advance;
          if ((useAdvance || contactAccountLevel) && !selectedContactId) throw new Error("Select a saved customer or supplier for an account payment or advance.");
          if (!useAdvance && !contactAccountLevel && !selectedBillIds.length) throw new Error("Select one or more unpaid bills before recording this payment.");
          const selectedBills = selectedBillIds.map(id => (paymentKind === "Customer" ? s.invoices : s.purchases).find(trade => trade.id === id)).filter((trade): trade is NonNullable<typeof trade> => !!trade);
          if (!useAdvance && !contactAccountLevel && selectedBills.length !== selectedBillIds.length) throw new Error("One or more selected bills are no longer available. Refresh and select bills again.");
          const requestedAmount = round(num(f, "amount"));
          if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) throw new Error("Enter a payment amount greater than zero.");
          if (preset?.mode === "refund" && (!contactAccountLevel || requestedAmount > refundMaximum)) {
            throw new Error("The refund exceeds the credit currently available for this bill.");
          }
          let remaining = requestedAmount;
          const allocations = selectedBills.map(trade => {
            const portion = round(Math.min(remaining, billAvailable(trade.id)));
            remaining = round(remaining - portion);
            return { tradeId: trade.id, amount: portion };
          }).filter(allocation => allocation.amount > 0);
          if (!useAdvance && !contactAccountLevel && paymentKind === "Supplier" && remaining > 0) {
            const allOpenBillIds = eligibleBills.filter(trade => billAvailable(trade.id) > 0).map(trade => trade.id);
            const allOpenSelected = allOpenBillIds.every(id => selectedBillIds.includes(id));
            if (!allOpenSelected) throw new Error("Select every unpaid or partially paid invoice before the remaining payment can be recorded as a supplier advance.");
          }
          if (!useAdvance && !contactAccountLevel && paymentKind !== "Supplier" && remaining > 0) throw new Error("The amount exceeds the selected bills’ available balances. Reduce the amount or select more bills.");
          if (!useAdvance && !contactAccountLevel && !allocations.length) throw new Error("The selected bills have no remaining balance.");
          const linkedTrade = selectedBills[0];
          const amountDirection = useAdvance ? 1 : contactAccountLevel ? selectedAccountBalance < 0 ? -1 : 1 : 1;
          if (contactAccountLevel && selectedAccountBalance < 0) {
            if (!refundSourceKey || requestedAmount > refundMaximum) throw new Error("The refund exceeds the selected credit source’s available balance.");
            let recorded = refundContactCredit(s, paymentKind as "Customer" | "Supplier", selectedContactId, requestedAmount, text(f, "method"), text(f, "head"), text(f, "date"), text(f, "notes"), refundSourceKey, { chequeNumber: text(f, "chequeNumber"), chequeBank: text(f, "chequeBank"), chequeDate: text(f, "chequeDate") });
            const savedPayment = recorded.payments.at(-1)!;
            const voucherPrefix = paymentKind === "Customer" ? (text(f, "method") === "Cash" ? "CPV" : "BPV") : (text(f, "method") === "Cash" ? "CRV" : "BRV");
            const snapshot = financialBalanceSnapshot(recorded);
            recorded = { ...recorded, payments: recorded.payments.map(item => item.id === savedPayment.id ? { ...item, voucherNumber: nextContactVoucherNumber(s, voucherPrefix, text(f, "date")), balanceAfter: snapshot } : item) };
            await commit(recorded, "Credit refund recorded. Balance updated.");
            return;
          }
          let payment: import("@/lib/stockwell/model").Payment = {
              id: uid(),
              date: text(f, "date"),
              kind: paymentKind as "Customer" | "Supplier",
              contactId: selectedContact.startsWith("walkin:") ? linkedTrade?.contactId || "" : selectedContact,
              tradeId: "",
              allocations: !useAdvance && !contactAccountLevel ? allocations : undefined,
              advance: useAdvance,
              accountLevel: contactAccountLevel,
              amount: round((useAdvance || contactAccountLevel ? requestedAmount : allocations.reduce((sum, allocation) => sum + allocation.amount, 0)) * amountDirection),
              method: text(f, "method") as "Cash" | "Bank",
              head: text(f, "head"),
              notes: text(f, "notes"),
              chequeNumber: text(f, "chequeNumber"),
              chequeBank: text(f, "chequeBank"),
              chequeDate: text(f, "chequeDate"),
            };
          const cashOutflow = (payment.kind === "Supplier" && payment.amount > 0) || (payment.kind === "Customer" && payment.amount < 0);
          const voucherPrefix = cashOutflow
            ? (payment.method === "Cash" ? "CPV" : "BPV")
            : (payment.method === "Cash" ? "CRV" : "BRV");
          payment = { ...payment, voucherNumber: nextContactVoucherNumber(s, voucherPrefix, payment.date) };
          let recorded = recordPayment(s, payment);
          const excess = round(Math.max(0, remaining));
          if (paymentKind === "Supplier" && !useAdvance && !contactAccountLevel && excess > 0 && selectedContactId) {
            const advancePayment = {
              ...payment, id: uid(), tradeId: "", allocations: undefined, advance: true,
              amount: excess, notes: text(f, "notes") || `Unallocated excess from supplier payment`,
            };
            recorded = recordPayment(recorded, advancePayment);
          }
          const savedPayment = recorded.payments.at(-1)!;
          const snapshot = financialBalanceSnapshot(recorded);
          const next = { ...recorded, payments: recorded.payments.map(item => item.id === savedPayment.id ? { ...item, balanceAfter: snapshot } : item) };
          await commit(next, "Payment recorded. Balance updated.");
        })
      }
    >
      {preset?.sourceNumber && <p className="form-hint">Source bill {preset.sourceNumber} · {money(preset.mode === "refund" ? refundMaximum : availableCredit)} available</p>}
      <div className="form-grid">
        <Field label="Payment type">
          <GlassSelect
            value={paymentKind}
            disabled={!!preset?.sourceId}
            onValueChange={(e) => {
              setPaymentKind(e);
              setSelectedContact("");
              setSelectedTrade("");
              setSelectedBillIds([]);
              setAdvance(false);
              setCreditAdjustment(false);
              setForwardCheque(false);
              setExistingChequeId("");
              setSupplierAccountLevel(false);
            }}
          >
            <option>Customer</option>
            <option>Supplier</option>
          </GlassSelect>
        </Field>
        {!forwardCheque && <Field label={`${paymentKind} (required)`}>
          <GlassSelect searchable searchPlaceholder={`Search ${paymentKind.toLowerCase()}s…`}
            value={selectedContact}
            disabled={!!preset?.sourceId}
            aria-required={true}
            onValueChange={(e) => {
              setSelectedContact(e);
              setSelectedTrade("");
              setSelectedBillIds([]);
              setAdvance(false);
              setCreditAdjustment(false);
              setSupplierAccountLevel(false);
            }}
          >
            <option value="">Select contact</option>
            {(paymentKind === "Customer" ? s.customers : s.suppliers).map(
              (c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ),
            )}
            {paymentKind === "Customer" && s.invoices.filter((t) => !t.contactId && balance(s, t) !== 0).slice().sort(compareTradeNumbersNewestFirst).map((t) => <option key={t.id} value={`walkin:${t.id}`}>Walk-in · {t.number} · {[t.walkInName, t.walkInCompany, t.walkInPhone].filter(Boolean).join(" / ") || "No details"}</option>)}
          </GlassSelect>
        </Field>}
        <label className="checkbox-row payment-advance-toggle"><input type="checkbox" disabled={!!preset?.sourceId} checked={forwardCheque} onChange={e => { setForwardCheque(e.target.checked); setExistingChequeId(""); setDestinationId(""); setSelectedBillIds([]); setSelectedForwardBillIds([]); setSupplierAccountLevel(false); setSelectedTrade(""); }} /> {paymentKind === "Supplier" ? "Pay supplier with a received customer cheque" : "Forward an existing received customer cheque"}</label>
        {forwardCheque ? <>
          <Field label="Received customer cheque">
            <div>
              <GlassSelect name="existingCheque" searchable searchPlaceholder="Search cheque number or customer…" required value={existingChequeId} onValueChange={value => { setExistingChequeId(value); setSelectedForwardBillIds([]); }}>
                <option value="">Select received cheque</option>
                {receivedCustomerCheques.map((payment) => <option key={payment.id} value={payment.id}>
                  {payment.chequeNumber} · {payment.chequeBank} · {money(Math.abs(payment.amount))} · {s.customers.find(c => c.id === payment.contactId)?.name || "Walk-in customer"}
                </option>)}
              </GlassSelect>
              {!receivedCustomerCheques.length && <p className="field-help">No unforwarded pending customer cheques are available.</p>}
            </div>
          </Field>
          <Field label="Submission date"><input name="date" type="date" required defaultValue={today()} /></Field>
        </> : <>
        {paymentKind === "Supplier" && selectedContactId && <Field label="Supplier payment purpose">
          <GlassSelect
            disabled={!!preset?.sourceId || creditAdjustment}
            value={advance ? "advance" : supplierAccountLevel ? "account" : "bills"}
            onValueChange={value => {
              setAdvance(value === "advance");
              setSupplierAccountLevel(value === "account");
              setSelectedBillIds([]);
              setSelectedTrade("");
            }}
          >
            <option value="bills">Selected purchase bills</option>
            {canRecordAdvance && <option value="advance">Advance for future use</option>}
            {supplierRemainingPayable !== 0 && <option value="account">{supplierRemainingPayable < 0 ? "Receive supplier credit back (full or partial)" : "Pay existing supplier balance"}</option>}
          </GlassSelect>
        </Field>}
        {paymentKind === "Customer" && customerLedgerPayment && canRecordAdvance && <label className="checkbox-row payment-advance-toggle"><input type="checkbox" disabled={!!preset?.sourceId} checked={advance} onChange={e => { setAdvance(e.target.checked); setSupplierAccountLevel(false); setSelectedBillIds([]); setSelectedTrade(""); }} /> Customer advance without an invoice</label>}
        {paymentKind === "Customer" && customerLedgerPayment && <label className="checkbox-row payment-advance-toggle"><input type="checkbox" disabled={!!preset?.sourceId} checked={supplierAccountLevel} onChange={e => { setSupplierAccountLevel(e.target.checked); setAdvance(false); setSelectedBillIds([]); setSelectedTrade(""); }} /> {customerAccountBalance < 0 ? "Pay back customer credit (full or partial)" : "Record customer payment on account without allocating to bills"}</label>}
        {selectedContactId && (supplierAccountLevel || preset?.mode === "refund") && selectedAccountBalance < 0 && <Field label="Credit source to refund">
          <GlassSelect value={refundSourceKey} onValueChange={setRefundSourceKey}>
            <option value="multiple">Multiple eligible sources · allocate across listed sources</option>
            {refundSourceOptions.map(source => <option key={source.key} value={source.key}>{source.label}</option>)}
          </GlassSelect>
        </Field>}
        {!!selectedContactId && availableCredit > 0 && <>
          <label className="checkbox-row payment-advance-toggle"><input type="checkbox" disabled={!!preset?.sourceId} checked={creditAdjustment} onChange={e => { setCreditAdjustment(e.target.checked); setAdvance(false); setSupplierAccountLevel(false); setSelectedBillIds([]); setFullCredit(false); setPartialCreditAmount(""); }} /> Use {contactKind.toLowerCase()} credit already held (advance / return credit) · {money(availableCredit)} available</label>
          {!preset?.sourceId && <div className="field-help payment-advance-help" aria-label="Available credit breakdown">
            {(availableCreditBreakdown?.grossSources || []).map((source, index) => <div key={`${source.tradeId || source.advanceId || source.accountPaymentId || source.reference}-${index}`}>
              {source.tradeId ? `Bill credit · ${source.reference}` : source.advanceId ? `Advance · ${source.reference}` : source.accountPaymentId ? `Payment already on account · ${source.reference}` : source.reference}: {money(source.amount)}
            </div>)}
            {!!availableCreditBreakdown?.accountRefunds && <div>Less refunds: {money(availableCreditBreakdown.accountRefunds)}</div>}
            {!!availableCreditBreakdown?.reservedAmount && <div>Reserved by pending refund cheques (still settled credit): {money(availableCreditBreakdown.reservedAmount)}</div>}
            <div>Net available to allocate: {money(availableCredit)}</div>
          </div>}
        </>}
        {advance && <p className="field-help payment-advance-help">
          {paymentKind === "Supplier"
            ? "A supplier advance is money paid now. It reduces cash or bank and appears as a credit on the supplier ledger until matched to a purchase."
            : "A customer advance is money received now. It increases cash or bank and appears as a credit on the customer ledger until matched to a sale."}
        </p>}
        {!forwardCheque && !advance && !supplierAccountLevel && <div className="payment-bill-picker">
          <span className="field-label">{creditAdjustment ? "Choose which unpaid or partially paid invoices receive this credit" : "Unpaid or partially paid bills · select one or more"}</span>
          {!eligibleBills.length ? <p className="field-help">No unpaid bills are available for this contact.</p> : eligibleBills.map(trade => <label className="checkbox-row" key={trade.id}>
            <input type="checkbox" checked={selectedBillIds.includes(trade.id)} onChange={event => setSelectedBillIds(current => event.target.checked ? [...current, trade.id] : current.filter(id => id !== trade.id))} />
            <span>{trade.number} · {paid(s, trade) > 0 ? "Partially paid" : "Unpaid"} · Invoice value {money(total(trade))} · {money(billAvailable(trade.id))} due{creditAdjustment && creditAllocationPreview.get(trade.id) ? ` · Credit applied ${money(creditAllocationPreview.get(trade.id) || 0)}` : ""}</span>
          </label>)}
          {!!selectedBillIds.length && <p className="field-help">Selected bill balances: {money(selectedBillTotal)}. The payment is allocated in the order shown.</p>}
        </div>}
        {paymentKind === "Supplier" && !advance && (
          <div className="payment-balance-summary" aria-live="polite">
            <div>
              <span>Unpaid invoice total</span>
              <strong>{money(openSupplierInvoiceTotal)}</strong>
              <p className="field-help">Total due across the supplier’s unpaid and partially paid purchase invoices.</p>
            </div>
            <div>
              <span>{supplierRemainingPayable < 0 ? "Supplier credit to collect" : "Net payable after held credit"}</span>
              <strong>{money(Math.abs(supplierRemainingPayable))}</strong>
              <p className="field-help">{selectedContactId
                ? supplierRemainingPayable < 0
                  ? "This supplier owes you a credit. The amount entered will be recorded as money received."
                  : `This is the invoice total after available supplier credit of ${money(availableCredit)} and pending cheques are applied.`
                : "Select a supplier to see the amount due across the whole account."}</p>
            </div>
          </div>
        )}
        {negativeAdvanceTotal > 0 && (
          <p className="field-help payment-match-warning payment-sign-warning">
            This contact has {money(negativeAdvanceTotal)} in older advances recorded with a negative sign. New advances are validated as positive amounts; review and correct these legacy entries before relying on the balance.
          </p>
        )}
        {customerLedgerPayment && !advance && (
          <div className="payment-balance-summary" aria-live="polite">
            <div><span>Customer ledger balance</span><strong>{money(Math.abs(contactBalance(s, "Customer", selectedContactId)))} {contactBalance(s, "Customer", selectedContactId) < 0 ? "net credit" : "net due"}</strong></div>
          </div>
        )}
        {walkInCustomer && selectedBillIds.length > 0 && (
          <div className="payment-balance-summary" aria-live="polite">
            <div><span>Selected walk-in bill balances</span><strong>{money(selectedBillTotal)}</strong></div>
            {unappliedForContact > 0 && <div><span>Unapplied credits</span><strong>{money(unappliedForContact)}</strong></div>}
          </div>
        )}
        {creditAdjustment && <label className="checkbox-row payment-advance-toggle"><input type="checkbox" checked={fullCredit} onChange={event => setFullCredit(event.target.checked)} /> Apply full available credit to selected invoice(s)</label>}
        <Field label={creditAdjustment ? "Credit to apply (PKR)" : paymentKind === "Supplier" ? "Amount to settle (PKR)" : "Amount (PKR)"}>
          <NumericInput key={`${creditAdjustment ? "credit-adjustment-amount" : "payment-amount"}-${preset?.key || ""}`} name="amount"  step="0.01" min="0.01" max={creditAdjustment ? Math.min(availableCredit, selectedBillTotal) : supplierAccountLevel ? refundMaximum : paymentKind === "Supplier" || advance ? undefined : customerRemainingForPayment} value={creditAdjustment ? fullCredit ? Math.min(availableCredit, selectedBillTotal) || "" : (partialCreditAmount ?? "") : undefined} defaultValue={!creditAdjustment && preset?.mode === "refund" ? preset.amount : undefined} onChange={event => { if (creditAdjustment && !fullCredit) setPartialCreditAmount(event.target.value); }} readOnly={creditAdjustment && fullCredit} disabled={!advance && !supplierAccountLevel && paymentKind !== "Supplier" && customerRemainingForPayment === 0 || supplierAccountLevel && (!selectedContactId || selectedAccountBalance === 0)} required />
        </Field>
        <Field label="Date">
          <input type="date" name="date" required defaultValue={today()} />
        </Field>
        <Field label="Payment method">
          <GlassSelect name="method" value={method} onValueChange={setMethod} required>
            <option>Cash</option>
            {(s.financialAccounts || []).filter(a => a.active !== false).map((account) => <option key={account.id}>{account.name}</option>)}
            <option>Cheque</option>
          </GlassSelect>
        </Field>
        {method === "Cheque" && <>
          <Field label="Cheque number"><input name="chequeNumber" required maxLength={80} /></Field>
          <Field label="Cheque bank"><input name="chequeBank" required maxLength={120} /></Field>
          <Field label="Expected clearance date"><input name="chequeDate" type="date" required /></Field>
        </>}
        <Field label="Account head">
          <GlassSelect
            name="head"
            required
            key={paymentKind}
            defaultValue={
              paymentKind === "Customer"
                ? "Customer payments"
                : "Supplier payments"
            }
          >
            {s.heads.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </GlassSelect>
        </Field>
        <Field label="Notes">
          <input name="notes" defaultValue={preset?.sourceNumber ? `${preset.mode === "refund" ? "Refund for" : "Credit from"} ${preset.sourceNumber}` : undefined} />
        </Field>
        </>}
        {forwardCheque && <>
          <Field label="Submit to"><GlassSelect name="destinationKind" value={destinationKind} onValueChange={value => setDestinationKind(value as typeof destinationKind)}><option>Supplier</option><option>Partner</option></GlassSelect></Field>
          {destinationKind === "Supplier" ? <>
            <Field label="Supplier"><GlassSelect name="destination" required value={destinationId} onValueChange={value => { setDestinationId(value); setSelectedForwardBillIds([]); }}><option value="">Select supplier</option>{s.suppliers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</GlassSelect></Field>
            {!!destinationId && <div className="payment-bill-picker"><span className="field-label">Unpaid or partially paid purchase bills · select one or more</span>
              {s.purchases.filter(trade => trade.contactId === destinationId && isPosted(trade) && billAvailable(trade.id) > 0).slice().sort(compareTradeNumbersNewestFirst).map(trade => <label className="checkbox-row" key={trade.id}><input type="checkbox" checked={selectedForwardBillIds.includes(trade.id)} onChange={event => setSelectedForwardBillIds(current => event.target.checked ? [...current, trade.id] : current.filter(id => id !== trade.id))} /><span>{trade.number} · {money(billAvailable(trade.id))} due</span></label>)}
              <p className="field-help">The cheque is allocated in selection order. Any amount left after the selected bills is recorded as supplier credit when the cheque clears.</p>
            </div>}
          </> : <Field label="Partner name"><input name="destination" placeholder="Partner name" required /></Field>}
          <Field label="Submission notes"><input name="destinationNotes" /></Field>
        </>}
      </div>
      <p className="form-hint">
        {forwardCheque
          ? "Select a received pending customer cheque. Its customer, cheque details, and amount are reused; no duplicate payment is created."
          : advance
            ? paymentKind === "Supplier"
              ? "This creates an advance you can choose to apply when posting a purchase. It does not settle a bill today."
              : "This creates an advance you can choose to apply when posting a customer bill."
          : paymentKind === "Customer"
              ? "This payment is allocated across the selected bills. Each bill’s paid amount and remaining balance update in Billing."
          : paymentKind === "Supplier" && !advance
            ? supplierAccountLevel ? supplierRemainingPayable < 0 ? "This records money received back from the supplier." : "This pays down the existing supplier balance without marking individual bills paid." : "This payment is allocated across the selected purchase bills. Cheques remain pending until cleared."
            : "Selecting a return credit records a customer refund or money received back from a supplier. Enter a positive amount; Sialkot Fabrics applies the correct direction. Cheque payments stay pending until marked cleared in Payments."}
      </p>
      <div className="form-foot">
        <button className="primary">{forwardCheque ? "Submit existing cheque" : "Record payment"}</button>
      </div>
    </form>
  );
}
