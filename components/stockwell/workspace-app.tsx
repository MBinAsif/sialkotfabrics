"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { bankBalanceSummary } from "@/lib/stockwell/bank-vouchers";
import { canViewTrade, previousDate } from "@/lib/stockwell/operations";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  balance,
  compareTradeNumbersNewestFirst,
  availableContactCreditSources,
  supplierPayableBalance,
  contactBalance,
  findProductByCode,
  emptyStore,
  assignReturnNumbers,
  returnNotesWithNumbers,
  financialRows,
  isPosted,
  isPurchaseTrade,
  money,
  paid,
  periodMatch,
  profit,
  round,
  stock,
  today,
  total,
  saveProduct,
  saveContact,
  type Contact,
  type Expense,
  type Line,
  type Product,
  type Store,
  type Trade,
} from "@/lib/stockwell/model";
import { ChevronRight, Plus, X } from "lucide-react";
import { descriptions, isModuleVisible, type Module } from "./navigation";
import { Badge, Field, Modal } from "./ui";
import { TradeItemValues } from "./trade-item-values";
import type { InvoicePaper } from "@/lib/stockwell/invoice-pdf";
import { accessibleModule, canAccessModule, memberStore } from "@/lib/stockwell/workspace";
import { useWorkspace } from "@/lib/stockwell/use-workspace";
import { acknowledgeAttachmentQueue, retryAttachmentQueue } from "@/lib/stockwell/attachment-client";
import { RecordFilters } from "@/components/stockwell/record-filters";
import { WorkspaceHeader } from "@/components/stockwell/workspace-header";
import {
  filterTrades,
  getDashboardStore,
  getReportStore,
  getPaymentStatus,
  matchesQuery,
} from "@/lib/stockwell/record-selectors";
import { createReportData } from "@/lib/stockwell/reports";
import { clearActiveFormRecovery, clearUiRecoveryPrefix, UiStateRecoveryProvider, useActiveFormRecovery, useRecoverableState } from "./ui-state-recovery";

const WorkspaceSettings = dynamic(() => import("@/components/stockwell/workspace-settings").then(module => module.WorkspaceSettings));
const AdjustmentForm = dynamic(() => import("@/components/stockwell/forms/adjustment-form").then(module => module.AdjustmentForm));
const ContactForm = dynamic(() => import("@/components/stockwell/forms/contact-form").then(module => module.ContactForm));
const ExpenseForm = dynamic(() => import("@/components/stockwell/forms/expense-form").then(module => module.ExpenseForm));
const MovementsForm = dynamic(() => import("@/components/stockwell/forms/movements-form").then(module => module.MovementsForm));
const PaymentForm = dynamic(() => import("@/components/stockwell/forms/payment-form").then(module => module.PaymentForm));
const ProductForm = dynamic(() => import("@/components/stockwell/forms/product-form").then(module => module.ProductForm));
const ReturnForm = dynamic(() => import("@/components/stockwell/forms/return-form").then(module => module.ReturnForm));
const TradeForm = dynamic(() => import("@/components/stockwell/forms/trade-form").then(module => module.TradeForm));
const AccountForm = dynamic(() => import("@/components/stockwell/forms/account-form").then(module => module.AccountForm));
const WalkInReview = dynamic(() => import("@/components/stockwell/views/walk-in-review").then(module => module.WalkInReview));
const TradeActions = dynamic(() => import("@/components/stockwell/trade-actions").then(module => module.TradeActions));
const InvoicePreview = dynamic(() => import("@/components/stockwell/invoice-preview").then(module => module.InvoicePreview));
const AccountHeadsView = dynamic(() => import("@/components/stockwell/views/account-heads-view").then(module => module.AccountHeadsView));
const ContactsView = dynamic(() => import("@/components/stockwell/views/contacts-view").then(module => module.ContactsView));
const DashboardView = dynamic(() => import("@/components/stockwell/views/dashboard-view").then(module => module.DashboardView));
const DailyClosingView = dynamic(() => import("@/components/stockwell/views/daily-closing-view").then(module => module.DailyClosingView));
const ExpensesView = dynamic(() => import("@/components/stockwell/views/expenses-view").then(module => module.ExpensesView));
const InventoryView = dynamic(() => import("@/components/stockwell/views/inventory-view").then(module => module.InventoryView));
const ProductDetailView = dynamic(() => import("@/components/stockwell/views/product-detail-view").then(module => module.ProductDetailView));
const NotificationsView = dynamic(() => import("@/components/stockwell/views/notifications-view").then(module => module.NotificationsView));
const PaymentsView = dynamic(() => import("@/components/stockwell/views/payments-view").then(module => module.PaymentsView));
const ReportsView = dynamic(() => import("@/components/stockwell/views/reports-view").then(module => module.ReportsView));
const ReturnsView = dynamic(() => import("@/components/stockwell/views/returns-view").then(module => module.ReturnsView));
const SalesView = dynamic(() => import("@/components/stockwell/views/sales-view").then(module => module.SalesView));
const TradeHistoryView = dynamic(() => import("@/components/stockwell/views/trade-history-view").then(module => module.TradeHistoryView));
const VouchersView = dynamic(() => import("@/components/stockwell/views/vouchers-view").then(module => module.VouchersView));


