import { NextResponse } from "next/server";
import { db } from "@/db";
import { AccessError, requireUser } from "@/lib/auth";
import { acceptStaffInvitation, declineStaffInvitation } from "@/lib/staff-invitations";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, INVITATION_BODY_BYTES } from "@/lib/request-body";
import { consumeWriteQuota, INVITATION_WRITE_LIMITS, writeErrorResponse } from "@/lib/write-rate-limit";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

async function readInput(req: Request) {
  assertSameOrigin(req);
  const body = await readLimitedJson(req, INVITATION_BODY_BYTES);
  if (!body || typeof body !== "object" || Array.isArray(body) ||
    typeof body.invitationId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.invitationId)) {
    throw new AccessError("ข้อมูลคำเชิญไม่ถูกต้อง", 400);
  }
  return body;
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = await readInput(req);
    if (typeof body.storeId !== "string" || body.storeId.length > 100 || !["cashier", "kitchen"].includes(body.role)) {
      throw new AccessError("ข้อมูลคำเชิญไม่ถูกต้อง", 400);
    }
    await db.transaction((tx) => consumeWriteQuota(tx, "invitations:user:" + user.id, INVITATION_WRITE_LIMITS));
    const data = await acceptStaffInvitation(user, body.invitationId, body.storeId, body.role);
    return NextResponse.json({ success: true, data }, { headers: PRIVATE_HEADERS });
  } catch (error) { return writeErrorResponse(error); }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireUser();
    const body = await readInput(req);
    await db.transaction((tx) => consumeWriteQuota(tx, "invitations:user:" + user.id, INVITATION_WRITE_LIMITS));
    await declineStaffInvitation(user, body.invitationId);
    return NextResponse.json({ success: true }, { headers: PRIVATE_HEADERS });
  } catch (error) { return writeErrorResponse(error); }
}
