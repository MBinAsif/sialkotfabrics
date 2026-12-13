"use client";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { type Module } from "@/components/stockwell/navigation";
import { StockArt } from "@/components/stockwell/stock-art";
import { Badge, Empty, Stat, Table } from "@/components/stockwell/ui";
import {
  balance,
  money,
  isPosted,
  periodMatch,
  stock,
  today,
  total,
  type Line,
  type Product,
  type Store,
  type Trade,
} from "@/lib/stockwell/model";
import { bankBalanceSummary } from "@/lib/stockwell/bank-vouchers";
import {
  ArrowUpRight,
  Boxes,
  ChevronRight,
  CircleDollarSign,
  Package,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
type Props = {
  canAccess: (module: string) => boolean;
  dashboardPeriod: string;
  setDashboardPeriod: Dispatch<SetStateAction<string>>;
  dashboardProfit: {
    revenue: number;
    otherIncome: number;
    cogs: number;
    expenses: number;
    otherExpenses: number;
    damage: number;
    net: number;
  };
  dashboardInvoices: Trade[];
  s: Store;
  dashboardFrom: string;
  lowStock: Product[];
  go: (m: Module) => void;
  inventoryValue: number;
  quickProduct: string;
  setQuickProduct: Dispatch<SetStateAction<string>>;
  storageError: string;
  open: (name: string) => void;
  setLines: Dispatch<SetStateAction<Line[]>>;
  setInvoice: Dispatch<SetStateAction<Trade | null>>;
  cName: (id: string, supplier?: boolean) => string;
  openPartyEntries?: (kind: "Customer" | "Supplier", contactId: string) => void;
  paymentStatus: (t: Trade) => "Credit balance" | "Paid" | "Partial" | "Unpaid" | "Draft" | "Voided";
  cash: number;
  receivables: number;
  payables: number;
  allProfit: {
    revenue: number;
    otherIncome: number;
    cogs: number;
    expenses: number;
    otherExpenses: number;
    damage: number;
    net: number;
  };
  pName: (id: string) => string;
};
export function DashboardView({
  canAccess,
  dashboardPeriod,
  setDashboardPeriod,
  dashboardProfit,
  dashboardInvoices,
  s,
  dashboardFrom,
  lowStock,
  go,
  inventoryValue,
  quickProduct,
  setQuickProduct,
  storageError,
  open,
  setLines,
  setInvoice,
  cName,
  openPartyEntries,
  paymentStatus,
  cash,
  receivables,
  payables,
  allProfit,
  pName,
}: Props) {
  const { balances: bankBalances, unassigned: unassignedBankBalance, total: totalBankBalance } = bankBalanceSummary(s);
  const recentInvoices = s.invoices.filter(isPosted)
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || b.date.localeCompare(a.date))
    .slice(0, 5);
  const recentPurchases = s.purchases.filter(isPosted)
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || b.date.localeCompare(a.date))
    .slice(0, 4);
  const recentSales = s.invoices.filter(isPosted)
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || b.date.localeCompare(a.date))
    .slice(0, 4)
    .flatMap((trade) => trade.lines.map((line, index) => ({
      id: `${trade.id}-${index}`,
      date: trade.date,
      name: pName(line.productId),
      quantity: `${line.qty} ${line.unit || s.products.find((product) => product.id === line.productId)?.unit || "piece"}`,
    })));
  return (
    <>
      <section className="dashboard-summary" aria-label="Sales overview">
        <div className="summary-avatar">
          <StockArt compact />
        </div>
        <div className="summary-sales">
          <label className="summary-period">
            <span className="sr-only">Dashboard period</span>
            <GlassSelect
              aria-label="Dashboard period"
              value={dashboardPeriod}
              onValueChange={(e) => setDashboardPeriod(e)}
            >
              <option>This month</option>
              <option>This week</option>
              <option>Today</option>
              <option>All time</option>
            </GlassSelect>
          </label>
          <div className="summary-value">
            {money(dashboardProfit.revenue)}{" "}
            <CircleDollarSign size={21} strokeWidth={1.3} />
          </div>
          <p>
            {dashboardInvoices.length} completed sales <span>·</span> Averaging{" "}
            <b>
              {money(
                dashboardInvoices.length
                  ? dashboardProfit.revenue / dashboardInvoices.length
                  : 0,
              )}
            </b>
          </p>
        </div>
        <div className="summary-detail">
          <h3>
            Your <b>retail</b> overview
          </h3>
          <dl>
            <div>
              <dt>Purchases</dt>
              <dd>
                {
                  s.purchases.filter(isPosted).filter((t) =>
                    periodMatch(t.date, dashboardFrom, today()),
                  ).length
                }
              </dd>
            </div>
            <div>
              <dt>Billing today</dt>
              <dd>
                {money(
                  s.invoices.filter(isPosted)
                    .filter((t) => t.date === today())
                    .reduce((n, t) => n + total(t), 0),
                )}
              </dd>
            </div>
            <div>
              <dt>Expenses</dt>
              <dd>{money(dashboardProfit.expenses)}</dd>
            </div>
            <div>
              <dt>Low-stock items</dt>
              <dd>{lowStock.length}</dd>
            </div>
          </dl>
        </div>
        <div className="stock-orb">
          <div>
            <span>
              STOCK
              <br />
              ITEMS
            </span>
            <strong>{s.products.filter(product => !product.deletedAt).length}</strong>
          </div>
        </div>
      </section>
      <section className="dashboard-heroes" aria-label="Inventory and billing">
        {canAccess("Inventory") && <button className="inventory-hero" onClick={() => go("Inventory")}>
          <StockArt />
          <div className="inventory-hero-copy">
            <Package size={33} strokeWidth={1.3} />
            <h2>YOUR INVENTORY</h2>
            <p>
              {s.products.filter(product => !product.deletedAt).length} products · {s.categories.length}{" "}
              {s.categories.length === 1 ? "category" : "categories"}
              <br />
              {lowStock.length} items at low stock
            </p>
            <strong>{money(inventoryValue)}</strong>
            <small>Current stock value</small>
          </div>
          <ChevronRight className="hero-arrow" size={22} />
        </button>}
        {canAccess("Billing") && <div className="billing-hero">
          <svg
            className="billing-shape"
            viewBox="0 0 720 220"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="billingHeroFill">
                <stop stopColor="#c4c0d0" />
                <stop offset=".55" stopColor="#c7c2d6" />
                <stop offset="1" stopColor="#d9c2e8" />
              </linearGradient>
            </defs>
            <path
              d="M28 0H630C685 0 720 23 720 59C720 93 699 110 656 110C699 110 720 129 720 164C720 198 689 220 638 220H28Q0 220 0 192V28Q0 0 28 0Z"
              fill="url(#billingHeroFill)"
            />
          </svg>
          <div className="billing-hero-form">
            <GlassSelect
              aria-label="Quick bill product"
              value={quickProduct}
              onValueChange={(e) => setQuickProduct(e)}
            >
              <option value="">Select a product</option>
              {s.products.filter((p) => p.active !== false).map((p) => (
                <option key={p.id} value={p.id}>
                  {[p.name, p.sku, p.color, p.gsm != null ? `${p.gsm} GSM` : ""].filter(Boolean).join(" · ")}
                </option>
              ))}
            </GlassSelect>
            <button
              className="gradient-button"
              disabled={!!storageError}
              onClick={() => {
                go("Billing");
                open("Bill");
                const p = s.products.find((p) => p.id === quickProduct);
                if (p)
                  setLines([
                    {
                      productId: p.id,
                      qty: 1,
                      price: p.price,
                      cost: p.cost,
                    },
                  ]);
              }}
            >
              CREATE A BILL
            </button>
          </div>
          <div className="billing-hero-copy">
            <h2>
              MAKE A <br />
              NEW BILL
            </h2>
            <p>Your next sale, in good order.</p>
          </div>
        </div>}
      </section>
      <div className="dashboard-grid primary-records">
        {canAccess("Billing") && <section className="card recent">
          <div className="section-head">
            <div>
              <h2>Recent invoices</h2>
              <p>The latest from your counter.</p>
            </div>
            <button className="text-button" onClick={() => go("Billing")}>
              All invoices <ArrowUpRight size={15} />
            </button>
          </div>
          <div className="dashboard-record-table"><Table
            headers={["Invoice", "Customer", "Total", "Payment"]}
            rows={recentInvoices.map((t) => [
                <button className="link" onClick={() => setInvoice(t)}>
                  {t.number}
                  <small>{t.date}</small>
                </button>,
                t.contactId && canAccess("Customers") && openPartyEntries
                  ? <button type="button" className="link" onClick={() => openPartyEntries("Customer", t.contactId!)}>{cName(t.contactId)}</button>
                  : cName(t.contactId),
                money(total(t)),
                <Badge tone={balance(s, t) === 0 ? "green" : "amber"}>
                  {paymentStatus(t)}
                </Badge>,
              ])}
            empty="Ready for your first sale"
          /></div>
          <div className="dashboard-mobile-records" aria-label="Recent invoices">
            {recentInvoices.length ? recentInvoices.map((trade) => <div className="dashboard-mobile-record" key={trade.id}>
              <div className="dashboard-mobile-record-copy">
                <button className="link" onClick={() => setInvoice(trade)}>{trade.number}</button>
                <small>{trade.date} · {trade.contactId && canAccess("Customers") && openPartyEntries
                  ? <button type="button" className="link" onClick={() => openPartyEntries("Customer", trade.contactId!)}>{cName(trade.contactId)}</button>
                  : cName(trade.contactId)}</small>
              </div>
              <div className="dashboard-mobile-record-value">
                <strong>{money(total(trade))}</strong>
                <Badge tone={balance(s, trade) === 0 ? "green" : "amber"}>{paymentStatus(trade)}</Badge>
              </div>
            </div>) : <p className="dashboard-mobile-empty">Ready for your first sale</p>}
          </div>
        </section>}
        {canAccess("Inventory") && <section className="card stock-card">
          <div className="section-head">
            <div>
              <h2>Stock watch</h2>
              <p>{lowStock.length} items at or below threshold</p>
            </div>
            <span className="stock-icon">
              <Boxes size={20} />
            </span>
          </div>
          {lowStock.length ? (
            lowStock.slice(0, 5).map((p) => (
              <div className="stock-watch" key={p.id}>
                <span className="product-icon">
                  <Package size={18} />
                </span>
                <div>
                  <b>{p.name}</b>
                  <small>{p.sku}</small>
                </div>
                <Badge tone="amber">{stock(s, p.id)} left</Badge>
              </div>
            ))
          ) : (
            <Empty title="Your shelves are in balance">
              Low-stock items will be flagged here.
            </Empty>
          )}
          <button className="full-link" onClick={() => go("Inventory")}>
            Manage inventory <ChevronRight size={16} />
          </button>
        </section>}
      </div>
      <div className="section-label">
        THE FINANCIAL PICTURE <span>All recorded transactions</span>
      </div>
      <section className="total-bank-balance-panel" aria-labelledby="total-bank-balance-title">
        <div className="total-bank-balance-panel-heading">
          <div><span>ASSETS · BANK AND WALLETS</span><h2 id="total-bank-balance-title">Total Bank Balance</h2><strong>{money(totalBankBalance)}</strong></div>
          <Badge>{bankBalances.length} bank/wallet {bankBalances.length === 1 ? "account" : "accounts"}</Badge>
        </div>
        <div className="total-bank-balance-list">
          {bankBalances.map((account) => (
            <div className="total-bank-balance-row" key={account.id}>
              <span><b>{account.name}</b><small>{account.type}{account.active === false ? " · Inactive" : ""}</small></span>
              <strong>{money(account.balance)}</strong>
            </div>
          ))}
          {unassignedBankBalance !== 0 && <div className="total-bank-balance-row"><span><b>Unassigned bank entries</b><small>Bank amounts not assigned to a specific bank/wallet</small></span><strong>{money(unassignedBankBalance)}</strong></div>}
          {!bankBalances.length && unassignedBankBalance === 0 && <p>No banks or wallets yet. New accounts will be included here automatically.</p>}
        </div>
      </section>
      <div className={`stats-grid secondary${canAccess("Inventory") ? " with-inventory" : ""}`}>
        <Stat label="Cash position" value={money(cash)} detail="Cash in hand" />
        <Stat
          label="Receivables"
          value={money(receivables)}
          detail="Outstanding customer bills"
        />
        <Stat
          label="Payables"
          value={money(payables)}
          detail="Outstanding supplier purchases"
        />
        <Stat
          label="Profit overview"
          value={money(allProfit.net)}
          detail={`${money(allProfit.expenses + allProfit.otherExpenses)} in expenses · ${money(allProfit.otherIncome)} other income`}
        />
        {canAccess("Inventory") && (
          <Stat
            label="Inventory value"
            value={money(inventoryValue)}
            detail="Stock value at cost price"
          />
        )}
      </div>
      <div className="dashboard-grid">
        {canAccess("Purchases") && <section className="card">
          <div className="section-head">
            <h2>Recent purchases</h2>
            <button className="text-button" onClick={() => go("Purchases")}>
              View all <ArrowUpRight size={15} />
            </button>
          </div>
          <div className="dashboard-record-table"><Table
            headers={["Reference", "Supplier", "Amount"]}
            rows={recentPurchases.map((t) => [
                t.number,
                t.contactId && canAccess("Suppliers") && openPartyEntries
                  ? <button type="button" className="link" onClick={() => openPartyEntries("Supplier", t.contactId!)}>{cName(t.contactId, true)}</button>
                  : cName(t.contactId, true),
                money(total(t)),
              ])}
          />
          </div>
          <div className="dashboard-mobile-records" aria-label="Recent purchases">
            {recentPurchases.length ? recentPurchases.map((trade) => <div className="dashboard-mobile-record" key={trade.id}>
              <div className="dashboard-mobile-record-copy"><strong>{trade.number}</strong><small>{trade.contactId && canAccess("Suppliers") && openPartyEntries
                ? <button type="button" className="link" onClick={() => openPartyEntries("Supplier", trade.contactId!)}>{cName(trade.contactId, true)}</button>
                : cName(trade.contactId, true)}</small></div>
              <div className="dashboard-mobile-record-value"><strong>{money(total(trade))}</strong></div>
            </div>) : <p className="dashboard-mobile-empty">No purchases yet</p>}
          </div>
        </section>}
        {canAccess("Sales") && <section className="card">
          <div className="section-head">
            <h2>Recent sales</h2>
            <button className="text-button" onClick={() => go("Sales")}>
              View all <ArrowUpRight size={15} />
            </button>
          </div>
          <div className="dashboard-record-table"><Table
            headers={["Date", "Product", "Quantity"]}
            rows={recentSales.map((sale) => [sale.date, sale.name, sale.quantity])}
          />
          </div>
          <div className="dashboard-mobile-records" aria-label="Recent sales">
            {recentSales.length ? recentSales.map((sale) => <div className="dashboard-mobile-record" key={sale.id}>
              <div className="dashboard-mobile-record-copy"><strong>{sale.name}</strong><small>{sale.date}</small></div>
              <div className="dashboard-mobile-record-value"><strong>{sale.quantity}</strong></div>
            </div>) : <p className="dashboard-mobile-empty">No sales yet</p>}
          </div>
        </section>}
      </div>
    </>
  );
}
