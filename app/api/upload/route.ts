import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { AccessError } from "@/lib/access-error";
import { requireUser, getAccessForUser, apiError } from "@/lib/auth";
import { PRIVATE_HEADERS } from "@/lib/http";
import { createRequestContext } from "@/lib/observability";
import { reserveUploadQuota, validateImageUpload } from "@/lib/upload-policy";
import { checkBodyHeaders, readLimitedForm, readLimitedJson, UPLOAD_BODY_BYTES, UPLOAD_DELETE_BODY_BYTES } from "@/lib/request-body";
import { WriteRateLimitError, writeErrorResponse } from "@/lib/write-rate-limit";
import { deleteStorageFile, extractStoragePath } from "@/utils/supabase/storage";
import { uploadStorageFile, type StorageBucket } from "@/utils/supabase/storage-io";
import { assertSameOrigin } from "@/lib/request-origin";
import { assertStoreAllowsOwnerDashboardWrite } from "@/lib/store-governance";

export async function POST(req: Request) {
  const ctx = createRequestContext(req, "/api/upload");
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const access = await getAccessForUser(user);
    if (access && access.role !== "owner") throw new AccessError("คุณไม่มีสิทธิ์อัปโหลดรูปภาพ");
    if (access) assertStoreAllowsOwnerDashboardWrite(access.store);
    checkBodyHeaders(req, "multipart/form-data", UPLOAD_BODY_BYTES);
    // Reserve before reading multipart data; malformed/failed attempts also count.
    // Commit before contacting Storage so parallel uploads cannot overshoot.
    await reserveUploadQuota(user.id, Boolean(access));
    const form = await readLimitedForm(req);
    const bucket = form.get("bucket") || "menu-photos";
    if (bucket !== "menu-photos" && bucket !== "restaurant-logos") throw new AccessError("ชนิดรูปภาพไม่ถูกต้อง", 400);
    if ((access && access.role !== "owner") || (!access && bucket !== "restaurant-logos")) throw new AccessError("คุณไม่มีสิทธิ์อัปโหลดรูปภาพ");
    const { file, bytes, extension } = await validateImageUpload(form.get("file"));
    const path = `${user.id}/${randomUUID()}.${extension}`;
    let url: string;
    try {
      url = await uploadStorageFile(bucket as StorageBucket, path, bytes, file.type);
    } catch {
      throw new AccessError("อัปโหลดรูปไม่สำเร็จ กรุณาลองอีกครั้ง", 503);
    }
    // Deletion happens only after saving the record or an explicit authorized DELETE.
    return NextResponse.json({ success: true, url, path }, { status: 201, headers: PRIVATE_HEADERS });
  } catch (error) {
    if (error instanceof WriteRateLimitError) {
      return writeErrorResponse(error, ctx);
    }
    return apiError(error, ctx);
  }
}

export async function DELETE(req: Request) {
  const ctx = createRequestContext(req, "/api/upload");
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const access = await getAccessForUser(user);
    if (access && access.role !== "owner") throw new AccessError("คุณไม่มีสิทธิ์ลบรูปภาพ");
    if (access) assertStoreAllowsOwnerDashboardWrite(access.store);
    const body = await readLimitedJson(req, UPLOAD_DELETE_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.url !== "string") {
      throw new AccessError("ข้อมูลที่ส่งไม่ถูกต้อง", 400);
    }
    const bucket = body.bucket || "restaurant-logos";
    if (bucket !== "menu-photos" && bucket !== "restaurant-logos") throw new AccessError("ชนิดรูปภาพไม่ถูกต้อง", 400);
    if (!access && bucket !== "restaurant-logos") throw new AccessError("คุณไม่มีสิทธิ์ลบรูปภาพ");
    const path = extractStoragePath(body.url, bucket);
    if (!path?.startsWith(user.id + "/")) throw new AccessError("คุณไม่มีสิทธิ์ลบรูปภาพนี้");
    return NextResponse.json({ success: await deleteStorageFile(body.url, bucket, user.id) }, { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error, ctx); }
}
