import { backupChecksum, validateRecoveryBackup, type AttachmentBackup, type RecoveryBackup } from "./recovery";
import { createBackupArchive, readBackupArchive } from "./backup-archive";
import type { Cache } from "./workspace";

export const BACKUP_WEEK = 7 * 24 * 60 * 60 * 1000;
export const BACKUP_REMINDER = 60 * 60 * 1000;
export const backupKey = (workspace: string, user: string) =>
  `stockwell.backup.${workspace}.${user}`;

/** A missing or invalid timestamp means a first backup is due. */
export function backupDue(last: string | null, snoozed: string | null, now = Date.now()) {
  const downloaded = Number(last);
  const postponed = Number(snoozed);
  return (!last || !Number.isFinite(downloaded) || now - downloaded >= BACKUP_WEEK) &&
    (!snoozed || !Number.isFinite(postponed) || now >= postponed);
}

export async function createBackupWorkbook(cache: Cache) {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  book.creator = "StockHale";
  book.created = new Date();
  const add = (name: string, records: unknown[]) => {
    const rows = records.map((record) => typeof record === "object" && record !== null
      ? record as Record<string, unknown> : { value: record });
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const sheet = book.addWorksheet(name);
    sheet.addRow(columns.length ? columns : ["No records"]);
    for (const row of rows) sheet.addRow(columns.map((column) => {
      const value = row[column];
      // Strings remain literal cells, never formulas. Nested fields are also preserved.
      const cell = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : value as string | number | boolean;
      return typeof cell === "string" && cell.length > 32767
        ? cell.slice(0, 32600) + "… (complete value in Backup snapshot sheet)" : cell;
    }));
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.columns.forEach((column) => { column.width = 24; });
  };
  add("Workspace", [{ id: cache.workspace.id, name: cache.workspace.name,
    revision: cache.revision, version: cache.workspace.store.version,
    exportedAt: new Date().toISOString(), pendingChanges: cache.queue.length }]);
  for (const [name, records] of Object.entries(cache.workspace.store)) {
    if (Array.isArray(records)) add(name, records);
  }
  add("Purchase lines", cache.workspace.store.purchases.flatMap((trade) =>
    trade.lines.map((line) => ({ tradeId: trade.id, ...line }))));
  add("Invoice lines", cache.workspace.store.invoices.flatMap((trade) =>
    trade.lines.map((line) => ({ tradeId: trade.id, ...line }))));
  add("Team", cache.workspace.members);
  add("Audit", cache.workspace.audit);
  add("Pending changes", cache.queue);
  // Lossless, chunked snapshot avoids Excel's 32,767-character cell limit.
  const raw = JSON.stringify(cache);
  const chunks = [];
  for (let offset = 0; offset < raw.length; offset += 30000)
    chunks.push({ part: chunks.length + 1, json: raw.slice(offset, offset + 30000) });
  add("Backup snapshot", chunks);
  return book.xlsx.writeBuffer();
}

export async function completeBackup(cache: Cache): Promise<RecoveryBackup> {
  if (cache.workspace.member.role !== "owner") throw new Error("Only the workspace owner can export all data.");
  if (cache.queue.length) throw new Error("Sync pending changes before creating a complete restorable backup. Export pending changes separately if sync needs review.");
  const response = await fetch("/api/workspace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "backup" }), cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Backup failed.");
  if (data.backup.revision !== cache.revision) throw new Error("Workspace changed. Sync and retry backup.");
  return validateRecoveryBackup(data.backup, cache.workspace.id);
}
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
async function sha256(bytes: Uint8Array) { return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))); }
function uploadedFiles(backup: RecoveryBackup) {
  const all = [...backup.store.expenses, ...backup.store.purchases].flatMap(record => record.attachments || []).filter(file => file.status === "uploaded");
  return [...new Map(all.map(file => [file.key, file])).values()];
}

