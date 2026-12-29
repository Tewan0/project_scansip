import "server-only";
import { db } from "@/db";
import { menuItems, stores } from "@/db/schema";
import { createAdminClient } from "@/utils/supabase/admin";
import { extractStoragePath } from "@/utils/supabase/storage";

export type StorageBucket = "menu-photos" | "restaurant-logos";
export const DEFAULT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

type StorageEntry = {
  name: string;
  id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

// Fail-safe reconciliation for abandoned /api/upload files:
// 1. Load live DB references first — abort without deleting anything if DB fails.
// 2. Delete only unreferenced files strictly older than minAgeMs (default 24h).
export async function reconcileOrphanedUploads(
  bucket: StorageBucket,
  options: { now?: number; minAgeMs?: number; dryRun?: boolean } = {}
) {
  const now = options.now ?? Date.now();
  const minAgeMs = options.minAgeMs ?? DEFAULT_ORPHAN_GRACE_MS;
  const dryRun = options.dryRun ?? false;

  const liveUrls = bucket === "restaurant-logos"
    ? (await db.select({ url: stores.logoUrl }).from(stores)).map((row) => row.url)
    : (await db.select({ url: menuItems.imageUrl }).from(menuItems)).map((row) => row.url);

  const referenced = new Set<string>();
  for (const url of liveUrls) {
    const path = extractStoragePath(url, bucket);
    if (path) referenced.add(path);
  }

  const storage = createAdminClient().storage.from(bucket);
  const { data: rootEntries, error: rootError } = await storage.list("", { limit: 1000 });
  if (rootError || !Array.isArray(rootEntries)) {
    throw rootError ?? new Error("Storage list failed");
  }

  const orphans: string[] = [];
  for (const folder of rootEntries as StorageEntry[]) {
    if (!folder.name || folder.id) continue;
    const { data: files, error: folderError } = await storage.list(folder.name, { limit: 1000 });
    if (folderError || !Array.isArray(files)) continue;
    for (const file of files as StorageEntry[]) {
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
    const { error: removeError } = await storage.remove(orphans);
    if (removeError) throw removeError;
    removed = orphans.length;
  }

  return { bucket, referencedCount: referenced.size, orphanCount: orphans.length, removed, orphans };
}
