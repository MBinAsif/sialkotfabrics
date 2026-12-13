import { after } from "next/server";
import {
  authorize,
  authenticate,
  snapshot,
  mutate,
  logout,
  deliverEmails,
} from "@/lib/stockwell/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Room for after() work (email delivery) once the response has been sent.
export const maxDuration = 30;
const headers = { "Cache-Control": "no-store" };
function failure(e: unknown) {
  const error = e as {
    status?: number;
    statusCode?: number;
    code?: string;
    reason?: string;
    serverRevision?: number;
  };
  // PostgreSQL errors are infrastructure failures, not invalid credentials.
  const infrastructure = !!error.code && !error.statusCode;
  if (infrastructure)
    console.error("Workspace database request failed:", error.code);
  return Response.json(
    {
      error: infrastructure
        ? "Database unavailable. Check the database configuration and migrations."
        : e instanceof Error
          ? e.message
          : "We could not complete this workspace request. Check the details and try again.",
      // Present only on sync conflicts; lets the client see what the server holds.
      ...(error.reason ? { reason: error.reason } : {}),
      ...(typeof error.serverRevision === "number"
        ? { serverRevision: error.serverRevision }
        : {}),
    },
    {
      status: infrastructure ? 503 : error.statusCode || error.status || 400,
      headers,
    },
  );
}
// Email delivery calls an external API. Run it after the response is sent so a
// slow Resend call never delays (or times out) the sync the user is waiting on.
function sendEmailsAfterResponse() {
  const deliver = async () => {
    try {
      await deliverEmails();
    } catch (e) {
      console.error("deliverEmails failed:", e);
    }
  };
  try {
    after(deliver);
  } catch {
    // Route handlers normally run inside Next's request context. Keep direct
    // handler invocations (such as integration tests) from failing the request.
    void deliver();
  }
}
function sessionHeaders(authHeaders: Headers) {
  const result = new Headers(headers);
  for (const cookie of authHeaders.getSetCookie())
    result.append("Set-Cookie", cookie);
  return result;
}
export async function GET(request: Request) {
  try {
    const { user, headers: authHeaders } = await authorize(request);
    sendEmailsAfterResponse();
    return Response.json(await snapshot(user), {
      headers: sessionHeaders(authHeaders),
    });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    const canonicalURL =
      process.env.BETTER_AUTH_URL || process.env.STOCKWELL_ORIGIN;
    if (!canonicalURL)
      throw Object.assign(
        new Error("Set BETTER_AUTH_URL to this deployment's origin."),
        { status: 503 },
      );
    if (!origin || origin !== new URL(canonicalURL).origin)
      return Response.json(
        { error: "This request came from an unrecognized site. Reload Stockwell and try again." },
        { status: 403 },
      );
    const text = await request.text();
    if (text.length > 50_000_000) throw new Error("This request is too large to process. Choose a smaller file or reduce the amount of data, then try again.");
    const body = JSON.parse(text);
    if (body?.action !== "restore" && text.length > 8_000_000) throw new Error("This request is too large to process. Choose a smaller file or reduce the amount of data, then try again.");
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new Error("The request could not be read. Reload the page and try again.");
    if (["signin", "signup", "team-signup"].includes(body.action)) {
      const { user, headers: authHeaders } = await authenticate(body, request);
      return Response.json(await snapshot(user), {
        headers: sessionHeaders(authHeaders),
      });
    }
    if (body.action === "signout") {
      const authHeaders = await logout(request);
      return Response.json(
        { ok: true },
        {
          headers: sessionHeaders(authHeaders),
        },
      );
    }
    const { user, headers: authHeaders } = await authorize(request);
    const result = await mutate(user, body);
    sendEmailsAfterResponse();
    return Response.json(
      { ...(await snapshot(user)), ...result },
      { headers: sessionHeaders(authHeaders) },
    );
  } catch (e) {
    return failure(e);
  }
}
