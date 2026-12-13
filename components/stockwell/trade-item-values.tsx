"use client";
import { useRef } from "react";

export function TradeItemValues({ label, values, onProduct }: { label: string; values: { product: string; productId?: string; value: string | number }[]; onProduct?: (productId: string) => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  function show() {
    const popup = panel.current;
    const button = trigger.current;
    if (!popup || !button) return;
    popup.showPopover();
    const anchor = button.getBoundingClientRect();
    const { width, height } = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))}px`;
    popup.style.top = `${anchor.bottom + height <= window.innerHeight - 8
      ? anchor.bottom
      : Math.max(8, anchor.top - height)}px`;
  }

  return (
    <div onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) panel.current?.hidePopover();
    }}>
      <button ref={trigger} type="button" className="link purchase-value-trigger" aria-haspopup="dialog" onClick={() => {
        if (panel.current?.matches(":popover-open")) panel.current.hidePopover();
        else {
          show();
          panel.current?.focus({ preventScroll: true });
        }
      }}>{label}</button>
      <div ref={panel} popover="auto" tabIndex={0} aria-label={`${label} by item`} className="purchase-values-popover">
        <table>
          <thead><tr><th scope="col">Product</th><th scope="col">{label}</th></tr></thead>
          <tbody>{values.map(({ product, productId, value }, index) => (
            <tr key={index}><td>{productId && onProduct ? <button type="button" className="link" onClick={() => onProduct(productId)}>{product}</button> : product}</td><td>{value}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

