import { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { authorize, snapshot, recordAudit } from "@/lib/stockwell/server";
import { ATTACHMENT_BUCKET, ALLOWED_ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES, attachmentKey, canAccessAttachment, canDeleteAttachment, canUploadAttachment } from "@/lib/stockwell/attachments";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function s3() { return new S3Client({ forcePathStyle: true }); }
function allowed(member: { role: string; modules: string[] }, module: string) {
  return member.role === "owner" || member.modules.includes(module);
}
function policy(body: any) {
  if (!body || !["expense", "purchase"].includes(body.recordType) || typeof body.recordId !== "string" || !body.recordId || typeof body.name !== "string" || typeof body.contentType !== "string" || !Number.isInteger(body.size) || body.size <= 0 || body.size > MAX_ATTACHMENT_BYTES || !(ALLOWED_ATTACHMENT_TYPES as readonly string[]).includes(body.contentType)) throw new Error("Choose a PDF, JPG, PNG, or WEBP attachment smaller than 5 MB, and make sure it is attached to a purchase or expense.");
  if (body.attachmentId !== undefined && (typeof body.attachmentId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.attachmentId))) throw new Error("The attachment could not be identified. Choose the file again and retry.");
}
export async function POST(request: Request) {
  try {
    const { user } = await authorize(request);
    const body = await request.json();
    const snap = await snapshot(user);
    if (body?.action === "restore-backup-attachment") {
      if (snap.member.role !== "owner") return Response.json({ error: "Only the workspace owner can restore attachment files." }, { status: 403 });
      const key = body.key;
      const parts = typeof key === "string" ? key.split("/") : [];
      if (parts.length !== 4 || parts[0] !== snap.id || !["expense", "purchase"].includes(parts[1]) || !parts[2] || !parts[3] || parts[3] === "." || parts[3] === ".." || parts[3].length > 180 || !Number.isInteger(body.size) || body.size <= 0 || body.size > MAX_ATTACHMENT_BYTES || !(ALLOWED_ATTACHMENT_TYPES as readonly string[]).includes(body.contentType) || !/^[a-f0-9]{64}$/.test(body.sha256)) return Response.json({ error: "This backup attachment has invalid workspace, type, size, or integrity details." }, { status: 400 });
      try {
        const current = await s3().send(new GetObjectCommand({ Bucket: ATTACHMENT_BUCKET, Key: key }));
        const bytes = await current.Body?.transformToByteArray();
        if (!bytes || bytes.length !== body.size || createHash("sha256").update(bytes).digest("hex") !== body.sha256 || current.ContentType !== body.contentType) return Response.json({ error: "An existing attachment at this key differs from the backup. Restore stopped to avoid overwriting it." }, { status: 409 });
        return Response.json({ exists: true });
      } catch (error) {
        const status = (error as any)?.$metadata?.httpStatusCode;
        if (status !== 404 && (error as any)?.name !== "NoSuchKey") throw error;
      }
      const uploadUrl = await getSignedUrl(s3(), new PutObjectCommand({ Bucket: ATTACHMENT_BUCKET, Key: key, ContentType: body.contentType, ContentLength: body.size, IfNoneMatch: "*" }), { expiresIn: 900 });
      return Response.json({ uploadUrl, expiresIn: 900 });
    }
    policy(body);
    if ((body.workspaceId !== undefined && body.workspaceId !== snap.id) ||
        (body.actorId !== undefined && body.actorId !== snap.member.id)) {
      return Response.json({ error: "Sign in to the workspace that created this attachment." }, { status: 403 });
    }
    const moduleName = body.recordType === "expense" ? "Expenses" : "Purchases";
    if (!allowed(snap.member, moduleName)) return Response.json({ error: "You do not have access to this module." }, { status: 403 });
    const id = body.attachmentId || randomUUID(), key = attachmentKey(snap.id, body.recordType, body.recordId, id);
    if (!canUploadAttachment(snap.store, snap.id, body.recordType, body.recordId, id)) return Response.json({ error: "This attachment is already saved. Choose the file again." }, { status: 409 });
    const uploadUrl = await getSignedUrl(s3(), new PutObjectCommand({ Bucket: ATTACHMENT_BUCKET, Key: key, ContentType: body.contentType, ContentLength: body.size, IfNoneMatch: "*" }), { expiresIn: 900 });
    return Response.json({ id, key, uploadUrl, expiresIn: 900 });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Attachment upload unavailable." }, { status: 400 }); }
}
export async function GET(request: Request) {
  try {
    const { user } = await authorize(request);
    const url = new URL(request.url), key = url.searchParams.get("key") || "";
    const snap = await snapshot(user);
    if (!key.startsWith(`${snap.id}/`)) return Response.json({ error: "This file belongs to a different workspace. Reload the page and choose a file attached to this workspace." }, { status: 403 });
    if (!canAccessAttachment(snap.member, snap.store, key)) {
      return Response.json({ error: "You do not have access to this attachment." }, { status: 403 });
    }
    if (url.searchParams.get("backup") === "1") {
      if (snap.member.role !== "owner") return Response.json({ error: "Only the workspace owner can include attachment files in a backup." }, { status: 403 });
      const object = await s3().send(new GetObjectCommand({ Bucket: ATTACHMENT_BUCKET, Key: key }));
      const metadata = [...snap.store.expenses, ...snap.store.purchases].flatMap(record => record.attachments || []).find(file => file.key === key);
      if (!object.Body || !metadata || object.ContentLength !== metadata.size || object.ContentType !== metadata.contentType) return Response.json({ error: "An uploaded attachment is missing or does not match its saved details. The complete backup was stopped." }, { status: 409 });
      return new Response(object.Body.transformToWebStream(), { headers: { "Content-Type": "application/octet-stream", "Content-Length": String(object.ContentLength), "Cache-Control": "no-store" } });
    }
    const downloadUrl = await getSignedUrl(s3(), new GetObjectCommand({ Bucket: ATTACHMENT_BUCKET, Key: key }), { expiresIn: 900 });
    return Response.json({ downloadUrl, expiresIn: 900 });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Attachment download unavailable." }, { status: 400 }); }
}
export async function DELETE(request: Request) {
  try {
    const { user } = await authorize(request);
    const body = await request.json();
    const snap = await snapshot(user);
    if (typeof body?.key !== "string" || !canDeleteAttachment(snap.member, snap.store, snap.id, body.key)) return Response.json({ error: "You cannot delete this attachment. Check your module access and whether the file is already attached to a saved record." }, { status: 403 });
    if (body.unreferencedOnly && canAccessAttachment(snap.member, snap.store, body.key)) {
      return Response.json({ error: "This attachment is already referenced by a saved record." }, { status: 409 });
    }
    await s3().send(new DeleteObjectCommand({ Bucket: ATTACHMENT_BUCKET, Key: body.key }));
    await recordAudit(user, body.module === "Purchases" ? "Purchases" : "Expenses", "Attachment deleted", body.key);
    return Response.json({ ok: true });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Attachment deletion unavailable." }, { status: 400 }); }
}
