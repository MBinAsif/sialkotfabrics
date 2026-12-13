"use client";
import Image from "next/image";
import styles from "./workspace-header.module.css";
import { nav, type Module } from "@/components/stockwell/navigation";
import { useWorkspace } from "@/lib/stockwell/use-workspace";
import type { Workspace } from "@/lib/stockwell/workspace";
import { isNotificationUnread, recordCollectionLabels } from "@/lib/stockwell/workspace";
import { Bell, ChevronDown, Download, LogOut, RefreshCw, Settings, ShieldAlert, Trash2 } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useEffect, useState, type FormEvent } from "react";
import { Field, Modal } from "@/components/stockwell/ui";
import { useRecoverableState } from "./ui-state-recovery";
type Props = {
  go: (m: Module) => void;
  canAccess: (name: string) => boolean;
  module: Module;
  profileMenu: RefObject<HTMLDetailsElement | null>;
  account: Workspace;
  workspace: ReturnType<typeof useWorkspace>;
  notificationReturn: RefObject<Module>;
  setModule: Dispatch<SetStateAction<Module>>;
  setNotice: Dispatch<SetStateAction<string>>;
};
export function WorkspaceHeader({
  go,
  canAccess,
  module,
  profileMenu,
  account,
  workspace,
  notificationReturn,
  setModule,
  setNotice,
}: Props) {
  const [reviewOpen, setReviewOpen] = useRecoverableState("header.sync-review-open", false);
  const [reviewError, setReviewError] = useState("");
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewActing, setReviewActing] = useState(false);
  const [developmentCleanupOpen, setDevelopmentCleanupOpen] = useRecoverableState("header.development-cleanup-open", false);
  const [developmentCleanupName, setDevelopmentCleanupName] = useState("");
  const [developmentCleanupError, setDevelopmentCleanupError] = useState("");
  const [developmentCleanupBusy, setDevelopmentCleanupBusy] = useState(false);
  const reviewBusy = reviewLoading || reviewActing || workspace.syncing;
  const hasConflict = workspace.review?.conflict || workspace.syncStatus.startsWith("Conflict");
  const needsHelp = hasConflict && workspace.review?.canRecover === false;
  // A rejected or conflicting first change blocks every change behind it.
  const canDropHead = !!workspace.cache?.queue.length && (hasConflict || workspace.syncStatus.startsWith("Review needed"));
  const syncLabel = workspace.syncing ? "Saving changes…"
    : !workspace.cache?.queue.length && !workspace.syncError ? "All changes saved"
    : hasConflict ? "Saved on this device · needs review"
    : workspace.syncStatus.startsWith("Offline") ? "Offline · changes saved on this device"
    : workspace.syncStatus.startsWith("Server unavailable") ? "Waiting for connection · changes saved on this device"
    : workspace.syncStatus.startsWith("Session expired") ? "Sign in again to save online"
    : workspace.syncError ? "Saved on this device · needs review" : "Saving changes…";
  async function runReviewAction(action: () => Promise<unknown>) {
    setReviewActing(true);
    setReviewError("");
    try { await action(); await inspect(); }
    catch (e) { setReviewError(e instanceof Error ? e.message : "The saved change could not be updated. Check your connection and try again."); }
    finally { setReviewActing(false); }
  }
  async function inspect() {
    setReviewError("");
    setReviewLoading(true);
    try { await workspace.inspectPending(); }
    catch (e) { setReviewError(e instanceof Error ? e.message : "Server records could not be checked. Check your connection and retry."); }
    finally { setReviewLoading(false); }
  }
  useEffect(() => {
    if (reviewOpen) void inspect();
  }, [reviewOpen]);
  useEffect(() => {
    if (!workspace.syncNotice) return;
    setNotice(workspace.syncNotice);
    workspace.clearSyncNotice();
  }, [workspace.syncNotice]);
  function openReview() {
    if (profileMenu.current) profileMenu.current.open = false;
    setReviewOpen(true);
  }
  async function clearDevelopmentRecords(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (developmentCleanupBusy || workspace.syncing || workspace.cache?.queue.length) return;
    setDevelopmentCleanupBusy(true);
    setDevelopmentCleanupError("");
    try {
      await workspace.action({ action: "development-reset", confirmation: developmentCleanupName, revision: account.revision });
      setDevelopmentCleanupOpen(false);
      setDevelopmentCleanupName("");
      setNotice("Development records cleared. A pre-cleanup recovery snapshot was added to Notifications & logs.");
    } catch (error) {
      setDevelopmentCleanupError(error instanceof Error ? error.message : "Development records could not be cleared.");
    } finally {
      setDevelopmentCleanupBusy(false);
    }
  }
  const unreadCount = account.member.role === "owner"
    ? account.audit.filter(event => isNotificationUnread(account, event.id)).length
    : 0;
  return (
    <header className="topbar">
      <a
        className="brand"
        href="#"
        onClick={(e) => {
          e.preventDefault();
          go(canAccess("Dashboard") ? "Dashboard" : module);
        }}
      >
        <span className="brand-mark">
          <span>SF</span>
        </span>
        Sialkot Fabrics
      </a>
      <span className="retail-pill">FABRICS</span>
      <nav className="top-navigation" aria-label="Main navigation">
        {nav
          .filter(({ name }) => canAccess(name))
          .map(({ name, label, icon: Icon }) => (
            <button
              key={name}
              className={module === name ? "active" : ""}
              onClick={() => go(name)}
              aria-label={label || name}
              aria-current={module === name ? "page" : undefined}
              title={label || name}
            >
              <Icon size={20} strokeWidth={1.5} />
              <span className="nav-label">{label || name}</span>
            </button>
          ))}
      </nav>
      <details
        className={styles.profileMenu}
        ref={profileMenu}
        onKeyDown={(e) => {
          if (e.key === "Escape" && profileMenu.current)
            profileMenu.current.open = false;
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null))
            e.currentTarget.open = false;
        }}
      >
        <summary className="top-profile" aria-label={`${account.name}${unreadCount ? `, ${unreadCount > 99 ? "99+" : unreadCount} unread` : ""}, profile and navigation${unreadCount ? `, ${unreadCount} unread notifications` : ""}`}>
          <span>{account.name}</span>
          <span className={`profile-orb ${unreadCount ? styles.notificationCounter : ""}`}>
            {unreadCount ? (
              <span aria-hidden="true">{unreadCount > 99 ? "99+" : unreadCount}</span>
            ) : account.image ? (
              <Image src={account.image} alt={account.name} width={33} height={33} unoptimized />
            ) : (
              account.name.slice(0, 1)
            )}
          </span>
          <ChevronDown size={16} />
        </summary>
        <div className={styles.dropdown}>
          <p>
            {account.member.name} · {account.member.role}
          </p>
          <nav className={styles.mobileNavigation} aria-label="Mobile navigation">
            {nav
              .filter(({ name }) => canAccess(name))
              .map(({ name, label, icon: Icon }) => (
                <button
                  key={name}
                  aria-current={module === name ? "page" : undefined}
                  onClick={() => go(name)}
                >
                  <Icon size={18} />
                  {label || name}
                </button>
              ))}
          </nav>
          <button disabled={workspace.syncing} onClick={() => workspace.syncStatus.startsWith("Session expired") ? window.location.assign("/sign-in") : workspace.syncError ? openReview() : void workspace.sync()}>
            <RefreshCw size={16} /> {syncLabel}
            {workspace.cache?.queue.length
              ? ` (${workspace.cache.queue.length})`
              : ""}
          </button>
          {account.member.role === "owner" && (
            <>
              <button
                onClick={() => {
                  notificationReturn.current = module;
                  setModule("Notifications");
                  if (profileMenu.current) profileMenu.current.open = false;
                }}
              >
                <Bell size={16} /> Notifications & logs{" "}
                {unreadCount ? (
                  <span className="badge paid">{unreadCount} unread</span>
                ) : null}
              </button>
              <button
                onClick={() => {
                  setModule("Settings");
                  if (profileMenu.current) profileMenu.current.open = false;
                }}
              >
                <Settings size={16} /> Settings
              </button>
            </>
          )}
          {process.env.NODE_ENV === "development" && account.member.role === "owner" && <button onClick={() => {
            setDevelopmentCleanupError("");
            setDevelopmentCleanupName("");
            setDevelopmentCleanupOpen(true);
            if (profileMenu.current) profileMenu.current.open = false;
          }}><Trash2 size={16} /> Development cleanup</button>}
          <button
            onClick={() =>
              void workspace.signout().catch((e) => setNotice(e.message))
            }
          >
            <LogOut size={16} /> Sign out
          </button>
          {!!workspace.cache?.queue.length && (
            <>
              <button onClick={openReview}>
                <ShieldAlert size={16} /> View device changes
              </button>
            </>
          )}
        </div>
      </details>
      {developmentCleanupOpen && <Modal title="Clear development workspace" eyebrow="DEVELOPMENT ONLY · OWNER ACCESS" close={() => { if (!developmentCleanupBusy) setDevelopmentCleanupOpen(false); }}>
        <p>This clears all workspace business records, including products, stock history, purchases, sales, payments, contacts, expenses, returns, accounts, and settings entries. Workspace users and profile settings stay in place.</p>
        <p>A recovery snapshot and cleanup summary will be added to Notifications &amp; logs. Export a backup first if you may need these records later.</p>
        {workspace.cache?.queue.length ? <p className="form-error" role="alert">Sync or resolve the {workspace.cache.queue.length} pending device change{workspace.cache.queue.length === 1 ? "" : "s"} before cleanup.</p> : null}
        <form onSubmit={clearDevelopmentRecords}>
          <Field label={`Type ${account.name} to confirm`}><input value={developmentCleanupName} onChange={event => setDevelopmentCleanupName(event.target.value)} autoComplete="off" required /></Field>
          {developmentCleanupError && <p className="form-error" role="alert">{developmentCleanupError}</p>}
          <div className="form-foot"><button type="button" className="secondary" disabled={developmentCleanupBusy} onClick={() => setDevelopmentCleanupOpen(false)}>Cancel</button><button className="primary" disabled={developmentCleanupBusy || workspace.syncing || !!workspace.cache?.queue.length || developmentCleanupName !== account.name}>{developmentCleanupBusy ? "Clearing…" : "Clear development records"}</button></div>
        </form>
      </Modal>}
      {reviewOpen && workspace.cache && <Modal className={styles.syncReviewModal} title="Your saved changes" eyebrow="SIALKOT FABRICS" close={() => { if (!reviewActing) setReviewOpen(false); }}>
        <div className={styles.syncReview}>
          <div className={styles.syncReviewBody} tabIndex={0} role="region" aria-label="Sync review details">
            <div className={`${styles.syncReviewAlert} ${!workspace.cache.queue.length ? styles.syncReviewSuccess : ""}`} role="status">
              <ShieldAlert size={20} />
              <div><strong>{workspace.cache.queue.length ? "Your work is safe on this device." : "All changes are saved online."}</strong><p>{workspace.cache.queue.length ? workspace.cache.blockedChangeIds?.length ? `${workspace.cache.blockedChangeIds.length} change${workspace.cache.blockedChangeIds.length === 1 ? "" : "s"} need review. Independent changes are syncing or already saved online; dependent changes stay with the conflict.` : needsHelp ? account.member.role === "owner" ? "A saved change needs your review. Save a copy, then check the details below." : "A saved change needs review. Ask the owner to check it before saving online." : "We save your changes online automatically. If saving is interrupted, you can try again below." : "You can close this window and continue working."}</p></div>
            </div>
            {reviewLoading && <p role="status">Checking your saved changes…</p>}
            {reviewError && <p className="form-error" role="alert">{reviewError}</p>}
            {workspace.review && <div className={styles.syncReviewDetails}>
              <strong>Waiting to save online: {workspace.cache.queue[0]?.action}</strong>
              <p>Saved under: {workspace.cache.queue[0]?.module}</p>
              {!!workspace.review.collections.length && <p>Records changed: {workspace.review.collections.map(key => recordCollectionLabels[key] || key).join(", ")}</p>}
              <div className={styles.syncReviewMessage} role="alert"><strong>What needs fixing</strong><p>{workspace.review.message}</p></div>
              {!workspace.review.candidates.includes(workspace.cache.queue[0]?.module || "") && workspace.review.candidates.map(module => <button key={module} className="secondary" disabled={reviewBusy} onClick={() => void runReviewAction(() => workspace.resolvePending(module))}>Correct module to {module} and sync</button>)}

            </div>}
            <div className={styles.syncReviewStats}><span><b>{workspace.cache.queue.length}</b> changes waiting to save online</span><span><b>{new Set(workspace.cache.queue.map(change => change.module)).size}</b> sections involved</span></div>
            <div className={styles.syncReviewList} aria-label="Pending changes">
              {workspace.cache.queue.slice(0, 20).map((change, index) => <div key={change.id} className={styles.syncReviewItem}><span>#{index + 1}</span><div><strong>{change.action || "Record change"}</strong><small>{change.module} · {new Date(change.occurredAt).toLocaleString("en-PK")}</small></div></div>)}
              {workspace.cache.queue.length > 20 && <small>Showing the first 20 changes. Save a copy to keep a copy of all changes.</small>}
            </div>
          </div>
          <div className={styles.syncReviewActions}>
            <button className="secondary" disabled={reviewActing || !workspace.cache.queue.length} onClick={workspace.exportPending}><Download size={16} /> Save a copy</button>
            {workspace.review?.conflict && workspace.review.canRecover && <button className="secondary" disabled={reviewBusy} onClick={() => void runReviewAction(workspace.recoverPending)}><RefreshCw size={16} /> Merge with latest records</button>}
            <button className="primary" disabled={reviewBusy} onClick={() => { if (workspace.cache?.queue.length) void runReviewAction(() => workspace.sync(true)); else setReviewOpen(false); }}><RefreshCw size={16} /> {workspace.syncing || reviewActing ? "Saving…" : reviewLoading ? "Checking…" : workspace.cache.queue.length ? "Try again" : "Done"}</button>
          </div>
          {canDropHead && <details className={styles.syncReviewOwnerTools}><summary>Skip a blocked change</summary><div className={styles.syncReviewDangerZone}><p>Drop “{workspace.cache.queue[0]?.action || "the first saved change"}” ({workspace.cache.queue[0]?.module})?<small>This removes the first saved change and only the later changes that cannot exist without it. Everything else stays saved on this device. A copy is downloaded first.</small></p><button className={styles.syncReviewDiscard} disabled={reviewBusy} onClick={() => void runReviewAction(workspace.dropHeadChange)}><Trash2 size={16} /> Drop this change</button></div></details>}
          {hasConflict && account.member.role === "owner" && <details className={styles.syncReviewOwnerTools}><summary>Owner recovery options</summary><div className={styles.syncReviewDangerZone}><p>Replace this device’s changes?<small>This deletes the changes waiting to save online. Save a copy first.</small></p><button className={styles.syncReviewDiscard} disabled={reviewBusy} onClick={() => void runReviewAction(workspace.useServer)}><Trash2 size={16} /> Delete device changes</button></div></details>}
        </div>
      </Modal>}
    </header>
  );
}
