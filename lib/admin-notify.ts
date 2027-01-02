import "server-only";
import { safeErrorMeta } from "@/lib/auth";
import { formatBaht } from "@/lib/money";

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
  storefrontPhotoCount?: number;
};

export type BillingRequestNotification = {
  id: string;
  storeId: string;
  storeName: string;
  storeSlug: string | null;
  requestedPlan: "starter" | "pro";
  months: number;
  amountCents: number;
  transferRef?: string | null;
  ownerEmail?: string | null;
};

async function sendAdminWebhook(message: string): Promise<void> {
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

export async function notifyAdminNewStore(store: NewStoreNotification): Promise<void> {
  const photoCount =
    typeof store.storefrontPhotoCount === "number"
      ? Math.max(0, store.storefrontPhotoCount)
      : store.hasStorefrontPhoto
        ? 1
        : 0;

  const lines = [
    `[ScanSip] มีร้านใหม่รอตรวจสอบ: ${store.name}`,
    `• Slug: ${store.slug ?? "-"}`,
    ...(store.contactPhone ? [`• เบอร์ติดต่อ: ${store.contactPhone}`] : []),
    ...(store.address ? [`• ที่อยู่: ${store.address}`] : []),
    ...(store.socialUrl ? [`• ลิงก์ร้าน: ${store.socialUrl}`] : []),
    photoCount > 0
      ? `• รูปหน้าร้าน: แนบแล้ว ${photoCount} รูป (ตรวจสอบในหน้า /admin)`
      : `• รูปหน้าร้าน: ยังไม่ได้แนบ`,
    ...(store.ownerEmail ? [`• อีเมลเจ้าของร้าน: ${store.ownerEmail}`] : []),
    `• Store ID: ${store.id}`,
  ];
  await sendAdminWebhook(lines.join("\n"));
}

export async function notifyAdminBillingRequest(
  req: BillingRequestNotification
): Promise<void> {
  const planLabel = req.requestedPlan === "pro" ? "Pro" : "Starter";
  const lines = [
    `[ScanSip] มีสลิปอัปเกรดแพ็กเกจรอตรวจสอบ: ${req.storeName}`,
    `• Slug: ${req.storeSlug ?? "-"}`,
    `• แพ็กเกจ: ${planLabel} (${req.months} เดือน)`,
    `• ยอดโอน: ฿${formatBaht(req.amountCents)}`,
    ...(req.transferRef ? [`• เลขอ้างอิงโอน: ${req.transferRef}`] : []),
    ...(req.ownerEmail ? [`• อีเมลเจ้าของร้าน: ${req.ownerEmail}`] : []),
    `• Request ID: ${req.id} (ตรวจสอบสลิปในหน้า /admin)`,
  ];
  await sendAdminWebhook(lines.join("\n"));
}
