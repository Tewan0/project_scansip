import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { subscriptionRequests } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { requireUser, getAccessForUser, apiError } from "@/lib/auth";
import { PRIVATE_HEADERS } from "@/lib/http";
import { createRequestContext } from "@/lib/observability";
import { reserveUploadQuota, validateImageUpload } from "@/lib/upload-policy";
import { checkBodyHeaders, readLimitedForm, readLimitedJson, UPLOAD_BODY_BYTES, UPLOAD_DELETE_BODY_BYTES } from "@/lib/request-body";
import { WriteRateLimitError, writeErrorResponse } from "@/lib/write-rate-limit";
import {
  deletePrivateStorageFile,
  deleteStorageFile,
  extractStoragePath,
  isValidPrivateStoragePath,
} from "@/utils/supabase/storage";
import {
  createSignedStorageUrl,
  uploadPrivateStorageFile,
  uploadStorageFile,
  type StorageBucket,
} from "@/utils/supabase/storage-io";
import { assertSameOrigin } from "@/lib/request-origin";
import { assertStoreAllowsOwnerDashboardWrite } from "@/lib/store-governance";

const VALID_BUCKETS = new Set<StorageBucket>([
  "menu-photos",
  "restaurant-logos",
  "store-verifications",
  "billing-slips",
]);

function isOnboardingAllowedBucket(bucket: StorageBucket): boolean {
  return bucket === "restaurant-logos" || bucket === "store-verifications";
}

function isPrivateBucket(bucket: StorageBucket): boolean {
  return bucket === "store-verifications" || bucket === "billing-slips";
}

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
    const rawBucket = form.get("bucket") || "menu-photos";
    if (typeof rawBucket !== "string" || !VALID_BUCKETS.has(rawBucket as StorageBucket)) {
      throw new AccessError("ชนิดรูปภาพไม่ถูกต้อง", 400);
    }
    const bucket = rawBucket as StorageBucket;
    if ((access && access.role !== "owner") || (!access && !isOnboardingAllowedBucket(bucket))) {
      throw new AccessError("คุณไม่มีสิทธิ์อัปโหลดรูปภาพ");
    }
    const { file, bytes, extension } = await validateImageUpload(form.get("file"));
    const path = `${user.id}/${randomUUID()}.${extension}`;

    if (isPrivateBucket(bucket)) {
      try {
        await uploadPrivateStorageFile(bucket, path, bytes, file.type);
      } catch {
        throw new AccessError("อัปโหลดรูปไม่สำเร็จ กรุณาลองอีกครั้ง", 503);
      }
      const signedUrl = await createSignedStorageUrl(bucket, path, 600);
      return NextResponse.json(
        { success: true, path, signedUrl, url: signedUrl },
        { status: 201, headers: PRIVATE_HEADERS }
      );
    }

    let url: string;
    try {
      url = await uploadStorageFile(bucket, path, bytes, file.type);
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
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new AccessError("ข้อมูลที่ส่งไม่ถูกต้อง", 400);
    }
    const payload = body as Record<string, unknown>;
    const rawBucket = payload.bucket || "restaurant-logos";
    if (typeof rawBucket !== "string" || !VALID_BUCKETS.has(rawBucket as StorageBucket)) {
      throw new AccessError("ชนิดรูปภาพไม่ถูกต้อง", 400);
    }
    const bucket = rawBucket as StorageBucket;
    if (!access && !isOnboardingAllowedBucket(bucket)) {
      throw new AccessError("คุณไม่มีสิทธิ์ลบรูปภาพ");
    }

    if (isPrivateBucket(bucket)) {
      const targetPath = payload.path !== undefined ? payload.path : payload.url;
      if (typeof targetPath !== "string") {
        throw new AccessError("ข้อมูลที่ส่งไม่ถูกต้อง", 400);
      }
      if (!isValidPrivateStoragePath(targetPath, user.id)) {
        throw new AccessError("คุณไม่มีสิทธิ์ลบรูปภาพนี้");
      }
      if (bucket === "billing-slips") {
        if (!access) {
          throw new AccessError("คุณไม่มีสิทธิ์ลบรูปภาพ");
        }
        const referenced = await db
          .select({ id: subscriptionRequests.id })
          .from(subscriptionRequests)
          .where(
            and(
              eq(subscriptionRequests.storeId, access.store.id),
              eq(subscriptionRequests.slipPath, targetPath)
            )
          )
          .limit(1);
        if (referenced.length > 0) {
          throw new AccessError("ไม่สามารถลบสลิปที่แนบกับคำขอแล้วได้", 409);
        }
      }
      return NextResponse.json(
        { success: await deletePrivateStorageFile(targetPath, bucket, user.id) },
        { headers: PRIVATE_HEADERS }
      );
    }

    if (typeof payload.url !== "string") {
      throw new AccessError("ข้อมูลที่ส่งไม่ถูกต้อง", 400);
    }
    const path = extractStoragePath(payload.url, bucket);
    if (!path?.startsWith(user.id + "/")) throw new AccessError("คุณไม่มีสิทธิ์ลบรูปภาพนี้");
    return NextResponse.json(
      { success: await deleteStorageFile(payload.url, bucket, user.id) },
      { headers: PRIVATE_HEADERS }
    );
  } catch (error) { return apiError(error, ctx); }
}
