import { timingSafeEqual } from "node:crypto";
import { runNightlyReconciliation } from "@/lib/stockwell/reconciliation-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const actual = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from(`Bearer ${secret || ""}`);
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  try {
    const result = await runNightlyReconciliation();
    if (result.status === "issues") console.error("Nightly reconciliation found discrepancies", result);
    return Response.json(result, { status: result.status === "issues" ? 409 : 200, headers });
  } catch (error) {
    console.error("Nightly reconciliation failed", error instanceof Error ? error.message : "Unknown failure");
    return Response.json({ error: "Reconciliation failed; inspect server logs." }, { status: 500, headers });
  }
}
