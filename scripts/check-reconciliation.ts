import "./env";
import { Client } from "pg";
import { reconcileWorkspace } from "../lib/stockwell/reconciliation";

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 15000 });
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ");
    const { rows } = await client.query("SELECT id,revision,store FROM workspaces ORDER BY id");
    const through = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    let failed = false;
    for (const row of rows) {
      const result = reconcileWorkspace(JSON.parse(row.store), through);
      console.log(JSON.stringify({ workspace: row.id, revision: row.revision, ...result }));
      if (result.issues.length) failed = true;
    }
    await client.query("COMMIT");
    if (failed) process.exitCode = 1;
  } finally { await client.end(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Reconciliation failed"); process.exitCode = 1; });
