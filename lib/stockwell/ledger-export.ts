export type LedgerExportOptions = {
  title: string;
  filename: string;
  sheetName?: string;
  columns: string[];
  rows: (string | number)[][];
};

const QUANTITY_COLUMNS = new Set(["In", "Out", "Quantity"]);
const CURRENCY_COLUMNS = new Set(["Debit", "Credit", "Balance", "Unit Cost", "Value"]);

export function ledgerFileSlug(value: string, fallback = "ledger"): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || fallback;
}

export function sanitizeLedgerRows(columns: string[], rows: unknown[][]): (string | number)[][] {
  const width = columns.length;
  return rows.map((row) =>
    Array.from({ length: width }, (_, index) => {
      const cell = row[index];
      if (cell === null || cell === undefined || cell === "") return "";
      if (typeof cell === "number") return Number.isFinite(cell) ? cell : "";
      return String(cell).trim();
    }),
  );
}

export function applyLedgerRowDetails(
  columns: string[],
  rows: unknown[][],
  rowDetails?: (string[] | undefined)[],
): (string | number)[][] {
  const clean = sanitizeLedgerRows(columns, rows);
  if (!rowDetails?.length) return clean;
  const particularsIdx = columns.indexOf("Particulars");
  if (particularsIdx < 0) return clean;
  return clean.map((row, index) => {
    const details = rowDetails[index];
    if (!details?.length) return row;
    const next = [...row];
    next[particularsIdx] = `${String(row[particularsIdx])}\n${details.map((line) => `  ${line}`).join("\n")}`;
    return next;
  });
}

export async function buildLedgerWorkbook(options: Omit<LedgerExportOptions, "filename">) {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  const safeSheetName = (options.sheetName || options.title)
    .replace(/[\\/*?:[\]]/g, " ")
    .trim()
    .slice(0, 31) || "Ledger";
  const sheet = book.addWorksheet(safeSheetName);
  const cleanRows = sanitizeLedgerRows(options.columns, options.rows);

  // Row 1: Single concise ledger heading (account/title + currency/unit).
  const titleRow = sheet.addRow([options.title]);
  titleRow.font = { bold: true, size: 12 };
  if (options.columns.length > 1) {
    sheet.mergeCells(1, 1, 1, options.columns.length);
  }

  // Row 2: Column headers (frozen).
  const headerRow = sheet.addRow(options.columns);
  headerRow.font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 2 }];

  // Rows 3..N: Ledger entries with clean numeric formatting.
  for (const row of cleanRows) {
    const added = sheet.addRow(row);
    const isTotal = row.some((cell) => cell === "Totals" || cell === "Totals / Closing balance");
    const isOpening = row.some((cell) => cell === "Balance b/f");
    if (isTotal) added.font = { bold: true };
    else if (isOpening) added.font = { italic: true };
    options.columns.forEach((column, idx) => {
      const value = row[idx];
      const cell = added.getCell(idx + 1);
      if (typeof value === "string" && value.includes("\n")) {
        cell.alignment = { wrapText: true, vertical: "top" };
      } else {
        cell.alignment = { vertical: "top" };
      }
      if (typeof value !== "number") return;
      if (QUANTITY_COLUMNS.has(column) || (column === "Balance" && options.columns.includes("In"))) {
        cell.numFmt = "#,##0.###";
      } else if (CURRENCY_COLUMNS.has(column)) {
        cell.numFmt = "#,##0.00";
      }
    });
  }

  // Fit column widths to content without unnecessary padding.
  options.columns.forEach((column, idx) => {
    const maxLen = Math.max(
      column.length,
      ...cleanRows.map((row) => {
        const value = row[idx];
        if (typeof value === "number") {
          return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).length;
        }
        return Math.max(...String(value).split("\n").map((line) => line.length));
      }),
    );
    const cap = column === "Particulars" ? 54 : 38;
    sheet.getColumn(idx + 1).width = Math.min(Math.max(maxLen + 3, 9), cap);
  });

  return book;
}

export async function downloadLedgerExcel(options: LedgerExportOptions): Promise<void> {
  const book = await buildLedgerWorkbook(options);
  const data = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(data)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${ledgerFileSlug(options.filename)}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
