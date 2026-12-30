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
