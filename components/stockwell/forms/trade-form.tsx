"use client";
import { TradeProductSearch } from "../trade-product-search";
import { BarcodeInput } from "@/components/stockwell/barcode-input";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { Field, Modal, Table, NumericInput } from "@/components/stockwell/ui";
import type { InvoicePaper } from "@/lib/stockwell/invoice-pdf";
import {
  availableUnits,
  unitAllowsDecimals,
  applyHeldCreditToTrade,
  applyAdvanceToTrade,
  contactBalance,
  contactCreditBreakdown,
  balance,
  isPosted,
  money,
  recordTrade,
  recordPayment,
  refundContactCredit,
  round,
  stock,
  stockAt,
  subtotal,
  total,
  nextContactVoucherNumber,
  supplierPayableBalance,
  today,
  uid,
  type Line,
  type Contact,
  type Product,
  type Store,
  type Trade,
} from "@/lib/stockwell/model";
import { financialBalanceSnapshot } from "@/lib/stockwell/operations";
import { matchesProductQuery } from "@/lib/stockwell/record-selectors";
import { X } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { uploadAndSaveAttachment } from "@/lib/stockwell/attachment-client";
import { useRecoverableState } from "../ui-state-recovery";

const searchableContactText = (contact: Contact) => {
  const text = [contact.name, contact.company, contact.phone, contact.mobile, contact.email]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const digits = [contact.phone, contact.mobile]
    .filter(Boolean)
    .join(" ")
    .replace(/\D/g, "");
  return { text, digits };
};

type Props = {
  workspaceId: string;
  submit: (e: FormEvent<HTMLFormElement>, fn: (data: FormData) => void | Promise<void>) => void;
  saving?: boolean;
  text: (f: FormData, key: string) => string;
  num: (f: FormData, key: string) => number;
  s: Store;
  modal: "Purchase" | "Bill";
  isOwner: boolean;
  creator: { id: string; name: string };
  commit: (next: Store, message: string, draft?: boolean) => void | Promise<void>;
  setInvoice: Dispatch<SetStateAction<Trade | null>>;
  setPaper: Dispatch<SetStateAction<InvoicePaper>>;
  scanInput: RefObject<HTMLInputElement | null>;
  scan: string;
  setScan: Dispatch<SetStateAction<string>>;
  scanProduct: (code?: string) => void;
  addLine: (id: string, product?: Product) => void;
  lines: Line[];
  pName: (id: string) => string;
  setLines: Dispatch<SetStateAction<Line[]>>;
  discount: number;
  setDiscount: Dispatch<SetStateAction<number>>;
  tax: number;
  setTax: Dispatch<SetStateAction<number>>;
  billTotal: number;
  setModal: Dispatch<SetStateAction<string>>;
  canAddSupplier: boolean;
  addSupplier: (supplier: Contact) => void | Promise<void>;
  canAddCustomer: boolean;
  addCustomer: (customer: Contact) => void | Promise<void>;
  canChangeHead: boolean;
  canAddProduct: boolean;
  addProduct: (product: Product, opening: number) => void | Promise<void | Store>;
  openProduct?: (productId: string) => void;
  onProductCreated?: (product: Product, opening: number) => Store | Promise<Store>;
};

