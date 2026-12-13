import { jsPDF } from "jspdf";
import {
  balance,
  advanceAppliedToTrade,
  excessHeldForTrade,
  isPosted,
  lineDiscount,
  paid,
  returned,
  round,
  subtotal,
  total,
  type Store,
  type Trade,
} from "./model";
import { getPaymentStatus } from "./record-selectors";

export type InvoicePaper = "A4" | "80mm" | "58mm" | "56mm";
export type InvoiceLayout = {
  width: number;
  margin: number;
  maxHeight: number;
  fontSize: number;
  leading: number;
};

/** Printer-safe geometry shared by rendering and snapshot tests. */
export function invoiceLayout(paper: InvoicePaper): InvoiceLayout {
  if (paper === "A4")
    return { width: 210, margin: 17, maxHeight: 297, fontSize: 10, leading: 5 };
  return {
    width: paper === "58mm" ? 58 : paper === "56mm" ? 56 : 80,
    margin: 4,
    maxHeight: 1200,
    fontSize: 9,
    leading: 4.2,
  };
}

type PdfOptions = { compress?: boolean; unicodeFont?: string };
const clean = (value: string) =>
  value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
export function invoiceText(s: Store, t: Trade) {
  const contact = (t.number.startsWith("PUR") ? s.suppliers : s.customers).find(
    (c) => c.id === t.contactId,
  );
  return [
    t.number,
    ...(t.previousNumbers || []),
    t.reference?.trim() || "",
    t.date,
    t.createdByName || "Not recorded",
    contact?.name || "",
    contact?.phone || "",
    contact?.email || "",
    contact?.address || "",
    contact?.ntn || "",
    t.walkInName || "",
    t.walkInCompany || "",
    t.walkInPhone || "",
    t.notes || "",
    ...t.lines.flatMap((l) => {
      const p = s.products.find((p) => p.id === l.productId);
      return [l.productSnapshot?.name || p?.name || "Unknown item", l.productSnapshot?.sku || p?.sku || "", (l.productSnapshot ?? p)?.color || "", l.unit || p?.unit || "piece", l.packageCount == null ? "" : String(l.packageCount)];
    }),
  ].map(clean);
}
export const needsUnicodeFont = (texts: string[]) =>
  texts.some((text) => /[^\x20-\x7E\xA0-\xFF\n\r\t]/.test(text));

