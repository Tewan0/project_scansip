// Derive a canonical public app origin for metadata, robots, and sitemap without hardcoding secrets.
export function publicAppOrigin(): string {
  const configured =
    process.env.NEXT_PUBLIC_APP_ORIGIN?.trim() ||
    process.env.APP_ORIGIN?.trim() ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`
      : "");
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Ignore malformed env and fall back to localhost.
    }
  }
  return "http://localhost:3000";
}

// Derive a display prefix for public store links without hardcoding a single deployment hostname.
export function publicStoreUrlPrefix(runtimeHost?: string | null): string {
  const configured = process.env.NEXT_PUBLIC_APP_ORIGIN?.trim();
  if (configured) {
    try {
      return `${new URL(configured).host}/r/`;
    } catch {
      // Ignore malformed env and fall through to runtime host or relative prefix.
    }
  }
  const host = runtimeHost?.trim();
  if (host) return `${host}/r/`;
  return "/r/";
}
