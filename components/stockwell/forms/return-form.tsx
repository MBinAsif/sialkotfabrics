"use client";
import { BarcodeInput } from "@/components/stockwell/barcode-input";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { Field, NumericInput } from "@/components/stockwell/ui";
import { balance, returnCreditSplit, compareTradeNumbersNewestFirst, findProductByCode, isPosted, money, paid, recordPayment, recordReturnAcrossStock, returnStockSources, roundQty, subtotal, today, total, uid, type Payment, type ReturnRecord, type Store, type Trade } from "@/lib/stockwell/model";
import type { Dispatch, SetStateAction } from "react";
import { useEffect, useState, type FormEvent } from "react";
import { useRecoverableState } from "../ui-state-recovery";
import { nextContactVoucherNumber } from "@/lib/stockwell/model";
import { financialBalanceSnapshot } from "@/lib/stockwell/operations";

type Props = {
  submit: (e: FormEvent<HTMLFormElement>, fn: (data: FormData) => void | Promise<void>) => void;
  commit: (next: Store, message: string) => Promise<void>;
  s: Store;
  text: (f: FormData, key: string) => string;
  returnKind: string;
  selectedTrade: string;
  num: (f: FormData, key: string) => number;
  setReturnKind: Dispatch<SetStateAction<string>>;
  setSelectedTrade: Dispatch<SetStateAction<string>>;
};

type RefundMode = "Refund payment" | "Keep as advance" | "Adjust in ledger";
type ReturnLineDraft = { id: string; productId: string; qty: string };

