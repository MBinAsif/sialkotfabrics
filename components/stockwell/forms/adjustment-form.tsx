"use client";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { Field, NumericInput } from "@/components/stockwell/ui";
import { adjustStock, stockAt, today, type Store } from "@/lib/stockwell/model";
import { type FormEvent } from "react";
type Props = {
  submit: (e: FormEvent<HTMLFormElement>, fn: (data: FormData) => void | Promise<void>) => void;
  commit: (next: Store, message: string) => Promise<void>;
  s: Store;
  text: (f: FormData, key: string) => string;
  num: (f: FormData, key: string) => number;
};
export function AdjustmentForm({ submit, commit, s, text, num }: Props) {
  return (
    <form
      onSubmit={(e) =>
        submit(e, async (f) => {
          const quantity = num(f, "qty");
          if (!Number.isFinite(quantity) || quantity === 0) throw new Error("Enter a non-zero quantity change.");
          await commit(
            adjustStock(
              s,
              text(f, "product"),
              quantity,
              text(f, "reason"),
              text(f, "date"),
            ),
            "Stock adjustment recorded.",
          );
        })
      }
    >
      <div className="form-grid">
        <Field label="Product">
          <GlassSelect name="product" required>
            <option value="">Select product</option>
            {s.products.filter(product => !product.deletedAt).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {stockAt(s, p.id)} in stock
              </option>
            ))}
          </GlassSelect>
        </Field>
        <Field label="Date">
          <input type="date" name="date" required defaultValue={today()} />
        </Field>
        <Field label="Quantity change (+ in / − out)">
          <NumericInput  name="qty" step="0.001" required />
        </Field>
        <Field label="Reason">
          <input name="reason" required />
        </Field>
      </div>
      <div className="form-foot">
        <button className="primary">Record adjustment</button>
      </div>
    </form>
  );
}
