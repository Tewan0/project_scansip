import "server-only";
import { AccessError } from "@/lib/access-error";
import { safeErrorMeta } from "@/lib/auth";

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_TIMEOUT_MS = 5_000;

export function isTurnstileEnabled(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
}

export async function verifyTurnstileToken(token: unknown, remoteIp?: string | null): Promise<void> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return;

  if (typeof token !== "string" || !token.trim() || token.trim().length > 2048) {
    throw new AccessError("กรุณายืนยันตัวตนว่าไม่ใช่บอทก่อนดำเนินการ", 400);
  }

  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", token.trim());
  if (remoteIp?.trim()) {
    form.set("remoteip", remoteIp.trim());
  }

  let res: Response;
  try {
    res = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("Turnstile verification request failed:", safeErrorMeta(error));
    throw new AccessError("ไม่สามารถตรวจสอบการยืนยันตัวตนป้องกันบอทได้ กรุณาลองใหม่", 400);
  }

  if (!res.ok) {
    console.error("Turnstile verification returned non-2xx:", { status: res.status });
    throw new AccessError("ไม่สามารถตรวจสอบการยืนยันตัวตนป้องกันบอทได้ กรุณาลองใหม่", 400);
  }

  let payload: { success?: unknown } | null = null;
  try {
    payload = (await res.json()) as { success?: unknown };
  } catch (error) {
    console.error("Turnstile verification returned invalid JSON:", safeErrorMeta(error));
    throw new AccessError("ไม่สามารถตรวจสอบการยืนยันตัวตนป้องกันบอทได้ กรุณาลองใหม่", 400);
  }

  if (payload?.success !== true) {
    throw new AccessError("การยืนยันตัวตนป้องกันบอทไม่ผ่าน กรุณาลองใหม่อีกครั้ง", 400);
  }
}
