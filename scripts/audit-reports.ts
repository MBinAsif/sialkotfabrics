import "./env";
import { Client } from "pg";
import { auditReportTables } from "../lib/stockwell/report-audit";

async function main() {
  const c=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:15000});
  await c.connect();
  try {
    await c.query("BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ");
    const {rows}=await c.query("SELECT id,revision,store FROM workspaces ORDER BY id");
    const through=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Karachi",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
    for(const row of rows){
      const result=auditReportTables(JSON.parse(row.store),through);
      console.log(JSON.stringify({workspace:row.id,revision:row.revision,through,...result}));
      if(result.issues.length)process.exitCode=1;
    }
    await c.query("COMMIT");
  }finally{await c.end();}
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Report audit failed");process.exitCode=1;});
