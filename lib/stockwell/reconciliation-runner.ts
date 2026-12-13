import { randomUUID } from "node:crypto";
import { db } from "./database";
import { reconcileWorkspace } from "./reconciliation";
import type { Store } from "./model";

export async function runNightlyReconciliation() {
  const client = await db().connect();
  const id = randomUUID();
  let locked = false, started = false, checked = 0, issueCount = 0;
  const through = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const audit = db();
  try {
    // Transaction-scoped locks also work through transaction-pooling proxies.
    await client.query("BEGIN READ ONLY");
    locked = (await client.query("SELECT pg_try_advisory_xact_lock(7310404) AS locked")).rows[0].locked;
    if (!locked) return { status: "already-running", checked: 0, issueCount: 0 };
    await audit.query("UPDATE reconciliation_runs SET status='failed',finished_at=NOW(),error='Previous run was interrupted' WHERE status='running' AND started_at < NOW() - INTERVAL '10 minutes'");
    await audit.query("INSERT INTO reconciliation_runs(id,business_date,status) VALUES($1,$2,'running')", [id, through]);
    started = true;
    // Bound the run rather than returning a false pass after a function timeout.
    const deadline = Date.now() + 240_000;
    let cursor = "";
    while (true) {
      if (Date.now() > deadline) throw new Error("Reconciliation exceeded its time budget; remaining workspaces were not checked.");
      const { rows } = await client.query("SELECT id,revision,store FROM workspaces WHERE id > $1 ORDER BY id LIMIT 10", [cursor]);
      if (!rows.length) break;
      for (const workspace of rows) {
        let result: ReturnType<typeof reconcileWorkspace> | { status: string; issues: { check: string; detail: string }[] };
        try {
          result = reconcileWorkspace(JSON.parse(workspace.store) as Store, through);
        } catch {
          result = { status: "failed", issues: [{ check: "snapshot-error", detail: "Snapshot could not be reconciled; inspect the saved workspace data." }] };
        }
        await audit.query("INSERT INTO reconciliation_results(run_id,workspace,revision,result) VALUES($1,$2,$3,$4)", [id, workspace.id, workspace.revision, JSON.stringify(result)]);
        checked++;
        issueCount += result.issues.length;
        await audit.query("UPDATE reconciliation_runs SET checked_count=$2,issue_count=$3 WHERE id=$1", [id, checked, issueCount]);
        cursor = workspace.id;
      }
    }
    const status = issueCount ? "issues" : "passed";
    await audit.query("UPDATE reconciliation_runs SET status=$2,finished_at=NOW() WHERE id=$1", [id, status]);
    return { id, through, status, checked, issueCount };
  } catch (error) {
    if (started) await audit.query("UPDATE reconciliation_runs SET status='failed',finished_at=NOW(),error=$2 WHERE id=$1", [id, "Run interrupted; inspect server logs and rerun."]).catch(() => {});
    throw error;
  } finally {
    // End the read-only lock transaction, including on skips and failures.
    let destroy = false;
    try { await client.query("ROLLBACK"); } catch { destroy = true; }
    client.release(destroy);
  }
}
