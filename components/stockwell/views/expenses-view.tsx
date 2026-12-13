"use client";
import { Table } from "@/components/stockwell/ui";
import { attachmentDownloadUrl, deleteAttachment } from "@/lib/stockwell/attachment-client";
import { useState } from "react";
import { ArrowDown, ArrowDownUp, ArrowUp, Paperclip, Pencil, Trash2 } from "lucide-react";
import { compareDatedNewestFirst, createdTimestamp, money, type Expense, type Store } from "@/lib/stockwell/model";
type Props = {
  s: Store;
  inRange: (date: string) => boolean;
  matches: (...values: unknown[]) => boolean;
  category: string;
  open: (name: string) => void;
  owner: boolean;
  developmentMode: boolean;
  memberName: (id?: string, name?: string) => string;
  commit: (next: Store, message: string) => Promise<void>;
  notify: (message: string) => void;
  onEdit: (expense: Expense) => void;
};
export function ExpensesView({ s, inRange, matches, category, open, owner, developmentMode, memberName, commit, notify, onEdit }: Props) {
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<Set<string>>(() => new Set());
  const [sort, setSort] = useState<{ key: string; direction: "asc" | "desc" }>({ key: "createdAt", direction: "desc" });
  async function removeExpenses(expenses: Expense[]) {
    if (!developmentMode || !owner || deleting || !expenses.length) return;
    const amount = expenses.reduce((sum, expense) => sum + expense.amount, 0);
    if (!confirm(`Permanently delete ${expenses.length} expense${expenses.length === 1 ? "" : "s"} totalling ${money(amount)} from this development workspace? This cannot be undone.`)) return;
    setError("");
    setDeleting(true);
    try {
      const removed = new Set(expenses.map(expense => expense.id));
      await commit({ ...s, expenses: s.expenses.filter(expense => !removed.has(expense.id)) }, `Development-only cleanup: ${expenses.length} expense${expenses.length === 1 ? "" : "s"} deleted.`);
      setSelectedExpenseIds(current => new Set([...current].filter(id => !removed.has(id))));
      notify(`${expenses.length} expense${expenses.length === 1 ? "" : "s"} deleted.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "The selected expenses could not be deleted.");
    } finally {
      setDeleting(false);
    }
  }
  const toggleExpenseSelection = (id: string, checked: boolean) => setSelectedExpenseIds(current => {
    const next = new Set(current);
    if (checked) next.add(id); else next.delete(id);
    return next;
  });
  const links = (attachments: any[] = [], expenseId = "") => <>{attachments.map(a => <span className="expense-attachment-item" key={a.id}><button type="button" className="icon-button" aria-label={`Open attachment ${a.name}`} title={a.name} onClick={async () => { try { window.open(await attachmentDownloadUrl(a.key), "_blank", "noopener,noreferrer"); } catch (e) { setError(e instanceof Error ? e.message : "The attachment could not be opened. Check your connection and try again."); } }}><Paperclip size={15} /></button>{owner && <button type="button" className="icon-button danger" aria-label={`Delete attachment ${a.name}`} title="Delete attachment" onClick={async () => { if (!confirm(`Delete attachment ${a.name}?`)) return; try { await deleteAttachment(a.key); await commit({ ...s, expenses: s.expenses.map(e => e.id === expenseId ? { ...e, attachments: (e.attachments || []).filter(x => x.id !== a.id) } : e) }, "Attachment deleted."); notify("Attachment deleted."); } catch (e) { setError(e instanceof Error ? e.message : "The attachment could not be deleted. Check your access and connection, then try again."); } }}><Trash2 size={14} /></button>}</span>)}</>;
  const visibleExpenses = s.expenses.filter(
    (e) => inRange(e.date) && (category === "All" || e.category === category) && matches(e.number, e.id, e.category, e.notes, e.head, e.method, String(e.amount), money(e.amount)),
  );
  const selectedVisibleExpenses = visibleExpenses.filter(expense => selectedExpenseIds.has(expense.id));
  const total = visibleExpenses.reduce((n, e) => n + e.amount, 0);
  const columnValues: Record<string, (expense: Expense) => string | number> = {
    number: expense => expense.number || expense.id,
    date: expense => expense.date,
    createdAt: expense => createdTimestamp(expense.createdAt),
    addedBy: expense => memberName(expense.createdBy, expense.createdByName),
    category: expense => expense.category,
    head: expense => expense.head,
    amount: expense => expense.amount,
    method: expense => expense.method,
    notes: expense => expense.notes || "",
    attachments: expense => (expense.attachments || []).map(item => item.name).join(", "),
  };
  const sortLabel = (key: string, label: string) => {
    const active = sort.key === key;
    const Icon = active ? sort.direction === "asc" ? ArrowUp : ArrowDown : ArrowDownUp;
    return <button type="button" className="table-sort-button" data-sort-direction={active ? sort.direction === "asc" ? "ascending" : "descending" : "none"} onClick={() => setSort(current => ({ key, direction: current.key === key && current.direction === "asc" ? "desc" : "asc" }))} aria-label={`Sort by ${label} ${active && sort.direction === "asc" ? "descending" : "ascending"}`}>{label}<Icon size={14} aria-hidden="true" /></button>;
  };
  const recordedAt = (expense: Expense) => {
    const timestamp = createdTimestamp(expense.createdAt);
    return timestamp ? new Date(timestamp).toLocaleString("en-PK", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" }) : "—";
  };
  const sortedExpenses = visibleExpenses.slice().reverse().sort((a, b) => {
    const left = columnValues[sort.key](a), right = columnValues[sort.key](b);
    const compared = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" });
    if (compared !== 0) return sort.direction === "asc" ? compared : -compared;
    const recency = compareDatedNewestFirst(a, b);
    return sort.key === "date" && sort.direction === "asc" ? -recency : recency;
  });
  return (
    <>
      <section className="inventory-value-summary expense-total-summary" aria-label="Expense total in view">
        <div><span className="eyebrow">Selected records</span><h2>Total expenses in view</h2><p>Based on the current date, category, and search filters.</p></div>
        <div className="inventory-value-amount"><strong>{money(total)}</strong><span>{visibleExpenses.length} expense {visibleExpenses.length === 1 ? "entry" : "entries"}</span></div>
      </section>
      <div className="sub-actions">
        {developmentMode && owner && <>
          <button className="secondary-button" type="button" disabled={!visibleExpenses.length} onClick={() => setSelectedExpenseIds(new Set(visibleExpenses.map(expense => expense.id)))}>Select all {visibleExpenses.length} filtered</button>
          {selectedExpenseIds.size > 0 && <button className="secondary-button" type="button" onClick={() => setSelectedExpenseIds(new Set())}>Clear selection ({selectedExpenseIds.size})</button>}
          <button className="secondary-button danger" type="button" disabled={deleting || selectedVisibleExpenses.length === 0} onClick={() => void removeExpenses(selectedVisibleExpenses)}><Trash2 size={15} /> Delete selected ({selectedVisibleExpenses.length})</button>
        </>}
        <button
          className="secondary-button"
          onClick={() => open("Expense category")}
        >
          Expense categories
        </button>
      </div>
      <section className="card">
        {error && <p className="form-error" role="alert">{error}</p>}
        <Table
          headers={[
            ...(developmentMode && owner ? [<input key="select-expenses" type="checkbox" aria-label="Select all filtered expenses" checked={visibleExpenses.length > 0 && visibleExpenses.every(expense => selectedExpenseIds.has(expense.id))} onChange={event => { const checked = event.target.checked; setSelectedExpenseIds(current => { const next = new Set(current); for (const expense of visibleExpenses) { if (checked) next.add(expense.id); else next.delete(expense.id); } return next; }); }} />] : []),
            sortLabel("number", "Expense"),
            sortLabel("date", "Date"),
            sortLabel("createdAt", "Recorded at"),
            sortLabel("addedBy", "Added by"),
            sortLabel("category", "Category"),
            sortLabel("head", "Account head"),
            sortLabel("amount", "Amount"),
            sortLabel("method", "Paid from"),
            sortLabel("notes", "Notes"),
            sortLabel("attachments", "Attachments"),
            ...(owner ? ["Actions"] : []),
          ]}
          rows={sortedExpenses
            .map((e) => [
              ...(developmentMode && owner ? [<input type="checkbox" aria-label={`Select expense ${e.number || e.id}`} checked={selectedExpenseIds.has(e.id)} onChange={event => toggleExpenseSelection(e.id, event.target.checked)} />] : []),
              e.number || e.id,
              e.date,
              recordedAt(e),
              memberName(e.createdBy, e.createdByName),
              e.category,
              e.head,
              money(e.amount),
              e.method,
              e.notes || "—",
              links(e.attachments, e.id),
              ...(owner ? [<div className="table-row-actions"><button type="button" className="icon-button" onClick={() => onEdit(e)} aria-label={`Edit expense from ${e.date}`} title="Edit"><Pencil size={16} /></button>{developmentMode && <button type="button" className="icon-button danger" disabled={deleting} onClick={() => void removeExpenses([e])} aria-label={`Delete expense from ${e.date}`} title="Development-only delete"><Trash2 size={16} /></button>}</div>] : []),
            ])}
        />
      </section>
    </>
  );
}