/** Direct PDF primitives only: selectable text, vector lines and lossless stream compression. */
export function createInvoicePdf(
  s: Store,
  t: Trade,
  paper: InvoicePaper = "A4",
  options: PdfOptions = {},
) {
  if (!isPosted(t)) throw new Error("Post the bill before issuing an invoice PDF.");
  const receipt = paper !== "A4";
  const layout = invoiceLayout(paper);
  const { width, margin, maxHeight } = layout;
  const right = width - margin;
  const contentWidth = right - margin;
  // Receipt height is trimmed after drawing, so a short receipt has no A4-sized blank tail.
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: receipt ? [width, maxHeight] : "a4",
    compress: options.compress !== false,
    putOnlyUsedFonts: true,
    floatPrecision: 3,
    precision: 3,
  });
  const texts = invoiceText(s, t);
  if (needsUnicodeFont(texts) && !options.unicodeFont)
    throw new Error("Unicode font required to preserve invoice text.");
  if (options.unicodeFont) {
    doc.addFileToVFS("StockHaleUnicode.ttf", options.unicodeFont);
    doc.addFont("StockHaleUnicode.ttf", "StockHaleUnicode", "normal");
  }
  const font = options.unicodeFont ? "StockHaleUnicode" : "helvetica";
  const { fontSize: size, leading } = layout;
  let y = margin;
  let currentHeight = maxHeight;
  const documentPages: { height: number; used: number }[] = [];
  const setFont = (pt = size, bold = false) => {
    doc.setFont(
      font,
      options.unicodeFont ? "normal" : bold ? "bold" : "normal",
    );
    doc.setFontSize(pt);
    doc.setTextColor(44, 44, 57);
  };
  setFont();
  doc.setProperties({
    title: `${t.number} - Sialkot Fabrics`,
    subject: "Retail invoice",
    creator: "Sialkot Fabrics",
    author: "Sialkot Fabrics",
  });
  const rule = () => {
    doc.setDrawColor(211, 208, 224);
    doc.setLineWidth(0.2);
    doc.line(margin, y, right, y);
    y += receipt ? 4 : 7;
  };
  const addPage = () => {
    documentPages.push({ height: currentHeight, used: y });
    doc.addPage(receipt ? [width, maxHeight] : "a4", "portrait");
    currentHeight = maxHeight;
    y = margin;
    setFont(receipt ? 8 : 9);
    doc.text(`Sialkot Fabrics / ${t.number} / continued`, margin, y + 3);
    y += receipt ? 9 : 12;
  };
  const ensure = (height: number) => {
    if (y + height > currentHeight - margin - 10) addPage();
  };
  const text = (
    value: string,
    pt = size,
    bold = false,
    x = margin,
    maxWidth = contentWidth,
  ) => {
    setFont(pt, bold);
    const lines: string[] = doc.splitTextToSize(clean(value), maxWidth);
    const lineHeight = pt * 0.352778 * 1.32;
    for (const line of lines) {
      ensure(lineHeight + 1);
      setFont(pt, bold);
      doc.text(line, x, y + lineHeight * 0.8);
      y += lineHeight;
    }
  };
  const amount = (n: number) =>
    (Object.is(n, -0) ? 0 : n).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  const excessSettlement = excessHeldForTrade(s, t);
  const fit = (
    value: string,
    x: number,
    baseline: number,
    available: number,
    pt = size,
    bold = false,
    align: "left" | "right" = "right",
  ) => {
    setFont(pt, bold);
    while (doc.getTextWidth(value) > available && pt > 6) {
      pt -= 0.25;
      setFont(pt, bold);
    }
    if (doc.getTextWidth(value) > available)
      throw new Error(
        "A numeric value is too wide for this paper. Choose a larger paper size.",
      );
    doc.text(value, x, baseline, { align });
  };
  setFont(receipt ? 20 : 29, true);
  doc.text("Sialkot Fabrics", receipt ? width / 2 : margin, y + (receipt ? 7 : 10), {
    align: receipt ? "center" : "left",
  });
  y += receipt ? 15 : 22;
  text(
    t.number.startsWith("PUR") ? "Purchase record" : "Invoice",
    receipt ? 12 : 21,
    true,
  );
  y += 3;
  text(`${t.number}  |  ${t.date}`, receipt ? 8 : 10);
  if (t.reference?.trim()) {
    text(`Ref / book no.: ${t.reference.trim()}`, receipt ? 7.5 : 9);
  }
  y += 5;
  if (t.previousNumbers?.length) {
    text(`Corrected reference: ${t.previousNumbers.join(", ")} was already in use. Provide this corrected record with any earlier copy.`, receipt ? 7 : 9);
    y += 5;
  }
  rule();
  const contact = (t.number.startsWith("PUR") ? s.suppliers : s.customers).find(
    (c) => c.id === t.contactId,
  );
  text(t.number.startsWith("PUR") ? "SUPPLIER" : "BILL TO", receipt ? 7 : 8);
  y += 1;
  text(contact?.name || t.walkInName || t.walkInCompany || "Walk-in customer", size, true);
  for (const value of [contact?.address, contact?.phone, contact?.email, contact?.ntn ? `NTN: ${contact.ntn}` : "", !contact ? t.walkInCompany : "", !contact ? t.walkInPhone : ""].filter(
    Boolean,
  ))
    text(value!, receipt ? 8 : 9);
  y += 3;
  const status = getPaymentStatus(s, t);
  text(`Payment: ${status} / ${t.method}`, receipt ? 8 : 9);
  text(`Prepared by: ${t.createdByName || "Not recorded"}`, receipt ? 7 : 8);
  y += 5;
  rule();
  const descriptionWidth = receipt ? contentWidth : 93;
  const qtyX = receipt ? right : 132,
    priceX = receipt ? right : 160,
    amountX = right;
  const tableHead = () => {
    ensure(10);
    setFont(receipt ? 8 : 9, true);
    if (receipt) doc.text("ITEM / QTY x UNIT PRICE", margin, y + 3);
    else {
      doc.text("ITEM", margin, y + 3);
      doc.text("QTY", qtyX, y + 3, { align: "right" });
      doc.text("UNIT PRICE", priceX, y + 3, { align: "right" });
    }
    doc.text("AMOUNT", amountX, y + 3, { align: "right" });
    y += 7;
    rule();
  };
  tableHead();
  for (const line of t.lines) {
    const product = s.products.find((p) => p.id === line.productId);
    const name = line.productSnapshot?.name || product?.name || "Unknown item";
    const sku = line.productSnapshot?.sku || product?.sku || "";
    const color = (line.productSnapshot ?? product)?.color || "";
    setFont(size);
    const itemLines: string[] = doc.splitTextToSize(
      clean(name),
      descriptionWidth,
    );
    const skuLines: string[] = sku
      ? doc.splitTextToSize(clean([sku, color, line.unit || product?.unit || "piece", line.packageCount == null ? "" : `${line.packageCount} rolls`].filter(Boolean).join(" · ")), descriptionWidth)
      : [];
    const fullHeight =
      (itemLines.length + skuLines.length) * leading + (receipt ? 7 : 0) + 5;
    if (y + Math.min(fullHeight, 45) > currentHeight - margin - 10) {
      addPage();
      tableHead();
    }
    let first = true;
    for (const itemLine of itemLines) {
      if (y + leading > currentHeight - margin - 10) {
        addPage();
        tableHead();
      }
      setFont(size);
      doc.text(itemLine, margin, y + 3);
      if (first && !receipt) {
        fit(String(line.qty), qtyX, y + 3, 18);
        fit(amount(line.price), priceX, y + 3, 25);
        fit(amount(round(line.qty * line.price - (line.discount || 0))), amountX, y + 3, 29);
      }
      first = false;
      y += leading;
    }
    for (const sku of skuLines) {
      if (y + leading > currentHeight - margin - 10) {
        addPage();
        tableHead();
      }
      setFont(receipt ? 7 : 8);
      doc.setTextColor(120, 118, 135);
      doc.text(sku, margin, y + 3);
      y += leading;
    }
    if (receipt) {
      ensure(7);
      const a = amount(round(line.qty * line.price - (line.discount || 0)));
      fit(
        `${line.qty} ${line.unit || s.products.find((product) => product.id === line.productId)?.unit || "piece"}${line.packageCount == null ? "" : ` · ${line.packageCount} rolls`} x ${amount(line.price)}`,
        margin,
        y + 3,
        contentWidth * 0.53,
        8,
        false,
        "left",
      );
      fit(a, right, y + 3, contentWidth * 0.44, 9, true);
      y += 6;
    }
    y += 2;
    doc.setDrawColor(231, 229, 238);
    doc.line(margin, y, right, y);
    y += 4;
  }
  const summary: [string, number][] = [
    ["Subtotal after line discounts", round(subtotal(t) - lineDiscount(t))],
    ["Bill discount", -t.discount],
    [`Tax (${t.tax}%)`, round(((subtotal(t) - lineDiscount(t) - t.discount) * t.tax) / 100)],
    ["Total (PKR)", total(t)],
    ["Return credit", -returned(s, t.id)],
    ["Paid at issue", t.paid],
    ...(excessSettlement.received > 0 ? [["Total received at issue", round(t.paid + excessSettlement.received)] as [string, number]] : []),
    ...(excessSettlement.returned > 0 ? [["Excess returned", excessSettlement.returned] as [string, number]] : []),
    ...(excessSettlement.kept > 0 ? [["Excess kept as advance", excessSettlement.kept] as [string, number]] : []),
    ...(excessSettlement.appliedToOlderBills > 0 ? [[receipt ? "Extra to older bills" : "Excess applied to older invoices", excessSettlement.appliedToOlderBills] as [string, number]] : []),
    ...(advanceAppliedToTrade(s, t.id) > 0 ? [["Advance applied", advanceAppliedToTrade(s, t.id)] as [string, number]] : []),
    ...(paid(s, t) - t.paid - advanceAppliedToTrade(s, t.id) > 0 ? [["Other payments", round(paid(s, t) - t.paid - advanceAppliedToTrade(s, t.id))] as [string, number]] : []),
    ["Total paid", paid(s, t)],
    ["Balance / credit", balance(s, t)],
  ];
  // Keep a normal invoice's totals together; long receipts can continue on a new page.
  ensure(receipt ? 59 : 68);
  y += 3;
  const totalsLeft = receipt ? margin : right - 80;
  for (const [label, value] of summary) {
    const grand = label === "Total (PKR)";
    const rowHeight = grand ? 11 : receipt ? 6 : 8;
    ensure(rowHeight);
    if (grand) {
      doc.setDrawColor(175, 168, 192);
      doc.line(totalsLeft, y, right, y);
      y += 2;
    }
    fit(
      label,
      totalsLeft,
      y + 4,
      receipt ? contentWidth * 0.56 : 42,
      grand ? (receipt ? 10 : 13) : receipt ? 8 : 10,
      grand,
      "left",
    );
    fit(
      amount(value),
      right,
      y + 4,
      receipt ? contentWidth * 0.42 : 35,
      grand ? (receipt ? 11 : 14) : receipt ? 9 : 10,
      grand,
    );
    y += rowHeight;
  }
  if (t.notes?.trim()) {
    y += receipt ? 4 : 7;
    ensure(receipt ? 12 : 16);
    rule();
    text("NOTES", receipt ? 7 : 8, true);
    y += 1;
    text(t.notes.trim(), receipt ? 8 : 9);
  }
  y += 9;
  ensure(14);
  setFont(receipt ? 8 : 9);
  doc.text("Thank you for your business.", width / 2, y + 3, {
    align: "center",
  });
  y += 5;
  setFont(receipt ? 7 : 8);
  doc.setTextColor(126, 121, 141);
  doc.text("Generated with Sialkot Fabrics", width / 2, y + 3, { align: "center" });
  y += 8;
  documentPages.push({ height: currentHeight, used: y });
  for (let page = 1; page <= doc.getNumberOfPages(); page++) {
    doc.setPage(page);
    const height = receipt
      ? Math.max(100, documentPages[page - 1].used + margin + 7)
      : 297;
    setFont(receipt ? 6 : 8);
    doc.setTextColor(146, 139, 157);
    doc.text(
      `${t.number}  /  ${page} of ${doc.getNumberOfPages()}`,
      receipt ? width / 2 : right,
      height - margin,
      { align: receipt ? "center" : "right" },
    );
    if (receipt) {
      const context = doc.getCurrentPageInfo().pageContext;
      context.mediaBox.bottomLeftY =
        (maxHeight - height) * doc.internal.scaleFactor;
    }
  }
  return doc;
}

