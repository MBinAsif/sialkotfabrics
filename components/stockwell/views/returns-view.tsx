"use client";
import { Badge, Table } from "@/components/stockwell/ui";
import { assignReturnNumbers, compareDatedNewestFirst, money, type Store, type Trade } from "@/lib/stockwell/model";
import type { Dispatch, SetStateAction } from "react";

type Props = {
  s: Store;
  openProduct?: (productId: string) => void;
  inRange: (date: string) => boolean;
  matches: (...values: unknown[]) => boolean;
  pName: (id: string) => string;
  setInvoice: Dispatch<SetStateAction<Trade | null>>;
};

export function ReturnsView({ s, inRange, matches, pName, setInvoice, openProduct }: Props) {
  const trades = [...s.invoices, ...s.purchases];
  const numberedReturns = new Map(assignReturnNumbers(s.returns).map(r => [r.id, r.number || ""]));

  const rows = s.returns
    .filter((r) => {
      const trade = trades.find((t) => t.id === r.tradeId);
      const unit = s.products.find((p) => p.id === r.productId)?.unit || "piece";
      return (
        inRange(r.date) &&
        matches(r.kind, r.reason, pName(r.productId), trade?.number, numberedReturns.get(r.id), unit, r.date)
      );
    })
    .slice()
    .reverse()
    .sort(compareDatedNewestFirst)
    .map((r) => {
      const trade = trades.find((t) => t.id === r.tradeId);
      const line = trade?.lines.find((l) => l.productId === r.productId);
      const unit = s.products.find((p) => p.id === r.productId)?.unit || "piece";
      return [
        numberedReturns.get(r.id) || "—",
        r.date,
        <Badge key="k" tone={r.kind === "Damaged stock" ? "amber" : ""}>{r.kind}</Badge>,
        trade ? <button className="link" aria-label={`Open invoice ${trade.number}`} onClick={() => setInvoice(trade)}>{trade.number}</button> : "—",
        openProduct ? <button type="button" className="link" onClick={() => openProduct(r.productId)}>{pName(r.productId)}</button> : pName(r.productId),
        r.qty,
        unit,
        line ? money(line.price) : "—",
        r.kind === "Damaged stock" ? "—" : money(r.amount),
        r.reason,
      ];
    });

  return (
    <section className="card">
      <Table
        headers={["Return", "Date", "Type", "Reference", "Product", "Quantity", "UOM",
                  "Unit price", "Credit adjustment", "Reason"]}
        rows={rows}
      />
    </section>
  );
}
