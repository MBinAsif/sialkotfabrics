const csvCell = (v: unknown) => {
  const value = String(v ?? "");
  return `"${(typeof v !== "number" && /^[=+@\-\t\r]/.test(value) ? "'" : "") + value.replaceAll('"', '""')}"`;
};
export function download(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function csvContent(columns: string[], rows: unknown[][]) {
  return "\uFEFF" + [columns, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
}
export function csv(name: string, columns: string[], rows: unknown[][]) {
  download(
    `${name}.csv`,
    csvContent(columns, rows),
    "text/csv;charset=utf-8",
  );
}