export function WorkspaceApp() {
  const workspace = useWorkspace();
  const recoveryScope = workspace.cache ? `${workspace.cache.workspace.id}:${workspace.cache.workspace.member.id}` : "stockwell:pending";
  const [s, setS] = useState<Store>(emptyStore);
  const storeRef = useRef(s);
  storeRef.current = s;
  const [ready, setReady] = useState(false);
  const [storageError] = useState("");
  const [requestedModule, setModule] = useState<Module>("Dashboard");
  const [routeReady, setRouteReady] = useState(false);
  const [query, setQuery] = useRecoverableState("app.query", "", recoveryScope);
  const [from, setFrom] = useRecoverableState("app.from", "", recoveryScope);
  const [to, setTo] = useRecoverableState("app.to", "", recoveryScope);
  const [status, setStatus] = useRecoverableState("app.status", "All", recoveryScope);
  const [paymentMethod, setPaymentMethod] = useRecoverableState("app.payment-method", "All", recoveryScope);
  const profileMenu = useRef<HTMLDetailsElement>(null);
  const notificationReturn = useRef<Module>("Dashboard");
  const [category, setCategory] = useRecoverableState("app.category", "All", recoveryScope);
  const [inventoryColor, setInventoryColor] = useRecoverableState("app.inventory-color", "All", recoveryScope);
  const [inventoryGsm, setInventoryGsm] = useRecoverableState("app.inventory-gsm", "All", recoveryScope);
  const [inventoryUnit, setInventoryUnit] = useRecoverableState("app.inventory-unit", "All", recoveryScope);
  const [modal, setModal] = useRecoverableState("app.modal", "", recoveryScope);
  const [modalModule, setModalModule] = useRecoverableState<Module | null>("app.modal-module", null, recoveryScope);
  const [error, setError] = useState("");
  const [attachmentSyncError, setAttachmentSyncError] = useState<{ module?: string; message: string } | null>(null);
  const [returnBackfillError, setReturnBackfillError] = useState("");
  const backfillAttempt = useRef("");
  // True while a form save is in flight. Blocks repeat submits (double-clicks) and disables Post.
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [notice, setNotice] = useState("");
  const [editProduct, setEditProduct] = useRecoverableState<Product | null>("app.edit-product", null, recoveryScope);
  const [detailProduct, setDetailProduct] = useRecoverableState<Product | null>("app.detail-product", null, recoveryScope);
  const [productPeekOpen, setProductPeekOpen] = useState(false);
  const [editContact, setEditContact] = useRecoverableState<Contact | null>("app.edit-contact", null, recoveryScope);
  const [editExpense, setEditExpense] = useRecoverableState<Expense | null>("app.edit-expense", null, recoveryScope);
  const [detailContact, setDetailContact] = useRecoverableState<Contact | null>("app.detail-contact", null, recoveryScope);
  const [contactDetailTab, setContactDetailTab] = useState<"history" | "ledger">("history");
  const [selectedInvoice, setInvoice] = useRecoverableState<Trade | null>("app.invoice-detail", null, recoveryScope);
  const [protectedInvoice, setProtectedInvoice] = useState<Trade | null>(null);
  const [ownerPassword, setOwnerPassword] = useState("");
  const [ownerPasswordError, setOwnerPasswordError] = useState("");
  const [ownerPasswordBusy, setOwnerPasswordBusy] = useState(false);
  const [paper, setPaper] = useState<InvoicePaper>("A4");
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [dashboardPeriod, setDashboardPeriod] = useRecoverableState("app.dashboard-period", "This month", recoveryScope);
  const [quickProduct, setQuickProduct] = useRecoverableState("app.quick-product", "", recoveryScope);
  const [report, setReport] = useRecoverableState("app.report", "Billing report", recoveryScope);
  const [reportContact, setReportContact] = useRecoverableState("app.report-contact", "", recoveryScope);
  const [ledgerMode, setLedgerMode] = useRecoverableState<"summary" | "detailed">("app.ledger-mode", "summary", recoveryScope);
  const [reportProduct, setReportProduct] = useRecoverableState("app.report-product", "", recoveryScope);
  const [lines, setLines] = useRecoverableState<Line[]>("app.trade-lines", [], recoveryScope);
  const [scan, setScan] = useState("");
  const [discount, setDiscount] = useRecoverableState("app.trade-discount", 0, recoveryScope);
  const [tax, setTax] = useRecoverableState("app.trade-tax", 0, recoveryScope);
  const [paymentKind, setPaymentKind] = useRecoverableState("app.payment-kind", "Customer", recoveryScope);
  const [selectedContact, setSelectedContact] = useRecoverableState("app.payment-contact", "", recoveryScope);
  const [paymentPreset, setPaymentPreset] = useState<{ key: string; mode: "normal" | "refund" | "adjust"; amount?: number; sourceId?: string; sourceNumber?: string } | null>(null);
  const [creditSettlementTrade, setCreditSettlementTrade] = useState<Trade | null>(null);
  const [returnKind, setReturnKind] = useRecoverableState("app.return-kind", "Sales return", recoveryScope);
  const [selectedTrade, setSelectedTrade] = useRecoverableState("app.selected-trade", "", recoveryScope);
  const scanInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    const savedModule = (Object.keys(descriptions) as Module[]).find(
      (name) => isModuleVisible(name) && name.toLowerCase().replaceAll(" ", "-") === hash,
    );
    if (savedModule) setModule(savedModule);
    setRouteReady(true);
  }, []);
  useEffect(() => {
    if (!routeReady) return;
    const nextHash = requestedModule === "Dashboard"
      ? ""
      : `#${requestedModule.toLowerCase().replaceAll(" ", "-")}`;
    if (window.location.hash !== nextHash)
      window.history.replaceState(null, "", `${window.location.pathname}${nextHash}`);
  }, [requestedModule, routeReady]);
  useEffect(() => {
    if (workspace.cache) {
      setS(memberStore(workspace.cache.workspace.store, workspace.cache.workspace.member));
      setReady(true);
    } else if (workspace.ready) setReady(true);
  }, [workspace.cache, workspace.ready]);
  useEffect(() => {
    const cache = workspace.cache;
    if (!cache || cache.queue.length || cache.workspace.member.role !== "owner" || !navigator.onLine) return;
    const { store } = cache.workspace;
    const returns = assignReturnNumbers(store.returns);
    const needsNumbers = returns.some((item, index) => item.number !== store.returns[index]?.number);
    const payments = store.payments.map(payment => ({ ...payment, notes: returnNotesWithNumbers(payment, store.returns) }));
    const needsNotes = payments.some((payment, index) => payment.notes !== store.payments[index]?.notes);
    if (!needsNumbers && !needsNotes) {
      setReturnBackfillError("");
      return;
    }
    const targetModule = needsNumbers ? "Returns & Damage" : "Payments";
    const attempt = `${cache.workspace.id}/${cache.revision}/${targetModule}`;
    if (backfillAttempt.current === attempt) return;
    backfillAttempt.current = attempt;
    const next = needsNumbers ? { ...store, returns } : { ...store, payments };
    const message = needsNumbers ? "Assigned return numbers to existing returns." : "Reconciled payment notes with numbered returns.";
    void workspace.commit(next, targetModule, message).catch(error => {
      setReturnBackfillError(error instanceof Error ? error.message : "Return references could not be updated.");
    });
  }, [workspace.cache]);
  useEffect(() => {
    const retry = async () => {
      if (!navigator.onLine || !workspace.cache) return;
      let attachmentModule: string | undefined;
      try {
        await retryAttachmentQueue(async completed => {
          let workingStore = workspace.cache!.workspace.store;
          const byModule = new Map<string, typeof completed>();
          for (const item of completed) {
            const key = item.recordType === "expense" ? "expenses" : "purchases";
            const record = workingStore[key].find((candidate: any) => candidate.id === item.recordId);
            if (!record?.attachments?.some((attachment: any) => attachment.id === item.pendingId)) continue;
            const moduleName = item.recordType === "expense" ? "Expenses" : "Purchases";
            byModule.set(moduleName, [...(byModule.get(moduleName) || []), item]);
          }
          for (const [moduleName, items] of byModule) {
            attachmentModule = moduleName;
            // Build a module-specific store so one request never includes
            // another module's records in the same workspace change.
            let moduleStore = workingStore;
            for (const item of items) {
              const key = item.recordType === "expense" ? "expenses" : "purchases";
              const { recordId, pendingId, recordType: _recordType, ...attachment } = item;
              moduleStore = { ...moduleStore, [key]: moduleStore[key].map((candidate: any) => candidate.id === recordId ? { ...candidate, attachments: (candidate.attachments || []).map((a: any) => a.id === pendingId ? attachment : a) } : candidate) };
            }
            await workspace.commit(moduleStore, moduleName, "Offline attachments uploaded.");
            await acknowledgeAttachmentQueue(items.map(item => item.pendingId));
            workingStore = moduleStore;
          }
          if (byModule.size) setS(workingStore);
        }, { workspaceId: workspace.cache.workspace.id, actorId: workspace.cache.workspace.member.id });
        setAttachmentSyncError(null);
      } catch (e) {
        setAttachmentSyncError({ module: attachmentModule, message: e instanceof Error ? `Offline attachment could not be saved: ${e.message}` : "Offline attachment could not be saved." });
      }
    };
    window.addEventListener("online", retry);
    void retry();
    return () => window.removeEventListener("online", retry);
  }, [workspace.cache]);
  const invoice = selectedInvoice
    ? s.invoices.find(trade => trade.id === selectedInvoice.id) ??
      s.purchases.find(trade => trade.id === selectedInvoice.id) ?? null
    : null;
  const account = workspace.cache?.workspace;
  const inventoryExpenseOnlyMode = account?.store.inventoryExpenseOnlyMode === true;
  useActiveFormRecovery(recoveryScope, ready && routeReady && !!account);
  // Staff can issue only the exact invoice accepted by the server. Queued
  // changes may include a rejected sale or a sale still waiting to sync.
  const confirmedInvoiceStore = account?.member.role === "owner" ? s : workspace.cache?.queue.length ? workspace.cache.baseStore : account?.store;
  const canIssueInvoice = !!invoice && !!confirmedInvoiceStore && [...confirmedInvoiceStore.invoices, ...confirmedInvoiceStore.purchases]
    .some(record => record.id === invoice.id && JSON.stringify(record) === JSON.stringify(invoice));
  const canAccess = (name: string) => !!account && canAccessModule(account.member, name);
  async function commitReturn(next: Store, message: string) {
    if (storageError) throw new Error(storageError);
    if (!canAccess("Returns & Damage")) throw new Error("Returns & Damage access is required to record a return.");
    await workspace.commit(next, "Returns & Damage", message);
    setS(next);
    setNotice(message);
    setError("");
    setModal("");
  }
  const activeModule = (account ? accessibleModule(account.member, isModuleVisible(requestedModule) ? requestedModule : "Dashboard") : "Dashboard") as Exclude<Module, "Employees">;
  useEffect(() => {
    if (!isModuleVisible(requestedModule)) {
      setModule("Dashboard");
      return;
    }
    if (account && !canAccess(requestedModule)) {
      if (activeModule) setModule(activeModule);
    }
    if (account?.member.role !== "owner" && report === "Partner capital report") setReport("Payment report");
    if (modalModule && !canAccess(modalModule)) { setModal(""); setModalModule(null); }
    if (invoice && !canAccess(isPurchaseTrade(invoice) ? "Purchases" : "Billing") &&
      (isPurchaseTrade(invoice) || !canAccess("Sales"))) setInvoice(null);
  }, [account, requestedModule, modalModule, report]);
  useEffect(() => {
    if (account?.member.role === "member" && requestedModule === "Dashboard" && canAccess("Billing")) {
      setModule("Billing");
    }
  }, [account?.member.id, account?.member.role, requestedModule, inventoryExpenseOnlyMode]);
  useEffect(() => {
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  async function commit(next: Store, message: string) {
    if (storageError) throw new Error(storageError);
    await workspace.commit(next, activeModule, message);
    setS(next);
    setNotice(message);
    setError("");
    setModal("");
  }
  async function commitPayment(next: Store, message: string) {
    if (storageError) throw new Error(storageError);
    if (!canAccess("Payments")) throw new Error("Payments access is required to record account payments or refunds.");
    await workspace.commit(next, "Payments", message);
    setS(next);
    setNotice(message);
    setError("");
    setModal("");
  }
  async function commitInline(next: Store, message: string) {
    if (storageError) throw new Error(storageError);
    await workspace.commit(next, activeModule, message);
    setS(next);
    setNotice(message);
    setError("");
  }
  function go(m: Module) {
    if (!canAccess(m)) {
      setNotice("You do not have authority for this module.");
      return;
    }
    if (profileMenu.current) profileMenu.current.open = false;
    clearActiveFormRecovery(recoveryScope);
    setPaymentMethod("All");
    setModule(m);
    setQuery("");
    setFrom("");
    setTo("");
    setStatus("All");
    setCategory("All");
    setInventoryColor("All");
    setInventoryGsm("All");
    setInventoryUnit("All");
    setDetailContact(null);
    setReportContact("");
  }
  function open(name: string) {
    const target =
      name === "Bill" ? "Billing" : name === "Purchase" ? "Purchases" : activeModule;
    if (!canAccess(target)) {
      setNotice("You do not have authority for this module.");
      return;
    }
    if (target !== activeModule) setModule(target as Module);
    clearUiRecoveryPrefix(recoveryScope, "form.");
    setError("");
    setModalModule(target as Module);
    setModal(name);
    setSelectedContact("");
    setSelectedTrade("");
    setPaymentKind("Customer");
    setPaymentPreset(name === "Payment" ? { key: `${Date.now()}-${Math.random()}`, mode: "normal" } : null);
    setReturnKind("Sales return");
    if (name === "Purchase" || name === "Bill") {
      setLines([]);
      setDiscount(0);
      setTax(0);
      setScan("");
    }
  }
  function inspectProduct(productId: string) {
    const product = s.products.find(item => item.id === productId);
    if (!product || !canAccess("Inventory")) {
      setNotice("Inventory access is required to open product details.");
      return;
    }
    setDetailProduct(product);
    setProductPeekOpen(true);
  }
  function openPartyLedger(kind: "Customer" | "Supplier", contactId: string) {
    if (!canAccess("Reports")) {
      setNotice("Reports access is required to open a contact ledger.");
      return;
    }
    go("Reports");
    setReport(kind === "Supplier" ? "Supplier ledger" : "Customer ledger");
    setReportContact(contactId);
  }
  function openPartyEntries(kind: "Customer" | "Supplier", contactId: string) {
    const targetModule = kind === "Supplier" ? "Suppliers" : "Customers";
    if (!canAccess(targetModule)) {
      setNotice(`${targetModule} access is required to open this account.`);
      return;
    }
    go(targetModule);
    setContactDetailTab("ledger");
    const contact = (kind === "Supplier" ? s.suppliers : s.customers).find(item => item.id === contactId);
    if (contact) setDetailContact(contact);
  }
  const creditKind = creditSettlementTrade && isPurchaseTrade(creditSettlementTrade) ? "Supplier" : "Customer";
  const creditContactId = creditSettlementTrade?.contactId || "";
  const sourceCredit = creditContactId ? availableContactCreditSources(s, creditKind, creditContactId)
    .find(source => source.tradeId === creditSettlementTrade?.id)?.amount || 0 : 0;
  const refundLimit = creditContactId ? Math.min(sourceCredit, Math.max(0, -(creditKind === "Supplier"
    ? supplierPayableBalance(s, creditContactId)
    : contactBalance(s, "Customer", creditContactId)))) : 0;

  function openCreditPayment(mode: "refund" | "adjust") {
    const trade = creditSettlementTrade;
    const amount = mode === "refund" ? refundLimit : sourceCredit;
    if (!trade || amount <= 0 || !canAccess("Payments")) return;
    setCreditSettlementTrade(null);
    open("Payment");
    setModalModule("Payments");
    setPaymentKind(creditKind);
    setSelectedContact(trade.contactId);
    setPaymentPreset({ key: `${trade.id}-${mode}-${Date.now()}`, mode, amount, sourceId: trade.id, sourceNumber: trade.number });
  }
  useEffect(() => {
    const handler = (event: Event) => {
      const tradeId = (event as CustomEvent<{ tradeId: string }>).detail?.tradeId;
      if (!tradeId) return;
      setReturnKind("Purchase return");
      setSelectedTrade(tradeId);
      setModalModule("Returns & Damage");
      setModal("Return");
      setError("");
    };
    window.addEventListener("stockwell:open-purchase-debit-note", handler);
    return () => window.removeEventListener("stockwell:open-purchase-debit-note", handler);
  }, [setReturnKind, setSelectedTrade, setModalModule]);
  async function submit(e: FormEvent<HTMLFormElement>, fn: (data: FormData) => void | Promise<void>) {
    e.preventDefault();
    // A bill is saved only after the network round trip. On a slow connection a
    // second click would build another bill from the same stale records.
    if (saveLock.current) return;
    saveLock.current = true;
    setSaving(true);
    const form = e.currentTarget;
    const saveButton = (e.nativeEvent as SubmitEvent).submitter;
    const button = saveButton instanceof HTMLButtonElement ? saveButton : null;
    const wasDisabled = button?.disabled || false;
    if (button) {
      button.dataset.saving = "true";
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
    }
    setError("");
    try {
      await fn(new FormData(form));
    } catch (e) {
      if (form.isConnected) setError(e instanceof Error ? e.message : "This form could not be saved. Check the details and try again.");
    } finally {
      saveLock.current = false;
      setSaving(false);
      if (button) {
        delete button.dataset.saving;
        button.disabled = wasDisabled;
        button.removeAttribute("aria-busy");
      }
    }
  }
  const text = (f: FormData, key: string) => String(f.get(key) || "").trim();
  const num = (f: FormData, key: string) => Number(f.get(key) || 0);
  const matches = (...values: unknown[]) => matchesQuery(query, ...values);
  const inRange = (date: string) => periodMatch(date, from, to);
  const pName = (id: string) =>
    s.products.find((p) => p.id === id)?.name || "Product no longer in this workspace";
  const cName = (id: string, supplier = false) =>
    (supplier ? s.suppliers : s.customers).find((c) => c.id === id)?.name ||
    "Walk-in customer";
  const paymentStatus = (trade: Trade) => getPaymentStatus(s, trade);
  const preparerName = (trade: Trade) => trade.createdByName || account?.members.find(member => member.id === trade.createdBy)?.name || "Not recorded";
  const filters = { query, from, to, status, paymentMethod, preparerName };
  const newestFirst = (a: Trade, b: Trade) => (b.createdAt || 0) - (a.createdAt || 0) || compareTradeNumbersNewestFirst(a, b);
  const invoices = filterTrades(s, s.invoices, filters).filter(t => (activeModule !== "Sales" || isPosted(t)) && canViewTrade(t, account?.member)).slice().reverse().sort(newestFirst);
  const purchases = filterTrades(s, s.purchases, filters, true).filter(t => canViewTrade(t, account?.member)).slice().reverse().sort(newestFirst);
  const accounting = financialRows(s);
  const cash = accounting.reduce((n, r) => n + r.cash, 0);
  const bank = bankBalanceSummary(s).total;
  const receivables = s.customers.reduce(
    (n, contact) => n + Math.max(contactBalance(s, "Customer", contact.id), 0),
    s.invoices.filter(t => !s.customers.some(contact => contact.id === t.contactId)).reduce((sum, t) => sum + Math.max(balance(s, t), 0), 0),
  );
  const payables = s.suppliers.reduce(
    (n, contact) => n + Math.max(contactBalance(s, "Supplier", contact.id), 0),
    s.purchases.filter(t => !s.suppliers.some(contact => contact.id === t.contactId)).reduce((sum, t) => sum + Math.max(balance(s, t), 0), 0),
  );
  const lowStock = s.products.filter((p) => !p.deletedAt && stock(s, p.id) > 0 && stock(s, p.id) <= p.low);
  const inventoryValue = s.products.reduce(
    (n, p) => n + stock(s, p.id) * p.cost,
    0,
  );
  const allProfit = profit(s);
  function addLine(id: string, productOverride?: Product) {
    const p = productOverride || s.products.find((p) => p.id === id);
    if (!p) return;
    setLines((old) => {
      const locationId = p.locationId || "main";
      const existing = old.find((l) => l.productId === id && (l.locationId || "main") === locationId);
      return existing
        ? old.map((l) =>
          l.productId === id && (l.locationId || "main") === locationId ? { ...l, qty: round(l.qty + 1) } : l,
        )
        : [
          ...old,
          {
            productId: id,
            locationId,
            unit: p.unit || "piece",
            qty: 1,
            price: modal === "Purchase" ? p.cost : p.price,
            cost: p.cost,
          },
        ];
    });
    setError("");
  }
  function scanProduct(code = scan) {
    try {
      addLine(findProductByCode(s.products.filter(product => !product.deletedAt && product.active !== false), code).id);
    } catch (error) {
      setError(error instanceof Error ? error.message : "The barcode could not be read. Check the code or select the product from the list, then try again.");
      scanInput.current?.focus();
      scanInput.current?.select();
      return;
    }
    setScan("");
    scanInput.current?.focus();
  }
  const billTotal = total({ lines, discount, tax });
  const action =
    activeModule === "Inventory"
      ? "Add product"
      : activeModule === "Purchases"
        ? "Record purchase"
        : activeModule === "Billing"
          ? "New bill"
          : activeModule === "Expenses"
            ? "Record expense"
            : activeModule === "Payments"
              ? "Record payment"
              : activeModule === "Suppliers"
                ? "Add supplier"
                : activeModule === "Customers"
                  ? "Add customer"
                  : activeModule === "Accounts Heads"
                    ? "Add account head"
                    : activeModule === "Returns & Damage"
                      ? "Record return / damage"
                      : "";
  const actionModal =
    activeModule === "Inventory"
      ? "Product"
      : activeModule === "Purchases"
        ? "Purchase"
        : activeModule === "Billing"
          ? "Bill"
          : activeModule === "Expenses"
            ? "Expense"
            : activeModule === "Payments"
              ? "Payment"
              : activeModule === "Suppliers" || activeModule === "Customers"
                ? "Contact"
                : activeModule === "Accounts Heads"
                  ? "Head"
                  : "Return";
  function openTradeInvoice(trade: Trade) {
    const purchase = s.purchases.some(item => item.id === trade.id);
    const hasPermission = purchase ? canAccess("Purchases") : canAccess("Billing") || canAccess("Sales");
    if (!hasPermission) {
      setNotice(`Ask the workspace owner for ${purchase ? "Purchases" : "Billing or Sales"} access to open this record.`);
      return;
    }
    if (!purchase && account?.member.role !== "owner" && trade.date < previousDate(today(), 1) && trade.createdBy !== account?.member.id) {
      setProtectedInvoice(trade);
      setOwnerPassword("");
      setOwnerPasswordError("");
      if (modal === "Product details") setModal("");
      return;
    }
    if (modal === "Product details") setModal("");
    setInvoice(trade);
    setPaper("A4");
  }
  const tradeRows = (list: Trade[], supplier = false) =>
    list.map((t) => [
      <button
        className="link"
        onClick={() => {
          if (account?.member.role !== "owner" && (activeModule === "Suppliers" || activeModule === "Billing" && t.date < previousDate(today(), 1) && t.createdBy !== account?.member.id)) {
            setProtectedInvoice(t);
            setOwnerPassword("");
            setOwnerPasswordError("");
          } else {
            setInvoice(t);
            setPaper("A4");
          }
        }}
      >
        {t.number}
        {!!t.reference?.trim() && <small>Ref: {t.reference.trim()}</small>}
        {!!t.previousNumbers?.length && <small>Previously {t.previousNumbers.join(", ")}</small>}
      </button>,
      t.createdAt ? (
        <time
          className="created-at-time"
          tabIndex={0}
          dateTime={new Date(t.createdAt).toISOString()}
          data-time={new Date(t.createdAt).toLocaleTimeString("en-PK", {
            timeZone: "Asia/Karachi",
            timeStyle: "medium",
          })}
          title={new Date(t.createdAt).toLocaleString("en-PK", {
            timeZone: "Asia/Karachi",
            dateStyle: "medium",
            timeStyle: "medium",
          })}
        >
          {new Date(t.createdAt).toLocaleDateString("en-CA", {
            timeZone: "Asia/Karachi",
          })}
        </time>
      ) : "—",
      t.date,
      preparerName(t),
      t.contactId ? (canAccess(supplier ? "Suppliers" : "Customers")
        ? <button type="button" className="link" onClick={() => openPartyEntries(supplier ? "Supplier" : "Customer", t.contactId!)}>{cName(t.contactId, supplier)}</button>
        : cName(t.contactId, supplier)) : [t.walkInName, t.walkInCompany].filter(Boolean).join(" · ") || "Walk-in customer",
      ...(["Quantity", "UOM", "Rate", "Line total"] as const).map(label => <TradeItemValues label={label} values={t.lines.map(line => ({
        productId: line.productId,
        product: line.productSnapshot?.name || pName(line.productId),
        value: label === "Quantity" ? line.qty : label === "UOM" ? line.unit || s.products.find(product => product.id === line.productId)?.unit || "piece" : label === "Rate" ? money(line.price) : money(line.qty * line.price - (line.discount || 0)),
      }))} onProduct={canAccess("Inventory") ? inspectProduct : undefined} />),
      money(total(t)),
      <div className="trade-payment-status" tabIndex={balance(s, t) < 0 ? 0 : undefined} aria-label={balance(s, t) < 0 ? "Payment status. Focus or hover for credit actions." : undefined}>
        <Badge tone={t.status === "draft" ? "amber" : t.status === "void" ? "" : balance(s, t) === 0 ? "green" : "amber"}>
          {paymentStatus(t)}
        </Badge>
        {balance(s, t) < 0 && <div className="credit-settlement-hover"><button type="button" className="link credit-settlement-link" onClick={() => setCreditSettlementTrade(t)}>{supplier ? "Apply to a purchase or receive refund in Payments" : "Apply to an invoice or refund in Payments"}</button></div>}
      </div>,
      money(paid(s, t)),
      money(balance(s, t)),
      <div className="journal-register-actions"><TradeActions s={s} trade={t} kind={supplier ? "Purchase" : "Sale"} actor={account!.member} openProduct={canAccess("Inventory") ? inspectProduct : undefined} commit={async (next, message, draft) => { const result = await workspace.commit(next, supplier ? "Purchases" : "Billing", message, draft); setS(result.store); }} />
        <button
          className="icon-button"
          aria-label={`View ${t.number}`}
          onClick={() => {
            if (account?.member.role !== "owner" && (activeModule === "Suppliers" || activeModule === "Billing" && t.date < previousDate(today(), 1) && t.createdBy !== account?.member.id)) {
              setProtectedInvoice(t);
              setOwnerPassword("");
              setOwnerPasswordError("");
            } else {
              setInvoice(t);
              setPaper("A4");
            }
          }}
        >
          <ChevronRight size={18} />
        </button></div>,
    ]);
  async function verifyOwnerAndOpen(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!protectedInvoice || ownerPasswordBusy) return;
    setOwnerPasswordBusy(true);
    setOwnerPasswordError("");
    try {
      const response = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify-owner-password", password: ownerPassword }),
      });
      const value = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(value.error || "The owner password could not be verified. Check the password and try again.");
      const selected = protectedInvoice;
      setProtectedInvoice(null);
      setOwnerPassword("");
      setInvoice(selected);
      setPaper("A4");
    } catch (error) {
      setOwnerPasswordError(error instanceof Error ? error.message : "The owner password could not be verified. Check the password and try again.");
    } finally {
      setOwnerPasswordBusy(false);
    }
  }
  function openContactDetail(contact: Contact) {
    setDetailContact(contact);
  }
  const basicHeaders = [
    "Invoice",
    "Created at",
    "Date",
    "Prepared by",
    "Customer",
    "Quantity",
    "UOM",
    "Rate",
    "Line total",
    "Net total",
    "Status",
    "Paid",
    "Balance",
    "",
  ];
  const safeReport = report === "Partner capital report" && account?.member.role !== "owner" ? "Payment report" : report;
  const reportStore = getReportStore(s);
  const reportResult = createReportData(reportStore, {
    ...filters,
    report: safeReport,
    owner: account?.member.role === "owner",
    reportContact,
    reportProduct,
    reportLocation: "",
    ledgerMode,
  });
  useEffect(() => {
    setPdfError("");
  }, [invoice?.id, paper]);
  const start = new Date(`${today()}T12:00:00Z`);
  if (dashboardPeriod === "This month") start.setUTCDate(1);
  if (dashboardPeriod === "This week")
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  const dashboardFrom =
    dashboardPeriod === "All time" ? "" : start.toISOString().slice(0, 10);
  const dashboardStore = getDashboardStore(s);
  // Opening-stock movements and expense ledger entries remain in the canonical
  // store for inventory valuation and the Expenses page. Present an empty
  // accounting store on unrelated registers so those preservation entries do
  // not leak into their read-only summaries or histories.
  const restrictedActivityStore = inventoryExpenseOnlyMode ? emptyStore() : s;
  const accountHeadsStore = inventoryExpenseOnlyMode
    ? {
        ...s,
        movements: s.movements.filter(movement => movement.type !== "Opening stock"),
        journals: (s.journals || []).filter(journal => journal.reference !== "OPENING-RESET"),
      }
    : s;
  const accountHeadsAccounting = inventoryExpenseOnlyMode ? financialRows(accountHeadsStore) : accounting;
  const dashboardProfit = profit(dashboardStore, dashboardFrom, today());
  const dashboardInvoices = dashboardStore.invoices.filter(isPosted).filter((t) =>
    periodMatch(t.date, dashboardFrom, today()),
  );
  const dashboardAccounting = financialRows(dashboardStore);
  const dashboardCash = dashboardAccounting.reduce((sum, row) => sum + row.cash, 0);
  const dashboardBank = bankBalanceSummary(dashboardStore).total;
  const dashboardReceivables = dashboardStore.customers.reduce((sum, contact) => sum + Math.max(contactBalance(dashboardStore, "Customer", contact.id), 0), 0);
  const dashboardPayables = dashboardStore.suppliers.reduce((sum, contact) => sum + Math.max(contactBalance(dashboardStore, "Supplier", contact.id), 0), 0);
  const dashboardInventoryValue = dashboardStore.products.reduce((sum, product) => sum + stock(dashboardStore, product.id) * product.cost, 0);
  async function saveInvoicePdf() {
    if (!invoice || pdfBusy) return;
    if (!canIssueInvoice) { setPdfError("This invoice has not been confirmed. Sync the saved bill before issuing it."); return; }
    if (!isPosted(invoice)) { setPdfError("Post the bill before issuing an invoice PDF."); return; }
    setPdfBusy(true);
    setPdfError("");
    try {
      const { downloadInvoicePdf } = await import("@/lib/stockwell/invoice-pdf");
      const result = await downloadInvoicePdf(s, invoice, paper);
      setNotice(
        `PDF downloaded · ${(result.bytes / 1024).toFixed(1)} KB · ${result.pages} page${result.pages === 1 ? "" : "s"}`,
      );
    } catch (e) {
      setPdfError(
        e instanceof Error
          ? e.message
          : "The invoice could not be downloaded. Please try again.",
      );
    } finally {
      setPdfBusy(false);
    }
  }
  if (!ready)
    return (
      <div className="loading">
        Sialkot Fabrics<span>Opening your workspace…</span>
      </div>
    );
  if (
    account &&
    account.member.role !== "owner" &&
    !activeModule
  )
    return (
      <div className="loading">
        No modules assigned.<span>Ask your workspace owner for access.</span>
        <button onClick={() => void workspace.signout()}>Sign out</button>
      </div>
    );
  if (!account)
    return (
      <div className="loading">
        Sialkot Fabrics<Link href="/sign-in">Sign in to open your workspace</Link>
      </div>
    );
  return (
    <UiStateRecoveryProvider scope={recoveryScope}>
    <>
      <div className="app-shell">
        <WorkspaceHeader
          go={go}
          canAccess={canAccess}
          module={activeModule}
          profileMenu={profileMenu}
          account={account}
          workspace={workspace}
          notificationReturn={notificationReturn}
          setModule={setModule}
          setNotice={setNotice}
        />
        <div
          className={`workspace ${activeModule === "Dashboard" ? "dashboard-workspace" : ""} ${activeModule === "Billing" ? "billing-workspace" : ""}`}
        >
          <main>

            {activeModule === "Settings" && account.member.role === "owner" ? (
              <WorkspaceSettings
                workspace={account}
                action={workspace.action}
                cache={workspace.cache!}
                store={s}
                commitStore={async (next) => {
                  await workspace.commit(next, "Accounts Heads", "Payment accounts updated.");
                  setS(next);
                }}
              />
            ) : activeModule === "Notifications" &&
              account.member.role === "owner" ? (
              <NotificationsView
                workspace={workspace}
                account={account}
                setNotice={setNotice}
                setModule={setModule}
                notificationReturn={notificationReturn}
              />
            ) : (
              <>
                  <div
                    className={`page-heading ${activeModule === "Dashboard" ? "dashboard-heading" : ""}`}
                  >
                    <div>
                      <span className="eyebrow">
                        {activeModule === "Dashboard"
                          ? "YOUR BUSINESS, AT A GLANCE"
                          : "RETAIL OPERATIONS"}{" "}
                      </span>
                      <h1>
                        {activeModule === "Dashboard"
                          ? "Everything in good order."
                          : activeModule === "Inventory" ? "Stock" : activeModule}
                      </h1>
                      <p>{descriptions[activeModule]}</p>
                    </div>
                    <div className="heading-actions">
                      {activeModule === "Dashboard" && canAccess("Billing") && (
                        <button
                          className="primary"
                          onClick={() => {
                            go("Billing");
                            open("Bill");
                          }}
                        >
                          <Plus size={17} /> New bill
                        </button>
                      )}
                      {action && (activeModule !== "Accounts Heads" || account.member.role === "owner") && (
                        <button
                          className="primary"
                          disabled={!!storageError}
                          onClick={() => {
                            setEditProduct(null);
                            setEditContact(null);
                            open(actionModal);
                          }}
                        >
                          <Plus size={17} />
                          {action}
                        </button>
                      )}
                    </div>
                  </div>
                  {(activeModule === "Returns & Damage" || activeModule === "Payments") && returnBackfillError && (
                    <div className="error-banner" role="alert">{returnBackfillError}</div>
                  )}
                  {attachmentSyncError && (attachmentSyncError.module ? activeModule === attachmentSyncError.module : activeModule === "Expenses" || activeModule === "Purchases") && (
                    <div className="error-banner" role="alert">{attachmentSyncError.message}</div>
                  )}
                  {storageError && (
                    <div className="error-banner" role="alert">
                      {storageError}
                    </div>
                  )}
                  {notice && (
                    <div className="toast" role="status">
                      {notice}
                      <button
                        className="icon-button"
                        aria-label="Dismiss notification"
                        onClick={() => setNotice("")}
                      >
                        <X size={18} />
                      </button>
                    </div>
                  )}
                  {activeModule === "Dashboard" ? (
                    <DashboardView
                      canAccess={canAccess}
                      dashboardPeriod={dashboardPeriod}
                      setDashboardPeriod={setDashboardPeriod}
                      dashboardProfit={dashboardProfit}
                      dashboardInvoices={dashboardInvoices}
                      s={dashboardStore}
                      dashboardFrom={dashboardFrom}
                      lowStock={dashboardStore.products.filter(product => stock(dashboardStore, product.id) > 0 && stock(dashboardStore, product.id) <= product.low)}
                      go={go}
                      inventoryValue={dashboardInventoryValue}
                      quickProduct={quickProduct}
                      setQuickProduct={setQuickProduct}
                      storageError={storageError}
                      open={open}
                      setLines={setLines}
                      setInvoice={setInvoice}
                      cName={cName}
                      openPartyEntries={openPartyEntries}
                      paymentStatus={paymentStatus}
                      cash={dashboardCash}
                      receivables={dashboardReceivables}
                      payables={dashboardPayables}
                      allProfit={profit(dashboardStore)}
                      pName={pName}
                    />
                  ) : (
                    <>
                      {activeModule !== "Closing" && <RecordFilters
                        query={query}
                        setQuery={setQuery}
                        module={activeModule}
                        status={status}
                        setStatus={setStatus}
                        paymentMethod={paymentMethod}
                        setPaymentMethod={setPaymentMethod}
                        category={category}
                        setCategory={setCategory}
                        inventoryColor={inventoryColor}
                        setInventoryColor={setInventoryColor}
                        inventoryGsm={inventoryGsm}
                        setInventoryGsm={setInventoryGsm}
                        inventoryUnit={inventoryUnit}
                        setInventoryUnit={setInventoryUnit}
                        s={s}
                        from={from}
                        to={to}
                        setFrom={setFrom}
                        setTo={setTo}
                      />}
                      {activeModule === "Inventory" && (
                        <InventoryView
                          s={s}
                          commit={commit}
                          open={open}
                          query={query}
                          category={category}
                          status={status}
                          color={inventoryColor}
                          gsm={inventoryGsm}
                          unit={inventoryUnit}
                          setEditProduct={setEditProduct}
                          owner={account.member.role === "owner"}
                          developmentMode={process.env.NODE_ENV === "development"}
                          selectProduct={(product) => {
                            setDetailProduct(product);
                            open("Product details");
                          }}
                        />
                      )}
                      {activeModule === "Billing" && account.member.role !== "owner" && (
                        <p className="field-help billing-record-policy">
                          New sales are saved in this billing register and the Sales report. Staff can create sales dated today; staff can correct their own posted bills, and changes are recorded in the activity log.
                        </p>
                      )}
                      {activeModule === "Billing" && <WalkInReview s={s} actor={account.member} commit={commit} />}
                      {(activeModule === "Purchases" || activeModule === "Billing") && (
                        <TradeHistoryView
                          module={activeModule}
                          invoices={invoices}
                          purchases={purchases}
                          products={s.products}
                          s={s}
                          openProduct={canAccess("Inventory") ? inspectProduct : undefined}
                          basicHeaders={basicHeaders}
                          tradeRows={tradeRows}
                        />
                      )}
                      {activeModule === "Sales" && (
                        <SalesView
                          from={from}
                          to={to}
                          setFrom={setFrom}
                          setTo={setTo}
                          s={s}
                          invoices={invoices}
                          setInvoice={setInvoice}
                          setPaper={setPaper}
                          openProduct={canAccess("Inventory") ? inspectProduct : undefined}
                          openPartyEntries={canAccess("Customers") ? (contactId) => openPartyEntries("Customer", contactId) : undefined}
                          preparedBy={(id, name) => name || account.members.find(member => member.id === id)?.name || "Not recorded"}
                        />
                      )}
                      {activeModule === "Accounts Heads" && (
                        <AccountHeadsView
                          actor={account.member}
                          commit={commit}
                          s={s}
                          displayStore={accountHeadsStore}
                          matches={matches}
                          accounting={accountHeadsAccounting}
                          inRange={inRange}
                          from={from}
                          to={to}
                          setFrom={setFrom}
                          setTo={setTo}
                        />
                      )}
                      {activeModule === "Expenses" && (
                        <ExpensesView
                          s={s}
                          inRange={inRange}
                          matches={matches}
                          category={category}
                          open={open}
                          owner={account.member.role === "owner"}
                          developmentMode={process.env.NODE_ENV === "development"}
                          memberName={(id, name) => name || account.members.find(member => member.id === id)?.name || "Not recorded"}
                          commit={commit}
                          notify={setNotice}
                          onEdit={(expense) => { setEditExpense(expense); open("Edit expense"); }}
                        />
                      )}
                      {activeModule === "Payments" && (
                        <PaymentsView
                          actor={account.member}
                          members={account.members}
                          receivables={receivables}
                          payables={payables}
                          cash={cash}
                          bank={bank}
                          s={s}
                          cName={cName}
                          canAccessParty={kind => canAccess(kind === "Supplier" ? "Suppliers" : "Customers")}
                          openPartyEntries={canAccess("Customers") || canAccess("Suppliers") ? openPartyEntries : undefined}
                          inRange={inRange}
                          matches={matches}
                          commit={commit}
                        />
                      )}
                      {activeModule === "Vouchers" && <VouchersView s={restrictedActivityStore} inRange={inRange} matches={matches} openTrade={openTradeInvoice} canAccessParty={kind => canAccess(kind === "Supplier" ? "Suppliers" : "Customers")} openPartyEntries={openPartyEntries} />}
                      {(activeModule === "Customers" || activeModule === "Suppliers") && (
                        <ContactsView
                          module={activeModule}
                          s={s}
                          matches={matches}
                          setDetailContact={setDetailContact}
                          openDetailContact={openContactDetail}
                          setEditContact={setEditContact}
                          open={open}
                          detailContact={detailContact}
                          detailTab={contactDetailTab}
                          setDetailTab={setContactDetailTab}
                          canAdjustCredit={canAccess("Payments")}
                          canRecordPayment={canAccess("Payments")}
                          canOpenLedger={canAccess("Reports")}
                          recordPayment={(contact, kind) => { open("Payment"); setModalModule("Payments"); setDetailContact(null); setPaymentKind(kind); setSelectedContact(contact.id); setSelectedTrade(""); setPaymentPreset({ key: `${Date.now()}-${Math.random()}`, mode: "normal" }); }}
                          openLedger={openPartyLedger}
                          adjustCredit={(contact) => {
                            if (!canAccess("Payments")) {
                              setNotice("Payments access is required to adjust contact credit.");
                              return;
                            }
                            open("Payment");
                            setModalModule("Payments");
                            setDetailContact(null);
                            setPaymentKind(activeModule === "Suppliers" ? "Supplier" : "Customer");
                            setSelectedContact(contact.id);
                            setSelectedTrade("");
                            setPaymentPreset({ key: `${Date.now()}-${Math.random()}`, mode: "adjust" });
                          }}
                          basicHeaders={basicHeaders}
                          tradeRows={tradeRows}
                        />
                      )}
                      {activeModule === "Returns & Damage" && (
                        <ReturnsView
                          openProduct={canAccess("Inventory") ? inspectProduct : undefined}
                          s={s}
                          inRange={inRange}
                          matches={matches}
                          pName={pName}
                          setInvoice={(trade) => {
                            setInvoice(trade);
                            setPaper("A4");
                          }}
                        />
                      )}
                      {activeModule === "Reports" && (
                        <ReportsView
                          owner={account.member.role === "owner"}
                          report={report}
                          setReport={setReport}
                          setReportContact={setReportContact}
                          reportContact={reportContact}
                          reportProduct={reportProduct}
                          setReportProduct={setReportProduct}
                          ledgerMode={ledgerMode}
                          setLedgerMode={setLedgerMode}
                          from={from}
                          to={to}
                          s={reportStore}
                          reportResult={reportResult}
                          openPartyEntries={canAccess("Customers") || canAccess("Suppliers") ? openPartyEntries : undefined}
                          openProduct={canAccess("Inventory") ? inspectProduct : undefined}
                        />
                      )}
                      {activeModule === "Closing" && (
                        <DailyClosingView
                          s={s}
                          displayStore={restrictedActivityStore}
                          actor={account.member}
                          commit={commit}
                          reopenWithOwnerPassword={async (closingId, reason, password) => {
                            const updated = await workspace.action({ action: "reopen-day", closingId, reason, password });
                            setS(updated.store);
                            setNotice("Closing reopened. Original closing figures retained.");
                          }}
                        />
                      )}
                    </>
                  )}
                <footer>
                  Sialkot Fabrics <span>Retail Inventory & Operations</span>
                  <span>All amounts in PKR</span>
                  <span className="developer-credit">Developed by <a href="https://www.bridgehomies.com/" target="_blank" rel="noopener noreferrer">Bridge Homies</a> with ❤️</span>
                </footer>
              </>
            )}
          </main>
        </div>
      </div>
      {modal && modalModule && canAccess(modalModule) && (
        <Modal
          title={
            modal === "Bill"
              ? "New customer bill"
              : modal === "Product"
                ? editProduct
                  ? "Edit product"
                  : "Add product"
                : modal === "Contact"
                  ? `${editContact ? "Edit" : "Add"} ${activeModule === "Suppliers" ? "supplier" : "customer"}`
                  : modal === "Edit expense"
                    ? "Edit expense"
                  : modal === "Product details"
                    ? detailProduct?.name || "Product details"
                  : modal
          }
          close={() => setModal("")}
          className={modal === "Product details" ? "product-detail-modal" : ""}
        >
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
          {modal === "Product" && (
            <ProductForm
              submit={submit}
              editProduct={editProduct}
              text={text}
              num={num}
              commit={commit}
              commitInline={commitInline}
              s={s}
              setModal={setModal}
            />
          )}
          {modal === "Product details" && detailProduct && <ProductDetailView s={s} product={detailProduct} openInvoice={openTradeInvoice} canAccessParty={kind => canAccess(kind === "Supplier" ? "Suppliers" : "Customers")} openPartyEntries={openPartyEntries} openStockReport={canAccess("Reports") ? () => {
            setReport("Stock movement report");
            setReportProduct(detailProduct.id);
            setModule("Reports");
            setModal("");
          } : undefined} />}
          {modal === "Head" && <AccountForm s={s} commit={commit} />}
          {["Category", "Expense category"].includes(modal) && (
            <>
              <div className="tag-list">
                {(modal === "Category"
                  ? s.categories
                  : modal === "Head"
                    ? s.heads
                    : s.expenseCategories
                ).map((c) => (
                  <Badge key={c}>{c}</Badge>
                ))}
              </div>
              <form
                onSubmit={(e) =>
                  submit(e, (f) => {
                    const name = text(f, "name");
                    const key =
                      modal === "Category"
                        ? "categories"
                        : modal === "Head"
                          ? "heads"
                          : "expenseCategories";
                    if (
                      !name ||
                      s[key].some((x) => x.toLowerCase() === name.toLowerCase())
                    )
                      throw new Error("Enter a unique name.");
                    commit(
                      { ...s, [key]: [...s[key], name] },
                      `${modal} added.`,
                    );
                  })
                }
              >
                <Field label="Name">
                  <input name="name" required autoFocus />
                </Field>
                <div className="form-foot">
                  <button className="primary">Add {modal.toLowerCase()}</button>
                </div>
              </form>
            </>
          )}
          {modal === "Adjustment" && (
            <AdjustmentForm
              submit={submit}
              commit={commit}
              s={s}
              text={text}
              num={num}
            />
          )}
          {modal === "Movements" && (
            <MovementsForm s={s} matches={matches} pName={pName} />
          )}
          {modal === "Contact" && (
            <ContactForm
              key={editContact?.id || "new-contact"}
              submit={submit}
              editContact={editContact}
              text={text}
              num={num}
              module={activeModule}
              commit={commit}
              s={s}
              detailContact={detailContact}
              setDetailContact={setDetailContact}
            />
          )}
          {(modal === "Purchase" || modal === "Bill") && (
            <TradeForm
              workspaceId={account.id}
              submit={submit}
              saving={saving}
              text={text}
              num={num}
              s={s}
              modal={modal}
              isOwner={account.member.role === "owner"}
              creator={{ id: account.member.id, name: account.member.name }}
              commit={async (next, message, draft) => {
                if (storageError) throw new Error(storageError);
                const result = await workspace.commit(next, activeModule, message, draft);
                setS(result.store);
                setNotice(result.synced ? message : draft ? "Draft saved on this device. Sync pending." : account.member.role === "owner" ? "Bill saved on this device; sync pending." : "Bill saved on this device. Sync it before issuing the invoice.");
                setError("");
                setModal("");
                if (modal === "Bill") { setQuery(""); setFrom(""); setTo(""); }
              }}
              setInvoice={setInvoice}
              setPaper={setPaper}
              scanInput={scanInput}
              scan={scan}
              setScan={setScan}
              scanProduct={scanProduct}
              addLine={addLine}
              lines={lines}
              pName={pName}
              openProduct={canAccess("Inventory") ? inspectProduct : undefined}
              setLines={setLines}
              discount={discount}
              setDiscount={setDiscount}
              tax={tax}
              setTax={setTax}
              billTotal={billTotal}
              setModal={setModal}
              canAddSupplier={canAccess("Suppliers")}
              canAddCustomer={canAccess("Customers")}
              addProduct={async (product, opening) => {
                const next = saveProduct(storeRef.current, product, opening);
                if (storageError) throw new Error(storageError);
                await workspace.commit(next, activeModule, "Product saved and added to purchase.");
                storeRef.current = next;
                setS(next);
                setError("");
                return next;
              }}
              canAddProduct={canAccess("Purchases")}
              canChangeHead={account.member.role === "owner" || modal === "Bill"}
              addSupplier={async (supplier) => {
                if (storageError) throw new Error(storageError);
                const next = { ...s, suppliers: [...s.suppliers, supplier] };
                await workspace.commit(next, "Suppliers", "Supplier added from purchase form.");
                setS(next);
                setError("");
              }}
              addCustomer={async (customer) => {
                if (storageError) throw new Error(storageError);
                const next = saveContact(s, "Customer", customer);
                const result = await workspace.commit(next, "Customers", "Customer added from billing form.");
                setS(result.store);
                setError("");
              }}
            />
          )}
          {(modal === "Expense" || modal === "Edit expense") && (
            <ExpenseForm
              workspaceId={account.id}
              actor={account.member}
              submit={submit}
              num={num}
              commit={commit}
              commitInline={commitInline}
              s={s}
              text={text}
              expense={modal === "Edit expense" ? editExpense || undefined : undefined}
              onSaved={() => { setModal(""); setEditExpense(null); }}
            />
          )}
          {modal === "Payment" && (
            <PaymentForm
              key={paymentPreset?.key || "payment-form"}
              submit={submit}
              commit={commitPayment}
              s={s}
              text={text}
              paymentKind={paymentKind}
              selectedContact={selectedContact}
              num={num}
              setPaymentKind={setPaymentKind}
              setSelectedContact={setSelectedContact}
              setSelectedTrade={setSelectedTrade}
              preset={paymentPreset}
            />
          )}
          {modal === "Return" && (
            <ReturnForm
              submit={submit}
              commit={commitReturn}
              s={s}
              text={text}
              returnKind={returnKind}
              selectedTrade={selectedTrade}
              num={num}
              setReturnKind={setReturnKind}
              setSelectedTrade={setSelectedTrade}
            />
          )}
        </Modal>
      )}
      {productPeekOpen && detailProduct && canAccess("Inventory") && (
        <Modal title={detailProduct.name} eyebrow="INVENTORY / PRODUCT DETAIL" close={() => setProductPeekOpen(false)} className="product-detail-modal">
          <ProductDetailView
            s={s}
            product={detailProduct}
            openInvoice={openTradeInvoice}
            canAccessParty={kind => canAccess(kind === "Supplier" ? "Suppliers" : "Customers")}
            openPartyEntries={openPartyEntries}
            openStockReport={canAccess("Reports") ? () => { setProductPeekOpen(false); go("Reports"); setReport("Stock movement report"); setReportProduct(detailProduct.id); } : undefined}
          />
        </Modal>
      )}
      {invoice && (canAccess(isPurchaseTrade(invoice) ? "Purchases" : "Billing") || (!isPurchaseTrade(invoice) && canAccess("Sales"))) && (
        <InvoicePreview
          setInvoice={setInvoice}
          paper={paper}
          setPaper={setPaper}
          pdfBusy={pdfBusy}
          saveInvoicePdf={saveInvoicePdf}
          pdfError={pdfError}
          invoice={invoice}
          canIssueInvoice={canIssueInvoice}
          cName={cName}
          s={s}
          paymentStatus={paymentStatus}
          pName={pName}
          openProduct={canAccess("Inventory") ? inspectProduct : undefined}
          preparedBy={invoice.createdByName || account.members.find(member => member.id === invoice.createdBy)?.name || "Not recorded"}
        />
      )}
      {creditSettlementTrade && (
        <Modal title="Settle bill credit" close={() => setCreditSettlementTrade(null)} className="settle-credit-modal">
          <p><strong>{cName(creditContactId, creditKind === "Supplier")} · {creditSettlementTrade.number}</strong></p>
          <p>Credit available from this bill: <strong>{money(sourceCredit)}</strong></p>
          {!canAccess("Payments") ? <p>Payments access is required to settle this credit.</p>
            : !sourceCredit ? <p>No credit from this bill is currently available to settle.</p>
            : refundLimit === 0 && <p>This account has no net credit available for a refund.</p>}
          <div className="settle-credit-actions">
            <button type="button" className="secondary" disabled={!refundLimit || !canAccess("Payments")} onClick={() => openCreditPayment("refund")}>
              {creditKind === "Supplier" ? "Receive refund" : "Pay back credit"}
            </button>
            <button type="button" className="primary" disabled={!sourceCredit || !canAccess("Payments")} onClick={() => openCreditPayment("adjust")}>Apply to invoices</button>
          </div>
        </Modal>
      )}
      {protectedInvoice && (
        <Modal
          title={`Owner approval · ${protectedInvoice.number}`}
          close={() => {
            if (!ownerPasswordBusy) {
              setProtectedInvoice(null);
              setOwnerPassword("");
              setOwnerPasswordError("");
            }
          }}
        >
          <form onSubmit={verifyOwnerAndOpen}>
            <p className="field-help">Staff can view records in the table. Enter the workspace owner’s password to open this detailed overview.</p>
            <Field label="Workspace owner password">
              <input
                type="password"
                autoComplete="current-password"
                value={ownerPassword}
                onChange={(event) => setOwnerPassword(event.target.value)}
                required
                autoFocus
                disabled={ownerPasswordBusy}
              />
            </Field>
            {ownerPasswordError && <p className="form-error" role="alert">{ownerPasswordError}</p>}
            <div className="form-foot"><button className="primary" disabled={ownerPasswordBusy}>{ownerPasswordBusy ? "Checking…" : "Open details"}</button></div>
          </form>
        </Modal>
      )}
    </>
    </UiStateRecoveryProvider>
  );
}
