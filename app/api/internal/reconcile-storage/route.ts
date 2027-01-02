import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { safeErrorMeta } from "@/lib/auth";
import { PRIVATE_HEADERS } from "@/lib/http";
import { reconcileOrphanedUploads, type StorageBucket } from "@/lib/storage-reconcile";
import { pruneStaleRateLimits } from "@/lib/write-rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const BUCKETS: readonly StorageBucket[] = [
  "restaurant-logos",
  "menu-photos",
  "store-verifications",
  "billing-slips",
];
const DEADLINE_BUDGET_MS = 50_000;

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
    const deadlineMs = Date.now() + DEADLINE_BUDGET_MS;
    const results = [];
    for (const bucket of BUCKETS) {
      const summary = await reconcileOrphanedUploads(bucket, { dryRun, deadlineMs });
      results.push({
        bucket: summary.bucket,
        referencedCount: summary.referencedCount,
        orphanCount: summary.orphanCount,
        removed: summary.removed,
        skippedFolders: summary.skippedFolders,
        incomplete: summary.incomplete,
      });
    }

    let rateLimitsPruned: number | null = dryRun ? 0 : null;
    let rateLimitsPruneFailed = false;
    if (!dryRun) {
      try {
        const pruned = await pruneStaleRateLimits();
        rateLimitsPruned = pruned.deleted;
      } catch (error) {
        rateLimitsPruneFailed = true;
        console.warn("[storage-reconcile]", {
          event: "rate_limits_prune_failed",
          ...safeErrorMeta(error),
        });
      }
    }

    const skippedFolders = results.reduce((sum, item) => sum + item.skippedFolders, 0);
    const incomplete = results.some((item) => item.incomplete);
    const degraded = skippedFolders > 0 || incomplete || rateLimitsPruneFailed;

    console.info("[storage-reconcile]", {
      event: "completed",
      dryRun,
      degraded,
      skippedFolders,
      incomplete,
      rateLimitsPruned,
      results,
    });

    return NextResponse.json(
      {
        success: true,
        dryRun,
        degraded,
        skippedFolders,
        incomplete,
        rateLimitsPruned,
        results,
      },
      { headers: PRIVATE_HEADERS }
    );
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
