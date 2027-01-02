import "server-only";
import { db } from "@/db";
import { menuItems, stores, subscriptionRequests } from "@/db/schema";
import { safeErrorMeta } from "@/lib/auth";
import { extractStoragePath } from "@/utils/supabase/storage";
import {
  listAllStorageEntries,
  REMOVE_BATCH_SIZE,
  removeStoragePaths,
  type StorageBucket,
} from "@/utils/supabase/storage-io";

export type { StorageBucket };
export const DEFAULT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

// Fail-safe reconciliation for abandoned /api/upload files:
// 1. Load live DB references first — abort without deleting anything if DB fails.
// 2. Paginate through all owner folders and objects (>1,000 supported).
// 3. Delete only unreferenced files strictly older than minAgeMs (default 24h) in bounded chunks.
// 4. Respect optional deadlineMs so scheduled runs stop cleanly before function timeout.
export async function reconcileOrphanedUploads(
  bucket: StorageBucket,
  options: { now?: number; minAgeMs?: number; dryRun?: boolean; pageSize?: number; deadlineMs?: number } = {}
) {
  const now = options.now ?? Date.now();
  const minAgeMs = options.minAgeMs ?? DEFAULT_ORPHAN_GRACE_MS;
  const dryRun = options.dryRun ?? false;
  const pageSize = options.pageSize ?? 1000;
  const deadlineMs = options.deadlineMs;
  const pastDeadline = () => deadlineMs !== undefined && Date.now() >= deadlineMs;

  let skippedFolders = 0;
  let incomplete = false;

  if (pastDeadline()) {
    return {
      bucket,
      referencedCount: 0,
      orphanCount: 0,
      removed: 0,
      skippedFolders,
      incomplete: true,
      orphans: [] as string[],
    };
  }

  const referenced = new Set<string>();
  if (bucket === "store-verifications") {
    const livePaths = await db
      .select({
        paths: stores.storefrontPhotoPaths,
        path: stores.storefrontPhotoPath,
      })
      .from(stores);
    for (const row of livePaths) {
      if (Array.isArray(row.paths)) {
        for (const entry of row.paths) {
          if (typeof entry === "string" && entry.trim()) {
            referenced.add(entry.trim());
          }
        }
      }
      if (typeof row.path === "string" && row.path.trim()) {
        referenced.add(row.path.trim());
      }
    }
  } else if (bucket === "billing-slips") {
    const livePaths = await db
      .select({ path: subscriptionRequests.slipPath })
      .from(subscriptionRequests);
    for (const row of livePaths) {
      if (typeof row.path === "string" && row.path.trim()) {
        referenced.add(row.path.trim());
      }
    }
  } else {
    const liveUrls = bucket === "restaurant-logos"
      ? (await db.select({ url: stores.logoUrl }).from(stores)).map((row) => row.url)
      : (await db.select({ url: menuItems.imageUrl }).from(menuItems)).map((row) => row.url);

    for (const url of liveUrls) {
      const path = extractStoragePath(url, bucket);
      if (path) referenced.add(path);
    }
  }

  if (pastDeadline()) {
    return {
      bucket,
      referencedCount: referenced.size,
      orphanCount: 0,
      removed: 0,
      skippedFolders,
      incomplete: true,
      orphans: [] as string[],
    };
  }

  const rootEntries = await listAllStorageEntries(bucket, "", pageSize);

  const orphans: string[] = [];
  for (const folder of rootEntries) {
    if (pastDeadline()) {
      incomplete = true;
      break;
    }
    if (!folder.name || folder.id) continue;
    let files;
    try {
      files = await listAllStorageEntries(bucket, folder.name, pageSize);
    } catch (error) {
      skippedFolders += 1;
      console.warn("[storage-reconcile]", {
        bucket,
        event: "folder_list_failed",
        ...safeErrorMeta(error),
      });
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
    for (let i = 0; i < orphans.length; i += REMOVE_BATCH_SIZE) {
      if (pastDeadline()) {
        incomplete = true;
        break;
      }
      const chunk = orphans.slice(i, i + REMOVE_BATCH_SIZE);
      await removeStoragePaths(bucket, chunk);
      removed += chunk.length;
    }
  }

  return {
    bucket,
    referencedCount: referenced.size,
    orphanCount: orphans.length,
    removed,
    skippedFolders,
    incomplete,
    orphans,
  };
}
