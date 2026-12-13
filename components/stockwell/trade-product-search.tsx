"use client";

import { useId, useRef, useState } from "react";
import type { Product } from "@/lib/stockwell/model";
import { Field } from "./ui";

export function TradeProductSearch({ query, onQueryChange, products, onSelect, getAvailability }: {
  query: string;
  onQueryChange: (query: string) => void;
  products: Product[];
  onSelect: (product: Product) => void;
  getAvailability?: (product: Product) => { quantity: number; unit: string };
}) {
  const [open, setOpen] = useState(false);
  const resultsId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const showResults = open && !!query.trim();

  function select(product: Product) {
    onSelect(product);
    onQueryChange("");
    searchInput.current?.focus();
    setOpen(false);
  }

  return (
    <div onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <Field label="Search stock / product">
        <input
          ref={searchInput}
          value={query}
          placeholder="Search name, SKU, barcode, colour, GSM, category, or UOM"
          aria-controls={showResults ? resultsId : undefined}
          onFocus={() => setOpen(true)}
          onChange={event => {
            onQueryChange(event.target.value);
            setOpen(true);
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && showResults) {
              event.preventDefault();
              setOpen(false);
            }
            if (event.key === "Enter") {
              event.preventDefault();
              if (showResults && products[0]) select(products[0]);
              else setOpen(true);
            }
          }}
        />
      </Field>
      {showResults && (
        <div id={resultsId} className="product-search-results" role="group" aria-label="Matching products">
          {products.map(product => (
            <button
              key={product.id}
              type="button"
              className="product-search-result"
              onClick={() => select(product)}
            >
              <span>
                <strong>{product.name}</strong>
                <small>{[product.sku, product.color, product.gsm != null ? `${product.gsm} GSM` : "", product.unit || "piece"].filter(Boolean).join(" · ")}</small>
                {getAvailability && (() => {
                  const availability = getAvailability(product);
                  return <small className="product-search-stock">Available: {availability.quantity} {availability.unit}</small>;
                })()}
              </span>
            </button>
          ))}
          {!products.length && <p className="field-help" role="status">No matching products</p>}
        </div>
      )}
    </div>
  );
}
