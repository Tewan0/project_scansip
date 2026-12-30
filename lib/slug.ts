// Shared slug normalization rule used by onboarding, settings and server validation.
export function formatStoreSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}
