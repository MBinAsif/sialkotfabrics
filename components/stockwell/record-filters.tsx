"use client";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { type Store } from "@/lib/stockwell/model";
import { Search, X } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
type Props = {
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  module:
    | "Inventory"
    | "Purchases"
    | "Billing"
    | "Sales"
    | "Accounts Heads"
    | "Expenses"
    | "Payments"
    | "Vouchers"
    | "Suppliers"
    | "Customers"
    | "Returns & Damage"
    | "Reports"
    | "Settings"
    | "Notifications";
  status: string;
  setStatus: Dispatch<SetStateAction<string>>;
  paymentMethod: string;
  setPaymentMethod: Dispatch<SetStateAction<string>>;
  category: string;
  setCategory: Dispatch<SetStateAction<string>>;
  inventoryColor: string;
  setInventoryColor: Dispatch<SetStateAction<string>>;
  inventoryGsm: string;
  setInventoryGsm: Dispatch<SetStateAction<string>>;
  inventoryUnit: string;
  setInventoryUnit: Dispatch<SetStateAction<string>>;
  s: Store;
  from: string;
  to: string;
  setFrom: Dispatch<SetStateAction<string>>;
  setTo: Dispatch<SetStateAction<string>>;
};
export function RecordFilters({
  query,
  setQuery,
  module,
  status,
  setStatus,
  paymentMethod,
  setPaymentMethod,
  category,
  setCategory,
  inventoryColor,
  setInventoryColor,
  inventoryGsm,
  setInventoryGsm,
  inventoryUnit,
  setInventoryUnit,
  s,
  from,
  to,
  setFrom,
  setTo,
}: Props) {
  return (
    <div className={`filters record-filters${module === "Inventory" ? " inventory-filters" : ""}`}>
      <label className="search">
        <Search size={17} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={module === "Inventory" ? "Search inventory by name, colour, GSM…" : `Search ${module.toLowerCase()}…`}
          aria-label="Search records"
        />
      </label>
      {["Purchases", "Billing", "Sales"].includes(module) && (
        <GlassSelect
          aria-label="Payment status"
          value={status}
          onValueChange={(e) => setStatus(e)}
        >
          {["All", "Draft", "Paid", "Partial", "Unpaid", "Credit balance", ...(module === "Sales" ? [] : ["Voided"])].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </GlassSelect>
      )}
      {["Purchases", "Billing", "Sales"].includes(module) && (
        <GlassSelect
          aria-label="Payment method"
          value={paymentMethod}
          onValueChange={(e) => setPaymentMethod(e)}
        >
          <option value="All">All payments</option>
          <option>Cash</option>
          <option>Bank</option>
          <option>Cheque</option>
          {(s.financialAccounts || []).map((account) => <option key={account.id}>{account.name}</option>)}
        </GlassSelect>
      )}
      {module === "Inventory" && (
        <>
          <GlassSelect
            aria-label="Product category"
            value={category}
            onValueChange={(e) => setCategory(e)}
          >
            <option value="All">All categories</option>
            {[...new Set([...s.categories, ...s.products.map(product => product.category)])].filter(Boolean).sort((a, b) => a.localeCompare(b)).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </GlassSelect>
          <GlassSelect
            aria-label="Stock status"
            value={status}
            onValueChange={(e) => setStatus(e)}
          >
            <option value="All">All stock statuses</option>
            <option>In Stock</option>
            <option>Low Stock</option>
            <option>Out of stock</option>
            <option>Above maximum</option>
            <option value="Inactive">Inactive products</option>
          </GlassSelect>
          <GlassSelect aria-label="Product colour" value={inventoryColor} onValueChange={setInventoryColor}>
            <option value="All">All colours</option>
            {[...new Set(s.products.map(product => product.color).filter((value): value is string => !!value))].sort((a, b) => a.localeCompare(b)).map(value => <option key={value}>{value}</option>)}
          </GlassSelect>
          <GlassSelect aria-label="Product GSM" value={inventoryGsm} onValueChange={setInventoryGsm}>
            <option value="All">All GSM</option>
            {[...new Set(s.products.map(product => product.gsm).filter((value): value is number => value !== undefined && value !== null))].sort((a, b) => a - b).map(value => <option key={value}>{value}</option>)}
          </GlassSelect>
          <GlassSelect aria-label="Product unit" value={inventoryUnit} onValueChange={setInventoryUnit}>
            <option value="All">All units</option>
            {[...new Set(s.products.map(product => product.unit || "piece"))].sort((a, b) => a.localeCompare(b)).map(value => <option key={value}>{value}</option>)}
          </GlassSelect>
        </>
      )}
      {module === "Expenses" && (
        <GlassSelect
          aria-label="Expense category"
          value={category}
          onValueChange={(e) => setCategory(e)}
        >
          <option>All</option>
          {s.expenseCategories.filter(c => !new Set(["testing", "testing no 2", "tseting 9", "demo"]).has(c.trim().toLocaleLowerCase())).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </GlassSelect>
      )}
      {!["Inventory", "Suppliers", "Customers"].includes(module) && (
        <div className="date-filter">
          <input
            type="date"
            aria-label="From date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
          <span>to</span>
          <input
            type="date"
            aria-label="To date"
            value={to}
            min={from}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
      )}
      {(query ||
        from ||
        to ||
        paymentMethod !== "All" ||
        status !== "All" ||
        category !== "All" ||
        inventoryColor !== "All" ||
        inventoryGsm !== "All" ||
        inventoryUnit !== "All") && (
        <button
          className="icon-button filter-clear-button"
          aria-label="Clear filters"
          title="Clear filters"
          onClick={() => {
            setQuery("");
            setFrom("");
            setTo("");
            setStatus("All");
            setCategory("All");
            setInventoryColor("All");
            setInventoryGsm("All");
            setInventoryUnit("All");
            setPaymentMethod("All");
          }}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}
