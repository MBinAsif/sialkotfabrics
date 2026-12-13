const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const dir = mkdtempSync(path.join(tmpdir(), "stockwell-tests-"));
try {
  const compiled = spawnSync(
    process.execPath,
    [
      require.resolve("typescript/bin/tsc"),
      "lib/stockwell/model.ts",
      "lib/stockwell/notification-format.ts",
      "lib/stockwell/downloads.ts",
      "lib/stockwell/ledger-export.ts",
      "lib/stockwell/voucher-register.ts",
      "lib/stockwell/backup.ts",
      "lib/stockwell/backup-archive.ts",
      "lib/stockwell/scanner.ts",
      "lib/stockwell/workspace.ts",
      "lib/stockwell/cache-migrations.ts",
      "lib/stockwell/use-workspace.ts",
      "lib/stockwell/invoice-pdf.ts",
      "lib/stockwell/record-selectors.ts",
      "lib/stockwell/reconciliation.ts",
      "lib/stockwell/reports.ts",
      "lib/stockwell/report-print.ts",
      "lib/stockwell/service-worker.ts",
      "lib/stockwell/service-worker-client.ts",
      "lib/stockwell/attachments.ts",
      "lib/stockwell/attachment-client.ts",
      "--esModuleInterop",
      "--target",
      "ES2022",
      "--module",
      "commonjs",
      "--outDir",
      dir,
      "--skipLibCheck",
    ],
    { stdio: "inherit" },
  );
  if (compiled.status !== 0) process.exitCode = compiled.status || 1;
  else {
    const tests = spawnSync(
      process.execPath,
      [
        "--test",
        "tests/retail.cjs",
        "tests/billing-flow.cjs",
        "tests/backup.cjs",
        "tests/scanner.cjs",
        "tests/permissions.cjs",
        "tests/sync.cjs",
        "tests/sync-edge-cases.cjs",
        "tests/attachments-offline.cjs",
        "tests/accounts.cjs",
        "tests/chart-bank-balances.cjs",
        "tests/journals.cjs",
        "tests/bank-vouchers.cjs",
        "tests/p1.cjs",
        "tests/invoice-pdf.cjs",
        "tests/record-selectors.cjs",
        "tests/report-audit.cjs",
        "tests/reconciliation.cjs",
        "tests/service-worker.cjs",
      ],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          STOCKWELL_TEST_DIR: dir,
          STOCKWELL_MODEL: path.join(dir, "model.js"),
          STOCKWELL_PDF_MODULE: path.join(dir, "invoice-pdf.js"),
          NODE_PATH: path.join(process.cwd(), "node_modules"),
        },
      },
    );
    process.exitCode = tests.status || 0;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
