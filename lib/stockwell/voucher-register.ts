import type { Expense } from "./model";

export type VoucherEntry = { account: string; description: string; debit: number; credit: number };
export function expenseVoucherDetails(expense: Expense, settlementAccount: string) {
  const number = expense.number || `EXP-${expense.id.slice(0, 8).toUpperCase()}`;
  const description = expense.notes || number;
  const entry: VoucherEntry[] = [
    { account: expense.head, description, debit: expense.amount, credit: 0 },
    { account: settlementAccount, description, debit: 0, credit: expense.amount },
  ];
  return {
    number,
    date: expense.date,
    createdAt: expense.createdAt ? Date.parse(expense.createdAt) || 0 : 0,
    category: expense.category,
    method: expense.method,
    amount: expense.amount,
    notes: expense.notes,
    entries: entry,
  };
}
