import { existsSync } from "node:fs";

// Shell/deployment values take precedence over local files.
for (const file of [".env.local", ".env"])
  if (existsSync(file)) process.loadEnvFile(file);

// Migration credentials may use a direct connection instead of the runtime pooler.
export function configureMigrationConnection() {
  const migrationURL = process.env.DATABASE_MIGRATION_URL;
  const applicationURL = process.env.DATABASE_URL;
  const unpooledURL = process.env.DATABASE_URL_UNPOOLED;
  // Prefer a distinct direct endpoint for migration work. Some providers use
  // the same endpoint for both variables; in that case retain the application's
  // explicit TLS settings instead of replacing them with conflicting URL options.
  let fallbackURL = applicationURL || unpooledURL;
  if (unpooledURL && applicationURL) {
    try {
      if (new URL(unpooledURL).host !== new URL(applicationURL).host)
        fallbackURL = unpooledURL;
    } catch {
      fallbackURL = applicationURL;
    }
  }
  const connectionURL = migrationURL || fallbackURL;
  if (connectionURL) process.env.DATABASE_URL = connectionURL;
}
