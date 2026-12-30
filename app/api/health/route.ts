import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { safeErrorMeta } from "@/lib/auth";
import { PRIVATE_HEADERS } from "@/lib/http";
import { createRequestContext, logStructured } from "@/lib/observability";

export const runtime = "nodejs";

const HEALTH_PROBE_TIMEOUT_MS = 3_000;

async function probeDatabase() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const query = Promise.resolve().then(() => db.execute(sql`select 1`));
  // Avoid unhandled rejections if the query fails after the timeout wins.
  query.catch(() => {});
  try {
    await Promise.race([
      query,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Health check timed out")), HEALTH_PROBE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/health");
  const timestamp = new Date().toISOString();
  const headers = { ...PRIVATE_HEADERS, "X-Request-Id": ctx.requestId };

  try {
    await probeDatabase();
    return NextResponse.json(
      { success: true, status: "ok", db: "ok", timestamp },
      { status: 200, headers }
    );
  } catch (error) {
    logStructured("error", "health.db_unavailable", {
      requestId: ctx.requestId,
      route: ctx.route,
      method: ctx.method,
      elapsedMs: Math.max(0, Date.now() - ctx.startedAt),
      ...safeErrorMeta(error),
    });
    return NextResponse.json(
      { success: false, status: "degraded", db: "unavailable", timestamp },
      { status: 503, headers }
    );
  }
}