let fontCache: Promise<{ base64: string; coverage: Set<number> }> | undefined;
async function unicodeFont() {
  fontCache ??= Promise.all([
    fetch("/fonts/stockwell-unicode.ttf"),
    fetch("/fonts/stockwell-unicode-coverage.json"),
  ])
    .then(async ([font, coverage]) => {
      if (!font.ok || !coverage.ok)
        throw new Error(
          "The PDF font could not load. Use Print / Save PDF to preserve the invoice text.",
        );
      const bytes = new Uint8Array(await font.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return {
        base64: btoa(binary),
        coverage: new Set<number>(await coverage.json()),
      };
    })
    .catch((e) => {
      fontCache = undefined;
      throw e;
    });
  return fontCache;
}
export async function downloadInvoicePdf(
  s: Store,
  t: Trade,
  paper: InvoicePaper,
) {
  const texts = invoiceText(s, t);
  let font: string | undefined;
  if (needsUnicodeFont(texts)) {
    const data = await unicodeFont();
    if (
      texts.some((text) =>
        [...text].some(
          (char) =>
            !/\s/.test(char) && !data.coverage.has(char.codePointAt(0)!),
        ),
      )
    )
      throw new Error(
        "This invoice contains a character the compact PDF font cannot preserve. Use Print / Save PDF so your browser can preserve all text.",
      );
    font = data.base64;
  }
  const doc = createInvoicePdf(s, t, paper, { unicodeFont: font });
  doc.save(`${t.number}-${paper}.pdf`);
  return {
    bytes: doc.output("arraybuffer").byteLength,
    pages: doc.getNumberOfPages(),
  };
}
