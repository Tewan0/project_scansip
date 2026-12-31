import "server-only";
import { AccessError } from "@/lib/access-error";
import { safeErrorMeta } from "@/lib/auth";
import { MAX_STOREFRONT_PHOTOS } from "@/lib/image-upload";
import { removeStoragePaths, type StorageBucket } from "@/utils/supabase/storage-io";
export {
  uploadStorageFile,
  uploadPrivateStorageFile,
  createSignedStorageUrl,
  removeStoragePaths,
  listAllStorageEntries,
  type StorageBucket,
  type StorageListEntry,
} from "@/utils/supabase/storage-io";

const SAFE_PRIVATE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;

export function extractStoragePath(url: string | null | undefined, bucket: StorageBucket = "restaurant-logos") {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin) return null;
    const prefix = `/storage/v1/object/public/${bucket}/`;
    if (!parsed.pathname.startsWith(prefix)) return null;
    const path = decodeURIComponent(parsed.pathname.slice(prefix.length));
    if (path.split("/").some((part) => !part || part === "." || part === "..")) return null;
    return path;
  } catch { return null; }
}

export function validateImageUrl(value: unknown, bucket: StorageBucket, ownerId: string, existing?: string | null) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new AccessError("รูปภาพไม่ถูกต้อง", 400);
  if (value === existing) return value;
  const path = extractStoragePath(value, bucket);
  if (!path?.startsWith(ownerId + "/")) throw new AccessError("กรุณาอัปโหลดรูปภาพด้วยบัญชีของร้านนี้", 400);
  return value;
}

export async function deleteStorageFile(url: string | null | undefined, bucket: StorageBucket, ownerId: string) {
  const path = extractStoragePath(url, bucket);
  // Legacy shared folders are retained: never delete a path supplied by another store.
  if (!path?.startsWith(ownerId + "/")) return false;
  try {
    await removeStoragePaths(bucket, [path]);
    return true;
  } catch (error) {
    console.error("Storage cleanup failed:", safeErrorMeta(error));
    return false;
  }
}

export function isValidPrivateStoragePath(path: string, ownerId: string): boolean {
  if (!path || !ownerId || path.length > 300) return false;
  if (!path.startsWith(`${ownerId}/`)) return false;
  const segments = path.split("/");
  if (segments.length !== 2) return false;
  const [prefix, filename] = segments;
  if (prefix !== ownerId) return false;
  if (!filename || filename === "." || filename === "..") return false;
  if (!SAFE_PRIVATE_FILENAME_RE.test(filename)) return false;
  return true;
}

export function validatePrivateStoragePath(
  value: unknown,
  ownerId: string,
  existing?: string | null
): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new AccessError("รูปภาพหน้าร้านไม่ถูกต้อง", 400);
  if (value === existing) return value;
  if (!isValidPrivateStoragePath(value, ownerId)) {
    throw new AccessError("กรุณาอัปโหลดรูปหน้าร้านด้วยบัญชีของร้านนี้", 400);
  }
  return value;
}

export function resolveStorefrontPhotoPaths(store: {
  storefrontPhotoPaths?: readonly string[] | null;
  storefrontPhotoPath?: string | null;
}): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(store.storefrontPhotoPaths)) {
    for (const entry of store.storefrontPhotoPaths) {
      if (typeof entry !== "string") continue;
      const trimmed = entry.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      result.push(trimmed);
      if (result.length >= MAX_STOREFRONT_PHOTOS) break;
    }
  }
  if (result.length === 0 && typeof store.storefrontPhotoPath === "string") {
    const legacy = store.storefrontPhotoPath.trim();
    if (legacy) result.push(legacy);
  }
  return result;
}

export function validatePrivateStoragePaths(
  value: unknown,
  ownerId: string,
  existing: readonly string[] = []
): string[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new AccessError("รายการรูปหน้าร้านไม่ถูกต้อง", 400);
  }
  if (value.length > MAX_STOREFRONT_PHOTOS * 4) {
    throw new AccessError(`อัปโหลดรูปหน้าร้านได้สูงสุด ${MAX_STOREFRONT_PHOTOS} รูป`, 400);
  }
  const existingSet = new Set(existing);
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const existingMatch = typeof entry === "string" && existingSet.has(entry) ? entry : null;
    const validated = validatePrivateStoragePath(entry, ownerId, existingMatch);
    if (!validated || seen.has(validated)) continue;
    seen.add(validated);
    result.push(validated);
    if (result.length > MAX_STOREFRONT_PHOTOS) {
      throw new AccessError(`อัปโหลดรูปหน้าร้านได้สูงสุด ${MAX_STOREFRONT_PHOTOS} รูป`, 400);
    }
  }
  return result;
}

export async function deletePrivateStorageFile(
  path: string | null | undefined,
  bucket: StorageBucket,
  ownerId: string
): Promise<boolean> {
  if (!path || !isValidPrivateStoragePath(path, ownerId)) return false;
  try {
    await removeStoragePaths(bucket, [path]);
    return true;
  } catch (error) {
    console.error("Private storage cleanup failed:", safeErrorMeta(error));
    return false;
  }
}
