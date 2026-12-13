"use client";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { Field, NumericInput } from "@/components/stockwell/ui";
import {
  saveProduct,
  productHasHistory,
  productUnitLocked,
  availableUnits,
  uid,
  type Product,
  type Store,
} from "@/lib/stockwell/model";
import type { Dispatch, SetStateAction } from "react";
import { useState, type FormEvent } from "react";
import { useRecoverableState } from "../ui-state-recovery";
type Props = {
  submit: (e: FormEvent<HTMLFormElement>, fn: (data: FormData) => void) => void;
  editProduct: Product | null;
  text: (f: FormData, key: string) => string;
  num: (f: FormData, key: string) => number;
  commit: (next: Store, message: string) => void | Promise<void>;
  commitInline: (next: Store, message: string) => void | Promise<void>;
  s: Store;
  setModal: Dispatch<SetStateAction<string>>;
};
export function ProductForm({
  submit,
  editProduct,
  text,
  num,
  commit,
  s,
  setModal,
  commitInline,
}: Props) {
  const defaultUnits = availableUnits(s.units, s.products.map(product => product.unit));
  const [unit, setUnit] = useRecoverableState("form.product.v2.unit", editProduct?.unit || "yard");
  const [variantOf, setVariantOf] = useRecoverableState("form.product.variant", editProduct?.variantOf || "");
  const [customUnit, setCustomUnit] = useRecoverableState("form.product.custom-unit", "");
  const [category, setCategory] = useRecoverableState("form.product.category", editProduct?.category || s.categories[0] || "");
  const [addingCategory, setAddingCategory] = useRecoverableState("form.product.adding-category", false);
  const [newCategory, setNewCategory] = useRecoverableState("form.product.new-category", "");
  const [categoryError, setCategoryError] = useState("");
  const isCustomUnit = unit === "__custom__";
  const unitLocked = !!editProduct && productUnitLocked(s, editProduct.id);
  return (
    <form
      onSubmit={(e) =>
        submit(e, async (f) => {
          if (isCustomUnit && !customUnit.trim()) throw new Error("Enter a custom measurement unit.");
          const locationThresholds = { ...(editProduct?.locationThresholds || {}) };
          const p: Product = {
            id: editProduct?.id || uid(),
            name: text(f, "name"),
            sku: text(f, "sku"),
            barcode: text(f, "barcode"),
            unit: (isCustomUnit ? customUnit : unit).trim().toLowerCase() || "piece",
            category,
            cost: num(f, "cost"),
            price: num(f, "price"),
            low: num(f, "low"),
            maximum: num(f, "maximum") || undefined,
            locationThresholds: Object.keys(locationThresholds).length ? locationThresholds : undefined,
            color: text(f, "color"),
            gsm: num(f, "gsm") || undefined,
            packing: text(f, "packing"),
            store: editProduct?.store,
            locationId: editProduct?.locationId || "main",
            size: text(f, "size"),
            active: !editProduct || f.has("active"),
            variantOf: variantOf || undefined,
          };
          const next = saveProduct(s, p, num(f, "opening"));
          const units = next.units || defaultUnits;
          const matchingUnit = units.find(existing => existing.trim().toLowerCase() === p.unit);
          await commit(
            p.unit && !matchingUnit ? { ...next, units: [...units, p.unit] } : next,
            "Product saved.",
          );
        })
      }
    >
      <div className="form-grid">
        <div className="form-wide">
        <Field label="Product name">
          <input
            name="name"
            required
            defaultValue={editProduct?.name}
          />
        </Field>
        </div>
        <Field label="Category">
          <GlassSelect name="category" value={category} onValueChange={setCategory}>
            {s.categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </GlassSelect>
        </Field>
        <div className="inline-field-action">
          <button type="button" className="secondary-button" onClick={() => { setAddingCategory(!addingCategory); setCategoryError(""); }}>
            {addingCategory ? "Cancel category" : "Add category"}
          </button>
        </div>
        <Field label="SKU / Item code">
          <input name="sku" required defaultValue={editProduct?.sku} />
        </Field>
        <Field label="Measurement unit">
          <GlassSelect name="unit" value={unit} onValueChange={setUnit} disabled={unitLocked}>
            {defaultUnits.map((value) => <option key={value}>{value}</option>)}
            {editProduct?.unit && !defaultUnits.includes(editProduct.unit) && <option>{editProduct.unit}</option>}
            <option value="__custom__">Add custom UOM…</option>
          </GlassSelect>
        </Field>
        {isCustomUnit && <Field label="Custom UOM"><input name="customUnit" value={customUnit} onChange={(e) => setCustomUnit(e.target.value)} placeholder="e.g. roll, set, bundle" maxLength={40} required /></Field>}
        <Field label="Colour (optional)"><input name="color" maxLength={80} defaultValue={editProduct?.color || ""} /></Field>
        <Field label="GSM (optional)"><NumericInput name="gsm"  min="0" step="0.01" defaultValue={editProduct?.gsm ?? ""} /></Field>
        <Field label="Packing (optional)"><input name="packing" maxLength={80} defaultValue={editProduct?.packing || ""} placeholder="e.g. 25 kg bag" /></Field>
        <Field label="Size (optional)"><input name="size" maxLength={80} defaultValue={editProduct?.size || ""} /></Field>
        <Field label="Variant parent (optional)"><GlassSelect name="variantOf" value={variantOf} onValueChange={setVariantOf} searchable searchPlaceholder="Search products by name or SKU…"><option value="">Standalone product</option>{s.products.filter(x => !x.deletedAt && x.id !== editProduct?.id).map(x => <option key={x.id} value={x.id}>{x.name} · {x.sku}</option>)}</GlassSelect></Field>
        <Field label="Cost price (PKR)">
          <NumericInput
            name="cost"

            min="0"
            step="0.01"
            required
            defaultValue={editProduct?.cost || 0}
          />
        </Field>
        <Field label="Selling price (PKR)">
          <NumericInput
            name="price"

            min="0"
            step="0.01"
            required
            defaultValue={editProduct?.price || 0}
          />
        </Field>
        <div className={editProduct ? "form-wide" : undefined}>
        <Field label="Low-stock threshold">
          <NumericInput
            name="low"

            min="0"
            step="0.001"
            required
            defaultValue={editProduct?.low ?? 5}
          />
        </Field>
        </div>
        <Field label="Maximum stock (optional)">
          <NumericInput name="maximum"  min="0" step="0.001" defaultValue={editProduct?.maximum ?? ""} />
        </Field>
        {!editProduct && (
          <Field label="Opening stock">
            <NumericInput
              name="opening"

              min="0"
              step="0.001"
              required
              defaultValue="0"
            />
          </Field>
        )}
      </div>
      {addingCategory && <fieldset className="inline-supplier">
        <legend>New category</legend>
        <div className="form-grid">
          <Field label="Category name"><input value={newCategory} autoFocus onChange={(e) => setNewCategory(e.target.value)} required /></Field>
        </div>
        {categoryError && <p className="form-error" role="alert">{categoryError}</p>}
        <div className="form-foot">
          <button type="button" className="primary" onClick={() => {
            const name = newCategory.trim();
            if (!name) return setCategoryError("Enter a name for the product category.");
            if (s.categories.some((c) => c.toLowerCase() === name.toLowerCase())) return setCategoryError("Enter a unique name.");
            try {
              commitInline({ ...s, categories: [...s.categories, name] }, "Category added.");
              setCategory(name);
              setNewCategory("");
              setAddingCategory(false);
            } catch (error) { setCategoryError(error instanceof Error ? error.message : "The category could not be added. Check that its name is unique and try again."); }
          }}>Save category</button>
        </div>
      </fieldset>}
        <div className="field">
          <span>Barcode (optional)</span>
          <input name="barcode" defaultValue={editProduct?.barcode || ""} placeholder="Leave blank if you do not use barcodes" />
        </div>
      <p className="form-hint">
        Stock changes after creation are recorded through purchases, billing,
        returns, or stock adjustments.
      </p>
      {editProduct && <label className="checkbox-row"><input name="active" type="checkbox" defaultChecked={editProduct.active !== false} /> Active product</label>}
      <div className="form-foot">
        <button
          type="button"
          className="secondary-button"
          onClick={() => setModal("")}
        >
          Cancel
        </button>
        <button className="primary">Save product</button>
      </div>
    </form>
  );
}
