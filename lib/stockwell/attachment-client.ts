"use client";

import { validateAttachment } from "./attachments";
import type { Attachment } from "./model";

type RecordType = "expense" | "purchase";
type PendingAttachment = Attachment & {
  recordType: RecordType;
  recordId: string;
  pendingId: string;
};
type QueueEntry = {
  pendingId: string;
  workspaceId: string;
  actorId: string;
  recordType: RecordType;
  recordId: string;
  attachment: Attachment;
  uploaded?: Attachment;
  file: File;
};

const queueKey = "stockwell.pending-attachments";
const dbName = "stockwell-attachments";
const storeName = "files";
const activeRetries = new Map<string, Promise<PendingAttachment[]>>();
let queueMutationTail: Promise<void> = Promise.resolve();

function mutateQueue<T>(operation: () => T | Promise<T>): Promise<T> {
  const run = () => typeof navigator.locks?.request === "function"
    ? navigator.locks.request("stockwell-attachment-queue", operation)
    : operation();
  const pending = queueMutationTail.then(run, run);
  queueMutationTail = pending.then(() => undefined, () => undefined);
  return pending;
}

function readQueue(): Omit<QueueEntry, "file">[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(queueKey) || "[]");
    if (!Array.isArray(value)) throw new Error("Saved offline attachments could not be read. Export a recovery copy before clearing this device’s saved data.");
    return value as Omit<QueueEntry, "file">[];
  } catch {
    throw new Error("Offline attachment queue could not be read. Preserve browser data and contact support before clearing site storage.");
  }
}

function writeQueue(queue: Omit<QueueEntry, "file">[]) {
  localStorage.setItem(queueKey, JSON.stringify(queue));
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Your browser could not open local attachment storage. Check that site data is allowed, then try again."));
  });
}

async function storeFile(id: string, file: File) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(storeName, "readwrite").objectStore(storeName).put(file, id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error || new Error("This file could not be saved for upload. Check the browser's available storage, then try again."));
  });
  db.close();
}

async function readFile(id: string): Promise<File> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, "readonly").objectStore(storeName).get(id);
    request.onsuccess = () => {
      db.close();
      if (request.result instanceof File) resolve(request.result);
      else reject(new Error("The saved file is no longer available on this device. Choose and attach the file again."));
    };
    request.onerror = () => { db.close(); reject(request.error || new Error("The saved file could not be read from this device. Choose and attach it again.")); };
  });
}

async function removeFile(id: string) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(storeName, "readwrite").objectStore(storeName).delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error || new Error("The local attachment copy could not be removed. Check browser storage and try again."));
  });
  db.close();
}

async function uploadNow(file: File, recordType: RecordType, recordId: string, attachmentId?: string, identity?: { workspaceId: string; actorId: string }): Promise<Attachment> {
  validateAttachment(file);
  const metadata = await fetch("/api/attachments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recordType, recordId, name: file.name, contentType: file.type, size: file.size, attachmentId, ...identity }),
  });
  const policy = await metadata.json();
  if (!metadata.ok) throw new Error(policy.error || "The file could not be prepared for upload. Check your access and connection, then try again.");
  const upload = await fetch(policy.uploadUrl, { method: "PUT", headers: { "Content-Type": file.type, "If-None-Match": "*" }, body: file });
  if (!upload.ok) throw new Error("The file could not be uploaded. Check your connection and try again; the purchase or expense has not been saved.");
  return { id: attachmentId || policy.id, key: policy.key, name: file.name, contentType: file.type, size: file.size, status: "uploaded", uploadedAt: new Date().toISOString() };
}

export async function uploadAttachment(file: File, recordType: RecordType, recordId: string, identity?: { workspaceId: string; actorId: string }): Promise<Attachment> {
  validateAttachment(file);
  if (navigator.onLine) return uploadNow(file, recordType, recordId, undefined, identity);

  const pendingId = crypto.randomUUID();
  const attachment: Attachment = { id: pendingId, key: `pending/${pendingId}`, name: file.name, contentType: file.type, size: file.size, status: "pending" };
  await storeFile(pendingId, file);
  try {
    if (!identity?.workspaceId || !identity.actorId) throw new Error("Sign in to the original workspace before saving this attachment.");
    await mutateQueue(() => {
      const queue = readQueue();
      if (queue.some(entry => entry.pendingId === pendingId)) return;
      writeQueue([...queue, { pendingId, workspaceId: identity.workspaceId, actorId: identity.actorId, recordType, recordId, attachment }]);
    });
  } catch (error) {
    await removeFile(pendingId);
    throw error;
  }
  return attachment;
}

