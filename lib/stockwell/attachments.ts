export const ATTACHMENT_BUCKET = "invoices";
export const MAX_ATTACHMENT_BYTES = 5_000_000;
export const ALLOWED_ATTACHMENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;

export function validateAttachment(file: { name: string; type: string; size: number }) {
  if (!file.name.trim() || file.name.length > 180) throw new Error("Enter a file name of 1 to 180 characters for the attachment.");
  if (!ALLOWED_ATTACHMENT_TYPES.includes(file.type as typeof ALLOWED_ATTACHMENT_TYPES[number])) throw new Error("Choose a PDF, JPG, PNG, or WEBP file for the attachment.");
  if (!Number.isInteger(file.size) || file.size <= 0 || file.size > MAX_ATTACHMENT_BYTES) throw new Error("Choose a non-empty attachment smaller than 5 MB.");
}

export function attachmentKey(workspaceId: string, recordType: "expense" | "purchase", recordId: string, attachmentId: string) {
  return `${workspaceId}/${recordType}/${recordId}/${attachmentId}`;
}

/** A download is allowed only when the member can access the module and the
 * exact object key is attached to a record visible in that workspace. */
export function canAccessAttachment(
  member: { role: string; modules: string[] },
  store: {
    expenses: { attachments?: { key: string }[] }[];
    purchases: { attachments?: { key: string }[] }[];
  },
  key: string,
) {
  const parts = key.split("/");
  if (parts.length !== 4 || !parts.every(Boolean)) return false;
  const [, recordType] = parts;
  if (recordType === "expense") {
    return (member.role === "owner" || member.modules.includes("Expenses")) &&
      store.expenses.some(record => record.attachments?.some(attachment => attachment.key === key));
  }
  if (recordType === "purchase") {
    return (member.role === "owner" || member.modules.includes("Purchases")) &&
      store.purchases.some(record => record.attachments?.some(attachment => attachment.key === key));
  }
  return false;
}

export function canUploadAttachment(
  store: { expenses: { id: string; attachments?: { key: string }[] }[]; purchases: { id: string; attachments?: { key: string }[] }[] },
  workspaceId: string,
  recordType: "expense" | "purchase",
  recordId: string,
  attachmentId: string,
) {
  const records = recordType === "expense" ? store.expenses : store.purchases;
  const key = attachmentKey(workspaceId, recordType, recordId, attachmentId);
  return !records.some(record => record.attachments?.some(attachment => attachment.key === key));
}

/** Owners may remove saved attachments; module members may clean up uploads
 * that never became part of a saved record. */
export function canDeleteAttachment(
  member: { role: string; modules: string[] },
  store: {
    expenses: { attachments?: { key: string }[] }[];
    purchases: { attachments?: { key: string }[] }[];
  },
  workspaceId: string,
  key: string,
) {
  const parts = key.split("/");
  if (parts.length !== 4 || !parts.every(Boolean) || parts[0] !== workspaceId) return false;
  const recordType = parts[1];
  const records = recordType === "expense" ? store.expenses : recordType === "purchase" ? store.purchases : null;
  const moduleName = recordType === "expense" ? "Expenses" : recordType === "purchase" ? "Purchases" : null;
  if (!records || !moduleName || (member.role !== "owner" && !member.modules.includes(moduleName))) return false;
  const attached = records.some(record => record.attachments?.some(attachment => attachment.key === key));
  return !attached || member.role === "owner";
}
