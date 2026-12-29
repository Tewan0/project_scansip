import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { assertSameOrigin } from "@/lib/request-origin";

// GET/HEAD are intentionally absent: Next.js returns 405 without signing out.
export async function POST(request: Request) {
  let origin: string | null = null;
  try {
    origin = assertSameOrigin(request, { requireOrigin: true });
  } catch {
    origin = null;
  }
  if (!origin) {
    return NextResponse.json({ success: false, error: "แหล่งที่มาของคำขอไม่ถูกต้อง กรุณาออกจากระบบผ่านปุ่มในเว็บไซต์" },
      { status: 403, headers: { "Cache-Control": "private, no-store" } });
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    return NextResponse.redirect(new URL("/owner/login", origin), {
      status: 303, headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return NextResponse.json({ success: false, error: "ออกจากระบบไม่สำเร็จ กรุณาลองอีกครั้ง" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