/** Keep the uploaded object and saved record in one client-side failure unit. */
export async function uploadAndSaveAttachment(
  file: File,
  recordType: RecordType,
  recordId: string,
  save: (attachment: Attachment) => Promise<void>,
  identity?: { workspaceId: string; actorId: string },
) {
  const attachment = await uploadAttachment(file, recordType, recordId, identity);
  try {
    await save(attachment);
    return attachment;
  } catch (error) {
    if (attachment.status === "uploaded") {
      if (!(error instanceof TypeError)) await deleteAttachment(attachment.key, true).catch(() => undefined);
    } else await acknowledgeAttachmentQueue([attachment.id]).catch(() => undefined);
    throw error;
  }
}

async function retryAttachmentQueueOnce(queue: Omit<QueueEntry, "file">[]): Promise<PendingAttachment[]> {
  if (!navigator.onLine) return [];
  const completed: PendingAttachment[] = [];
  for (const entry of queue) {
    try {
      let attachment = entry.uploaded;
      if (!attachment) {
        const file = await readFile(entry.pendingId);
        attachment = await uploadNow(file, entry.recordType, entry.recordId, entry.pendingId, { workspaceId: entry.workspaceId, actorId: entry.actorId });
        // Persist the uploaded key before handing it to the workspace save. If
        // that save fails, the next retry can reuse the object instead of
        // uploading another copy.
        await mutateQueue(() => writeQueue(readQueue().map(item => item.pendingId === entry.pendingId ? { ...item, uploaded: attachment } : item)));
      }
      completed.push({ ...attachment, recordType: entry.recordType, recordId: entry.recordId, pendingId: entry.pendingId });
    } catch {
      // Keep failed entries queued for the next online event or page load.
    }
  }
  return completed;
}

export function retryAttachmentQueue(onCompleted?: (completed: PendingAttachment[]) => Promise<void>, identity?: { workspaceId: string; actorId: string }): Promise<PendingAttachment[]> {
  if (!identity) return Promise.reject(new Error("Sign in to the workspace that created the queued attachments."));
  const scope = JSON.stringify([identity.workspaceId, identity.actorId]);
  const active = activeRetries.get(scope);
  if (active) return active;
  const run = async () => {
    const queue = readQueue();
    const eligible = queue.filter(item => item.workspaceId === identity.workspaceId && item.actorId === identity.actorId);
    if (!eligible.length) return [];
    const completed = await retryAttachmentQueueOnce(eligible);
    if (completed.length && onCompleted) await onCompleted(completed);
    return completed;
  };
  const coordinated = typeof navigator.locks?.request === "function"
    ? navigator.locks.request("stockwell-attachment-retry", run)
    : run();
  const pending = coordinated.finally(() => { activeRetries.delete(scope); });
  activeRetries.set(scope, pending);
  return pending;
}

/** Remove local copies only after their uploaded metadata has been saved to the workspace cache. */
export async function acknowledgeAttachmentQueue(pendingIds: string[]) {
  const ids = new Set(pendingIds);
  await mutateQueue(() => {
    const queue = readQueue();
    writeQueue(queue.filter(entry => !ids.has(entry.pendingId)));
  });
  await Promise.all(pendingIds.map(removeFile));
}

export async function attachmentDownloadUrl(key: string): Promise<string> {
  const response = await fetch(`/api/attachments?key=${encodeURIComponent(key)}`);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "The attachment could not be opened. Check your access and connection, then try again.");
  return body.downloadUrl;
}

export async function deleteAttachment(key: string, unreferencedOnly = false) {
  const response = await fetch("/api/attachments", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, unreferencedOnly, module: key.includes("/purchase/") ? "Purchases" : "Expenses" }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "The attachment could not be deleted. Check your owner access and connection, then try again.");
}
