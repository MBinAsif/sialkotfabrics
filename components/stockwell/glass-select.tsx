"use client";

import { Select } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import styles from "./glass-select.module.css";
import { useRecoverableState } from "./ui-state-recovery";

type Props = {
  children: ReactNode;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  name?: string;
  id?: string;
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  className?: string;
  "aria-label"?: string;
  "aria-required"?: boolean;
};
type OptionProps = { value?: string; children?: ReactNode; disabled?: boolean };

function optionText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) =>
      isValidElement<OptionProps>(child)
        ? optionText(child.props.children)
        : String(child),
    )
    .join("");
}

function searchableText(value: string) {
  return value.normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase();
}

export function GlassSelect({
  children,
  value,
  defaultValue,
  onValueChange,
  name,
  id,
  required,
  disabled,
  autoFocus,
  searchable = false,
  searchPlaceholder = "Search…",
  className,
  "aria-label": label,
  "aria-required": ariaRequired,
}: Props) {
  const generatedId = useId();
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(
    null,
  );
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open || !searchable) return;
    const frame = requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open, searchable]);
  const triggerRef = useCallback((node: HTMLButtonElement | null) => {
    if (node) setPortalContainer(node.closest("dialog"));
  }, []);
  const options = Children.toArray(children)
    .filter(isValidElement<OptionProps>)
    .map((option) => ({
      value: String(option.props.value ?? optionText(option.props.children)),
      label: option.props.children,
      text: optionText(option.props.children),
      disabled: option.props.disabled,
    }));
  const [recoveredValue, setRecoveredValue] = useRecoverableState(`form.glass-select.${generatedId}`, defaultValue ?? options[0]?.value ?? "");
  const selectedValue = value ?? recoveredValue;
  const chooseValue = (next: string) => {
    if (value === undefined) setRecoveredValue(next);
    onValueChange?.(next);
  };
  const placeholder = options.find((option) => option.value === "")?.label;
  const visibleOptions = searchable && search.trim()
    ? options.filter((option) => searchableText(option.text).includes(searchableText(search.trim())))
    : options;

  if (searchable) {
    const selected = options.find(option => option.value === selectedValue);
    const selectedLabel = selected?.text || optionText(placeholder) || "Select an option";
    const triggerLabel = label ? `${label}: ${selectedLabel}` : selectedLabel;
    return <div className={styles.searchableRoot} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
    }}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={triggerLabel}
        aria-required={ariaRequired ?? required}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${generatedId}-listbox` : undefined}
        disabled={disabled}
        className={`${styles.trigger} glass-select ${className ?? ""}`}
        onClick={() => { setSearch(""); setOpen(current => !current); }}
      >
        <span className={styles.value}>{selected?.label || placeholder || "Select an option"}</span>
        <span className={styles.icon}><ChevronDown size={17} /></span>
      </button>
      {name && <input type="hidden" name={name} value={selectedValue} />}
      {open && <div className={styles.searchablePopup}>
        <input
          ref={searchRef}
          type="search"
          className={styles.search}
          value={search}
          onChange={event => setSearch(event.target.value)}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === "Escape") setOpen(false);
            if (event.key === "Enter") {
              event.preventDefault();
              const firstMatch = visibleOptions.find(option => option.value !== "" && !option.disabled);
              if (!firstMatch) return;
              chooseValue(firstMatch.value);
              setSearch("");
              setOpen(false);
            }
          }}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
        />
        <div id={`${generatedId}-listbox`} className={styles.list} role="listbox" aria-label={label || searchPlaceholder}>
          {visibleOptions.map(option => <button
            key={option.value}
            type="button"
            role="option"
            aria-selected={option.value === (value ?? defaultValue ?? options[0]?.value ?? "")}
            disabled={option.disabled}
            className={styles.item}
            onClick={() => { chooseValue(option.value); setSearch(""); setOpen(false); }}
          >
            <span>{option.label}</span>
            {option.value === (value ?? defaultValue ?? options[0]?.value ?? "") && <Check size={16} />}
          </button>)}
          {!visibleOptions.length && <div className={styles.noResults}>No matching options</div>}
        </div>
      </div>}
    </div>;
  }

  return (
    <Select.Root<string>
      name={name}
      id={id}
      required={required}
      disabled={disabled}
      value={selectedValue}
      items={options}
      onValueChange={(next) => {
        setSearch("");
        chooseValue(next ?? "");
      }}
      onOpenChange={(open) => {
        setOpen(open);
        if (!open) setSearch("");
      }}
      modal={false}
    >
      <Select.Trigger
        ref={triggerRef}
        aria-label={label}
        aria-required={ariaRequired ?? required}
        autoFocus={autoFocus}
        className={`${styles.trigger} glass-select ${className ?? ""}`}
      >
        <Select.Value className={styles.value} placeholder={placeholder} />
        <Select.Icon className={styles.icon}>
          <ChevronDown size={17} />
        </Select.Icon>
      </Select.Trigger>
      {/* Explicit null delays portal rendering; undefined uses document.body. */}
      <Select.Portal container={portalContainer ?? undefined}>
        <Select.Positioner
          className={styles.positioner}
          side="bottom"
          sideOffset={8}
          align="start"
          alignItemWithTrigger={false}
          positionMethod="fixed"
        >
          <Select.Popup className={styles.popup}>
            {searchable && (
              <input
                ref={searchRef}
                type="search"
                className={styles.search}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                autoFocus
              />
            )}
            <Select.List className={styles.list}>
              {visibleOptions.map((option) => (
                <Select.Item
                  key={option.value}
                  value={option.value}
                  label={option.text}
                  disabled={option.disabled}
                  className={styles.item}
                >
                  <Select.ItemText>{option.label}</Select.ItemText>
                  <Select.ItemIndicator className={styles.indicator}>
                    <Check size={16} />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
            {searchable && visibleOptions.length === 0 && (
              <div className={styles.noResults}>No matching options</div>
            )}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
