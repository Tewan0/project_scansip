import "server-only";
import { db } from "@/db";
import { menuItems, stores } from "@/db/schema";
import { extractStoragePath } from "@/utils/supabase/storage";
import { listAllStorageEntries, removeStoragePaths, type StorageBucket } from "@/utils/supabase/storage-io";

export type { StorageBucket };
export const DEFAULT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

// Fail-safe reconciliation for abandoned /api/upload files:
// 1. Load live DB references first — abort without deleting anything if DB fails.
// 2. Paginate through all owner folders and objects (>1,000 supported).
// 3. Delete only unreferenced files strictly older than minAgeMs (default 24h) in bounded chunks.
export async function reconcileOrphanedUploads(
  bucket: StorageBucket,
  options: { now?: number; minAgeMs?: number; dryRun?: boolean; pageSize?: number } = {}
) {
  const now = options.now ?? Date.now();
  const minAgeMs = options.minAgeMs ?? DEFAULT_ORPHAN_GRACE_MS;
  const dryRun = options.dryRun ?? false;
  const pageSize = options.pageSize ?? 1000;

  const liveUrls = bucket === "restaurant-logos"
    ? (await db.select({ url: stores.logoUrl }).from(stores)).map((row) => row.url)
    : (await db.select({ url: menuItems.imageUrl }).from(menuItems)).map((row) => row.url);

  const referenced = new Set<string>();
  for (const url of liveUrls) {
    const path = extractStoragePath(url, bucket);
    if (path) referenced.add(path);
  }

  const rootEntries = await listAllStorageEntries(bucket, "", pageSize);

  const orphans: string[] = [];
  for (const folder of rootEntries) {
    if (!folder.name || folder.id) continue;
    let files;
    try {
      files = await listAllStorageEntries(bucket, folder.name, pageSize);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.name) continue;
      const fullPath = `${folder.name}/${file.name}`;
      if (referenced.has(fullPath)) continue;
      const stamp = file.updated_at || file.created_at;
      const parsedTime = stamp ? Date.parse(stamp) : NaN;
      // Never delete an object whose timestamp cannot be verified as older than grace window.
      if (!Number.isFinite(parsedTime) || now - parsedTime < minAgeMs) continue;
      orphans.push(fullPath);
    }
  }

  let removed = 0;
  if (!dryRun && orphans.length) {
    await removeStoragePaths(bucket, orphans);
    removed = orphans.length;
  }

  return { bucket, referencedCount: referenced.size, orphanCount: orphans.length, removed, orphans };
}
