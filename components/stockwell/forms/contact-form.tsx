"use client";
import { type Module } from "@/components/stockwell/navigation";
import { Field, NumericInput } from "@/components/stockwell/ui";
import { saveContact, uid, type Contact, type Store } from "@/lib/stockwell/model";
import type { Dispatch, SetStateAction } from "react";
import { type FormEvent } from "react";
import { useRecoverableState } from "../ui-state-recovery";
const digitsOnly = (value: string) => value.replace(/\D/g, "").slice(0, 11);
type Props = {
  submit: (e: FormEvent<HTMLFormElement>, fn: (data: FormData) => void | Promise<void>) => void;
  editContact: Contact | null;
  text: (f: FormData, key: string) => string;
  num: (f: FormData, key: string) => number;
  module: Module;
  commit: (next: Store, message: string) => Promise<void>;
  s: Store;
  detailContact: Contact | null;
  setDetailContact: Dispatch<SetStateAction<Contact | null>>;
};
export function ContactForm({
  submit,
  editContact,
  text,
  num,
  module,
  commit,
  s,
  detailContact,
  setDetailContact,
}: Props) {
  const initialOpeningBalance = editContact?.openingBalance || 0;
  const [openingBalance, setOpeningBalance] = useRecoverableState("form.contact.opening-balance", String(initialOpeningBalance));
  return (
    <form
      onSubmit={(e) =>
        submit(e, async (f) => {
          const c: Contact = {
            ...editContact,
            company: text(f, "company"),
            id: editContact?.id || uid(),
            name: text(f, "name"),
            phone: text(f, "phone"),
            email: text(f, "email"),
            address: text(f, "address"),
            ntn: text(f, "ntn"),
            contactPerson: text(f, "contactPerson"),
            mobile: text(f, "mobile"),
            salesTaxNumber: text(f, "salesTaxNumber"),
            description: text(f, "description"),
            openingBalance: num(f, "openingBalance"),
            openingBalanceDate: text(f, "openingBalanceDate"),
          };
          if (module === "Customers" && c.name.trim().length > 16) throw new Error("Customer name must be 16 characters or fewer.");
          for (const [label, value] of [["Phone", c.phone], ["Mobile", c.mobile]] as const) {
            if (value && !/^\d{11}$/.test(value)) throw new Error(`${label} must contain exactly 11 digits, or be left blank.`);
          }
          await commit(saveContact(s, module === "Suppliers" ? "Supplier" : "Customer", c), "Contact saved.");
          if (detailContact?.id === c.id) setDetailContact(c);
        })
      }
    >
      <div className="form-grid">
        <div className="form-wide">
        <Field label={module === "Suppliers" ? "Supplier name (required)" : "Customer / company name (required)"}>
          <input
            name="name"
            required
            defaultValue={editContact?.name}
            autoFocus
            maxLength={module === "Customers" ? 16 : 200}
          />
        </Field>
        </div>
        <Field label="Company (optional)"><input name="company" defaultValue={editContact?.company || ""} maxLength={200} /></Field>
        <Field label="Phone (optional)">
          <input
            name="phone"
            type="tel"
            inputMode="numeric"
            pattern="[0-9]{11}"
            maxLength={11}
            title="Enter exactly 11 digits or leave blank."
            defaultValue={editContact?.phone}
            onChange={event => { event.currentTarget.value = digitsOnly(event.currentTarget.value); }}
          />
        </Field>
        <Field label="Mobile (optional)"><input name="mobile" type="tel" inputMode="numeric" pattern="[0-9]{11}" maxLength={11} title="Enter exactly 11 digits or leave blank." defaultValue={editContact?.mobile || ""} onChange={event => { event.currentTarget.value = digitsOnly(event.currentTarget.value); }} /></Field>
        <Field label="Contact person (optional)"><input name="contactPerson" defaultValue={editContact?.contactPerson || ""} /></Field>
        <Field label="Email (optional)">
          <input name="email" type="email" defaultValue={editContact?.email} />
        </Field>
        <Field label="Address (optional)">
          <input name="address" defaultValue={editContact?.address} />
        </Field>
        <Field label="NTN (optional)">
          <input name="ntn" defaultValue={editContact?.ntn || ""} />
        </Field>
        <Field label="Sales-tax registration (optional)"><input name="salesTaxNumber" defaultValue={editContact?.salesTaxNumber || ""} /></Field>
        <div className="form-wide"><Field label="Description (optional)"><textarea name="description" defaultValue={editContact?.description || ""} maxLength={2000} /></Field></div>
        <Field label="Opening balance or credit (optional)"><NumericInput allowNegative name="openingBalance" step="0.01" value={openingBalance} onChange={event => setOpeningBalance(event.target.value)} /></Field>
        <Field label="Opening balance date (required when adding or changing a nonzero balance)"><input name="openingBalanceDate" type="date" defaultValue={editContact?.openingBalanceDate || ""} required={Number(openingBalance) !== 0 && (!editContact || Number(openingBalance) !== initialOpeningBalance || !!editContact.openingBalanceDate)} /></Field>
      </div>
      {module === "Customers" && <p className="form-hint">Only a customer or company name is required. Walk-in bills automatically create or link a customer record.</p>}
      <div className="form-foot">
        <button className="primary">Save profile</button>
      </div>
    </form>
  );
}