export function ReturnForm({
  submit,
  commit,
  s,
  text,
  returnKind,
  selectedTrade,
  setReturnKind,
  setSelectedTrade,
}: Props) {
  const [returnLines, setReturnLines] = useRecoverableState<ReturnLineDraft[]>("form.return.lines", [
    { id: uid(), productId: "", qty: "" },
  ]);
  const [scan, setScan] = useRecoverableState("form.return.scan", "");
  const [scanError, setScanError] = useState("");
  // Settlement mode affects real cash and must not silently carry over to a
  // later return from session recovery. Start every new form in ledger mode.
  const [refundMode, setRefundMode] = useState<RefundMode>("Adjust in ledger");
  const [tradeSearch, setTradeSearch] = useRecoverableState("form.return.trade-search", "");

  const kind = returnKind as ReturnRecord["kind"];
  const trades = kind === "Sales return" ? s.invoices : kind === "Purchase return" ? s.purchases : [];
  const postedTrades = trades.filter(isPosted).slice().sort(compareTradeNumbersNewestFirst);
  const availableFor = (productId: string, trade?: Trade) =>
    roundQty(returnStockSources(s, kind, productId, trade).reduce((sum, source) => sum + source.available, 0));
  const selectableTrades = postedTrades.filter(trade =>
    trade.lines.some(line => availableFor(line.productId, trade) > 0),
  );
  const selectedOriginal = postedTrades.find(trade => trade.id === selectedTrade);
  const selectedTradeLabel = selectedOriginal ? `${selectedOriginal.number} · ${selectedOriginal.date}` : "";
  const eligible = s.products.filter(product => availableFor(product.id, selectedOriginal) > 0);
  const selectedLineProducts = new Set(returnLines.map((line) => line.productId).filter(Boolean));
  const availableProducts = (lineProductId: string) =>
    eligible.filter((p) => p.id === lineProductId || !selectedLineProducts.has(p.id));
  const originalParty = selectedOriginal?.contactId
    ? (returnKind === "Sales return" ? s.customers : s.suppliers).find((contact) => contact.id === selectedOriginal.contactId)?.name
    : "Walk-in customer";
  const hasLinkedParty = returnKind !== "Damaged stock" && !!selectedOriginal?.contactId;
  let previewRefund: { total: number; cash: number; credit: number } | undefined;
  if (selectedOriginal && refundMode === "Refund payment" && returnLines.some(line => line.productId && Number(line.qty) > 0)) {
    try {
      const previewStore = returnLines.filter(line => line.productId && Number(line.qty) > 0).reduce((next, line) => recordReturnAcrossStock(next, {
        id: `preview-${line.id}`, date: today(), kind, tradeId: selectedOriginal.id, productId: line.productId,
        qty: Number(line.qty), reason: "Preview", amount: 0, cost: 0,
      }, selectedOriginal), s);
      const previewValue = previewStore.returns.slice(s.returns.length).reduce((sum, entry) => sum + entry.amount, 0);
      const totalCredit = Math.min(previewValue, Math.max(0, -balance(previewStore, selectedOriginal)));
      previewRefund = returnCreditSplit(s, kind === "Sales return" ? "Customer" : "Supplier", selectedOriginal, totalCredit);
    } catch { /* Invalid or incomplete return lines have no refund preview yet. */ }
  }

  // Keep the required search field aligned when a debit note is opened from a purchase.
  // The trade ID is supplied by the parent entry point, while this input stores its label.
  useEffect(() => {
    if (selectedOriginal && tradeSearch !== selectedTradeLabel) setTradeSearch(selectedTradeLabel);
  }, [selectedOriginal, selectedTradeLabel, tradeSearch, setTradeSearch]);

  function scanProduct(code = scan) {
    try {
      const match = findProductByCode(s.products, code);
      if (!eligible.some((p) => p.id === match.id))
        throw new Error("Select an original transaction containing this product first.");
      if (returnLines.some((line) => line.productId === match.id)) {
        throw new Error("This product is already added to the return.");
      }
      setReturnLines((lines) => {
        const empty = lines.find((line) => !line.productId);
        return empty
          ? lines.map((line) => line.id === empty.id ? { ...line, productId: match.id } : line)
          : [...lines, { id: uid(), productId: match.id, qty: "" }];
      });
      setScan("");
      setScanError("");
    } catch (error) {
      setScanError(error instanceof Error ? error.message : "The barcode could not be read. Check the code or select the product from the list, then try again.");
    }
  }

  return (
    <form
      onSubmit={(e) =>
        submit(e, async (f) => {
          const original = selectedOriginal;
          if (kind !== "Damaged stock" && !original) throw new Error("Choose a posted sale or purchase to record this return. Select Damaged stock for a return without an original bill.");
          const lines = returnLines.filter((line) => line.productId);
          if (!lines.length) throw new Error("Select at least one product to return.");
          if (lines.some((line) => !Number.isFinite(Number(line.qty)) || Number(line.qty) <= 0)) {
            throw new Error("Enter a positive quantity for every selected product.");
          }
          const debitNoteNumber = kind === "Purchase return" ? nextContactVoucherNumber(s, "DN", text(f, "date")) : undefined;
          let returned = lines.reduce((next, line) => recordReturnAcrossStock(next, {
            id: uid(),
            date: text(f, "date"),
            kind,
            tradeId: selectedTrade,
            productId: line.productId,
            qty: Number(line.qty),
            reason: text(f, "reason"),
            amount: 0,
            cost: 0,
            debitNoteNumber,
          }, original), s);
          const returnValue = returned.returns
            .slice(s.returns.length)
            .reduce((sum, entry) => sum + entry.amount, 0);
          const credit = original ? Math.min(returnValue, Math.max(0, -balance(returned, original))) : 0;
          const hasParty = !!original?.contactId;
          const { cash: cashRefund, credit: creditRestore } = original
            ? returnCreditSplit(s, kind === "Sales return" ? "Customer" : "Supplier", original, credit)
            : { cash: 0, credit: 0 };
          // Walk-in (no contact) has no ledger to hold a credit, so it is always refunded.
          const canRefund = credit > 0 && (
            hasParty ? refundMode === "Refund payment" : true
          );
          const refundMethod = text(f, "refundMethod") || "Cash";
          const refundId = canRefund && cashRefund > 0 ? uid() : "";
          const refundVoucherPrefix = kind === "Sales return"
            ? (refundMethod === "Cash" ? "CPV" : "BPV")
            : (refundMethod === "Cash" ? "CRV" : "BRV");
          const refundPayment: Payment | undefined = canRefund && cashRefund > 0 ? {
              id: refundId,
              date: text(f, "date"),
              kind: kind === "Sales return" ? "Customer" : "Supplier",
              contactId: original!.contactId,
              tradeId: "",
              accountLevel: true,
              refundSources: [{ tradeId: original!.id, amount: cashRefund }],
              amount: -cashRefund,
              method: refundMethod,
              head: kind === "Sales return" ? "Customer payments" : "Supplier payments",
              notes: `Automatic refund for return ${returned.returns.slice(s.returns.length).map(entry => entry.number).filter(Boolean).join(", ")}`,
              voucherNumber: nextContactVoucherNumber(returned, refundVoucherPrefix, text(f, "date")),
            } : undefined;
          let next = refundPayment ? recordPayment(returned, refundPayment) : returned;
          if (refundPayment) {
            const snapshot = financialBalanceSnapshot(next);
            next = { ...next, payments: next.payments.map(payment => payment.id === refundId ? { ...payment, balanceAfter: snapshot } : payment) };
          }
          if (canRefund && creditRestore > 0) {
            next = recordPayment(next, {
              id: uid(), date: text(f, "date"), kind: kind === "Sales return" ? "Customer" : "Supplier",
              contactId: original!.contactId, tradeId: original!.id, amount: -creditRestore,
              method: "Credit adjustment", head: kind === "Sales return" ? "Customer payments" : "Supplier payments",
              notes: `Return credit restored from ${original!.number}`,
            });
            next = recordPayment(next, {
              id: uid(), date: text(f, "date"), kind: kind === "Sales return" ? "Customer" : "Supplier",
              contactId: original!.contactId, tradeId: "", advance: true, amount: creditRestore,
              method: "Credit adjustment", head: kind === "Sales return" ? "Customer payments" : "Supplier payments",
              notes: `Return credit restored as advance from ${original!.number}`,
            });
          }
          const keepAsAdvance = credit > 0 && hasParty && refundMode === "Keep as advance";
          if (keepAsAdvance) {
            // Move the return credit off the original bill and into the party's unapplied credit balance.
            next = recordPayment(next, {
              id: uid(), date: text(f, "date"), kind: kind === "Sales return" ? "Customer" : "Supplier",
              contactId: original!.contactId, tradeId: original!.id, amount: -credit,
              method: "Credit adjustment", head: kind === "Sales return" ? "Customer payments" : "Supplier payments",
              notes: `Return credit transferred to advance for ${original!.number}`,
            });
            next = recordPayment(next, {
              id: uid(), date: text(f, "date"), kind: kind === "Sales return" ? "Customer" : "Supplier",
              contactId: original!.contactId, tradeId: "", advance: true, amount: credit,
              method: "Credit adjustment", head: kind === "Sales return" ? "Customer payments" : "Supplier payments",
              notes: `Return credit held as advance from ${original!.number}`,
            });
          }
          await commit(
            next,
            canRefund
              ? `Return recorded. ${money(cashRefund)} refunded by ${refundMethod}${creditRestore > 0 ? ` and ${money(creditRestore)} restored to available credit` : ""}.`
              : keepAsAdvance
                ? `Return recorded. ${money(credit)} moved to the contact’s available advance. No money was refunded.`
              : credit > 0 && hasParty
                ? `Return recorded. ${money(credit)} credit left on the party ledger.`
              : kind === "Purchase return" ? `Debit note ${debitNoteNumber} posted. Supplier balance and stock updated.` : "Return / damage recorded. Stock and balances updated.",
          );
        })
      }
    >
      <BarcodeInput value={scan} onChange={setScan} onScan={scanProduct}
        label="Return barcode scanner input" action="Select item" />
      {scanError && <p role="alert" className="form-error">{scanError}</p>}
      <div className="form-grid">
        <Field label="Type">
          <GlassSelect
            value={returnKind}
            onValueChange={(e) => {
              setReturnLines([{ id: uid(), productId: "", qty: "" }]);
              setScanError("");
              setRefundMode("Adjust in ledger");
              setReturnKind(e);
              setSelectedTrade("");
              setTradeSearch("");
            }}
          >
            <option>Sales return</option>
            <option>Purchase return</option>
            <option>Damaged stock</option>
          </GlassSelect>
        </Field>
        <Field label="Date">
          <input type="date" name="date" required defaultValue={today()} min={returnKind === "Damaged stock" ? undefined : selectedOriginal?.date} />
        </Field>
        {returnKind !== "Damaged stock" && (
          <Field label="Original transaction">
            <div>
              <input
                type="search"
                list="return-trade-options"
                required
                placeholder="Search invoice or date…"
                value={tradeSearch}
                onChange={(e) => {
                  const next = e.target.value;
                  const match = postedTrades.find((t) => `${t.number} · ${t.date}` === next);
                  setTradeSearch(next);
                  setSelectedTrade(match?.id || "");
                  setReturnLines([{ id: uid(), productId: "", qty: "" }]);
                  setScanError("");
                }}
                aria-label="Search invoice or date"
              />
              <datalist id="return-trade-options">
              {selectableTrades.map((t) => (
                  <option key={t.id} value={`${t.number} · ${t.date}`} />
                ))}
              </datalist>
            </div>
          </Field>
        )}
        {selectedOriginal && (
          <div className="return-bill-details" aria-label="Original bill details">
            <div className="return-bill-heading">
              <div>
                <span>Original bill</span>
                <strong>{selectedOriginal.number}</strong>
              </div>
              <small>{selectedOriginal.date}</small>
            </div>
            <div className="return-bill-party">{originalParty || "Walk-in customer"}</div>
            <div className="return-bill-grid">
              <div><span>Subtotal</span><strong>{money(subtotal(selectedOriginal))}</strong></div>
              <div><span>Discount</span><strong>{money(selectedOriginal.discount)}</strong></div>
              <div><span>Tax</span><strong>{selectedOriginal.tax}%</strong></div>
              <div><span>Bill total</span><strong>{money(total(selectedOriginal))}</strong></div>
              <div><span>Paid</span><strong>{money(paid(s, selectedOriginal))}</strong></div>
              <div><span>Balance</span><strong>{money(balance(s, selectedOriginal))}</strong></div>
            </div>
          </div>
        )}
        <div className="return-lines" aria-label="Products to return">
          <div className="return-lines-heading">
            <span>Products to return</span>
            <small>{selectedOriginal ? `${eligible.length} product${eligible.length === 1 ? "" : "s"} from ${selectedOriginal.number}` : "Add one or more products"}</small>
          </div>
          {returnLines.map((line, index) => {
            const lineProduct = s.products.find((p) => p.id === line.productId);
            const available = line.productId ? availableFor(line.productId, selectedOriginal) : undefined;
            const lineReturnedQty = selectedOriginal && line.productId
              ? s.returns.filter(entry => entry.kind === kind && entry.tradeId === selectedOriginal.id && entry.productId === line.productId)
                .reduce((sum, entry) => sum + entry.qty, 0)
              : 0;
            const sourceUnits = [...new Set((selectedOriginal?.lines.filter(source => source.productId === line.productId) || []).map(source => source.unit || lineProduct?.unit || "piece"))];
            const baseUom = lineProduct?.unit || "piece";
            const lineUom = sourceUnits.length > 1 ? "mixed historical units" : sourceUnits[0] || baseUom;
            const unitMismatch = sourceUnits.some(sourceUnit => sourceUnit.trim().toLocaleLowerCase() !== baseUom.trim().toLocaleLowerCase());
            return (
              <div className="return-line" key={line.id}>
                <Field label={`Product ${index + 1}`}>
                  <GlassSelect
                    required
                    value={line.productId}
                    onValueChange={(value) => {
                      setReturnLines((lines) => lines.map((item) => item.id === line.id ? { ...item, productId: value, qty: "" } : item));
                    }}
                  >
                    <option value="">Select product</option>
                    {availableProducts(line.productId).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.unit || "piece"}</option>)}
                  </GlassSelect>
                </Field>
                <Field label={`Quantity (${lineUom})`}>
                  <NumericInput  min="0.001" max={available} step="0.001" required value={line.qty} onChange={(e) => setReturnLines((lines) => lines.map((item) => item.id === line.id ? { ...item, qty: e.target.value } : item))} />
                </Field>
                <div className="return-detail">
                  {lineProduct && selectedOriginal ? <>
                    <span>Available to return</span>
                    <strong>{available} {lineUom}</strong>
                    <small>Returned so far: {lineReturnedQty} {lineUom}</small>
                    {unitMismatch && <small className="form-error">Original bill unit differs from the product base unit ({baseUom}). Review the historical unit before saving this return.</small>}
                  </> : <><span>Unit of measure</span><strong>{lineUom}</strong></>}
                </div>
                {returnLines.length > 1 && <button type="button" className="link return-line-remove" onClick={() => setReturnLines((lines) => lines.filter((item) => item.id !== line.id))}>Remove</button>}
              </div>
            );
          })}
          {eligible.length > returnLines.filter((line) => line.productId).length && <button type="button" className="secondary return-add-line" onClick={() => setReturnLines((lines) => [...lines, { id: uid(), productId: "", qty: "" }])}>+ Add another product</button>}
        </div>
        {hasLinkedParty && (
          <>
            <Field label="If payment is due back">
              <GlassSelect
                value={refundMode}
                onValueChange={(v) => setRefundMode(v as RefundMode)}
              >
                <option>Refund payment</option>
                <option>Keep as advance</option>
                <option>Adjust in ledger</option>
              </GlassSelect>
            </Field>
            <p className="field-help payment-advance-help">
              {refundMode === "Refund payment"
                ? "Refund the original cash or bank portion using the selected method. Any portion originally paid with customer or supplier credit is restored as available credit."
                : refundMode === "Keep as advance"
                  ? `Move the credit from this ${returnKind === "Sales return" ? "invoice" : "purchase"} to ${returnKind === "Sales return" ? "the customer’s available advance for a future invoice" : "the supplier’s available credit for a future purchase"}. No money is refunded now.`
                  : `Leave the credit on this original ${returnKind === "Sales return" ? "invoice" : "purchase"}. It reduces the account balance and can be applied to another bill.`}
            </p>
            {refundMode === "Refund payment" && (
              <>
              {previewRefund && previewRefund.total > 0 && <div className="field-help payment-advance-help" role="status">
                <strong>Refund split before posting</strong>
                <div>{money(previewRefund.cash)} returned by the selected method</div>
                <div>{money(previewRefund.credit)} restored to available {kind === "Sales return" ? "customer" : "supplier"} credit</div>
                <div>Total return credit: {money(previewRefund.total)}</div>
              </div>}
              <Field label="Refund method for cash portion">
                <GlassSelect name="refundMethod" defaultValue="Cash">
                  <option>Cash</option>
                  <option>Bank</option>
                  {(s.financialAccounts || []).filter(a => a.active !== false).map(a => <option key={a.id}>{a.name}</option>)}
                </GlassSelect>
              </Field>
              </>
            )}
          </>
        )}
        {returnKind !== "Damaged stock" && selectedOriginal && !selectedOriginal.contactId && (
          <Field label="Refund method (walk-in)">
            <GlassSelect name="refundMethod" defaultValue="Cash">
              <option>Cash</option>
              <option>Bank</option>
              {(s.financialAccounts || []).filter(a => a.active !== false).map(a => <option key={a.id}>{a.name}</option>)}
            </GlassSelect>
          </Field>
        )}
        <Field label="Reason / remarks">
          <input name="reason" required />
        </Field>
      </div>
      <p className="form-hint">
        Returns use the original transaction prices, proportional discounts, and
        taxes. Sales returns put stock back; purchase returns and damage remove
        stock. If the return creates a credit on a linked paid transaction, you
        can refund it using the selected method, keep it as an advance for the
        next bill, or leave it as credit on the original bill. Walk-in returns are always refunded.
      </p>
      <div className="form-foot">
        <button className="primary">Record return / damage</button>
      </div>
    </form>
  );
}
