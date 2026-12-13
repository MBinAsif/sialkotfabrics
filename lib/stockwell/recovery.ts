import type { Audit } from "./workspace";
import { normalizeStore, type Store } from "./model";
import { validateStore } from "./operation-validation";
import { validateAccounts } from "./accounts";
import { validateJournals } from "./journals";
import { validateBanks } from "./bank-vouchers";
export type AttachmentBackup = { key: string; size: number; contentType: string; sha256: string };
export type RecoveryBackup = { format: "stockwell-backup"; version: 1; workspaceId: string; workspaceName: string; revision: number; exportedAt: string; store: Store; audit: Audit[]; attachments?: AttachmentBackup[]; checksum: string };
export function recoveryContent(b: Omit<RecoveryBackup, "checksum"> | RecoveryBackup) {
  return JSON.stringify({ format: b.format, version: b.version, workspaceId: b.workspaceId, workspaceName: b.workspaceName, revision: b.revision, exportedAt: b.exportedAt, store: b.store, audit: b.audit, ...(b.attachments ? { attachments: b.attachments } : {}) });
}
export async function backupChecksum(b: Omit<RecoveryBackup, "checksum"> | RecoveryBackup) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(recoveryContent(b)));
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
}
export async function validateRecoveryBackup(b: RecoveryBackup, workspaceId: string) {
  if (!b || b.format !== "stockwell-backup" || b.version !== 1 || b.workspaceId !== workspaceId || !Number.isInteger(b.revision) || b.revision < 0 || !Number.isFinite(Date.parse(b.exportedAt)) || typeof b.workspaceName !== "string") throw new Error("This file is not a supported Stockwell backup for this workspace. Choose a complete backup exported from the current workspace.");
  if (!Array.isArray(b.audit) || b.audit.some(a => !a || [a.id, a.actor, a.module, a.action, a.records, a.occurredAt, a.receivedAt, a.emailStatus].some(v => typeof v !== "string") || (a.notificationHidden !== undefined && typeof a.notificationHidden !== "boolean") || (a.location !== undefined && (typeof a.location !== "string" || a.location.length > 120)) || !Number.isFinite(Date.parse(a.occurredAt)) || !Number.isFinite(Date.parse(a.receivedAt)))) throw new Error("This backup has incomplete or unreadable activity history. Choose a complete Stockwell backup file.");
  if (new Set(b.audit.map(a => a.id)).size !== b.audit.length) throw new Error("This backup contains repeated activity entries and cannot be restored. Download a fresh backup from the workspace.");
  if (typeof b.checksum !== "string" || b.checksum !== await backupChecksum(b)) throw new Error("This backup checksum (integrity check) does not match. The file may be incomplete or changed since export. Choose the original file or download a fresh backup.");
  const keys = ["version", "products", "locations", "categories", "customers", "suppliers", "heads", "accounts", "journals", "bankVouchers", "corrections", "walkInLinks", "chequeEvents", "dailyCloses", "expenseCategories", "purchases", "invoices", "movements", "stockCounts", "stockTransfers", "employees", "holidays", "payments", "expenses", "returns", "financialAccounts", "units", "partnerNames", "partners", "crossCheques"];
  if (Object.keys(b.store).some(k => !keys.includes(k) || k !== "version" && !Array.isArray((b.store as any)[k]))) throw new Error("This backup contains record sections this version cannot restore. Choose a backup exported by this version of Stockwell.");
  const hasLegacyPurchaseDraft = b.store.purchases.some(trade => trade.status === "draft" && /^PUR-\d{5}$/.test(trade.number || ""));
  const store = hasLegacyPurchaseDraft ? normalizeStore(b.store) : b.store;
  for (const record of [...b.store.expenses, ...b.store.invoices, ...b.store.purchases]) for (const attachment of record.attachments || []) {
    if (!attachment || typeof attachment.id !== "string" || typeof attachment.key !== "string" || !attachment.key.startsWith(`${workspaceId}/`) || typeof attachment.name !== "string" || typeof attachment.contentType !== "string" || !Number.isInteger(attachment.size) || attachment.size <= 0 || attachment.size > 5_000_000 || !["pending", "uploaded", "failed"].includes(attachment.status)) throw new Error("A saved file in this backup is missing its name, type, size, or workspace link. Use a complete backup file.");
  }
  if (b.attachments !== undefined) {
    const referenced = [...b.store.expenses, ...b.store.purchases].flatMap(record => record.attachments || []).filter(file => file.status === "uploaded");
    const byKey = new Map(referenced.map(file => [file.key, file]));
    if (byKey.size !== referenced.length || !Array.isArray(b.attachments) || b.attachments.length !== byKey.size || b.attachments.some(file => !file || typeof file.key !== "string" || !byKey.has(file.key) || !Number.isInteger(file.size) || file.size !== byKey.get(file.key)?.size || file.contentType !== byKey.get(file.key)?.contentType || !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.contentType) || !/^[a-f0-9]{64}$/.test(file.sha256)) || new Set(b.attachments.map(file => file.key)).size !== b.attachments.length) throw new Error("The binary files in this backup do not match the uploaded attachments in its records.");
  }
  validateStore(store); validateAccounts(store); validateJournals(store); validateBanks(store);
  if (JSON.stringify(store) === JSON.stringify(b.store)) return b;
  // Verify the original checksum before migrating. Return the canonical copy
  // with a checksum for its migrated contents so later restore/export steps
  // preserve the same normalized data.
  const migrated = { ...b, store, checksum: "" };
  migrated.checksum = await backupChecksum(migrated);
  return migrated;
}
export async function readRecoveryFile(file: File, workspaceId: string): Promise<RecoveryBackup> {
  if (file.size > 45_000_000) throw new Error("This backup is larger than the 45 MB restore limit. Use the restorable JSON backup or contact your administrator for help.");
  let backup: RecoveryBackup;
  try {
    if (/\.xlsx$/i.test(file.name)) {
      const { Workbook } = await import("exceljs"), book = new Workbook();
      await book.xlsx.load(await file.arrayBuffer());
      const sheet = book.getWorksheet("Backup snapshot");
      if (!sheet) throw new Error("This Excel file does not contain the Stockwell backup data sheet. Choose a Stockwell backup workbook.");
      let raw = ""; sheet.eachRow((row, n) => { if (n > 1) raw += String(row.getCell(2).value || ""); });
      backup = JSON.parse(raw).recovery;
    } else backup = JSON.parse(await file.text());
    return await validateRecoveryBackup(backup, workspaceId);
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Stockwell could not read this backup file. Choose an unmodified JSON or Excel backup and try again.");
    throw error;
  }
}
