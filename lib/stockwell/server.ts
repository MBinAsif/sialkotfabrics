import { backupChecksum, validateRecoveryBackup, type RecoveryBackup } from "./recovery";
import { validateStore } from "./operation-validation";
import { validateBanks } from "./bank-vouchers";
import { validateAccounts } from "./accounts";
import { validateJournals } from "./journals";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getAuth } from "./auth";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { query, transaction } from "./database";
import { emptyStore, normalizeStore } from "./model";
import { reopenDay } from "./operations";
import { canAccessModule, memberModules, modules, memberStore, verifyChange, prepareSyncChange, parseNotificationReads, type Member } from "./workspace";
export { db } from "./database";
type Row = Record<string, any>;
const row = async (sql: string, ...args: unknown[]) =>
  (await query(sql, args)).rows[0] as Row | undefined;
const all = async (sql: string, ...args: unknown[]) =>
  (await query(sql, args)).rows as Row[];
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function required(value: unknown, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new Error("Required field is missing or too long.");
  return value.trim();
}
function email(value: unknown) {
  const s = required(value).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
    throw new Error("Enter a valid email.");
  return s;
}
export async function authorize(request: Request) {
  const { response, headers } = await getAuth().api.getSession({
    headers: request.headers,
    returnHeaders: true,
    query: { disableCookieCache: true },
  });
  if (!response)
    throw Object.assign(new Error("Sign in to continue."), { status: 401 });
  return { user: response.user, headers };
}
async function workspace(user: Row, lock = false) {
  const w = await row(
    'SELECT workspaces.* FROM workspaces JOIN members ON members.workspace=workspaces.id WHERE members."user"=$1' +
      (lock ? " FOR UPDATE OF workspaces" : ""),
    user.id,
  );
  if (!w) throw new Error("Workspace unavailable.");
  return w;
}
async function member(w: Row, u: Row): Promise<Member> {
  const m = await row(
    'SELECT modules FROM members WHERE workspace=$1 AND "user"=$2',
    w.id,
    u.id,
  );
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: w.owner === u.id ? "owner" : "member",
    modules: JSON.parse(m?.modules || "[]"),
  };
}
function officialSequence(number: string) { return /^(?:INV|PUR)-(\d+)$/.exec(number || ""); }
function draftSequence(number: string) { return /^(SL|PRO)-(\d+)$/.exec(number || ""); }
async function reserveDocumentNumber(workspaceId: string, series: string, prefix: string, changeId: string, documentId: string) {
  const existing = await row("SELECT sequence_no,prefix FROM document_number_reservations WHERE workspace=$1 AND change_id=$2 AND document_id=$3", workspaceId, changeId, documentId);
  if (existing) return `${existing.prefix}-${String(existing.sequence_no).padStart(5, "0")}`;
  // Migration 004 seeds the counters, but the older application does not
  // maintain them. Reconcile against all retained references on every
  // allocation so a missing or stale row cannot reuse a legacy number.
  // mutate() holds the workspace row lock for this transaction, making this
  // high-water check and reservation part of the same serialized write.
  const allocated = await row(`
    WITH number_refs AS (
      SELECT doc->>'number' AS reference
      FROM workspaces w
      CROSS JOIN LATERAL jsonb_array_elements(
        (CASE WHEN jsonb_typeof(w.store::jsonb->'invoices')='array' THEN w.store::jsonb->'invoices' ELSE '[]'::jsonb END) ||
        (CASE WHEN jsonb_typeof(w.store::jsonb->'purchases')='array' THEN w.store::jsonb->'purchases' ELSE '[]'::jsonb END)
      ) AS docs(doc)
      WHERE w.id=$1
      UNION ALL
      SELECT record->>'number'
      FROM deleted_records
      WHERE workspace=$1 AND collection IN ('invoices','purchases')
    ), retained AS (
      SELECT CASE
        WHEN $2='official_bill' THEN substring(reference FROM '^(?:INV|PUR)-([0-9]+)$')::bigint
        WHEN $2='sales_draft' THEN substring(reference FROM '^SL-([0-9]+)$')::bigint
        WHEN $2='purchase_draft' THEN substring(reference FROM '^PRO-([0-9]+)$')::bigint
      END AS sequence_no
      FROM number_refs
      WHERE ($2='official_bill' AND reference ~ '^(INV|PUR)-[0-9]+$')
         OR ($2='sales_draft' AND reference ~ '^SL-[0-9]+$')
         OR ($2='purchase_draft' AND reference ~ '^PRO-[0-9]+$')
    ), high_water AS (
      SELECT GREATEST(
        COALESCE((SELECT MAX(sequence_no) FROM retained), 0),
        COALESCE((SELECT MAX(sequence_no) FROM document_number_reservations WHERE workspace=$1 AND series=$2), 0)
      ) AS sequence_no
    )
    INSERT INTO document_sequences(workspace,series,last_value)
    SELECT $1,$2,sequence_no+1 FROM high_water
    ON CONFLICT(workspace,series) DO UPDATE
      SET last_value=GREATEST(document_sequences.last_value,EXCLUDED.last_value-1)+1
    RETURNING last_value
  `, workspaceId, series);
  const sequence = Number(allocated!.last_value);
  await query("INSERT INTO document_number_reservations(workspace,series,sequence_no,prefix,change_id,document_id,state) VALUES($1,$2,$3,$4,$5,$6,$7)", [workspaceId, series, sequence, prefix, changeId, documentId, series === "official_bill" ? "posted" : "reserved"]);
  return `${prefix}-${String(sequence).padStart(5, "0")}`;
}
function owner(w: Row, u: Row) {
  if (w.owner !== u.id)
    throw Object.assign(new Error("Only the workspace owner can do this."), {
      status: 403,
    });
}
async function event(
  w: Row,
  u: Row,
  module: string,
  action: string,
  records: string,
  id: string = randomUUID(),
  occurredAt = new Date().toISOString(),
  location = "Unavailable",
) {
  await query(
    'INSERT INTO events(id,workspace,actor,module,action,records,"occurredAt","receivedAt",location) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [
      id,
      w.id,
      `${u.name} <${u.email}>`,
      module,
      action,
      records,
      occurredAt,
      new Date().toISOString(),
      location,
    ],
  );
}
export async function recordAudit(user: Row, module: string, action: string, records: string) {
  const w = await workspace(user);
  await event(w, user, module, action, records);
}
export async function snapshot(user: Row) {
  return transaction(async () => {
    await query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    return readSnapshot(user);
  });
}
async function readSnapshot(user: Row) {
  const w = await workspace(user),
    m = await member(w, user);
  return {
    id: w.id,
    name: w.name,
    image: w.image,
    revision: w.revision,
    store: memberStore(normalizeStore(JSON.parse(w.store)), m),
    member: m,
    members:
      m.role === "owner"
        ? (await all(
            'SELECT users.id,users.name,users.email,members.modules FROM users JOIN members ON members."user"=users.id WHERE members.workspace=$1',
            w.id,
          )).map((u): Member => ({
            id: u.id,
            name: u.name,
            email: u.email,
            role: w.owner === u.id ? "owner" : "member",
            modules: JSON.parse(u.modules),
          }))
        : [],
    audit:
      m.role === "owner"
        ? await all(
            'SELECT id,actor,module,action,records,"occurredAt","receivedAt","emailStatus",location FROM events WHERE workspace=$1 AND "notificationHidden"=FALSE ORDER BY "receivedAt" DESC LIMIT 300',
            w.id,
          )
        : [],
    ...parseNotificationReads((await row(
      'SELECT event FROM reads WHERE workspace=$1 AND "user"=$2', w.id, user.id,
    ))?.event || ""),
    emailConfigured: !!(process.env.RESEND_API_KEY && process.env.RESEND_FROM),
  };
}
export async function authenticate(body: Row, request: Request) {
  const publicSignupDisabled =
    process.env.DISABLE_PUBLIC_SIGNUP === "true";
  if (body.action === "signup" && publicSignupDisabled)
    throw Object.assign(new Error("New account signup is currently unavailable."), {
      status: 403,
    });
  const mail = email(body.email);
  if (
    typeof body.password !== "string" ||
    !body.password ||
    body.password.length > 128
  )
    throw new Error("Enter a password of at most 128 characters.");
  const password = body.password;
  const key = "auth:" + mail;
  const now = Date.now();
  const limit = await row(
    `INSERT INTO limits(key,count,expires) VALUES($1,1,$2)
     ON CONFLICT(key) DO UPDATE SET
       count=CASE WHEN limits.expires <= $3 THEN 1 ELSE limits.count+1 END,
       expires=CASE WHEN limits.expires <= $3 THEN $2 ELSE limits.expires END
     RETURNING count`,
    key,
    now + 900000,
    now,
  );
  if (limit!.count > 20)
    throw Object.assign(
      new Error("Too many attempts. Try again in 15 minutes."),
      { status: 429 },
    );
  return transaction(async (client) => {
    const auth = getAuth(client, body.action === "team-signup");
    if (body.action !== "signup" && body.action !== "team-signup") {
      const result = await auth.api.signInEmail({
        body: { email: mail, password },
        headers: request.headers,
        returnHeaders: true,
      });
      await query("DELETE FROM limits WHERE key=$1", [key]);
      return { user: result.response.user, headers: result.headers };
    }
    if (body.action === "team-signup" && !body.invite)
      throw new Error("Open the signup link provided by your workspace owner.");
    const name = required(body.name);
    const storeName = body.invite ? "" : required(body.storeName);
    const invite = body.invite
      ? await row(
          "SELECT * FROM invites WHERE token=$1 AND email=$2 AND expires>$3 FOR UPDATE",
          digest(required(body.invite)),
          mail,
          Date.now(),
        )
      : undefined;
    if (body.invite && !invite)
      throw new Error("Invitation expired or does not match your email.");
    const result = await auth.api.signUpEmail({
      body: { email: mail, password, name },
      headers: request.headers,
      returnHeaders: true,
    });
    const user = result.response.user;
    if (invite) {
      await query(
        'INSERT INTO members(workspace,"user",modules) VALUES($1,$2,$3)',
        [invite.workspace, user.id, invite.modules],
      );
      await query("DELETE FROM invites WHERE token=$1", [invite.token]);
    } else {
      const wid = randomUUID();
      await query(
        "INSERT INTO workspaces(id,name,owner,store) VALUES($1,$2,$3,$4)",
        [wid, storeName, user.id, JSON.stringify(emptyStore())],
      );
      await query(
        'INSERT INTO members(workspace,"user",modules) VALUES($1,$2,$3)',
        [wid, user.id, JSON.stringify(modules)],
      );
    }
    await query("DELETE FROM limits WHERE key=$1", [key]);
    return { user, headers: result.headers };
  });
}
export async function mutate(user: Row, body: Row): Promise<Row> {
  return transaction(async () => {
    const w = await workspace(user, true);
    const location = typeof body.location === "string" && body.location.length <= 120
      ? body.location
      : "Unavailable";
    if (body.action === "sync") {
      const m = await member(w, user);
      if (!Array.isArray(body.changes) || body.changes.length > 100)
        throw new Error("Invalid sync batch.");
      let store = normalizeStore(JSON.parse(w.store)),
        revision = w.revision;
      const accepted: string[] = [];
      for (const c of body.changes) {
        if (c.actorId !== user.id)
          throw Object.assign(
            new Error("Sign in as the user who created these pending changes."),
            { status: 403 },
          );
        if (
          await row(
            "SELECT id FROM events WHERE id=$1 AND workspace=$2",
            c.id,
            w.id,
          )
        ) {
          accepted.push(c.id);
          continue;
        }
        if (body.revision + accepted.length !== revision) {
          // Log why the batch was rejected so a stuck device can be diagnosed
          // from Vercel logs (client revision vs. what the server holds).
          console.warn("sync 409 revision-mismatch", {
            workspace: w.id,
            user: user.id,
            changeId: c.id,
            clientRevision: body.revision,
            acceptedInBatch: accepted.length,
            serverRevision: revision,
          });
          throw Object.assign(
            new Error(
              "Records changed on the server. Export pending changes, then resolve the conflict before retrying.",
            ),
            { status: 409, reason: "revision-mismatch", serverRevision: revision },
          );
        }
        if (!canAccessModule(m, c.module))
          throw Object.assign(
            new Error(
              "Module permission was revoked. Pending records are preserved.",
            ),
            { status: 403 },
          );
        required(c.id);
        required(c.action, 300);
        if (!Number.isFinite(Date.parse(c.occurredAt)))
          throw new Error("Invalid event time.");
        // Use the same schema migration as snapshots and the device cache.
        // Otherwise legacy defaults look like edits in unrelated modules.
        let { store: nextStore, records } = prepareSyncChange(store, c, { actor: m, occurredAt: c.occurredAt, receivedAt: new Date().toISOString(), developmentDeletion: process.env.NODE_ENV === "development" });
        const canonicalBillAliases: Record<string, string[]> = {};
        const historicalMovementIds = new Set(store.movements.map(move => move.id));
        for (const key of ["invoices", "purchases"] as const) {
          const submittedNumbers = new Map(nextStore[key].map(trade => [trade.id, trade.number]));
          const prefix = key === "invoices" ? "INV" : "PUR";
          nextStore[key] = await Promise.all(nextStore[key].map(async trade => {
            const old = store[key].find(item => item.id === trade.id);
            if (trade.status === "draft" && !old) {
              const parsed = draftSequence(trade.number);
              const authoritative = await reserveDocumentNumber(w.id, key === "invoices" ? "sales_draft" : "purchase_draft", key === "invoices" ? "SL" : "PRO", c.id, trade.id);
              return { ...trade, number: authoritative, previousNumbers: parsed && `${parsed[1]}-${parsed[2]}` !== authoritative ? [...new Set([...(trade.previousNumbers || []), trade.number])] : trade.previousNumbers };
            }
            if (trade.status === "posted" && (!old || old.status !== "posted")) {
              if (old?.status === "draft") await query("UPDATE document_number_reservations SET state='retired' WHERE workspace=$1 AND document_id=$2 AND series=$3 AND state='reserved'", [w.id, old.id, key === "invoices" ? "sales_draft" : "purchase_draft"]);
              const parsed = officialSequence(trade.number);
              if (!old || old.status === "draft" || !parsed) {
                const authoritative = await reserveDocumentNumber(w.id, "official_bill", prefix, c.id, trade.id);
                const prior = trade.number && trade.number !== authoritative ? [trade.number] : [];
                canonicalBillAliases[trade.id] = [...new Set([...(trade.previousNumbers || []), ...prior])];
                return { ...trade, number: authoritative, previousNumbers: [...new Set([...(trade.previousNumbers || []), ...prior])] };
              }
            }
            return trade;
          }));
          const retainedDraftIds = new Set(nextStore[key].filter(trade => trade.status === "draft").map(trade => trade.id));
          for (const old of store[key].filter(trade => trade.status === "draft" && !retainedDraftIds.has(trade.id))) await query("UPDATE document_number_reservations SET state='retired' WHERE workspace=$1 AND document_id=$2 AND series=$3 AND state='reserved'", [w.id, old.id, key === "invoices" ? "sales_draft" : "purchase_draft"]);
          const movementType = key === "invoices" ? "Sale" : "Purchase";
          const mappings = new Map<string, string>();
          for (const trade of nextStore[key]) {
            const submittedNumber = submittedNumbers.get(trade.id);
            if (submittedNumber && submittedNumber !== trade.number) mappings.set(submittedNumber, trade.number);
          }
          nextStore.movements = nextStore.movements.map(move => {
            const reference = mappings.get(move.reference);
            return reference && move.type === movementType && !historicalMovementIds.has(move.id)
              ? { ...move, reference }
              : move;
          });
        }
        // Number reservation is authoritative; rerun validation and event summary with canonical references.
        const verified = prepareSyncChange(store, { ...c, store: nextStore }, { actor: m, occurredAt: c.occurredAt, receivedAt: new Date().toISOString(), developmentDeletion: process.env.NODE_ENV === "development", canonicalBillAliases });
        nextStore = verified.store;
        records = verified.records;
        for (const [collection, oldRecords] of Object.entries(store)) {
          const newRecords = (nextStore as unknown as Record<string, unknown>)[collection];
          if (!Array.isArray(oldRecords) || !Array.isArray(newRecords)) continue;
          const retained = new Set(newRecords.map(record => record && typeof record === "object" ? (record as { id?: unknown }).id : undefined));
          for (const record of oldRecords as { id?: unknown }[]) {
            if (typeof record?.id !== "string" || retained.has(record.id)) continue;
            await query("INSERT INTO deleted_records(workspace,change_id,collection,record_id,record,actor,deleted_at) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7) ON CONFLICT DO NOTHING", [w.id, c.id, collection, record.id, JSON.stringify(record), `${user.name} <${user.email}>`, c.occurredAt]);
          }
        }
        await event(w, user, c.module, c.action, records, c.id, c.occurredAt, typeof c.location === "string" && c.location.length <= 120 ? c.location : "Unavailable");
        store = nextStore;
        revision++;
        accepted.push(c.id);
      }
      await query("UPDATE workspaces SET store=$1,revision=$2 WHERE id=$3", [
        JSON.stringify(store),
        revision,
        w.id,
      ]);
      return { accepted, ...await readSnapshot(user) };
    }
    if (body.action === "verify-owner-password") {
      const password = required(body.password, 128);
      const ownerUser = await row('SELECT id FROM users WHERE id=$1', w.owner);
      const account = ownerUser && await row('SELECT password FROM auth_accounts WHERE "userId"=$1 AND "providerId"=$2', w.owner, "credential");
      if (!account?.password || !(await verifyPassword({ hash: account.password, password })))
        throw Object.assign(new Error("Workspace owner password is incorrect."), { status: 403 });
      return { ownerVerified: true };
    }
    if (body.action === "reopen-day") {
      const m = await member(w, user);
      if (m.role !== "owner" && !m.modules.includes("Closing"))
        throw Object.assign(new Error("You do not have permission for Closing."), { status: 403 });
      const password = required(body.password, 128);
      const ownerUser = await row('SELECT id FROM users WHERE id=$1', w.owner);
      const account = ownerUser && await row('SELECT password FROM auth_accounts WHERE "userId"=$1 AND "providerId"=$2', w.owner, "credential");
      if (!account?.password || !(await verifyPassword({ hash: account.password, password })))
        throw Object.assign(new Error("Workspace owner password is incorrect."), { status: 403 });

      const before = normalizeStore(JSON.parse(w.store));
      const ownerActor = { id: w.owner as string, role: "owner" as const };
      const after = reopenDay(before, required(body.closingId), required(body.reason, 2000), ownerActor);
      const occurredAt = new Date().toISOString();
      const records = verifyChange(before, after, "Closing", { actor: ownerActor, occurredAt, receivedAt: occurredAt });
      const updated = await query("UPDATE workspaces SET store=$1,revision=revision+1 WHERE id=$2 AND revision=$3", [JSON.stringify(after), w.id, w.revision]);
      if (updated.rowCount !== 1)
        throw Object.assign(new Error("Workspace changed. Reload and try again."), { status: 409 });
      await event(w, user, "Closing", "Daily close reopened with workspace owner password approval", records, undefined, occurredAt, location);
      return readSnapshot(user);
    }
    if (body.action === "development-reset") {
      if (process.env.NODE_ENV !== "development")
        throw Object.assign(new Error("Development cleanup is available only on the development server."), { status: 403 });
      const m = await member(w, user);
      if (m.role !== "owner")
        throw Object.assign(new Error("Only the workspace admin can clear development records."), { status: 403 });
      if (Array.isArray(body.confirmation) || typeof body.confirmation !== "string" || body.confirmation.length > 200)
        throw new Error("Type the exact workspace name to confirm development cleanup.");
      if (body.confirmation !== w.name)
        throw new Error("Type the exact workspace name to confirm development cleanup.");
      if (body.revision !== w.revision)
        throw Object.assign(new Error("Workspace changed. Reload and review cleanup again."), { status: 409 });
      const before = normalizeStore(JSON.parse(w.store));
      const removed = Object.fromEntries(Object.entries(before).map(([key, value]) => [key, Array.isArray(value) ? value.length : 0]));
      const reason = `Development workspace records cleared by ${user.name} <${user.email}>.`;
      const recovery = { store: before, revision: w.revision, savedAt: new Date().toISOString(), reason };
      const recordedAt = new Date().toISOString();
      await query('INSERT INTO events(id,workspace,actor,module,action,records,"occurredAt","receivedAt",location) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [randomUUID(), w.id, `${user.name} <${user.email}>`, "Settings", "Development cleanup pre-reset snapshot", JSON.stringify(recovery), recordedAt, recordedAt, location]);
      const cleared = emptyStore();
      const resetBase = await readSnapshot(user);
      const revision = w.revision + 1;
      const activeWorkspace = { ...resetBase, revision, store: cleared };
      const updated = await query("UPDATE workspaces SET store=$1,revision=revision+1 WHERE id=$2 AND revision=$3", [JSON.stringify(cleared), w.id, w.revision]);
      if (updated.rowCount !== 1)
        throw Object.assign(new Error("Workspace changed. Reload and review cleanup again."), { status: 409 });
      const summaryAt = new Date().toISOString();
      const summaryId = randomUUID();
      await query('INSERT INTO events(id,workspace,actor,module,action,records,"occurredAt","receivedAt",location) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [summaryId, w.id, `${user.name} <${user.email}>`, "Settings", "Development workspace records cleared", JSON.stringify({ removed, reason }), summaryAt, summaryAt, location]);
      activeWorkspace.audit = [{ id: summaryId, actor: `${user.name} <${user.email}>`, module: "Settings", action: "Development workspace records cleared", records: JSON.stringify({ removed, reason }), occurredAt: summaryAt, receivedAt: summaryAt, emailStatus: "queued", location }, ...activeWorkspace.audit].slice(0, 300);
      return { ...activeWorkspace, workspace: activeWorkspace, queue: [], revision, baseStore: cleared };
    }
    owner(w, user);
    if (body.action === "backup" || body.action === "backup-recovery") {
      const audit = await all('SELECT id,actor,module,action,records,"occurredAt","receivedAt","emailStatus",location,"notificationHidden" FROM events WHERE workspace=$1 ORDER BY "receivedAt" DESC,id DESC', w.id);
      let store = JSON.parse(w.store);
      if (body.action === "backup-recovery") {
        const point = await row("SELECT records FROM events WHERE id=$1 AND workspace=$2 AND action=ANY($3::text[])", required(body.eventId), w.id, ["Pre-restore safety snapshot", "Development cleanup pre-reset snapshot"]);
        if (!point) throw new Error("Recovery point not found.");
        store = JSON.parse(point.records).store;
      }
      const backup = { format: "stockwell-backup" as const, version: 1 as const, workspaceId: w.id, workspaceName: w.name, revision: w.revision, exportedAt: new Date().toISOString(), store, audit: audit as any, checksum: "" };
      backup.checksum = await backupChecksum(backup);
      return { backup };
    }
    if (body.action === "restore") {
      if (body.revision !== w.revision) throw Object.assign(new Error("Workspace changed. Reload and review the restore again."), { status: 409 });
      if (body.confirmation !== w.name) throw new Error("Type the exact workspace name to confirm restore.");
      const reason = required(body.reason, 2000), backup = await validateRecoveryBackup(body.backup, w.id);
      await event(w, user, "Settings", "Pre-restore safety snapshot", JSON.stringify({ store: JSON.parse(w.store), revision: w.revision, savedAt: new Date().toISOString(), reason }), undefined, undefined, location);
      const existingAudit = await all("SELECT id,workspace FROM events WHERE id=ANY($1::text[])", backup.audit.map(a => a.id));
      if (existingAudit.some(a => a.workspace !== w.id)) throw new Error("Backup audit ID belongs to another workspace.");
      const existingIds = new Set(existingAudit.map(a => a.id)), missing = backup.audit.filter(a => !existingIds.has(a.id));
      for (let offset = 0; offset < missing.length; offset += 500) {
        await query(`INSERT INTO events(id,workspace,actor,module,action,records,"occurredAt","receivedAt","emailStatus",location,"notificationHidden")
          SELECT e.id,$1,e.actor,e.module,e.action,e.records,e."occurredAt",e."receivedAt",'sent',COALESCE(e.location,'Unavailable'),COALESCE(e."notificationHidden",FALSE)
          FROM jsonb_to_recordset($2::jsonb) AS e(id text,actor text,module text,action text,records text,"occurredAt" text,"receivedAt" text,location text,"notificationHidden" boolean)`, [w.id, JSON.stringify(missing.slice(offset, offset + 500))]);
      }
      await query("UPDATE workspaces SET store=$1,revision=revision+1 WHERE id=$2", [JSON.stringify(backup.store), w.id]);
      await event(w, user, "Settings", "Backup restored", JSON.stringify({ reason, exportedAt: backup.exportedAt, restoredRevision: backup.revision, previousRevision: w.revision }), undefined, undefined, location);
      return {};
    }
    if (body.action === "approve-offline-expense") {
      if (body.revision !== w.revision) throw Object.assign(new Error("Workspace changed before approval. Reload and review again."), { status: 409 });
      const c = body.change, reason = required(body.reason, 2000);
      if (!c || c.module !== "Expenses" || !await row('SELECT "user" FROM members WHERE workspace=$1 AND "user"=$2', w.id, c.actorId)) throw new Error("Choose a pending expense from a current workspace member.");
      if (await row("SELECT id FROM events WHERE id=$1 AND workspace=$2", c.id, w.id)) throw new Error("This change was already accepted.");
      const { store, records } = prepareSyncChange(JSON.parse(w.store), c, { actor: { id: c.actorId, role: "member" }, occurredAt: c.occurredAt, receivedAt: new Date().toISOString(), allowLateExpense: true });
      await event(w, user, "Expenses", "Approved offline expense", JSON.stringify({ originalActor: c.actorId, reason, records }), required(c.id), c.occurredAt, location);
      await query("UPDATE workspaces SET store=$1,revision=revision+1 WHERE id=$2", [JSON.stringify(store), w.id]);
      return {};
    }
    if (body.action === "import") {
      if (w.revision !== 0)
        throw new Error("Import is available only for a new empty workspace.");
      const store = body.store;
      if (
        !store ||
        store.version !== 1 ||
        Object.keys(emptyStore()).some(
          (k) => k !== "version" && !Array.isArray(store[k]),
        )
      )
        throw new Error("Invalid legacy records.");
      if (store.accounts !== undefined && !Array.isArray(store.accounts)) throw new Error("Invalid account records.");
      if (store.journals !== undefined && !Array.isArray(store.journals)) throw new Error("Invalid journal records.");
      validateStore(store);
      validateAccounts(store);
      validateJournals(store);
      if (store.bankVouchers !== undefined && !Array.isArray(store.bankVouchers)) throw new Error("Invalid bank voucher records.");
      validateBanks(store);
      await query("UPDATE workspaces SET store=$1,revision=1 WHERE id=$2", [
        JSON.stringify(store),
        w.id,
      ]);
      await event(
        w,
        user,
        "Settings",
        "Imported previous browser records",
        "Legacy retail records imported",
        undefined,
        undefined,
        location,
      );
    } else if (body.action === "settings") {
      const name = required(body.name);
      const image = body.image || "";
      if (
        typeof image !== "string" ||
        image.length > 700000 ||
        (image &&
          !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image))
      )
        throw new Error("Choose a PNG, JPEG or WebP image under 500 KB.");
      await query("UPDATE workspaces SET name=$1,image=$2 WHERE id=$3", [
        name,
        image,
        w.id,
      ]);
      await event(
        w,
        user,
        "Settings",
        "Store profile updated",
        `Store name: ${name}; image ${image ? "set" : "removed"}`,
        undefined,
        undefined,
        location,
      );
    } else if (["invite", "add-member"].includes(body.action)) {
      const mail = email(body.email);
      const allowed = validateModules(body.modules);
      if (!allowed.length) throw new Error("Select at least one module for the team member.");
      const existing = await row("SELECT * FROM users WHERE email=$1", mail);
      if (existing)
        throw new Error(
          "This email already has an account. Use a new email for this team member.",
        );
      const token = randomBytes(32).toString("hex");
      await query("DELETE FROM invites WHERE workspace=$1 AND email=$2", [w.id, mail]);
      await query("INSERT INTO invites VALUES($1,$2,$3,$4,$5)", [
        digest(token),
        w.id,
        mail,
        JSON.stringify(allowed),
        Date.now() + 7 * 86400000,
      ]);
      await event(
        w,
        user,
        "Settings",
        "Team member added",
        `${mail}: ${allowed.join(", ")}`,
        undefined,
        undefined,
        location,
      );
      return { invite: token };
    } else if (body.action === "permissions") {
      if (body.user === w.owner)
        throw new Error("Owner access cannot be removed.");
      const allowed = validateModules(body.modules);
      const result = await query(
        'UPDATE members SET modules=$1 WHERE workspace=$2 AND "user"=$3',
        [JSON.stringify(allowed), w.id, body.user],
      );
      if (!result.rowCount) throw new Error("Member not found.");
      await event(
        w,
        user,
        "Settings",
        "Module permissions updated",
        `${body.user}: ${allowed.join(", ")}`,
        undefined,
        undefined,
        location,
      );
    } else if (body.action === "member-password") {
      const target = required(body.user);
      if (target === w.owner) throw new Error("The workspace owner password cannot be changed here.");
      const password = required(body.password, 128);
      if (password.length < 12) throw new Error("Use a password with at least 12 characters.");
      const targetMember = await row(
        'SELECT users.id,users.email FROM users JOIN members ON members."user"=users.id WHERE members.workspace=$1 AND users.id=$2 FOR UPDATE OF users',
        w.id,
        target,
      );
      if (!targetMember) throw new Error("Member not found in this workspace.");
      const result = await query(
        'UPDATE auth_accounts SET password=$1,"updatedAt"=NOW() WHERE "userId"=$2 AND "providerId"=$3',
        [await hashPassword(password), target, "credential"],
      );
      if (!result.rowCount) throw new Error("Member does not have a password login.");
      await query('DELETE FROM auth_sessions WHERE "userId"=$1', [target]);
      await event(
        w,
        user,
        "Settings",
        "Team member password changed by workspace owner",
        targetMember.email,
        undefined,
        undefined,
        location,
      );
    } else if (body.action === "read") {
      let marker = String(body.event || "");
      if (Array.isArray(body.events)) {
        const ids = body.events.filter((id: unknown): id is string => typeof id === "string").slice(0, 300);
        const valid = await all('SELECT id FROM events WHERE workspace=$1 AND id=ANY($2::text[])', w.id, ids);
        await query('INSERT INTO reads VALUES($1,$2,$3) ON CONFLICT(workspace,"user") DO NOTHING', [w.id, user.id, ""]);
        const previous = parseNotificationReads((await row(
          'SELECT event FROM reads WHERE workspace=$1 AND "user"=$2 FOR UPDATE', w.id, user.id,
        ))?.event || "");
        const latest = await all('SELECT id FROM events WHERE workspace=$1 AND "notificationHidden"=FALSE ORDER BY "receivedAt" DESC LIMIT 300', w.id);
        const retained = new Set(latest.map(event => event.id));
        marker = JSON.stringify({ ...previous, readEvents: [...new Set([...previous.readEvents, ...valid.map(event => event.id)])].filter(id => retained.has(id)) });
      }
      await query(
        'INSERT INTO reads VALUES($1,$2,$3) ON CONFLICT(workspace,"user") DO UPDATE SET event=EXCLUDED.event',
        [w.id, user.id, marker],
      );
    } else if (body.action !== "retry-email")
      throw new Error("Unknown action.");
    return {};
  });
}
function validateModules(value: unknown) {
  if (!Array.isArray(value) || value.some((m) => !memberModules.includes(m)))
    throw new Error("Invalid permissions.");
  return [...new Set(value)];
}
export async function logout(request: Request) {
  const result = await getAuth().api.signOut({
    headers: request.headers,
    returnHeaders: true,
  });
  return result.headers;
}
let delivering = false;
export async function deliverEmails() {
  if (delivering || !process.env.RESEND_API_KEY || !process.env.RESEND_FROM)
    return;
  delivering = true;
  try {
    for (const e of await all(
      `WITH due AS (
         SELECT id FROM events WHERE "notificationHidden"=FALSE AND "emailStatus" <> $1 AND "nextAttempt" <= $2 AND action NOT IN ('Pre-restore safety snapshot','Development cleanup pre-reset snapshot')
         ORDER BY "receivedAt" LIMIT 10 FOR UPDATE SKIP LOCKED
       ), claimed AS (
         UPDATE events SET "nextAttempt"=$3 FROM due WHERE events.id=due.id RETURNING events.*
       )
       SELECT claimed.*,users.email,workspaces.name FROM claimed
       JOIN workspaces ON claimed.workspace=workspaces.id JOIN users ON workspaces.owner=users.id`,
      "sent",
      Date.now(),
      Date.now() + 120000,
    )) {
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `stockwell/${e.id}`,
          },
          body: JSON.stringify({
            from: process.env.RESEND_FROM,
            to: [e.email],
            subject: `${e.name}: ${e.action}`,
            text: `${e.actor}\n${e.module}: ${e.action}\nRecords: ${e.records}\nAction time: ${e.occurredAt}\nSynced: ${e.receivedAt}`,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error("Email provider rejected delivery");
        await query("UPDATE events SET \"emailStatus\"='sent' WHERE id=$1", [
          e.id,
        ]);
      } catch {
        await query(
          'UPDATE events SET "emailStatus"=\'retrying\',attempts=attempts+1,"nextAttempt"=$1 WHERE id=$2',
          [
            Date.now() +
              Math.min(3600000, 30000 * 2 ** Math.min(e.attempts, 7)),
            e.id,
          ],
        );
      }
    }
  } finally {
    delivering = false;
  }
}