export function TradeForm({
  workspaceId,
  submit,
  saving = false,
  text,
  num,
  s,
  modal,
  isOwner,
  creator,
  commit,
  setInvoice,
  setPaper,
  scanInput,
  scan,
  setScan,
  scanProduct,
  addLine,
  lines,
  pName,
  setLines,
  discount,
  setDiscount,
  tax,
  setTax,
  billTotal,
  setModal,
  canAddSupplier,
  addSupplier,
  canAddCustomer,
  addCustomer,
  canChangeHead,
  canAddProduct,
  addProduct,
  openProduct,
  onProductCreated,
}: Props) {
  const [contact, setContact] = useRecoverableState("form.trade.contact", "");
  const [contactQuery, setContactQuery] = useRecoverableState("form.trade.contact-query", "");
  const [method, setMethod] = useRecoverableState("form.trade.method", "Cash");
  const [selectedOlderInvoices, setSelectedOlderInvoices] = useRecoverableState("form.trade.selected-supplier-invoices", { contact: "", ids: [] as string[] });
  const [paidAmount, setPaidAmount] = useRecoverableState("form.trade.paid-amount", billTotal);
  const [excessDisposition, setExcessDisposition] = useState<"advance" | "returned" | null>(null);
  const [useAdvance, setUseAdvance] = useState(false);
  const [useHeldContactCredit, setUseHeldContactCredit] = useState(false);
  const [heldContactCreditToApply, setHeldContactCreditToApply] = useState(0);
  const [settlementPrompt, setSettlementPrompt] = useState(false);
  const [pendingPost, setPendingPost] = useState<{ date: string; contactId: string; lines: Line[]; discount: number; tax: number; head: string; reference: string; notes: string; file?: File } | null>(null);
  const [confirmedPost, setConfirmedPost] = useState(false);
  const [chequeNumber, setChequeNumber] = useState("");
  const [chequeBank, setChequeBank] = useState("");
  const [chequeDate, setChequeDate] = useState("");
  const tradeFormId = `trade-form-${modal.toLowerCase()}`;
  const postButtonId = `${tradeFormId}-post`;
  const [payBackCredit, setPayBackCredit] = useRecoverableState("form.trade.pay-back-credit", false);
  const [payBackFullCredit, setPayBackFullCredit] = useRecoverableState("form.trade.pay-back-full-credit", false);
  const [partialCreditPayback, setPartialCreditPayback] = useRecoverableState("form.trade.partial-credit-payback", "");
  const [addingSupplier, setAddingSupplier] = useRecoverableState("form.trade.adding-supplier", false);
  const [supplierError, setSupplierError] = useState("");
  const [supplier, setSupplier] = useRecoverableState("form.trade.supplier", { name: "", phone: "", email: "", address: "" });
  const [addingCustomer, setAddingCustomer] = useRecoverableState("form.trade.adding-customer", false);
  const [customerError, setCustomerError] = useState("");
  const [savingCustomer, setSavingCustomer] = useState(false);
  const customerSaveLock = useRef(false);
  const [productQuery, setProductQuery] = useRecoverableState("form.trade.product-query", "");
  const [productCategory, setProductCategory] = useRecoverableState("form.trade.product-category", "");
  const [productColor, setProductColor] = useRecoverableState("form.trade.product-color", "");
  const [productGsm, setProductGsm] = useRecoverableState("form.trade.product-gsm", "");
  const [productUnit, setProductUnit] = useRecoverableState("form.trade.product-unit", "");
  const [customerKind, setCustomerKind] = useRecoverableState<"Walk-in customer" | "Company">("form.trade.customer-kind", "Walk-in customer");
  const [customer, setCustomer] = useRecoverableState("form.trade.customer", { name: "", company: "", phone: "", mobile: "", address: "", email: "" });
  const [addingProduct, setAddingProduct] = useRecoverableState("form.trade.adding-product", false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [productError, setProductError] = useState("");
  const [newProduct, setNewProduct] = useRecoverableState("form.trade.new-product", { name: "", sku: "", category: s.categories[0] || "", unit: "yard", cost: "", price: "", low: "5", opening: "0" });
  const [workingStore, setWorkingStore] = useState(s);

  const resetCreditSelection = () => {
    setUseAdvance(false);
    setUseHeldContactCredit(false);
    setHeldContactCreditToApply(0);
  };

  useEffect(() => {
    setWorkingStore(current => current.products.length > s.products.length ? current : s);
  }, [s]);

  const contacts = modal === "Purchase" ? s.suppliers : s.customers;
  const contactSearch = contactQuery.trim().toLowerCase();
  const matchingContacts = contactSearch
    ? contacts.filter((c) => {
      const searchable = searchableContactText(c);
      const queryDigits = contactSearch.replace(/\D/g, "");
      return searchable.text.includes(contactSearch) || (!!queryDigits && searchable.digits.includes(queryDigits));
    })
    : [];

  const activeProducts = workingStore.products.filter(p => !p.deletedAt && p.active !== false);
  const productCategories = [...new Set(activeProducts.map(p => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const productColors = [...new Set(activeProducts.map(p => p.color).filter((color): color is string => !!color))].sort((a, b) => a.localeCompare(b));
  const productGsms = [...new Set(activeProducts.map(p => p.gsm).filter((gsm): gsm is number => gsm !== undefined && gsm !== null))].sort((a, b) => a - b);
  const productUnits = [...new Set(activeProducts.map(p => p.unit || "piece"))].sort((a, b) => a.localeCompare(b));
  const hasProductFilters = !!(productQuery.trim() || productCategory || productColor || productGsm || productUnit);
  const selectableProducts = activeProducts.filter(p => {
    return matchesProductQuery(productQuery, p) &&
      (!productCategory || p.category === productCategory) &&
      (!productColor || p.color === productColor) &&
      (!productGsm || String(p.gsm) === productGsm) &&
      (!productUnit || (p.unit || "piece") === productUnit);
  });

  const units = availableUnits(workingStore.units, workingStore.products.map(product => product.unit));
  const contactKind = modal === "Purchase" ? "Supplier" : "Customer";
  const availableAdvance = contact
    ? round(contactCreditBreakdown(workingStore, contactKind, contact).sources.filter(source => source.advanceId).reduce((sum, source) => sum + source.amount, 0))
    : 0;
  const advanceToApply = useAdvance ? round(Math.min(availableAdvance, billTotal)) : 0;
  const heldContactCreditBreakdown = contact ? contactCreditBreakdown(workingStore, contactKind, contact) : null;
  const availableAdditionalContactCredit = round((heldContactCreditBreakdown?.sources || []).filter(source => !source.advanceId).reduce((sum, source) => sum + source.amount, 0));
  const maxContactCreditToApply = round(Math.min(availableAdditionalContactCredit, Math.max(0, billTotal - advanceToApply)));
  const currentContactBalance = contact ? (contactKind === "Supplier" ? supplierPayableBalance(workingStore, contact) : contactBalance(workingStore, "Customer", contact)) : 0;
  const billCreditPaybackAvailable = contact ? Math.max(0, round(-(currentContactBalance + billTotal - paidAmount - advanceToApply))) : 0;
  const creditPaybackAmount = payBackFullCredit ? billCreditPaybackAvailable : Number(partialCreditPayback || 0);

  const olderBills = contact ? (modal === "Bill" ? workingStore.invoices : workingStore.purchases)
    .filter(bill => bill.contactId === contact && isPosted(bill))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0))
    .map(bill => {
      const pending = workingStore.payments.reduce((sum, payment) => {
        if (payment.chequeStatus !== "pending") return sum;
        return sum + (payment.tradeId === bill.id ? Math.abs(payment.amount) :
          payment.allocations?.find(item => item.tradeId === bill.id)?.amount || 0);
      }, 0);
      return { tradeId: bill.id, number: bill.number, date: bill.date, due: round(Math.max(0, balance(workingStore, bill) - pending)) };
    })
    .filter(bill => bill.due > 0) : [];

  const payableOlderBills = olderBills.filter(bill => bill.date <= (pendingPost?.date || today()));
  const olderDue = round(olderBills.reduce((sum, bill) => sum + bill.due, 0));
  const selectedOlderInvoiceIds = selectedOlderInvoices.contact === contact ? selectedOlderInvoices.ids : [];
  const selectedOlderInvoiceDue = round(payableOlderBills.filter(bill => selectedOlderInvoiceIds.includes(bill.tradeId)).reduce((sum, bill) => sum + bill.due, 0));

  useEffect(() => {
    if (settlementPrompt) {
      const credit = useHeldContactCredit ? heldContactCreditToApply : 0;
      setPaidAmount(round(Math.max(0, billTotal - advanceToApply - credit) + selectedOlderInvoiceDue));
    }
  }, [selectedOlderInvoiceDue, useAdvance, useHeldContactCredit, heldContactCreditToApply]);

  const excessOverBill = round(Math.max(0, paidAmount - Math.max(0, billTotal - advanceToApply - (useHeldContactCredit ? heldContactCreditToApply : 0))));
  const paidTowardOlderBills = Math.min(excessOverBill, selectedOlderInvoiceDue);
  const excessAfterOlderBills = round(Math.max(0, excessOverBill - paidTowardOlderBills));
  const submitAction = (event: FormEvent<HTMLFormElement>) => (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");

  const insufficientStock = modal === "Bill"
    ? Array.from(lines.reduce((demand, line) => { const key = `${line.productId}\0${line.locationId || "main"}`; demand.set(key, (demand.get(key) || 0) + line.qty); return demand; }, new Map<string, number>()))
      .filter(([key, quantity]) => quantity > stockAt(workingStore, key.split("\0")[0], key.split("\0")[1]))
      .map(([key, quantity]) => ({ productId: key.split("\0")[0], locationId: key.split("\0")[1], quantity, available: stockAt(workingStore, key.split("\0")[0], key.split("\0")[1]) }))
    : [];

  useEffect(() => setPaidAmount(Math.max(0, billTotal)), [billTotal]);

  useEffect(() => {
    resetCreditSelection();
  }, [contact, modal]);

  const [purchaseNotice, setPurchaseNotice] = useState("");
  const [savingSupplier, setSavingSupplier] = useState(false);

  async function saveSupplier() {
    if (savingSupplier) return;
    setSavingSupplier(true);
    setPurchaseNotice("");
    try {
      const draft = Object.fromEntries(Object.entries(supplier).map(([key, value]) => [key, value.trim()])) as typeof supplier;
      if (!draft.name.trim()) throw new Error("Enter the supplier's name before saving the purchase.");
      if (draft.phone && !/^\d{11}$/.test(draft.phone)) throw new Error("Enter the supplier phone number as exactly 11 digits.");
      if (draft.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email)) throw new Error("Enter a valid supplier email.");
      const created = { ...draft, id: uid() };
      await addSupplier(created);
      setPurchaseNotice("Supplier saved and selected.");
      setContactQuery("");
      setContact(created.id);
      setAddingSupplier(false);
      setSupplier({ name: "", phone: "", email: "", address: "" });
      setSupplierError("");
    } catch (error) {
      setSupplierError(error instanceof Error ? error.message : "The supplier could not be added. Check the supplier name and contact details, then try again.");
    } finally {
      setSavingSupplier(false);
    }
  }

  async function saveCustomer() {
    if (customerSaveLock.current) return;
    customerSaveLock.current = true;
    setSavingCustomer(true);
    setCustomerError("");
    try {
      const draft = Object.fromEntries(Object.entries(customer).map(([key, value]) => [key, value.trim()])) as typeof customer;
      if (!draft.name && !draft.company) throw new Error("Enter a customer or company name.");
      if (draft.name.length > 16) throw new Error("Customer name must be 16 characters or fewer.");
      for (const [label, value] of [["Phone", draft.phone], ["Mobile", draft.mobile]] as const) {
        if (value && !/^\d{11}$/.test(value)) throw new Error(`${label} must contain exactly 11 digits, or be left blank.`);
      }
      const created = { ...draft, id: uid(), name: customerKind === "Company" ? draft.company : draft.name, company: customerKind === "Company" ? draft.company : "", contactPerson: customerKind === "Company" ? draft.name : "" };
      if (!created.name) throw new Error(customerKind === "Company" ? "Enter a company name." : "Enter a customer name.");
      await addCustomer(created);
      setPurchaseNotice("Customer saved and selected.");
      setContact(created.id);
      setContactQuery("");
      setAddingCustomer(false);
      setCustomerKind("Walk-in customer");
      setCustomer({ name: "", company: "", phone: "", mobile: "", address: "", email: "" });
      setCustomerError("");
    } catch (error) {
      setCustomerError(error instanceof Error ? error.message : "The customer could not be added. Check the customer or company name and contact details, then try again.");
    } finally {
      customerSaveLock.current = false;
      setSavingCustomer(false);
    }
  }

  async function saveNewProduct() {
    if (savingProduct) return;
    setSavingProduct(true);
    setPurchaseNotice("");
    try {
      const draft = Object.fromEntries(Object.entries(newProduct).map(([key, value]) => [key, value.trim()])) as typeof newProduct;
      if (!draft.name || !draft.sku) throw new Error("Product name and SKU are required.");
      if ([draft.cost, draft.price, draft.low, draft.opening].some(value => !value || !Number.isFinite(Number(value)) || Number(value) < 0))
        throw new Error("Enter a valid cost, selling price, low-stock threshold, and opening stock.");
      const product = {
        id: uid(), name: draft.name, sku: draft.sku, barcode: "", category: draft.category,
        unit: draft.unit || "piece", cost: Number(draft.cost || 0), price: Number(draft.price || 0),
        low: Number(draft.low || 0), active: true,
      };
      const opening = Number(draft.opening || 0);
      if (onProductCreated) {
        const nextStore = await onProductCreated(product, opening);
        setWorkingStore(nextStore);
        setLines(current => {
          const existing = current.find(line => line.productId === product.id);
          return existing
            ? current.map(line => line.productId === product.id ? { ...line, qty: round(line.qty + 1) } : line)
            : [...current, { productId: product.id, unit: product.unit || "piece", qty: 1, price: modal === "Purchase" ? product.cost : product.price, cost: product.cost }];
        });
      } else {
        const nextStore = await addProduct(product, opening);
        if (nextStore) {
          setWorkingStore(nextStore);
          setLines(current => [...current, { productId: product.id, unit: product.unit || "piece", qty: 1, price: modal === "Purchase" ? product.cost : product.price, cost: product.cost }]);
        }
      }
      const created = { ...newProduct };
      setPurchaseNotice("Product saved and added to purchase.");
      setAddingProduct(false);
      setProductError("");
      setNewProduct({ ...created, name: "", sku: "", cost: "", price: "" });
    } catch (error) {
      setProductError(error instanceof Error ? error.message : "The product could not be added. Check the product name, SKU, category, unit, and prices, then try again.");
    } finally {
      setSavingProduct(false);
    }
  }

  return (
    <form
      id={tradeFormId}
      onSubmit={(e) =>
        submit(e, async (f) => {
          if (savingSupplier) throw new Error("Wait for the supplier to finish saving.");
          if (savingProduct) throw new Error("Wait for the new product to finish saving before posting the transaction.");
          if (addingSupplier || addingCustomer) throw new Error("Save or cancel the new contact before saving the transaction.");
          if (modal === "Purchase" && !text(f, "contact")) throw new Error("Select a supplier before saving a purchase.");
          if (modal === "Bill" && !isOwner && text(f, "date") !== today())
            throw new Error("Staff can create sales only for today. Ask the owner to enter a historical sale.");
          const submittedFile = (f.get("attachment") as File)?.size ? (f.get("attachment") as File) : undefined;

          if (submitAction(e) === "post" && !confirmedPost) {
            resetCreditSelection();
            setExcessDisposition(null);
            setPendingPost({ date: text(f, "date"), contactId: text(f, "contact"), lines: structuredClone(lines), discount, tax, head: text(f, "head"), reference: text(f, "reference"), notes: text(f, "notes"), file: submittedFile });
            setSettlementPrompt(true);
            return;
          }

          const postData = submitAction(e) === "post" && confirmedPost ? pendingPost : null;
          setConfirmedPost(false);
          const file = postData?.file ?? submittedFile;
          const id = uid();
          const notesValue = (postData?.notes ?? text(f, "notes")).trim();
          const t: Trade = {
            status: submitAction(e) === "post" ? "posted" : "draft",
            id,
            createdBy: creator.id,
            createdByName: creator.name,
            number: "",
            reference: (postData?.reference ?? text(f, "reference")).trim(),
            ...(notesValue ? { notes: notesValue } : {}),
            date: postData?.date ?? text(f, "date"),
            contactId: postData?.contactId ?? text(f, "contact"),
            lines: postData?.lines ?? lines,
            discount: postData?.discount ?? discount,
            tax: postData?.tax ?? tax,
            paid: submitAction(e) === "post" ? paidAmount : 0,
            method,
            head: postData?.head ?? text(f, "head"),
            chequeNumber,
            chequeBank,
            chequeDate,
            walkInName: modal === "Bill" && !text(f, "contact") ? text(f, "walkInName") : "",
            walkInCompany: modal === "Bill" && !text(f, "contact") ? text(f, "walkInCompany") : "",
            walkInAddress: modal === "Bill" && !text(f, "contact") ? text(f, "walkInAddress") : "",
            walkInPhone: modal === "Bill" && !text(f, "contact") ? text(f, "walkInPhone") : "",
          };

          const kind = modal === "Bill" ? "Sale" : "Purchase";
          if (paidTowardOlderBills > 0 && t.status === "draft")
            throw new Error("Payment allocations are available when you post the bill.");
          if (!Number.isFinite(paidTowardOlderBills) || paidTowardOlderBills < 0 || round(paidTowardOlderBills) !== paidTowardOlderBills || paidTowardOlderBills > olderDue)
            throw new Error("Enter an old bill payment between zero and the amount due on older bills.");

          let oldPaymentRemaining = paidTowardOlderBills;
          const oldBillAllocations = olderBills.filter(bill => bill.date <= t.date && selectedOlderInvoiceIds.includes(bill.tradeId)).flatMap(bill => {
            const amount = round(Math.min(bill.due, oldPaymentRemaining));
            oldPaymentRemaining = round(oldPaymentRemaining - amount);
            return amount > 0 ? [{ tradeId: bill.tradeId, amount }] : [];
          });
          if (oldPaymentRemaining > 0) throw new Error("The payment date must be on or after the dates of the bills it pays.");

          const calculatedTotal = total(t);
          const advanceUsed = t.status !== "draft" && useAdvance ? round(Math.min(availableAdvance, calculatedTotal)) : 0;
          const heldContactCreditUsed = t.status !== "draft" && useHeldContactCredit
            ? round(Math.min(heldContactCreditToApply, availableAdditionalContactCredit, Math.max(0, calculatedTotal - advanceUsed)))
            : 0;
          const billPaid = Math.min(t.paid, Math.max(0, round(calculatedTotal - advanceUsed - heldContactCreditUsed)));
          const excess = t.status === "draft" ? 0 : round(t.paid - billPaid);
          const voucherPrefix = kind === "Purchase" ? (t.method === "Cash" ? "CPV" : "BPV") : (t.method === "Cash" ? "CRV" : "BRV");
          const transactionVoucherNumber = t.paid > 0 ? nextContactVoucherNumber(workingStore, voucherPrefix, t.date) : undefined;

          let recorded = recordTrade(workingStore, kind, { ...t, paid: t.status === "draft" ? t.paid : billPaid });
          let saved = (kind === "Sale" ? recorded.invoices : recorded.purchases).at(-1)!;

          if (transactionVoucherNumber) {
            saved = { ...saved, paymentVoucherNumber: transactionVoucherNumber };
            recorded = kind === "Purchase"
              ? { ...recorded, purchases: recorded.purchases.map(item => item.id === saved.id ? saved : item) }
              : { ...recorded, invoices: recorded.invoices.map(item => item.id === saved.id ? saved : item) };
            recorded = { ...recorded, payments: recorded.payments.map(payment => payment.tradeId === saved.id ? { ...payment, voucherNumber: transactionVoucherNumber } : payment) };
          }

          if (advanceUsed > 0) recorded = applyAdvanceToTrade(recorded, saved, advanceUsed, t.date);
          recorded = applyHeldCreditToTrade(recorded, contactKind, saved, heldContactCreditUsed);
          const tradeBalanceAfter = financialBalanceSnapshot(recorded);

          const recordPaymentWithBalance = (store: Store, payment: import("@/lib/stockwell/model").Payment) => {
            const withPayment = recordPayment(store, payment);
            const balanceAfter = financialBalanceSnapshot(withPayment);
            return {
              ...withPayment,
              payments: withPayment.payments.map(entry => entry.id === payment.id ? { ...entry, balanceAfter } : entry),
            };
          };

          const remainingAdvance = round(Math.max(0, excess - paidTowardOlderBills));
          if (remainingAdvance > 0 && saved.contactId) {
            const advanceId = uid();
            recorded = recordPaymentWithBalance(recorded, {
              id: advanceId, date: t.date, kind: kind === "Sale" ? "Customer" : "Supplier",
              contactId: saved.contactId, tradeId: "", advance: true, amount: remainingAdvance,
              method: t.method, head: t.head, voucherNumber: saved.paymentVoucherNumber, notes: `Excess paid with ${saved.number}`,
              chequeNumber: t.chequeNumber, chequeBank: t.chequeBank, chequeDate: t.chequeDate,
            });
            if (excessDisposition === "returned" && t.method !== "Cheque") {
              const refundPrefix = kind === "Sale" ? (t.method === "Cash" ? "CPV" : "BPV") : (t.method === "Cash" ? "CRV" : "BRV");
              const refundVoucherNumber = nextContactVoucherNumber(recorded, refundPrefix, t.date);
              let refunded = refundContactCredit(recorded, kind === "Sale" ? "Customer" : "Supplier", saved.contactId, remainingAdvance, t.method, t.head, t.date, `Excess returned with ${saved.number}`, `advance:${advanceId}`);
              const refundPayment = refunded.payments.at(-1)!;
              refunded = { ...refunded, payments: refunded.payments.map(payment => payment.id === refundPayment.id ? { ...payment, voucherNumber: refundVoucherNumber } : payment) };
              const refundSnapshot = financialBalanceSnapshot(refunded);
              recorded = { ...refunded, payments: refunded.payments.map(payment => payment.id === refundPayment.id ? { ...payment, balanceAfter: refundSnapshot } : payment) };
            }
          }

          if (oldBillAllocations.length && saved.contactId) {
            recorded = recordPaymentWithBalance(recorded, {
              id: uid(), date: t.date, kind: kind === "Sale" ? "Customer" : "Supplier", contactId: saved.contactId,
              tradeId: "", allocations: oldBillAllocations, amount: paidTowardOlderBills,
              method: t.method, head: t.head, voucherNumber: saved.paymentVoucherNumber, notes: `Old bills paid with ${saved.number}`,
              chequeNumber: t.chequeNumber, chequeBank: t.chequeBank, chequeDate: t.chequeDate,
            });
          }

          if (payBackCredit && t.status === "draft") throw new Error("Post the bill before recording a credit payback.");
          const creditPayback = payBackCredit ? round(num(f, "creditPayback")) : 0;
          if (creditPayback > 0 && saved.contactId) {
            const isSale = kind === "Sale";
            const paymentHead = isSale ? "Customer payments" : "Supplier payments";
            const voucherPrefix = isSale
              ? (t.method === "Cash" ? "CPV" : "BPV")
              : (t.method === "Cash" ? "CRV" : "BRV");
            const refund = refundContactCredit(recorded, isSale ? "Customer" : "Supplier", saved.contactId, creditPayback, t.method, s.heads.includes(paymentHead) ? paymentHead : s.heads[0], t.date, `Credit paid back with ${saved.number}`);
            const refundPayment = refund.payments.at(-1)!;
            const withVoucher = {
              ...refund,
              payments: refund.payments.map(payment => payment.id === refundPayment.id
                ? { ...payment, voucherNumber: nextContactVoucherNumber(refund, voucherPrefix, t.date) }
                : payment),
            };
            const refundSnapshot = financialBalanceSnapshot(withVoucher);
            recorded = { ...withVoucher, payments: withVoucher.payments.map(payment => payment.id === refundPayment.id ? { ...payment, balanceAfter: refundSnapshot } : payment) };
          }

          const savedTrade = (modal === "Bill" ? recorded.invoices : recorded.purchases).at(-1)!;
          const next = modal === "Bill"
            ? { ...recorded, invoices: recorded.invoices.map(item => item.id === savedTrade.id ? { ...item, balanceAfter: tradeBalanceAfter } : item) }
            : { ...recorded, purchases: recorded.purchases.map(item => item.id === savedTrade.id ? { ...item, balanceAfter: tradeBalanceAfter } : item) };

          const message = t.status === "draft" ? "Draft saved and synced." : modal === "Bill" ? "Bill posted. Inventory and customer balance updated." : "Purchase posted. Inventory updated.";

          const save = async (uploaded?: import("@/lib/stockwell/model").Attachment) => {
            const withAttachment = uploaded ? {
              ...next,
              purchases: next.purchases.map(item => item.id === savedTrade.id ? { ...item, attachments: [...(item.attachments || []), uploaded] } : item),
            } : next;
            await commit(withAttachment, message, t.status === "draft");
          };

          if (modal === "Purchase" && file) await uploadAndSaveAttachment(file, "purchase", id, save, { workspaceId, actorId: creator.id });
          else await save();

          if (modal === "Bill" && t.status !== "draft") {
            setInvoice(next.invoices[next.invoices.length - 1]);
            setPaper("A4");
          }
        })
      }
    >
      <div className="form-grid bill-customer-row">
        <div className="bill-customer-picker">
          <Field label={modal === "Purchase" ? "Supplier (required)" : "Customer (walk-in or company)"}>
            <div>
              <input
                aria-label={modal === "Purchase" ? "Search suppliers" : "Search customers"}
                placeholder={modal === "Purchase" ? "Search suppliers…" : "Search customers…"}
                value={contactQuery}
                onChange={(e) => setContactQuery(e.target.value)}
              />
              <input type="hidden" name="contact" value={contact} />
              {contactSearch && <div className="contact-results" role="listbox" aria-label={modal === "Purchase" ? "Matching suppliers" : "Matching customers"}>
                {matchingContacts
                  .map((c) => (
                    <button type="button" role="option" aria-selected={contact === c.id} className={contact === c.id ? "contact-result selected" : "contact-result"} key={c.id} onClick={() => { setContact(c.id); setContactQuery(""); }}>
                      {modal === "Purchase" ? c.name : [c.name, c.company, c.phone || c.mobile].filter(Boolean).join(" · ")}
                    </button>
                  ))}
                {matchingContacts.length === 0 && <p className="field-help">No matching {modal === "Purchase" ? "suppliers" : "customers"}.</p>}
              </div>}
              {contact && !contactSearch && <p className="selected-contact">Selected: <b>{contacts.find((c) => c.id === contact)?.name || contacts.find((c) => c.id === contact)?.company}</b> <button type="button" className="link" onClick={() => { setContact(""); }}>Clear</button></p>}
              <p className="field-help">Type a name, company, phone, mobile, or email to search. Select a result below.</p>
            </div>
          </Field>
          {modal === "Bill" && canAddCustomer && !addingCustomer && (
            <button type="button" className="secondary-button" onClick={() => { setAddingCustomer(true); setCustomerError(""); }}>
              Add customer
            </button>
          )}
          {modal === "Purchase" && canAddSupplier && !addingSupplier && (
            <button type="button" className="secondary-button" onClick={() => { setAddingSupplier(true); setSupplierError(""); }}>
              Add supplier
            </button>
          )}
        </div>
        {purchaseNotice && <p className="selected-contact" role="status">{purchaseNotice}</p>}
        <Field label="Date">
          <div>
            <input type="date" name="date" required defaultValue={today()} readOnly={modal === "Bill" && !isOwner} min={modal === "Bill" && !isOwner ? today() : undefined} max={today()} />
            {modal === "Bill" && !isOwner && <p className="field-help">Staff sales must be dated today. Ask the owner to enter a historical sale.</p>}
          </div>
        </Field>
      </div>
      {contact && <div className="payment-balance-summary" aria-live="polite">
        <div><span>{modal === "Bill" ? currentContactBalance >= 0 ? "Customer owes" : "Net customer credit (including advance)" : currentContactBalance > 0 ? "Payable to supplier" : "Net supplier credit (including advance)"}</span><strong>{money(Math.abs(currentContactBalance))}</strong></div>
        <div><span>{modal === "Bill" ? "Customer credit available" : "Available supplier advance"}</span><strong>{money(availableAdvance + (modal === "Bill" ? availableAdditionalContactCredit : 0))}</strong></div>
        {modal === "Bill" && currentContactBalance < 0 && availableAdvance === 0 && (
          <p className="field-help">Check the customer ledger for this credit. There is no unused prepayment to apply here.</p>
        )}
        {currentContactBalance < 0 && <div className="credit-payback-control">
          <label className="checkbox-row payment-advance-toggle"><input type="checkbox" checked={payBackCredit} onChange={event => { setPayBackCredit(event.target.checked); setPayBackFullCredit(false); setPartialCreditPayback(""); }} /> {modal === "Purchase" ? "Receive supplier credit back on this purchase" : "Pay back customer credit on this bill"} (full or partial)</label>
          {payBackCredit && <div className="form-grid">
            <label className="checkbox-row payment-advance-toggle"><input type="checkbox" checked={payBackFullCredit} onChange={event => setPayBackFullCredit(event.target.checked)} /> Pay full credit remaining after this invoice · {money(billCreditPaybackAvailable)}</label>
            <Field label="Credit paid back now (PKR)"><NumericInput name="creditPayback"  min="0.01" max={billCreditPaybackAvailable} step="0.01" value={payBackFullCredit ? billCreditPaybackAvailable || "" : partialCreditPayback} onChange={event => { if (!payBackFullCredit) setPartialCreditPayback(event.target.value); }} required /></Field>
            <p className="field-help">This records invoice value {money(billTotal)} and credit paid back {money(creditPaybackAmount)} as separate details. The contact ledger and cash or bank report update together.</p>
          </div>}
        </div>}
      </div>}
      {modal === "Bill" && addingCustomer && <fieldset className="inline-supplier inline-customer"><legend>New customer</legend><p className="field-help">Choose whether this is a walk-in customer or a company, then enter the contact details.</p><div className="form-grid">
        <Field label="Customer type"><GlassSelect value={customerKind} onValueChange={value => { setCustomerKind(value as typeof customerKind); setCustomerError(""); }} disabled={savingCustomer}><option>Walk-in customer</option><option>Company</option></GlassSelect></Field>
        <Field label={customerKind === "Company" ? "Company name (required)" : "Customer name (required)"}><input maxLength={customerKind === "Company" ? 200 : 16} value={customerKind === "Company" ? customer.company : customer.name} onChange={e => setCustomer(customerKind === "Company" ? { ...customer, company: e.target.value } : { ...customer, name: e.target.value })} required /></Field>
        {customerKind === "Company" && <Field label="Contact person (optional)"><input maxLength={16} value={customer.name} onChange={e => setCustomer({ ...customer, name: e.target.value })} /></Field>}
        <Field label="Phone (optional)"><input type="tel" inputMode="numeric" pattern="[0-9]{11}" maxLength={11} title="Enter exactly 11 digits or leave blank." value={customer.phone} onChange={e => setCustomer({ ...customer, phone: e.target.value.replace(/\D/g, "").slice(0, 11) })} /></Field>
        <Field label="Mobile (optional)"><input type="tel" inputMode="numeric" pattern="[0-9]{11}" maxLength={11} title="Enter exactly 11 digits or leave blank." value={customer.mobile} onChange={e => setCustomer({ ...customer, mobile: e.target.value.replace(/\D/g, "").slice(0, 11) })} /></Field>
        <Field label="Email (optional)"><input type="email" value={customer.email} onChange={e => setCustomer({ ...customer, email: e.target.value })} /></Field>
        <Field label="Address (optional)"><input value={customer.address} onChange={e => setCustomer({ ...customer, address: e.target.value })} /></Field>
      </div>{customerError && <p className="form-error" role="alert">{customerError}</p>}<div className="form-foot"><button type="button" className="secondary-button" onClick={() => { setAddingCustomer(false); setCustomerKind("Walk-in customer"); }}>Cancel customer</button><button type="button" className="primary" onClick={saveCustomer} disabled={savingCustomer} aria-busy={savingCustomer}>{savingCustomer ? "Saving customer…" : "Save customer"}</button></div></fieldset>}
      {modal === "Purchase" && addingSupplier && (
        <fieldset className="inline-supplier">
          <legend>New supplier</legend>
          <div className="form-grid">
            {(["name", "phone", "email", "address"] as const).map((key) => (
              <Field key={key} label={key === "name" ? "Supplier name (required)" : `${key[0].toUpperCase() + key.slice(1)} (optional)`}>
                <input
                  type={key === "email" ? "email" : "text"}
                  inputMode={key === "phone" ? "numeric" : undefined}
                  pattern={key === "phone" ? "[0-9]{11}" : undefined}
                  value={supplier[key]}
                  maxLength={key === "phone" ? 11 : key === "address" ? 500 : 200}
                  autoFocus={key === "name"}
                  onChange={(event) => setSupplier({ ...supplier, [key]: key === "phone" ? event.target.value.replace(/\D/g, "").slice(0, 11) : event.target.value })}
                />
              </Field>
            ))}
          </div>
          {supplierError && <p className="form-error" role="alert">{supplierError}</p>}
          <div className="form-foot">
            <button type="button" className="secondary-button" onClick={() => { setAddingSupplier(false); setSupplierError(""); }}>Cancel supplier</button>
            <button type="button" className="primary" onClick={saveSupplier} disabled={savingSupplier}>Save supplier</button>
          </div>
        </fieldset>
      )}
      {modal === "Purchase" && canAddProduct && <>
        {!addingProduct && <button type="button" className="secondary-button inline-action-button" onClick={() => { setAddingProduct(true); setProductError(""); }}>
          Add New Product
        </button>}
        {addingProduct && <fieldset className="inline-supplier">
          <legend>New product</legend>
          <div className="form-grid">
            <Field label="Product name"><input value={newProduct.name} autoFocus onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })} required /></Field>
            <Field label="SKU / Item code"><input value={newProduct.sku} onChange={(e) => setNewProduct({ ...newProduct, sku: e.target.value })} required /></Field>
            <Field label="Category"><GlassSelect value={newProduct.category} onValueChange={(value) => setNewProduct({ ...newProduct, category: value })}>{s.categories.map((c) => <option key={c}>{c}</option>)}</GlassSelect></Field>
            <Field label="Measurement unit"><GlassSelect value={newProduct.unit} onValueChange={(value) => setNewProduct({ ...newProduct, unit: value })}>{units.map(unit => <option key={unit}>{unit}</option>)}</GlassSelect></Field>
            <Field label="Cost price (PKR)"><NumericInput  min="0" step="0.01" value={newProduct.cost} onChange={(e) => setNewProduct({ ...newProduct, cost: e.target.value })} required /></Field>
            <Field label="Selling price (PKR)"><NumericInput  min="0" step="0.01" value={newProduct.price} onChange={(e) => setNewProduct({ ...newProduct, price: e.target.value })} required /></Field>
            <Field label="Low-stock threshold"><NumericInput  min="0" step="0.001" value={newProduct.low} onChange={(e) => setNewProduct({ ...newProduct, low: e.target.value })} required /></Field>
            <Field label="Opening stock"><NumericInput  min="0" step="0.001" value={newProduct.opening} onChange={(e) => setNewProduct({ ...newProduct, opening: e.target.value })} required /></Field>
          </div>
          {productError && <p className="form-error" role="alert">{productError}</p>}
          <div className="form-foot">
            <button type="button" className="secondary-button" onClick={() => { setAddingProduct(false); setProductError(""); }}>Cancel product</button>
            <button type="button" className="primary" onClick={saveNewProduct} disabled={savingProduct}>{savingProduct ? "Saving product…" : "Save product and add"}</button>
          </div>
        </fieldset>}
      </>}
      <BarcodeInput inputRef={scanInput} value={scan} onChange={setScan} onScan={scanProduct} />
      <div className="product-picker-search">
        <TradeProductSearch
          query={productQuery}
          onQueryChange={setProductQuery}
          products={selectableProducts}
          onSelect={product => addLine(product.id, product)}
          getAvailability={product => ({
            quantity: modal === "Bill" ? stockAt(workingStore, product.id, product.locationId) : stock(workingStore, product.id),
            unit: product.unit || "piece",
          })}
        />
        <div className="product-filter-grid">
          <Field label="Category"><GlassSelect aria-label="Filter products by category" value={productCategory} onValueChange={setProductCategory}><option value="">All categories</option>{productCategories.map(value => <option key={value} value={value}>{value}</option>)}</GlassSelect></Field>
          <Field label="Colour"><GlassSelect aria-label="Filter products by colour" value={productColor} onValueChange={setProductColor}><option value="">All colours</option>{productColors.map(value => <option key={value} value={value}>{value}</option>)}</GlassSelect></Field>
          <Field label="GSM"><GlassSelect aria-label="Filter products by GSM" value={productGsm} onValueChange={setProductGsm}><option value="">All GSM</option>{productGsms.map(value => <option key={value} value={String(value)}>{value}</option>)}</GlassSelect></Field>
          <Field label="UOM"><GlassSelect aria-label="Filter products by unit" value={productUnit} onValueChange={setProductUnit}><option value="">All units</option>{productUnits.map(value => <option key={value} value={value}>{value}</option>)}</GlassSelect></Field>
        </div>
        {hasProductFilters && <div className="product-filter-summary"><span>{selectableProducts.length} matching products</span><button type="button" className="link" onClick={() => {
          setProductQuery("");
          setProductCategory("");
          setProductColor("");
          setProductGsm("");
          setProductUnit("");
        }}>Clear filters</button></div>}
        <Field label="Add product">
          <GlassSelect searchable value="" searchPlaceholder="Search matching products…" onValueChange={(id) => { const product = selectableProducts.find(p => p.id === id); if (product) { addLine(id, product); setProductQuery(""); } }}>
            <option value="">{selectableProducts.length ? "Select product to add" : "No matching products"}</option>
            {selectableProducts.map((p) => (
              <option value={p.id} key={p.id}>
                {[p.name, p.sku, p.color, p.gsm !== undefined ? `${p.gsm} GSM` : "", `${modal === "Bill" ? stockAt(workingStore, p.id, p.locationId) : stock(workingStore, p.id)} ${p.unit || "piece"} in stock`].filter(Boolean).join(" · ")}
              </option>
            ))}
          </GlassSelect>
        </Field>
      </div>
      <div className="bill-lines">
        {lines.length ? (
          <Table
            headers={[
              "Product",
              "Colour",
              "Quantity",
              "UOM",
              "Number of rolls",
              modal === "Purchase" ? "Cost price" : "Unit price",
              "Line discount",
              "Line total",
              "",
            ]}
            rows={lines.map((l, i) => [
              <>
                {openProduct ? <button type="button" className="link" onClick={() => openProduct(l.productId)}>{pName(l.productId)}</button> : pName(l.productId)}
                <small>
                  {[workingStore.products.find((p) => p.id === l.productId)?.sku, workingStore.products.find((p) => p.id === l.productId)?.gsm ? `${workingStore.products.find((p) => p.id === l.productId)?.gsm} GSM` : ""].filter(Boolean).join(" · ")}
                </small>
              </>,
              workingStore.products.find((p) => p.id === l.productId)?.color || "—",
              <NumericInput
                aria-label={`Quantity for ${pName(l.productId)}`}

                min={unitAllowsDecimals(l.unit || workingStore.products.find((p) => p.id === l.productId)?.unit) ? "0.01" : "1"}
                step={unitAllowsDecimals(l.unit || workingStore.products.find((p) => p.id === l.productId)?.unit) ? "0.01" : "1"}
                required
                value={l.qty}
                onChange={(e) =>
                  setLines(
                    lines.map((x, n) =>
                      n === i
                        ? { ...x, qty: Number(e.target.value), discount: Math.min(x.discount || 0, Number(e.target.value) * x.price) }
                        : x,
                    ),
                  )
                }
              />,
              <GlassSelect
                aria-label={`UOM for ${pName(l.productId)}`}
                value={l.unit || workingStore.products.find((p) => p.id === l.productId)?.unit || "piece"}
                onValueChange={(value) => setLines(lines.map((x, n) => n === i ? { ...x, unit: value } : x))}
                disabled
              >
                {units.map(unit => <option key={unit}>{unit}</option>)}
              </GlassSelect>,
              <NumericInput
                aria-label={`Number of rolls for ${pName(l.productId)}`}

                min="0"
                step="1"
                placeholder="Rolls"
                value={l.packageCount ?? ""}
                onChange={(e) => setLines(lines.map((x, n) => n === i ? { ...x, packageCount: e.target.value ? Number(e.target.value) : undefined } : x))}
              />,
              <NumericInput
                aria-label={`Price for ${pName(l.productId)}`}

                min="1"
                step="0.01"
                required
                value={l.price}
                onChange={(e) =>
                  setLines(
                    lines.map((x, n) =>
                      n === i
                        ? {
                          ...x,
                          price: Number(e.target.value),
                          discount: Math.min(x.discount || 0, x.qty * Number(e.target.value)),
                          cost:
                            modal === "Purchase"
                              ? Number(e.target.value)
                              : x.cost,
                        }
                        : x,
                    ),
                  )
                }
              />,
              <NumericInput
                aria-label={`Line discount for ${pName(l.productId)}`}

                min="0"
                max={l.qty * l.price}
                step="0.01"
                value={l.discount || 0}
                onChange={(e) => setLines(lines.map((x, n) => n === i ? { ...x, discount: Math.min(Number(e.target.value), x.qty * x.price) } : x))}
              />,
              money(l.qty * l.price - (l.discount || 0)),
              <button
                type="button"
                className="icon-button"
                aria-label={`Remove ${pName(l.productId)}`}
                onClick={() => setLines(lines.filter((_, n) => n !== i))}
              >
                <X size={16} />
              </button>,
            ])}
          />
        ) : (
          <div className="line-placeholder">
            Scan or select a product to start your{" "}
            {modal === "Bill" ? "bill" : "purchase"}.
          </div>
        )}
      </div>
      {!!insufficientStock.length && <div className="form-error" role="alert" aria-live="polite">
        {insufficientStock.map(({ productId, locationId, quantity, available }) => <p key={`${productId}:${locationId}`}>
          Insufficient available stock for {pName(productId)}: {available} available, {quantity} requested. Reduce the bill quantity or record more stock before posting.
        </p>)}
      </div>}
      {modal === "Bill" && lines.some((line) => line.price < line.cost) && (
        <p className="form-error" role="status">Below-cost sale warning: one or more selling prices are below their buying cost. You can still post this bill; the affected sale will be marked in Sales.</p>
      )}
      <div className="form-grid">
        <Field label="Reference / book no.">
          <input name="reference" maxLength={120} placeholder="Optional" defaultValue={pendingPost?.reference || ""} />
        </Field>
        {modal === "Purchase" && <Field label="Supplier bill copy (PDF/JPG/PNG/WEBP, max 5 MB)"><input name="attachment" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" /></Field>}
        <Field label="Discount amount (PKR)">
          <NumericInput

            min="0"
            max={Math.max(0, subtotal({ lines }) - lines.reduce((n, l) => n + (l.discount || 0), 0))}
            step="0.01"
            value={discount}
            onChange={(e) => setDiscount(Number(e.target.value))}
            required
          />
        </Field>
        <Field label="Tax (%)">
          <NumericInput

            inputMode="decimal"
            min="0"
            max="100"
            step="0.01"
            value={tax}
            onChange={(e) => setTax(Number(e.target.value))}
            required
          />
        </Field>
        <Field label="Account head">
          {canChangeHead ? (
            <GlassSelect name="head" defaultValue={modal === "Bill" ? "Sales" : "Purchases"} required>
              {s.heads.map((h) => <option key={h}>{h}</option>)}
            </GlassSelect>
          ) : (
            <div>
              <input type="hidden" name="head" value={modal === "Bill" ? "Sales" : "Purchases"} />
              <input value={modal === "Bill" ? "Sales" : "Purchases"} readOnly aria-label="Account head" />
            </div>
          )}
        </Field>
        <div className="form-wide">
          <Field label="Notes (optional)">
            <textarea
              name="notes"
              maxLength={2000}
              rows={2}
              placeholder={modal === "Purchase" ? "Optional purchase notes (shown on purchase record & PDF)" : "Optional bill notes (shown on invoice & PDF)"}
            />
          </Field>
        </div>
      </div>
      <p className="form-hint">
        {modal === "Bill"
          ? contact
            ? "Post the bill to update this customer's ledger. Any unpaid amount is added to their outstanding balance."
            : "Select a saved customer or add one before billing. Anonymous walk-in sales are saved as separate customer records. A fully paid sale can be posted immediately; a sale with a remaining balance is recorded using Record unpaid bill."
          : "Use zero paid for credit; a partial payment leaves an outstanding supplier balance."}
        {" "}Cheques remain pending until marked cleared in Payments.
      </p>
      <div className="bill-summary">
        <span>
          Subtotal <b>{money(subtotal({ lines }))}</b>
        </span>
        <span>
          Discount <b>− {money(discount)}</b>
        </span>
        <span>
          Tax{" "}
          <b>{money(round(((subtotal({ lines }) - lines.reduce((n, l) => n + (l.discount || 0), 0) - discount) * tax) / 100))}</b>
        </span>
        <span className="net-total">
          Bill total <b>{money(billTotal)}</b>
        </span>
        {advanceToApply > 0 && <span>Advance selected <b>{money(advanceToApply)}</b></span>}
        <span className="balance-due">
          Due on this bill <b>{money(Math.max(0, billTotal - advanceToApply))}</b>
        </span>
      </div>
      <div className="form-foot">
        <button
          type="button"
          className="secondary-button"
          onClick={() => setModal("")}
        >
          Cancel
        </button>
        <button className="secondary" value="draft" disabled={!lines.length || addingSupplier || addingCustomer || savingProduct || saving}>Save draft</button>
        <button className="primary" value="post" disabled={!lines.length || addingSupplier || addingCustomer || savingProduct || saving}>
          {saving ? "Posting…" : `Post ${modal === "Bill" ? "bill" : "purchase"}`}
        </button>
        <button id={postButtonId} type="submit" value="post" hidden />
      </div>
      {settlementPrompt && pendingPost && <Modal title={modal === "Purchase" ? "Post purchase payment" : "Post bill payment"} close={() => { resetCreditSelection(); setExcessDisposition(null); setSettlementPrompt(false); setPendingPost(null); }}>
        <p>Enter the amount being paid now and choose how it is paid. Any unpaid amount stays on this invoice.</p>
        {excessOverBill > 0 && <div className="payment-balance-summary form-wide"><div><span>Invoice total</span><strong>{money(billTotal)}</strong></div><div><span>Applied to this invoice</span><strong>{money(Math.max(0, billTotal - advanceToApply - (useHeldContactCredit ? heldContactCreditToApply : 0)))}</strong></div><div><span>Extra received</span><strong>{money(excessOverBill)}</strong></div></div>}
        {contact && <div className="payment-balance-summary"><div><span>{modal === "Purchase" ? "Net amount owed to supplier" : "Customer account balance"}</span><strong>{money(modal === "Purchase" ? Math.max(0, currentContactBalance) : currentContactBalance)}</strong></div><div><span>{modal === "Purchase" ? "Available supplier credit" : "Customer credit available"}</span><strong>{money(availableAdvance + (modal === "Bill" ? availableAdditionalContactCredit : 0))}</strong></div></div>}
        <div className="form-grid">
          <Field label={modal === "Purchase" ? "Amount paid now (PKR)" : "Amount received now (PKR)"}><NumericInput aria-label="Amount paid now (PKR)"  min="0" step="0.01" value={paidAmount} onChange={event => { setPaidAmount(Number(event.target.value)); setExcessDisposition(null); }} /></Field>
          {contact && billTotal > 0 && (availableAdvance + (modal === "Bill" ? availableAdditionalContactCredit : 0)) > 0 && <label className="checkbox-row payment-advance-toggle form-wide">
            <input type="checkbox" checked={useAdvance} onChange={event => {
              setExcessDisposition(null);
              const enabled = event.target.checked;
              setUseAdvance(enabled);
              const advanceAmount = enabled ? Math.min(availableAdvance, billTotal) : 0;
              const currentOtherCredit = modal === "Bill"
                ? enabled ? Math.min(availableAdditionalContactCredit, Math.max(0, billTotal - advanceAmount)) : 0
                : useHeldContactCredit ? heldContactCreditToApply : 0;
              if (modal === "Bill") {
                setUseHeldContactCredit(enabled);
                setHeldContactCreditToApply(currentOtherCredit);
              }
              const totalCreditApplied = round(advanceAmount + currentOtherCredit);
              const resultingDue = Math.max(0, round(billTotal - totalCreditApplied));
              const targetPaidNow = resultingDue;
              setPaidAmount(targetPaidNow);
              if (targetPaidNow === 0) setMethod("Cash");
            }} /> Apply {contactKind.toLowerCase()} advance · {money(availableAdvance + (modal === "Bill" ? availableAdditionalContactCredit : 0))} available
          </label>}
          {modal === "Purchase" && contact && maxContactCreditToApply > 0 && <div className="form-wide">
            <label className="checkbox-row payment-advance-toggle"><input type="checkbox" checked={useHeldContactCredit} onChange={event => {
              setExcessDisposition(null);
              const enabled = event.target.checked;
              const amount = enabled ? maxContactCreditToApply : 0;
              const difference = round(amount - heldContactCreditToApply);
              const nextPaid = Math.max(0, round(paidAmount - difference));
              setUseHeldContactCredit(enabled);
              setHeldContactCreditToApply(amount);
              setPaidAmount(nextPaid);
              if (nextPaid === 0) setMethod("Cash");
            }} /> Use other {contactKind.toLowerCase()} credit already held · {money(maxContactCreditToApply)} available</label>
            {useHeldContactCredit && <div className="form-grid">
              <Field label={`${modal === "Purchase" ? "Supplier" : "Customer"} credit to apply to this ${modal === "Purchase" ? "purchase" : "bill"} (PKR)`}><NumericInput  min="0.01" max={maxContactCreditToApply} step="0.01" value={heldContactCreditToApply || ""} required onChange={event => {
                const amount = round(Math.min(maxContactCreditToApply, Math.max(0, Number(event.target.value) || 0)));
                const difference = round(amount - heldContactCreditToApply);
                const nextPaid = Math.max(0, round(paidAmount - difference));
                setHeldContactCreditToApply(amount);
                setPaidAmount(nextPaid);
                if (nextPaid === 0) setMethod("Cash");
              }} /></Field>
              <p className="field-help">This credit will reduce the amount due on the {modal === "Purchase" ? "purchase" : "bill"}. The amount {modal === "Purchase" ? "paid" : "received"} now adjusts to avoid applying more than the bill total.</p>
              <div className="field-help payment-advance-help" aria-label={`${modal === "Purchase" ? "Supplier" : "Customer"} credit breakdown`}>
                {(heldContactCreditBreakdown?.grossSources || []).filter(source => !source.advanceId).map((source, index) => <div key={`${source.tradeId || source.advanceId || source.accountPaymentId || source.reference}-${index}`}>
                  {source.tradeId ? `${modal === "Purchase" ? "Purchase" : "Sales"} return credit · ${source.reference}` : source.accountPaymentId ? `Payment already on ${modal === "Purchase" ? "supplier" : "customer"} account · ${source.reference}` : source.reference}: {money(source.amount)}
                </div>)}
                {!!heldContactCreditBreakdown?.accountRefunds && <div>Less {modal === "Purchase" ? "supplier refunds received" : "refunds paid to customer"}: {money(heldContactCreditBreakdown.accountRefunds)}</div>}
                <div>Available {modal === "Purchase" ? "supplier" : "customer"} credit before posting: {money(availableAdditionalContactCredit)}</div>
                {advanceToApply > 0 && <div>Advance selected for this {modal === "Purchase" ? "purchase" : "bill"}: {money(advanceToApply)}</div>}
                <div>Additional credit available for this {modal === "Purchase" ? "purchase" : "bill"}: {money(availableAdditionalContactCredit)}</div>
              </div>
            </div>}
          </div>}
          {(payableOlderBills.length > 0) && <div className="supplier-invoice-allocation form-wide"><h3>Outstanding invoices to settle</h3><p className="field-help">{money(excessOverBill)} remains after settling this bill. Select invoices to pay or leave the balance as an advance.</p><div className="supplier-invoice-options">{payableOlderBills.map(invoice => <label className="supplier-invoice-option" key={invoice.tradeId}><input type="checkbox" checked={selectedOlderInvoiceIds.includes(invoice.tradeId)} onChange={event => { setSelectedOlderInvoices(current => ({ contact, ids: event.target.checked ? [...new Set([...(current.contact === contact ? current.ids : []), invoice.tradeId])] : (current.contact === contact ? current.ids : []).filter(id => id !== invoice.tradeId) })); setExcessDisposition(null); }} /><span><strong>{invoice.number}</strong><small>{invoice.date}</small></span><b>{money(invoice.due)} due</b></label>)}</div>{selectedOlderInvoiceIds.length > 0 && <p className="field-help">Applying {money(paidTowardOlderBills)} across selected invoices. {money(Math.max(0, excessOverBill - paidTowardOlderBills))} will remain as an advance.</p>}</div>}
          {excessAfterOlderBills > 0 && contact && <fieldset className="form-wide"><legend>{modal === "Bill" ? "What happened to the extra amount?" : "What happened to the extra amount paid?"} · {money(excessAfterOlderBills)}</legend><div className="field-help">Choose whether this amount was returned or kept on the {modal === "Bill" ? "customer" : "supplier"} account.</div><label className="checkbox-row payment-advance-toggle"><input type="radio" name="excessDisposition" value="advance" checked={excessDisposition === "advance"} onChange={() => setExcessDisposition("advance")} required /> Keep as {modal === "Bill" ? "customer" : "supplier"} advance</label><label className="checkbox-row payment-advance-toggle"><input type="radio" name="excessDisposition" value="returned" checked={excessDisposition === "returned"} disabled={method === "Cheque"} onChange={() => setExcessDisposition("returned")} /> Return to {modal === "Bill" ? "customer" : "supplier"} now{method === "Cheque" ? " (unavailable until the cheque clears)" : ""}</label></fieldset>}
          {(paidAmount > 0 || paidTowardOlderBills > 0) && <Field label="Payment method"><GlassSelect value={method} onValueChange={value => { setMethod(value); if (value === "Cheque" && excessDisposition === "returned") setExcessDisposition(null); }} required>
            <option>Cash</option><option>Bank</option>{(s.financialAccounts || []).filter(account => account.active !== false).map(account => <option key={account.id}>{account.name}</option>)}<option>Cheque</option>
          </GlassSelect></Field>}
          {method === "Cheque" && <>
            <Field label="Cheque number"><input value={chequeNumber} onChange={event => setChequeNumber(event.target.value)} required maxLength={80} /></Field>
            <Field label="Cheque bank"><input value={chequeBank} onChange={event => setChequeBank(event.target.value)} required maxLength={120} /></Field>
            <Field label="Expected clearance date"><input type="date" min={today()} value={chequeDate} onChange={event => setChequeDate(event.target.value)} required /></Field>
          </>}
        </div>
        <div className="form-foot"><button type="button" className="secondary" onClick={() => { resetCreditSelection(); setExcessDisposition(null); setSettlementPrompt(false); setPendingPost(null); }}>Back to bill</button>
          <button type="button" className="primary" disabled={saving || (method === "Cheque" && (paidAmount > 0 || paidTowardOlderBills > 0) && (!chequeNumber.trim() || !chequeBank.trim() || !chequeDate))} onClick={() => {
            if (excessOverBill > 0 && !contact) { window.setTimeout(() => window.dispatchEvent(new CustomEvent("stockwell:toast", { detail: { message: "Select a customer or supplier account to record excess as an advance or return it." } })), 0); return; }
            if (paidTowardOlderBills > Math.max(0, paidAmount)) { setSettlementPrompt(false); setPendingPost(null); window.setTimeout(() => window.dispatchEvent(new CustomEvent("stockwell:toast", { detail: { message: "Invoice allocation cannot exceed the amount paid now." } })), 0); return; }
            if (excessAfterOlderBills > 0 && contact && !excessDisposition) { window.setTimeout(() => window.dispatchEvent(new CustomEvent("stockwell:toast", { detail: { message: "Choose whether the extra amount was returned or kept as an advance." } })), 0); return; }
            if (excessDisposition === "returned" && method === "Cheque") { window.setTimeout(() => window.dispatchEvent(new CustomEvent("stockwell:toast", { detail: { message: "A cheque must clear before excess can be returned. Keep it as an advance for now." } })), 0); return; }
            setConfirmedPost(true);
            setSettlementPrompt(false);
            window.setTimeout(() => {
              const form = document.getElementById(tradeFormId) as HTMLFormElement | null;
              const button = document.getElementById(postButtonId) as HTMLButtonElement | null;
              if (form && button) form.requestSubmit(button);
            }, 0);
          }}>{saving ? "Posting…" : `Post ${modal === "Purchase" ? "purchase" : "bill"}`}</button></div>
      </Modal>}
    </form>
  );
}
