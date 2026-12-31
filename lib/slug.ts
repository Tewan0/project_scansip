// Shared slug normalization rule used by onboarding, settings and server validation.
export function formatStoreSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}

export const RESERVED_STORE_SLUGS = new Set([
  "admin",
  "api",
  "app",
  "auth",
  "billing",
  "blog",
  "contact",
  "dashboard",
  "demo",
  "docs",
  "frontdesk",
  "health",
  "help",
  "kitchen",
  "legal",
  "login",
  "logout",
  "menu",
  "onboarding",
  "owner",
  "pricing",
  "privacy",
  "r",
  "register",
  "root",
  "scansip",
  "settings",
  "signup",
  "staff",
  "status",
  "store",
  "stores",
  "support",
  "system",
  "table",
  "tables",
  "terms",
  "workspace",
  "www",
  "static",
  "public",
  "assets",
  "_next",
  "favicon",
  "robots",
  "sitemap",
]);

export function isReservedStoreSlug(slug: string): boolean {
  return RESERVED_STORE_SLUGS.has(formatStoreSlug(slug));
}
