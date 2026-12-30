import "server-only";
import { AccessError } from "@/lib/access-error";

// Derive the expected browser-facing origin from the Host header (falling back
// to request.url when Host is absent in unit tests). Never trust arbitrary
// X-Forwarded-Host or X-Forwarded-Proto headers.
export function browserOrigin(request: Request): string | null {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  const host = request.headers.get("host") ?? url.host;
  if (!host || /[/\\@?#,\s]/.test(host)) return null;
  try {
    return new URL(url.protocol + "//" + host).origin;
  } catch {
    return null;
  }
}

// Reject cross-site state-changing browser requests using Fetch Metadata and Origin.
export function assertSameOrigin(request: Request, options?: { requireOrigin?: boolean }): string | null {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") {
    throw new AccessError("แหล่งที่มาของคำขอไม่ถูกต้อง", 403);
  }
  const expected = browserOrigin(request);
  const origin = request.headers.get("origin");
  if (origin !== null) {
    if (!expected || origin !== expected) {
      throw new AccessError("แหล่งที่มาของคำขอไม่ถูกต้อง", 403);
    }
  } else if (options?.requireOrigin) {
    throw new AccessError("แหล่งที่มาของคำขอไม่ถูกต้อง", 403);
  }
  return expected;
}
