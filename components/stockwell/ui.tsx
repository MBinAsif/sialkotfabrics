"use client";
import { ArrowDown, ArrowDownUp, ArrowUp, Info, Package, X } from "lucide-react";
import {
  cloneElement,
  useEffect,
  isValidElement,
  useRef,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
  type InputHTMLAttributes,
  type ChangeEventHandler,
} from "react";
import { clearUiRecoveryPrefix, uiRecoveryKey, useUiRecoveryScope } from "./ui-state-recovery";
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactElement<{ "aria-label"?: string }>;
}) {
  return (
    <div className="field">
      <span>{label}</span>
      {cloneElement(
        children,
        {
          "aria-label": label,
        },
      )}
    </div>
  );
}
type NumericInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange"> & {
  allowNegative?: boolean;
  onChange?: ChangeEventHandler<HTMLInputElement>;
};
/** A text-backed numeric control: permits digits and one decimal point, and an optional leading minus. */
export function NumericInput({ allowNegative = false, onChange, min, max, step, onBlur, value, ...props }: NumericInputProps) {
  const controlled = value !== undefined;
  const state = useState<string | null>(null);
  const draft = state ? state[0] : null;
  const setDraft = state ? state[1] : () => {};
  const draftMatchesValue = (text: string) => {
    if (text === "") return value === "" || value === 0 || value === "0";
    if (text === "-" || text === "." || text === "-.") return value === "" || value === 0 || value === "0" || Number.isNaN(Number(value));
    const parsed = Number(text);
    return Number.isFinite(parsed) && parsed === Number(value);
  };
  const displayValue = controlled ? (draft !== null && draftMatchesValue(draft) ? draft : value) : undefined;
  const validateRange = (input: HTMLInputElement) => {
    const raw = input.value.trim();
    if (!raw) { input.setCustomValidity(""); return; }
    const number = Number(raw);
    if (!Number.isFinite(number)) { input.setCustomValidity("Enter a valid number."); return; }
    if (min !== undefined && number < Number(min)) { input.setCustomValidity(`Enter a value of at least ${min}.`); return; }
    if (max !== undefined && number > Number(max)) { input.setCustomValidity(`Enter a value no greater than ${max}.`); return; }
    if (step !== undefined && step !== "any" && Number(step) > 0) {
      const units = number / Number(step);
      if (Math.abs(units - Math.round(units)) > 1e-7) { input.setCustomValidity(`Use increments of ${step}.`); return; }
    }
    input.setCustomValidity("");
  };
  return <input {...props} {...(controlled ? { value: displayValue } : {})} type="text" inputMode="decimal" onChange={event => {
    const input = event.currentTarget;
    const selection = input.selectionStart;
    const before = input.value;
    const prefix = selection === null ? null : before.slice(0, selection);
    let sanitized = before.replace(/[^\d.-]/g, "");
    const negative = allowNegative && sanitized.startsWith("-");
    sanitized = sanitized.replace(/-/g, "");
    const point = sanitized.indexOf(".");
    if (point !== -1) sanitized = `${sanitized.slice(0, point + 1)}${sanitized.slice(point + 1).replace(/\./g, "")}`;
    if (negative) sanitized = `-${sanitized}`;
    if (sanitized !== before) {
      input.value = sanitized;
      if (prefix !== null) {
        const sanitizedPrefix = prefix.replace(/[^\d.-]/g, "");
        const prefixNegative = allowNegative && sanitizedPrefix.startsWith("-");
        let cleanPrefix = sanitizedPrefix.replace(/-/g, "");
        const prefixPoint = cleanPrefix.indexOf(".");
        if (prefixPoint !== -1) cleanPrefix = `${cleanPrefix.slice(0, prefixPoint + 1)}${cleanPrefix.slice(prefixPoint + 1).replace(/\./g, "")}`;
        const caret = Math.min(sanitized.length, cleanPrefix.length + (prefixNegative ? 1 : 0));
        input.setSelectionRange(caret, caret);
      }
    }
    if (controlled) setDraft(sanitized);
    validateRange(input);
    onChange?.(event);
  }} onBlur={event => {
    if (controlled) setDraft(null);
    validateRange(event.currentTarget);
    onBlur?.(event);
  }} />;
}
export function Badge({
  children,
  tone = "",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function InfoTip({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <details className="info-tip-wrap">
      <summary
        className="info-tip-trigger"
        aria-label={label}
        aria-controls={id}
        title={`${label} — select to expand`}
      >
        <Info size={15} aria-hidden="true" />
      </summary>
      <div className="info-tip-popover" id={id} role="note">
        <strong>{label}</strong>
        <div>{children}</div>
      </div>
    </details>
  );
}
export function Empty({
  title = "No records yet",
  children,
}: {
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <Package size={32} strokeWidth={1.3} />
      <h3>{title}</h3>
      <p>{children || "Your records will appear here as you work."}</p>
    </div>
  );
}
export function Table({
  headers,
  rows,
  empty,
}: {
  headers: ReactNode[];
  rows: ReactNode[][];
  empty?: string;
}) {
  const pageSize = 25;
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<{ column: number; direction: "asc" | "desc" } | null>(null);
  const sortableText = (value: ReactNode): string => {
    if (value === null || value === undefined || typeof value === "boolean") return "";
    if (typeof value === "string" || typeof value === "number") return String(value);
    if (Array.isArray(value)) return value.map(sortableText).join(" ");
    if (isValidElement(value)) {
      const props = value.props as { children?: ReactNode; value?: string | number; dateTime?: string; label?: string | number; values?: { value: string | number }[] };
      if (props.values) return props.values.map(item => sortableText(item.value)).join(", ");
      return sortableText(props.value ?? props.dateTime ?? props.label ?? props.children);
    }
    return "";
  };
  const sortableValue = (value: ReactNode): string | number => {
    const text = sortableText(value).trim();
    const normalized = text.replace(/\bRs\.?\s*/gi, "").replace(/,/g, "").replace(/\s+/g, " ");
    if (/^-?\d+(?:\.\d+)?$/.test(normalized)) return Number(normalized);
    return normalized;
  };
  const pageResetKey = `${rows.length}:${sortableText(rows[0]?.[0] ?? "")}:${sortableText(rows[0]?.[1] ?? "")}`;
  const sortedRows = sort ? rows.slice().sort((a, b) => {
    const left = sortableValue(a[sort.column] ?? ""), right = sortableValue(b[sort.column] ?? "");
    const compared = typeof left === "number" && typeof right === "number"
      ? left - right
      : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" });
    return sort.direction === "asc" ? compared : -compared;
  }) : rows;
  const pageCount = Math.ceil(sortedRows.length / pageSize);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const visibleRows = sortedRows.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  useEffect(() => setPage(0), [pageResetKey]);
  if (!rows.length) return <Empty title={empty} />;
  return <>
    <div className="table-scroll-container">
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {headers.map((h, index) => {
              if (typeof h !== "string" || !h.trim()) {
                const customDirection = isValidElement(h)
                  ? (h.props as { "data-sort-direction"?: "ascending" | "descending" | "none" })["data-sort-direction"]
                  : undefined;
                return <th key={index} scope="col" aria-sort={customDirection || "none"}>{typeof h === "string" ? <span className="sr-only">Actions</span> : h}</th>;
              }
              const active = sort?.column === index;
              const Icon = active ? sort.direction === "asc" ? ArrowUp : ArrowDown : ArrowDownUp;
              return <th key={index} scope="col" aria-sort={active ? sort.direction === "asc" ? "ascending" : "descending" : "none"}><button type="button" className="table-sort-button" onClick={() => { setSort(current => ({ column: index, direction: current?.column === index && current.direction === "asc" ? "desc" : "asc" })); setPage(0); }} aria-label={`Sort by ${h} ${active && sort.direction === "asc" ? "descending" : "ascending"}`}>{h}<Icon size={14} aria-hidden="true" /></button></th>;
            })}
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((r, i) => (
            <tr key={currentPage * pageSize + i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </div>
    {pageCount > 1 && <nav className="account-week-pagination" aria-label="Table pages">
      <button type="button" className="secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>← Previous</button>
      <span aria-live="polite">Showing {currentPage * pageSize + 1}–{Math.min((currentPage + 1) * pageSize, sortedRows.length)} of {sortedRows.length} · Page {currentPage + 1} of {pageCount}</span>
      <button type="button" className="secondary" disabled={currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)}>Next →</button>
    </nav>}
  </>;
}
export function Modal({
  title,
  eyebrow = "SIALKOT FABRICS / NEW RECORD",
  children,
  close,
  className = "",
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
  close: () => void;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cleanupTimer = useRef<number | null>(null);
  const requestCloseRef = useRef(close);
  const recoveryScope = useUiRecoveryScope();
  const recoveryName = `form:${typeof window === "undefined" ? "" : window.location.pathname}:${title}`;
  const recoveryKey = uiRecoveryKey(recoveryScope, recoveryName);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (cleanupTimer.current !== null) window.clearTimeout(cleanupTimer.current);
    element.showModal();
    let leavingPage = false;
    const markLeaving = () => { leavingPage = true; };
    const controls = () => Array.from(element.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input[name], select[name], textarea[name]"))
      .filter(control => !(control instanceof HTMLInputElement && ["password", "file", "submit", "button"].includes(control.type)));
    const storageId = (control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, index: number) => `${control.name}#${controls().slice(0, index).filter(item => item.name === control.name).length}`;
    let initialValues = new Map<string, { value: string; checked?: boolean }>();
    const isDirty = () => controls().some((control, index) => {
      const id = storageId(control, index), initial = initialValues.get(id);
      const checked = control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type) ? control.checked : undefined;
      if (!initial) return !!control.value || checked === true;
      return initial.value !== control.value || initial.checked !== checked;
    });
    const requestClose = () => {
      if (isDirty() && !window.confirm("You have unsaved changes. Close this form and discard them?")) return;
      close();
    };
    requestCloseRef.current = requestClose;
    const saveDraft = () => {
      try {
        const values = controls().map((control, index) => ({
          id: storageId(control, index),
          value: control.value,
          checked: control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type) ? control.checked : undefined,
        }));
        sessionStorage.setItem(recoveryKey, JSON.stringify(values));
      } catch { /* Keep the form usable when storage is unavailable. */ }
    };
    const restoreDraft = () => {
      let values: { id: string; value: string; checked?: boolean }[] = [];
      try { values = JSON.parse(sessionStorage.getItem(recoveryKey) || "[]"); } catch { return; }
      const current = controls();
      for (let index = 0; index < current.length; index += 1) {
        const control = current[index];
        const saved = values.find(item => item.id === storageId(control, index));
        const readOnly = control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement ? control.readOnly : false;
        if (!saved || control.disabled || readOnly) continue;
        if (control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type)) {
          if (control.checked !== !!saved.checked) control.click();
          continue;
        }
        const prototype = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : control instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
        setter?.call(control, saved.value);
        control.dispatchEvent(new Event("input", { bubbles: true }));
        control.dispatchEvent(new Event("change", { bubbles: true }));
      }
    };
    const restoreTimer = window.setTimeout(() => {
      restoreDraft();
      initialValues = new Map(controls().map((control, index) => [storageId(control, index), {
        value: control.value,
        checked: control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type) ? control.checked : undefined,
      }]));
    }, 0);
    element.addEventListener("input", saveDraft, true);
    element.addEventListener("change", saveDraft, true);
    window.addEventListener("pagehide", markLeaving);
    return () => {
      window.clearTimeout(restoreTimer);
      element.removeEventListener("input", saveDraft, true);
      element.removeEventListener("change", saveDraft, true);
      window.removeEventListener("pagehide", markLeaving);
      if (!leavingPage) cleanupTimer.current = window.setTimeout(() => {
        try { sessionStorage.removeItem(recoveryKey); } catch { /* Ignore unavailable storage. */ }
        clearUiRecoveryPrefix(recoveryScope, "form.");
        cleanupTimer.current = null;
      }, 0);
    };
  }, [recoveryKey]);
  return (
    <dialog
      ref={dialog}
      onCancel={event => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        requestCloseRef.current();
      }}
      className={`modal ${className}`}
    >
      <div className="modal-head">
        <div>
          <span className="eyebrow">{eyebrow}</span>
          <h2>{title}</h2>
        </div>
        <button
          className="icon-button"
          onClick={() => requestCloseRef.current()}
          aria-label="Close dialog"
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Stat({
  label,
  value,
  detail,
  accent,
}: {
  label: string;
  value: string;
  detail: string;
  accent?: boolean;
}) {
  return (
    <div className={`stat ${accent ? "accent" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}
