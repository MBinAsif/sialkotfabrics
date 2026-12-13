import "./env";
import { Client } from "pg";

const email = process.argv[2]?.trim().toLowerCase();
const apply = process.argv.includes("--apply");
const ownerApproved = process.argv.includes("--owner-approved");

async function main() {
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Usage: pnpm exec tsx scripts/delete-account.ts <email> [--apply --owner-approved]");
  }
  if (apply && !ownerApproved) {
    throw new Error("Deletion requires --owner-approved after reviewing the dry run.");
  }

  const connectionString = process.env.DATABASE_MIGRATION_URL
    || process.env.DATABASE_URL_UNPOOLED
    || process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set DATABASE_URL (or DATABASE_MIGRATION_URL) in .env.local.");

  const client = new Client({ connectionString, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT u.id, u.name, u.email, m.workspace, w.name AS workspace_name,
              owner.email AS owner_email,
              EXISTS (SELECT 1 FROM workspaces owned WHERE owned.owner = u.id) AS is_owner,
              COALESCE((
                SELECT json_agg(json_build_object('id', owned.id, 'name', owned.name))
                FROM workspaces owned WHERE owned.owner = u.id
              ), '[]'::json) AS owned_workspaces
       FROM users u
       LEFT JOIN members m ON m."user" = u.id
       LEFT JOIN workspaces w ON w.id = m.workspace
       LEFT JOIN users owner ON owner.id = w.owner
       WHERE lower(u.email) = lower($1)
       FOR UPDATE OF u`,
      [email],
    );

    if (rows.length !== 1) throw new Error(`Expected exactly one account for ${email}; found ${rows.length}. No changes made.`);
    const account = rows[0];
    console.log(JSON.stringify({
      account: { id: account.id, name: account.name, email: account.email },
      workspace: account.workspace ? { id: account.workspace, name: account.workspace_name, owner: account.owner_email, accountIsOwner: account.is_owner } : null,
      ownedWorkspaces: account.owned_workspaces,
      mode: apply ? "DELETE" : "DRY RUN",
    }, null, 2));

    if (account.is_owner) {
      if (apply) throw new Error("This account owns the workspace. Transfer workspace ownership before deleting it.");
      await client.query("ROLLBACK");
      console.log("No changes made. This account owns its workspace; transfer ownership before deleting it.");
      return;
    }

    if (apply) {
      await client.query("DELETE FROM users WHERE id = $1", [account.id]);
      console.log("Account deleted. Cascading auth sessions, credentials, and workspace membership were removed.");
      await client.query("COMMIT");
    } else {
      await client.query("ROLLBACK");
      console.log("Dry run only. No changes made. To delete, rerun with --apply --owner-approved.");
    }
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
