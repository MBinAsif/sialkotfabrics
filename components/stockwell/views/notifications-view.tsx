"use client";
import { descriptions, isModuleVisible, type Module } from "@/components/stockwell/navigation";
import { Modal, Table } from "@/components/stockwell/ui";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { useWorkspace } from "@/lib/stockwell/use-workspace";
import { activityRecordSummary } from "@/lib/stockwell/notification-format";
import { isNotificationUnread, type Workspace } from "@/lib/stockwell/workspace";
import { ArrowUpRight, ChevronRight, FileText, X } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { useRecoverableState } from "../ui-state-recovery";

function ViewedNotification({ id, unread, onRead, children }: { id: string; unread: boolean; onRead: (id: string) => void; children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);
  const callback = useRef(onRead);
  callback.current = onRead;
  useEffect(() => {
    if (!unread || !element.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let visible = false;
    const update = () => {
      clearTimeout(timer);
      if (visible && document.visibilityState === "visible") {
        timer = setTimeout(() => callback.current(id), 1000);
      }
    };
    const observer = new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting && entries[0].intersectionRatio >= 0.5;
      update();
    }, { threshold: [0, 0.5] });
    observer.observe(element.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [id, unread]);
  return <div ref={element} className="activity-action">{unread && <span className="eyebrow">Unread</span>}{children}</div>;
}
type ActivityRecord = { collection: string; label: string; id: string; record: Record<string, unknown>; action?: string };

const recordCollections = [
  ["invoices", "Sales bill"], ["purchases", "Purchase bill"], ["products", "Product"],
  ["customers", "Customer"], ["suppliers", "Supplier"], ["expenses", "Expense"],
  ["payments", "Payment"], ["returns", "Return"], ["movements", "Stock movement"],
  ["financialAccounts", "Bank / wallet account"], ["bankVouchers", "Bank voucher"],
  ["journals", "Journal voucher"], ["corrections", "Bill correction"],
  ["walkInLinks", "Customer link"], ["chequeEvents", "Cheque event"], ["dailyCloses", "Daily close"], ["crossCheques", "Forwarded cheque"],
  ["partners", "Partner movement"], ["accounts", "Account"],
] as const;

function changedRecords(workspace: Workspace, records: string): ActivityRecord[] {
  const targets: ActivityRecord[] = [];
  for (const [collection, label] of recordCollections) {
    const startMarker = `${collection}: `;
    const start = records.indexOf(startMarker);
    if (start < 0) continue;
    const contentStart = start + startMarker.length;
    const nextCollection = recordCollections
      .map(([key]) => records.indexOf(`; ${key}: `, contentStart))
      .filter(index => index >= 0)
      .sort((a, b) => a - b)[0];
    const change = records.slice(contentStart, nextCollection ?? records.length).trim();
    const current = (workspace.store[collection] || []) as unknown as Record<string, unknown>[];
    const currentById = new Map(current.flatMap(record => typeof record?.id === "string" ? [[record.id, record] as const] : []));
    for (const [, action, id] of change.matchAll(/(?:^|, )(added|updated) ([^\s,(]+)/g)) {
      const record = currentById.get(id);
      if (record) targets.push({ collection, label, id, record, action });
    }
  }
  return targets;
}

function isLocationField(key: string) {
  return key === "store" || /location/i.test(key);
}

function displayRecordValue(value: unknown, key: string, workspace: Workspace) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string" && /(?:Id|Of)$/.test(key)) {
    const member = workspace.members.find(candidate => candidate.id === value);
    if (member) return member.name || member.email;
    for (const collection of recordCollections) {
      const related = (workspace.store[collection[0]] || []) as unknown as Record<string, unknown>[];
      const match = related.find(candidate => candidate.id === value);
      if (match) return String(match.number || match.name || value);
    }
  }
  return typeof value === "object" ? JSON.stringify(value, (key, entry) => isLocationField(key) ? undefined : entry, 2) : String(value);
}
type Props = {
  workspace: ReturnType<typeof useWorkspace>;
  account: Workspace;
  setNotice: Dispatch<SetStateAction<string>>;
  setModule: Dispatch<SetStateAction<Module>>;
  notificationReturn: RefObject<Module>;
};
export function NotificationsView({
  workspace,
  account,
  setNotice,
  setModule,
  notificationReturn,
}: Props) {
  const [actorFilter, setActorFilter] = useState("All users");
  const [moduleFilter, setModuleFilter] = useState("All modules");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selectedRecord, setSelectedRecord] = useRecoverableState<ActivityRecord | null>("notifications.selected-record", null);
  const pendingReads = useRef(new Set<string>());
  const latest = useRef({ workspace, account });
  latest.current = { workspace, account };
  useEffect(() => {
    let saving = false;
    const interval = setInterval(async () => {
      if (saving || !pendingReads.current.size) return;
      const { workspace, account } = latest.current;
      const events = [...pendingReads.current].filter(id => isNotificationUnread(account, id));
      if (!events.length) { pendingReads.current.clear(); return; }
      saving = true;
      try {
        await workspace.action({ action: "read", events });
        events.forEach(id => pendingReads.current.delete(id));
      } catch { /* Retry after sync finishes or connectivity returns. */ }
      finally { saving = false; }
    }, 1000);
    return () => clearInterval(interval);
  }, []);
  const visibleAudit = account.audit.filter(event => !event.notificationHidden);
  const actors = Array.from(new Set(visibleAudit.map((event) => event.actor))).sort();
  const modules = Array.from(new Set(visibleAudit.map((event) => event.module))).sort();
  const entries = visibleAudit.filter((event) => {
    const date = event.occurredAt.slice(0, 10);
    return (actorFilter === "All users" || event.actor === actorFilter) &&
      (moduleFilter === "All modules" || event.module === moduleFilter) &&
      (!from || date >= from) && (!to || date <= to);
  }).slice().sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id));
  return (
    <section className="settings-page">
      <div className="page-heading">
        <div>
          <h1>Notifications & activity logs</h1>
          <p>Who changed what, and when it synced.</p>
          <button
            onClick={() =>
              void workspace
                .action({
                  action: "read",
                  event: account.audit[0]?.id,
                })
                .catch((e) => setNotice(e.message))
            }
          >
            Mark notifications read
          </button>
        </div>
        <button
          className="icon-button"
          aria-label="Close notifications"
          onClick={() => setModule(notificationReturn.current)}
        >
          <X size={22} />
        </button>
      </div>
      <div className="filters activity-filters">
        <GlassSelect aria-label="Filter activity by user" value={actorFilter} onValueChange={setActorFilter}>
          <option>All users</option>{actors.map((actor) => <option key={actor}>{actor}</option>)}
        </GlassSelect>
        <GlassSelect aria-label="Filter activity by module" value={moduleFilter} onValueChange={setModuleFilter}>
          <option>All modules</option>{modules.map((module) => <option key={module}>{module}</option>)}
        </GlassSelect>
        <label className="field"><span>From date</span><input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></label>
        <label className="field"><span>To date</span><input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
      </div>
      <Table
        key={JSON.stringify([actorFilter, moduleFilter, from, to])}
        headers={["Who", "Module", "Action", "When", "Email"]}
        rows={entries.map((a) => [
          a.actor,
          a.module,
          <ViewedNotification id={a.id} unread={isNotificationUnread(account, a.id)} onRead={id => pendingReads.current.add(id)}>
            <p className="activity-description">{a.action}</p>
            {changedRecords(account, a.records).map(record => {
              const displayId = record.record.number || record.record.name || `ID ${record.id.slice(0, 8)}`;
              const summary = activityRecordSummary(record.record, account.store);
              return <button type="button" key={`${record.collection}:${record.id}`} className="activity-record-link" onClick={() => setSelectedRecord(record)}>
              <FileText size={16} aria-hidden="true" />
              <span><span className="activity-record-kind">{record.label}</span><strong>{String(displayId)}</strong>{summary && <small className="activity-record-summary">{summary}</small>}</span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>;
            })}
            <div className="activity-action-tools">
              {a.module in descriptions && isModuleVisible(a.module) && <button type="button" className="activity-module-link" onClick={() => setModule(a.module as Module)}>View module <ArrowUpRight size={13} aria-hidden="true" /></button>}
            </div>
          </ViewedNotification>,
          <div key={a.id}>
            {new Date(a.occurredAt).toLocaleString()}
            <small>Synced {new Date(a.receivedAt).toLocaleString()}</small>
          </div>,
          a.emailStatus,
        ])}
      />
      {selectedRecord && <Modal
        title={String(selectedRecord.record.number || selectedRecord.record.name || `${selectedRecord.label} · ${selectedRecord.id}`)}
        eyebrow={`ACTIVITY RECORD / ${selectedRecord.label.toUpperCase()}`}
        close={() => setSelectedRecord(null)}
      >
        <p className="form-hint">Current saved record opened directly from the activity entry.</p>
        {(selectedRecord.action === "added" || selectedRecord.action === "updated") && <p>{selectedRecord.label} {selectedRecord.action} in this activity.</p>}
        {process.env.NODE_ENV === "development" && <dl className="activity-record-fields">
          {Object.entries(selectedRecord.record).filter(([key]) => key !== "id" && !isLocationField(key)).map(([key, value]) => <div key={key}>
            <dt>{key.replace(/([A-Z])/g, " $1").replace(/^./, char => char.toUpperCase())}</dt>
            <dd>{displayRecordValue(value, key, account)}</dd>
          </div>)}
        </dl>}
      </Modal>}
    </section>
  );
}
