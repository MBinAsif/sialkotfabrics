"use client";

import { createContext, useCallback, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

const RecoveryScope = createContext("stockwell");

export function UiStateRecoveryProvider({ scope, children }: { scope: string; children: ReactNode }) {
  return <RecoveryScope.Provider value={scope}>{children}</RecoveryScope.Provider>;
}

export function useUiRecoveryScope() {
  return useContext(RecoveryScope);
}

export function useRecoverableState<T>(name: string, initial: T, explicitScope?: string): [T, Dispatch<SetStateAction<T>>] {
  const contextScope = useContext(RecoveryScope);
  const scope = explicitScope || contextScope;
  const [stored, setStored] = useState<{ key: string; value: T; hydrated: boolean }>(() => ({ key: "", value: initial, hydrated: false }));
  const key = `stockwell.ui.${scope}.${name}`;
  const value = stored.key === key ? stored.value : initial;

  useEffect(() => {
    let recovered = initial;
    try {
      const raw = sessionStorage.getItem(key);
      if (raw !== null) recovered = JSON.parse(raw) as T;
    } catch { /* Ignore an invalid or unavailable tab recovery entry. */ }
    setStored({ key, value: recovered, hydrated: true });
  }, [key]);

  useEffect(() => {
    if (!stored.hydrated || stored.key !== key) return;
    const empty = stored.value === null || stored.value === undefined || stored.value === "" || stored.value === false;
    try {
      if (empty) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(stored.value));
    } catch { /* Recovery is best effort when browser storage is unavailable. */ }
  }, [key, stored]);

  const setValue = useCallback<Dispatch<SetStateAction<T>>>(next => {
    setStored(current => {
      const currentValue = current.key === key ? current.value : initial;
      const nextValue = typeof next === "function" ? (next as (previous: T) => T)(currentValue) : next;
      return { key, value: nextValue, hydrated: true };
    });
  }, [initial, key]);

  return [value, setValue];
}

export function uiRecoveryKey(scope: string, name: string) {
  return `stockwell.ui.${scope}.${name}`;
}

export function clearUiRecoveryPrefix(scope: string, prefix: string) {
  const fullPrefix = uiRecoveryKey(scope, prefix);
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(fullPrefix)) sessionStorage.removeItem(key);
    }
  } catch { /* Recovery is best effort when browser storage is unavailable. */ }
}

type SavedControl = { id: string; value: string; checked?: boolean };
type SavedForm = { module: string; form: string; controls: SavedControl[]; savedAt: number };

const formKey = (scope: string) => uiRecoveryKey(scope, "active-form");
const namedControls = (form: HTMLFormElement) => Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input[name], select[name], textarea[name]"))
  .filter(control => !(control instanceof HTMLInputElement && ["password", "file", "submit", "button"].includes(control.type)));
function controlId(control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, index: number, controls: (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[]) {
  return `${control.name}#${controls.slice(0, index).filter(item => item.name === control.name).length}`;
}
function formDescriptor(form: HTMLFormElement) {
  const dialog = form.closest("dialog");
  if (dialog) return null;
  const pageForms = Array.from(document.querySelectorAll<HTMLFormElement>("form")).filter(item => !item.closest("dialog"));
  const pageIdentity = `${window.location.pathname}:${window.location.hash}`;
  const formIdentity = `${form.id || ""}:${form.className || ""}:${pageForms.indexOf(form)}`;
  return { module: pageIdentity, form: formIdentity };
}
function restoreForm(form: HTMLFormElement, saved: SavedForm) {
  const controls = namedControls(form);
  for (let index = 0; index < controls.length; index += 1) {
    const control = controls[index];
    const savedControl = saved.controls.find(item => item.id === controlId(control, index, controls));
    const readOnly = control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement ? control.readOnly : false;
    if (!savedControl || control.disabled || readOnly) continue;
    if (control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type)) {
      if (control.checked !== !!savedControl.checked) control.click();
      continue;
    }
    const prototype = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : control instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(control, savedControl.value);
    control.dispatchEvent(new Event("input", { bubbles: true }));
    control.dispatchEvent(new Event("change", { bubbles: true }));
  }
}

export function useActiveFormRecovery(scope: string, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let saved: SavedForm | null = null;
    try {
      const raw = sessionStorage.getItem(formKey(scope));
      if (raw) saved = JSON.parse(raw) as SavedForm;
      if (saved && Date.now() - saved.savedAt > 12 * 60 * 60 * 1000) saved = null;
    } catch { saved = null; }
    if (saved && saved.module !== `${window.location.pathname}:${window.location.hash}`) saved = null;
    if (!saved) { try { sessionStorage.removeItem(formKey(scope)); } catch { /* Ignore unavailable storage. */ } }

    const save = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const form = target.closest("form");
      if (!(form instanceof HTMLFormElement)) return;
      const descriptor = formDescriptor(form);
      if (!descriptor) return;
      const controls = namedControls(form);
      const state: SavedForm = {
        ...descriptor,
        controls: controls.map((control, index) => ({
          id: controlId(control, index, controls),
          value: control.value,
          checked: control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type) ? control.checked : undefined,
        })),
        savedAt: Date.now(),
      };
      try { sessionStorage.setItem(formKey(scope), JSON.stringify(state)); } catch { /* Keep the form usable when storage is unavailable. */ }
    };
    const tryRestore = () => {
      if (!saved || saved.module !== `${window.location.pathname}:${window.location.hash}`) return;
      const forms = Array.from(document.querySelectorAll<HTMLFormElement>("form")).filter(item => !item.closest("dialog"));
      const target = forms.find(form => {
        const descriptor = formDescriptor(form);
        return descriptor?.module === saved?.module && descriptor?.form === saved?.form;
      });
      if (!target) return;
      restoreForm(target, saved);
      try { sessionStorage.removeItem(formKey(scope)); } catch { /* Ignore unavailable storage. */ }
      saved = null;
    };
    const clearAfterSuccessfulSubmit = (event: Event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || form.closest("dialog")) return;
      window.setTimeout(() => {
        const descriptor = form.isConnected ? formDescriptor(form) : null;
        if (!descriptor) { clearActiveFormRecovery(scope); return; }
        let current: SavedForm | null = null;
        try { current = JSON.parse(sessionStorage.getItem(formKey(scope)) || "null") as SavedForm | null; } catch { current = null; }
        if (!current || current.module !== descriptor.module || current.form !== descriptor.form) return;
        const controls = namedControls(form);
        const unchanged = current.controls.every(item => {
          const index = controls.findIndex((control, i) => controlId(control, i, controls) === item.id);
          if (index < 0) return false;
          const control = controls[index];
          return control.value === item.value && (!(control instanceof HTMLInputElement) || !["checkbox", "radio"].includes(control.type) || control.checked === !!item.checked);
        });
        if (!unchanged) clearActiveFormRecovery(scope);
      }, 0);
    };
    const observer = new MutationObserver(tryRestore);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener("input", save, true);
    document.addEventListener("change", save, true);
    document.addEventListener("submit", clearAfterSuccessfulSubmit, true);
    const retry = window.setTimeout(tryRestore, 250);
    return () => {
      observer.disconnect();
      window.clearTimeout(retry);
      document.removeEventListener("input", save, true);
      document.removeEventListener("change", save, true);
      document.removeEventListener("submit", clearAfterSuccessfulSubmit, true);
    };
  }, [scope, enabled]);
}

export function clearActiveFormRecovery(scope: string) {
  try { sessionStorage.removeItem(formKey(scope)); } catch { /* Ignore unavailable storage. */ }
}
