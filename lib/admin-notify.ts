import "server-only";
import { safeErrorMeta } from "@/lib/auth";

const NOTIFY_TIMEOUT_MS = 4_000;

export type NewStoreNotification = {
  id: string;
  name: string;
  slug: string | null;
  contactPhone?: string | null;
  ownerEmail?: string | null;
  address?: string | null;
  socialUrl?: string | null;
  hasStorefrontPhoto?: boolean;
};

export async function notifyAdminNewStore(store: NewStoreNotification): Promise<void> {
  const rawUrl = process.env.ADMIN_NOTIFY_WEBHOOK_URL?.trim();
  if (!rawUrl) return;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch (error) {
    console.error("Admin notify webhook URL is invalid:", safeErrorMeta(error));
    return;
  }

  if (parsed.protocol !== "https:") {
    console.warn("Admin notify webhook skipped: URL must use https://");
    return;
  }

  const lines = [
    `[ScanSip] มีร้านใหม่รอตรวจสอบ: ${store.name}`,
    `• Slug: ${store.slug ?? "-"}`,
    ...(store.contactPhone ? [`• เบอร์ติดต่อ: ${store.contactPhone}`] : []),
    ...(store.address ? [`• ที่อยู่: ${store.address}`] : []),
    ...(store.socialUrl ? [`• ลิงก์ร้าน: ${store.socialUrl}`] : []),
    ...(store.hasStorefrontPhoto ? [`• รูปหน้าร้าน: แนบแล้ว (ตรวจสอบในหน้า /admin)`] : []),
    ...(store.ownerEmail ? [`• อีเมลเจ้าของร้าน: ${store.ownerEmail}`] : []),
    `• Store ID: ${store.id}`,
  ];
  const message = lines.join("\n");

  try {
    const res = await fetch(parsed.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: message, text: message }),
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error("Admin notify webhook returned non-2xx:", { status: res.status });
    }
  } catch (error) {
    console.error("Admin notify webhook failed:", safeErrorMeta(error));
  }
}
