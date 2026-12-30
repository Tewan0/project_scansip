import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { safeErrorMeta } from "@/lib/auth";
import { PRIVATE_HEADERS } from "@/lib/http";
import { reconcileOrphanedUploads, type StorageBucket } from "@/lib/storage-reconcile";

export const runtime = "nodejs";
export const maxDuration = 60;

const BUCKETS: readonly StorageBucket[] = ["restaurant-logos", "menu-photos"];

function hashToken(value: string) {
  return createHash("sha256").update(value).digest();
}

function authorizeCron(req: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { success: false, error: "Storage reconciliation cron is not configured" },
      { status: 503, headers: PRIVATE_HEADERS }
    );
  }
  const provided = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  if (!provided || !timingSafeEqual(hashToken(provided), hashToken(secret))) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401, headers: PRIVATE_HEADERS }
    );
  }
  return null;
}

async function handle(req: Request) {
  const denied = authorizeCron(req);
  if (denied) return denied;
  try {
    const dryRun = new URL(req.url).searchParams.get("dryRun") === "true";
    const results = [];
    for (const bucket of BUCKETS) {
      const summary = await reconcileOrphanedUploads(bucket, { dryRun });
      results.push({
        bucket: summary.bucket,
        referencedCount: summary.referencedCount,
        orphanCount: summary.orphanCount,
        removed: summary.removed,
      });
    }
    return NextResponse.json({ success: true, dryRun, results }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    console.error("[storage-reconcile] cron failed:", safeErrorMeta(error));
    return NextResponse.json(
      { success: false, error: "Storage reconciliation failed" },
      { status: 500, headers: PRIVATE_HEADERS }
    );
  }
}

export async function GET(req: Request) {
  return handle(req);
}

export async function POST(req: Request) {
  return handle(req);
}
