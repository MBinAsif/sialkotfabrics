import "./env";
import { writeFileSync } from "node:fs";
import { Client } from "pg";

const [email, summaryId, mode] = process.argv.slice(2);
async function main() {
  if (!email || !summaryId || mode && mode !== "--apply") throw new Error("Usage: tsx scripts/clear-old-notifications.ts <owner-email> <cleanup-summary-id> [--apply]");
  const c = new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:15000});
  await c.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const {rows}=await c.query('SELECT w.id,w.revision,md5(w.store) AS checksum FROM workspaces w JOIN users u ON u.id=w.owner WHERE lower(u.email)=lower($1) FOR UPDATE OF w',[email]);
    if(rows.length!==1)throw new Error("Expected exactly one owned workspace.");
    const w=rows[0];
    const summary=(await c.query('SELECT id,action,"occurredAt" FROM events WHERE workspace=$1 AND id=$2',[w.id,summaryId])).rows[0];
    if(summary?.action!=="Development workspace records cleared")throw new Error("The specified event is not a development cleanup summary.");
    const snapshot=(await c.query('SELECT id,"occurredAt" FROM events WHERE workspace=$1 AND action=$2 AND "occurredAt"<=$3 ORDER BY "occurredAt" DESC LIMIT 1',[w.id,"Development cleanup pre-reset snapshot",summary.occurredAt])).rows[0];
    if(!snapshot || Date.parse(summary.occurredAt)-Date.parse(snapshot.occurredAt)>60000)throw new Error("The matching cleanup recovery snapshot was not found.");
    const keep=[summary.id,snapshot.id];
    const events=(await c.query('SELECT id,"notificationHidden","emailStatus","nextAttempt" FROM events WHERE workspace=$1 ORDER BY id FOR UPDATE',[w.id])).rows;
    const digestSQL="SELECT count(*)::int AS count,md5(COALESCE(string_agg(id || records,'|' ORDER BY id),'')) AS checksum FROM events WHERE workspace=$1";
    const beforeEvents=(await c.query(digestSQL,[w.id])).rows[0];
    const hidden=events.filter(e=>!keep.includes(e.id));
    let recoveryFile: string | undefined;
    if(mode==="--apply") {
      recoveryFile=`/private/tmp/stockwell-notification-visibility-${Date.now()}.json`;
      writeFileSync(recoveryFile,JSON.stringify({workspace:w.id,revision:w.revision,checksum:w.checksum,events,keep}),{mode:0o600,flag:"wx"});
      await c.query('UPDATE events SET "notificationHidden"=TRUE,"emailStatus"=CASE WHEN "emailStatus"=\'sent\' THEN \"emailStatus\" ELSE \'cancelled\' END,"nextAttempt"=253402300799000 WHERE workspace=$1 AND id=ANY($2::text[])',[w.id,hidden.map(e=>e.id)]);
      await c.query('UPDATE events SET "notificationHidden"=FALSE WHERE workspace=$1 AND id=ANY($2::text[])',[w.id,keep]);
      const after=(await c.query('SELECT revision,md5(store) AS checksum FROM workspaces WHERE id=$1',[w.id])).rows[0];
      const afterEvents=(await c.query(digestSQL,[w.id])).rows[0];
      const visible=(await c.query('SELECT id FROM events WHERE workspace=$1 AND "notificationHidden"=FALSE',[w.id])).rows;
      if(after.revision!==w.revision || after.checksum!==w.checksum || JSON.stringify(beforeEvents)!==JSON.stringify(afterEvents) || visible.length!==2 || visible.some(e=>!keep.includes(e.id)))throw new Error("Verification failed; all notification changes rolled back.");
      await c.query("COMMIT");
    } else await c.query("ROLLBACK");
    console.log(JSON.stringify({applied:mode==="--apply",workspace:w.id,kept:keep,cleared:hidden.length,totalEventRecordsPreserved:events.length,storeChecksum:w.checksum,revision:w.revision,recoveryFile}));
  }catch(error){await c.query("ROLLBACK");throw error;}finally{await c.end();}
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Notification cleanup failed");process.exitCode=1;});
