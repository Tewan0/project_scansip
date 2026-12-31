import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { categories, chatRateLimits, menuItems } from "@/db/schema";
import { AccessError } from "@/lib/auth";
import { withCustomerSession, customerError } from "@/lib/customer-session";
import { answerMenuQuestion, CustomerAiError, validateMessages } from "@/lib/customer-ai";
import { CHAT_BODY_BYTES, readLimitedJson } from "@/lib/request-body";
import { effectiveDailyAiLimit } from "@/lib/store-governance";

class AiDisabledError extends AccessError {
  constructor() {
    super("ร้านนี้ยังไม่ได้เปิดใช้งานผู้ช่วย AI", 403);
  }
}

export const runtime = "nodejs";
// Includes both database phases plus the bounded 20-second provider request.
export const maxDuration = 45;

// Questions per store per Bangkok day: the main guard on Gemini spend. Set CHAT_DAILY_STORE_LIMIT
// (whole number 1-100000) on the deployment to change it; anything else keeps 100.
function dailyStoreLimit() {
  const raw = process.env.CHAT_DAILY_STORE_LIMIT?.trim();
  const value = raw && /^\d+$/.test(raw) ? Number(raw) : NaN;
  return value >= 1 && value <= 100000 ? value : 100;
}

export async function POST(req: Request) {
  const requestId = randomUUID();
  const startedAt = Date.now();
  let stage = "read_request";
  function mark(next: string) {
    stage = next;
    console.info("[customer-chat]", { requestId, stage, elapsedMs: Date.now() - startedAt });
  }
  mark(stage);
  try {
    const body = await readLimitedJson(req, CHAT_BODY_BYTES);
    if (!body || typeof body !== "object") throw new AccessError("ข้อมูลคำถามไม่ถูกต้อง", 400);
    const messages = validateMessages(body.messages);
    const input = { storeSlug: body.storeSlug, tableNumber: body.tableNumber,
      sessionToken: req.headers.get("authorization")?.replace(/^Bearer /, "") };
    mark("session_and_menu");
    const menu = await withCustomerSession(input, async (tx, table, store) => {
      const storeDailyLimit = effectiveDailyAiLimit(store, dailyStoreLimit());
      if (storeDailyLimit === 0) throw new AiDisabledError();
      if (!process.env.GEMINI_AI_API_KEY?.trim()) throw new AccessError("ผู้ช่วย AI ยังไม่เปิดใช้งาน กรุณาเลือกเมนูหรือเรียกพนักงานได้ตามปกติ", 503);
      const now = new Date();
      // Lock order is store -> table -> counters. No external requests inside the transaction.
      const limits = [
        { id: `table:${table.id}`, windowKey: createHash("sha256").update(table.currentSessionToken!).digest("hex"), max: 40, cooldown: true },
        { id: `store:${table.storeId}`, windowKey: now.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" }), max: storeDailyLimit, cooldown: false },
      ];
      for (const limit of limits) {
        const [previous] = await tx.select().from(chatRateLimits).where(eq(chatRateLimits.id, limit.id)).for("update");
        const sameWindow = previous?.windowKey === limit.windowKey;
        if (sameWindow && previous.count >= limit.max) throw new AccessError(limit.cooldown ? "ถึงจำนวนคำถามของโต๊ะรอบนี้แล้ว กรุณาสอบถามพนักงาน" : "ผู้ช่วย AI ใช้ครบจำนวนคำถามของร้านวันนี้แล้ว กรุณาสอบถามพนักงาน", 429);
        if (sameWindow && limit.cooldown && now.getTime() - previous.lastUsedAt.getTime() < 5000) throw new AccessError("กรุณารอ 5 วินาทีก่อนถามอีกครั้ง", 429);
        const values = { windowKey: limit.windowKey, count: sameWindow ? previous.count + 1 : 1, lastUsedAt: now };
        if (previous) await tx.update(chatRateLimits).set(values).where(eq(chatRateLimits.id, limit.id));
        else await tx.insert(chatRateLimits).values({ id: limit.id, ...values });
      }
      const items = await tx.select({ id: menuItems.id, name: menuItems.name, description: menuItems.description, price: menuItems.price, isAvailable: menuItems.isAvailable, categoryId: menuItems.categoryId })
        .from(menuItems).where(and(eq(menuItems.storeId, table.storeId), eq(menuItems.isAvailable, true))).orderBy(asc(menuItems.name), asc(menuItems.id)).limit(80);
      // Category names let the AI answer "something sweet" when descriptions are thin.
      const names = new Map((await tx.select({ id: categories.id, name: categories.name }).from(categories)
        .where(eq(categories.storeId, table.storeId))).map((category) => [category.id, category.name]));
      return items.map(({ categoryId, ...item }) => ({ ...item, category: categoryId ? names.get(categoryId) ?? null : null }));
    }, true);
    mark("provider");
    const data = await answerMenuQuestion(messages, menu, requestId);
    // A table may close while the provider is answering. Discard that old-round answer.
    mark("session_recheck");
    await withCustomerSession(input, async () => undefined);
    mark("complete");
    return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.warn("[customer-chat]", { requestId, stage, elapsedMs: Date.now() - startedAt,
      status: error instanceof AccessError ? error.status : 500,
      code: error instanceof CustomerAiError ? error.code : "CHAT_REQUEST_FAILED" });
    if (error instanceof AiDisabledError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 403, headers: { "Cache-Control": "private, no-store", "X-Request-Id": requestId, "X-Chat-Request-Id": requestId } }
      );
    }
    const response = customerError(error, { requestId, route: "/api/customer/chat", method: req.method, startedAt });
    response.headers.set("X-Chat-Request-Id", requestId);
    return response;
  }
}
