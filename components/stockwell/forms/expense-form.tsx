"use client";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { Field, NumericInput } from "@/components/stockwell/ui";
import { saveExpense, previousDate, type Actor } from "@/lib/stockwell/operations";
import { paymentAccountId, round, today, uid, type Expense, type Store } from "@/lib/stockwell/model";
import { useState, type FormEvent } from "react";
import { uploadAndSaveAttachment } from "@/lib/stockwell/attachment-client";
import { useRecoverableState } from "../ui-state-recovery";
type Props = {
  workspaceId: string;
  submit: (e: FormEvent<HTMLFormElement>, fn: (data: FormData) => void | Promise<void>) => void;
  num: (f: FormData, key: string) => number;
  commit: (next: Store, message: string) => Promise<void>;
  s: Store;
  actor: Actor;
  text: (f: FormData, key: string) => string;
  commitInline: (next: Store, message: string) => Promise<void>;
  expense?: Expense;
  onSaved?: () => void;
};
export function ExpenseForm({ workspaceId, submit, num, commit, commitInline, s, text, actor, expense, onSaved }: Props) {
  const [category, setCategory] = useRecoverableState("form.expense.category", expense?.category || s.expenseCategories[0] || "");
  const [head, setHead] = useRecoverableState("form.expense.head", expense?.head || (s.heads.includes("Expenses") ? "Expenses" : ""));
  const [method, setMethod] = useRecoverableState("form.expense.method", expense?.method || "Cash");
  const [addingCategory, setAddingCategory] = useRecoverableState("form.expense.adding-category", false);
  const [newCategory, setNewCategory] = useRecoverableState("form.expense.new-category", "");
  const [categoryError, setCategoryError] = useState("");
  return (
    <form
      onSubmit={(e) =>
        submit(e, async (f) => {
          const amount = num(f, "amount");
          if (!Number.isFinite(amount) || amount <= 0)
            throw new Error("Enter an expense amount greater than Rs 0.00. Use up to two decimal places.");
          const id = expense?.id || uid();
          const next = saveExpense(s, { ...(expense || {}), id, date: text(f, "date"), category, head, amount: round(amount), financialAccountId: paymentAccountId(s, method) ?? (expense?.method === method ? expense.financialAccountId : undefined), method, notes: text(f, "notes"), createdBy: expense?.createdBy || actor.id, createdByName: expense?.createdByName || actor.name, attachments: expense?.attachments }, actor);
          const file = (f.get("attachment") as File)?.size ? (f.get("attachment") as File) : undefined;
          const save = async (attachment?: import("@/lib/stockwell/model").Attachment) => await commit(
            attachment ? { ...next, expenses: next.expenses.map(item => item.id === id ? { ...item, attachments: [...(item.attachments || []), attachment] } : item) } : next,
            expense ? "Expense updated." : "Expense recorded.",
          );
          if (file) await uploadAndSaveAttachment(file, "expense", id, save, { workspaceId, actorId: actor.id });
          else await save();
          onSaved?.();
        })
      }
    >
      <div className="form-grid">
        <Field label="Expense category">
          <GlassSelect name="category" value={category} onValueChange={setCategory} required>
            {!category && <option value="">Select category</option>}
            {s.expenseCategories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </GlassSelect>
        </Field>
        <div className="inline-field-action">
          <button type="button" className="secondary-button" onClick={() => { setAddingCategory(!addingCategory); setCategoryError(""); }}>
            {addingCategory ? "Cancel category" : "Add category"}
          </button>
        </div>
        <Field label="Account head">
          <GlassSelect name="head" value={head} onValueChange={setHead} required>
            {!head && <option value="">Select account head</option>}
            {s.heads.map((h) => (
              <option key={h} value={h}>{h}</option>
            ))}
          </GlassSelect>
        </Field>
        <Field label="Amount (PKR)">
          <NumericInput name="amount"  min="0.01" step="0.01" defaultValue={expense?.amount} required />
        </Field>
        <Field label="Date">
          <input name="date" type="date" defaultValue={expense?.date || today()} min={actor.role === "owner" ? undefined : previousDate(today(), 2)} max={today()} required />
        </Field>
        <Field label="Paid from">
          <GlassSelect name="method" value={method} onValueChange={setMethod} required>
            <option>Cash</option>
            {expense && expense.method !== "Cash" && !(s.financialAccounts || []).some(account => account.name === expense.method && account.active !== false) && <option value={expense.method}>{expense.method} (inactive)</option>}
            {(s.financialAccounts || []).filter(a => a.active !== false).map((account) => <option key={account.id} value={account.name}>{account.name}</option>)}
          </GlassSelect>
        </Field>
        <Field label="Notes / details">
          <input name="notes" defaultValue={expense?.notes || ""} />
        </Field>
        <Field label="Evidence attachment (PDF/JPG/PNG/WEBP, max 5 MB)"><input name="attachment" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" /></Field>
      </div>
      {addingCategory && <fieldset className="inline-supplier">
        <legend>New expense category</legend>
        <div className="form-grid">
          <Field label="Category name"><input value={newCategory} autoFocus onChange={(e) => setNewCategory(e.target.value)} required /></Field>
        </div>
        {categoryError && <p className="form-error" role="alert">{categoryError}</p>}
        <div className="form-foot">
          <button type="button" className="primary" onClick={async () => {
            const name = newCategory.trim();
            if (!name) return setCategoryError("Enter a name for the expense category.");
            if (s.expenseCategories.some((c) => c.toLowerCase() === name.toLowerCase())) return setCategoryError("That expense category already exists. Enter a different name.");
            try {
              await commitInline({ ...s, expenseCategories: [...s.expenseCategories, name] }, "Expense category added.");
              setCategory(name);
              setNewCategory("");
              setAddingCategory(false);
            } catch (error) { setCategoryError(error instanceof Error ? error.message : "The category could not be added. Check that its name is unique and try again."); }
          }}>Save category</button>
        </div>
      </fieldset>}
      <div className="form-foot">
        <button className="primary">{expense ? "Save changes" : "Save expense"}</button>
      </div>
    </form>
  );
}
