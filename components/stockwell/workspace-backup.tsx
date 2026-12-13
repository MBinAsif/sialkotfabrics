"use client";
import { useEffect, useState } from "react";
import { readRecoveryFile, type RecoveryBackup } from "@/lib/stockwell/recovery";
import type { Change } from "@/lib/stockwell/workspace";
import type { Cache } from "@/lib/stockwell/workspace";
import { BACKUP_REMINDER, backupDue, backupKey, downloadRecovery, downloadBackup, downloadCompleteBackup, readCompleteBackupArchive, restoreBackupAttachments } from "@/lib/stockwell/backup";
import { Modal } from "./ui";

const isRecoveryPoint = (event: { action: string }) =>
  event.action === "Pre-restore safety snapshot" || event.action === "Development cleanup pre-reset snapshot";

export function WorkspaceBackup({ cache, settings, action }: { cache: Cache; settings: boolean; action: (body: unknown) => Promise<any> }) {
  const [restore, setRestore] = useState<RecoveryBackup | null>(null);
  const [restoreFiles, setRestoreFiles] = useState<Map<string, Uint8Array>>(new Map());
  const [confirmation, setConfirmation] = useState(""), [reason, setReason] = useState("");
  const [pending, setPending] = useState<{ change: Change; revision: number } | null>(null), [approvalReason, setApprovalReason] = useState("");
  const [points, setPoints] = useState(cache.workspace.audit.filter(isRecoveryPoint));
  const [due, setDue] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const key = backupKey(cache.workspace.id, cache.workspace.member.id);
  useEffect(() => {
    const check = () => {
      try { setDue(backupDue(localStorage.getItem(key), localStorage.getItem(`${key}.snooze`))); }
      catch { setDue(true); }
    };
    check();
    const timer = window.setInterval(check, 60000);
    window.addEventListener("focus", check);
    window.addEventListener("storage", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("storage", check);
    };
  }, [key]);
  function postpone() {
    if (busy) return;
    try { localStorage.setItem(`${key}.snooze`, String(Date.now() + BACKUP_REMINDER)); }
    catch { /* Remind again on the next check if storage is unavailable. */ }
    setDue(false);
  }
  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await downloadCompleteBackup(cache);
      setDue(false);
      setNotice("Complete ZIP backup download requested. Keep the ZIP and its files safe.");
      try {
        localStorage.setItem(key, String(Date.now()));
        localStorage.removeItem(`${key}.snooze`);
      } catch { setNotice("Download requested. This browser could not save the reminder date."); }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The backup could not be prepared. Check your connection and available storage, then try again.");
    } finally { setBusy(false); }
  }
  const controls = <div className="backup-controls">
    <div className="backup-copy">
      <p>The complete ZIP backup includes synced business records, team details, the full server audit history, and uploaded attachment files. The Excel workbook is a data export with a lossless record snapshot; it does not include attachment binaries. Account passwords and sessions are not exported or restored.</p>
      <p>Weekly reminders run while this app is open on this browser. If postponed, we remind you again in one hour until you request a download.</p>
      {cache.queue.length > 0 && <p>Sync {cache.queue.length} pending changes first. If blocked, export pending changes from the sync controls; they stay on this device.</p>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="backup-actions">
      <button className="primary" disabled={busy || !!cache.queue.length} onClick={() => void save()}>{busy ? "Preparing complete backup…" : "Download full backup (.zip)"}</button>
      <button className="secondary-button" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await downloadBackup(cache); setNotice("Excel data export download requested. It does not include attachment files."); } catch (e) { setError(e instanceof Error ? e.message : "The export could not be prepared. Check your connection and available storage, then try again."); } finally { setBusy(false); } }}>Download Excel data (.xlsx)</button>
    </div>
  </div>;
  return <>
    {settings && <div className="backup-settings-shell"><section className="panel backup-panel"><div className="backup-panel-head"><div><h2>Excel export & weekly backup</h2><p>Keep a complete, restorable copy of your workspace.</p></div><span className="backup-status">Weekly</span></div>{controls}{notice && <p className="backup-notice" role="status">{notice}</p>}</section>
    {settings && <section className="panel"><h2>Validated restore</h2><p>Review a backup before restoring. Full ZIP backups restore uploaded attachment files before business records. Restoring replaces business records, retains audit history, and saves the current records as a recovery point. Team permissions and login accounts remain unchanged.</p>
      <label className="field mb-2"><span>Choose a full ZIP backup, JSON backup, or Excel snapshot</span><input type="file" accept=".zip,.json,.xlsx" disabled={busy} onChange={async e => { const file = e.target.files?.[0]; setRestore(null); setRestoreFiles(new Map()); setConfirmation(""); setError(""); if (!file) return; setBusy(true); try { if (/\.zip$/i.test(file.name)) { const full = await readCompleteBackupArchive(file, cache.workspace.id); setRestore(full.backup); setRestoreFiles(full.files); } else setRestore(await readRecoveryFile(file, cache.workspace.id)); } catch (err) { setError(err instanceof Error ? err.message : "This file could not be read as a Stockwell backup. Choose a ZIP, JSON, or Excel backup file and try again."); } finally { setBusy(false); } }} /></label>
      {restore && <form onSubmit={async e => { e.preventDefault(); setBusy(true); setError(""); try { await restoreBackupAttachments(restore, restoreFiles); await action({ action: "restore", revision: cache.revision, backup: restore, confirmation, reason }); setRestore(null); setRestoreFiles(new Map()); setNotice("Backup restored. Previous records retained in a recovery point."); } catch (err) { setError(err instanceof Error ? err.message : "The backup could not be restored. Check the review details and your connection, then try again."); } finally { setBusy(false); } }}>
        <p>Backup from {restore.exportedAt} · revision {restore.revision} · {restore.store.invoices.length} bills · {restore.store.purchases.length} purchases · {restore.audit.length} audit events · {restoreFiles.size} attachment files.</p>
        <label className="field"><span>Type workspace name: {cache.workspace.name}</span><input value={confirmation} onChange={e => setConfirmation(e.target.value)} required /></label><label className="field"><span>Restore reason</span><textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={2000} required /></label><button className="primary" disabled={busy || !!cache.queue.length || confirmation !== cache.workspace.name || !reason.trim()}>Restore reviewed backup</button>
      </form>}
      {error && <p className="form-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      <h3 >Recovery points</h3><button className="secondary mt-2" disabled={busy} onClick={async () => { setBusy(true); try { const data = await action({ action: "backup" }); setPoints(data.backup.audit.filter(isRecoveryPoint)); } catch (e) { setError(e instanceof Error ? e.message : "Recovery points could not be loaded. Check your connection and try again."); } finally { setBusy(false); } }}>Load all recovery points</button>
      {points.map(point => <div key={point.id}><span>{point.receivedAt}</span><button className="link" disabled={busy} onClick={async () => { setBusy(true); try { const data = await action({ action: "backup-recovery", eventId: point.id }); downloadRecovery(data.backup); } catch (e) { setError(e instanceof Error ? e.message : "The recovery point could not be downloaded. Check your connection and available storage."); } finally { setBusy(false); } }}>Download recovery point</button></div>)}
    </section>}
    <section className="panel"><h2>Review late offline expenses</h2><p>Staff can export a preserved pending-change file. Review its first expense change and approve it only when its revision matches current records.</p><input type="file" accept=".json" disabled={busy} onChange={async e => { setPending(null); const file = e.target.files?.[0]; if (!file) return; try { const data = JSON.parse(await file.text()); if (data.workspace?.id !== cache.workspace.id || data.queue?.[0]?.module !== "Expenses") throw new Error("Choose a pending expense file for this workspace."); setPending({ change: data.queue[0], revision: data.revision }); } catch (err) { setError(err instanceof SyntaxError ? "This file is not valid JSON. Choose the pending-expense file exported from this workspace." : err instanceof Error ? err.message : "This file could not be read. Choose the pending-expense file exported from this workspace."); } }} />
      {pending && <form onSubmit={async e => { e.preventDefault(); setBusy(true); setError(""); try { await action({ action: "approve-offline-expense", revision: pending.revision, change: pending.change, reason: approvalReason }); setPending(null); setNotice("Offline expense approved. Staff can retry sync to acknowledge the preserved change."); } catch (err) { setError(err instanceof Error ? err.message : "The expense could not be approved. Confirm the file is current and enter an approval reason, then try again."); } finally { setBusy(false); } }}><p>Original actor {pending.change.actorId} · created {pending.change.occurredAt} · revision {pending.revision}</p><pre className="audit-details">{JSON.stringify(pending.change.store.expenses.filter(e => !cache.workspace.store.expenses.some(old => old.id === e.id)), null, 2)}</pre><label className="field"><span>Approval reason</span><textarea value={approvalReason} onChange={e => setApprovalReason(e.target.value)} required maxLength={2000} /></label><button className="primary" disabled={busy || pending.revision !== cache.revision || !approvalReason.trim()}>Approve reviewed expense</button></form>}
    </section></div>}
    {due && <Modal eyebrow="SIALKOT FABRICS / BACKUP" title="Your weekly backup is due" close={postpone}>
      {controls}
      <div className="backup-reminder-footer">
        <button className="secondary-button" disabled={busy} onClick={postpone}>Remind me in one hour</button>
        <p>The browser may ask where to save the file. If you cancel the download, use the export button in Settings to try again.</p>
      </div>
    </Modal>}
  </>;
}