export async function createCompleteBackupArchive(cache: Cache) {
  const backup = await completeBackup(cache), entries: Record<string, Uint8Array> = {};
  let totalBytes = 0;
  const files: AttachmentBackup[] = [];
  for (const metadata of uploadedFiles(backup)) {
    const response = await fetch(`/api/attachments?backup=1&key=${encodeURIComponent(metadata.key)}`, { cache: "no-store" });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "An attachment could not be read. The complete backup was stopped.");
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== metadata.size || totalBytes + bytes.length > 150_000_000) throw new Error("Uploaded attachments exceed the 150 MB full-backup limit. Remove unused large files or create an object-storage backup before retrying.");
    totalBytes += bytes.length;
    files.push({ key: metadata.key, size: bytes.length, contentType: metadata.contentType, sha256: await sha256(bytes) });
    entries[`attachments/${metadata.key}`] = bytes;
  }
  backup.attachments = files;
  backup.checksum = await backupChecksum(backup);
  entries["stockhale-backup.json"] = new TextEncoder().encode(JSON.stringify(backup));
  const archive = createBackupArchive(entries);
  if (archive.length > 150_000_000) throw new Error("This full backup is larger than the 150 MB archive limit. Remove unused large files or create an object-storage backup before retrying.");
  return archive;
}

export async function readCompleteBackupArchive(file: File, workspaceId: string) {
  if (file.size > 150_000_000) throw new Error("This full backup is larger than the 150 MB restore limit.");
  let entries: Record<string, Uint8Array>;
  try { entries = readBackupArchive(new Uint8Array(await file.arrayBuffer())); }
  catch (error) { throw error instanceof Error ? error : new Error("This file is not a valid Stockwell full backup archive."); }
  const json = entries["stockhale-backup.json"];
  if (!json) throw new Error("This archive does not contain a Stockwell recovery snapshot.");
  let backup: RecoveryBackup;
  try { backup = JSON.parse(new TextDecoder().decode(json)); }
  catch { throw new Error("The recovery snapshot inside this archive could not be read."); }
  backup = await validateRecoveryBackup(backup, workspaceId);
  const expected = new Set(["stockhale-backup.json", ...(backup.attachments || []).map(file => `attachments/${file.key}`)]);
  if (Object.keys(entries).length !== expected.size || Object.keys(entries).some(name => !expected.has(name))) throw new Error("The files in this archive do not match the recovery snapshot.");
  const files = new Map<string, Uint8Array>();
  for (const metadata of backup.attachments || []) {
    const bytes = entries[`attachments/${metadata.key}`];
    if (!bytes || bytes.length !== metadata.size || await sha256(bytes) !== metadata.sha256) throw new Error(`Attachment “${metadata.key.split("/").at(-1)}” is missing or failed its integrity check.`);
    files.set(metadata.key, bytes);
  }
  return { backup, files };
}

export async function restoreBackupAttachments(backup: RecoveryBackup, files: Map<string, Uint8Array>) {
  if ((backup.attachments || []).length !== files.size) throw new Error("The full backup is missing one or more attachment files.");
  for (const metadata of backup.attachments || []) {
    const bytes = files.get(metadata.key);
    if (!bytes || bytes.length !== metadata.size || await sha256(bytes) !== metadata.sha256) throw new Error("A backup attachment failed its integrity check. No workspace records were restored.");
    const response = await fetch("/api/attachments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "restore-backup-attachment", ...metadata }), cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "A backup attachment could not be prepared for restore.");
    if (!data.exists) {
      const uploaded = await fetch(data.uploadUrl, { method: "PUT", headers: { "Content-Type": metadata.contentType, "If-None-Match": "*" }, body: new Blob([bytes], { type: metadata.contentType }) });
      if (!uploaded.ok) throw new Error("A backup attachment could not be restored. Workspace records have not yet been changed.");
    }
  }
}
export function downloadRecovery(backup: RecoveryBackup) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = `stockhale-backup-${backup.workspaceId}-${backup.exportedAt.replace(/[:.]/g, "-")}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export async function downloadBackup(cache: Cache) {
  if (cache.workspace.member.role !== "owner") throw new Error("Only the workspace owner can export all data.");
  const recovery = await completeBackup(cache);
  const data = await createBackupWorkbook({ ...cache, workspace: { ...cache.workspace, store: recovery.store, audit: recovery.audit }, recovery } as Cache);
  const url = URL.createObjectURL(new Blob([new Uint8Array(data)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `stockhale-${cache.workspace.id}-${new Date().toISOString().replace(/[:.]/g, "-")}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export async function downloadCompleteBackup(cache: Cache) {
  if (cache.workspace.member.role !== "owner") throw new Error("Only the workspace owner can export all data.");
  if (cache.queue.length) throw new Error("Sync pending changes before creating a complete backup.");
  const bytes = await createCompleteBackupArchive(cache);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  const link = document.createElement("a"); link.href = url;
  link.download = `stockhale-complete-${cache.workspace.id}-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`;
  document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
}
