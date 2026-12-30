import { NextResponse } from "next/server";
import { db } from "@/db";
import { AccessError, requireUser } from "@/lib/auth";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { PRIVATE_HEADERS, UUID_RE } from "@/lib/http";
import { acceptStaffInvitation, declineStaffInvitation } from "@/lib/staff-invitations";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, INVITATION_BODY_BYTES } from "@/lib/request-body";
import { consumeWriteQuota, INVITATION_WRITE_LIMITS, writeErrorResponse } from "@/lib/write-rate-limit";

async function readInput(req: Request) {
  assertSameOrigin(req);
  const body = await readLimitedJson(req, INVITATION_BODY_BYTES);
  if (!body || typeof body !== "object" || Array.isArray(body) ||
    typeof body.invitationId !== "string" || !UUID_RE.test(body.invitationId)) {
    throw new AccessError("ข้อมูลคำเชิญไม่ถูกต้อง", 400);
  }
  return body;
}

export async function POST(req: Request) {
  const ctx = createRequestContext(req, "/api/staff/invitations");
  try {
    const user = await requireUser();
    const body = await readInput(req);
    if (typeof body.storeId !== "string" || body.storeId.length > 100 || !["cashier", "kitchen"].includes(body.role)) {
      throw new AccessError("ข้อมูลคำเชิญไม่ถูกต้อง", 400);
    }
    await db.transaction((tx) => consumeWriteQuota(tx, "invitations:user:" + user.id, INVITATION_WRITE_LIMITS));
    const data = await acceptStaffInvitation(user, body.invitationId, body.storeId, body.role);
    logAuditEvent("staff.invitation_accepted", { requestId: ctx.requestId, storeId: body.storeId, actorId: user.id, targetId: body.invitationId, detail: { role: body.role } });
    return NextResponse.json({ success: true, data }, { headers: PRIVATE_HEADERS });
  } catch (error) { return writeErrorResponse(error, ctx); }
}

export async function DELETE(req: Request) {
  const ctx = createRequestContext(req, "/api/staff/invitations");
  try {
    const user = await requireUser();
    const body = await readInput(req);
    await db.transaction((tx) => consumeWriteQuota(tx, "invitations:user:" + user.id, INVITATION_WRITE_LIMITS));
    await declineStaffInvitation(user, body.invitationId);
    logAuditEvent("staff.invitation_declined", { requestId: ctx.requestId, actorId: user.id, targetId: body.invitationId });
    return NextResponse.json({ success: true }, { headers: PRIVATE_HEADERS });
  } catch (error) { return writeErrorResponse(error, ctx); }
}
