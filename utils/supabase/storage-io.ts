import "server-only";
import { createAdminClient } from "@/utils/supabase/admin";

export type StorageBucket =
  | "menu-photos"
  | "restaurant-logos"
  | "store-verifications"
  | "billing-slips";

export const REMOVE_BATCH_SIZE = 100;

export type StorageListEntry = {
  name: string;
  id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

export async function uploadStorageFile(
  bucket: StorageBucket,
  path: string,
  bytes: Buffer | Uint8Array,
  contentType: string
): Promise<string> {
  const storage = createAdminClient().storage.from(bucket);
  const { error } = await storage.upload(path, bytes, { contentType, upsert: false });
  if (error) throw error;
  return storage.getPublicUrl(path).data.publicUrl;
}

export async function uploadPrivateStorageFile(
  bucket: StorageBucket,
  path: string,
  bytes: Buffer | Uint8Array,
  contentType: string
): Promise<string> {
  const storage = createAdminClient().storage.from(bucket);
  const { error } = await storage.upload(path, bytes, { contentType, upsert: false });
  if (error) throw error;
  return path;
}

export async function createSignedStorageUrl(
  bucket: StorageBucket,
  path: string,
  expiresInSeconds = 300
): Promise<string | null> {
  try {
    const storage = createAdminClient().storage.from(bucket);
    const { data, error } = await storage.createSignedUrl(path, expiresInSeconds);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

export async function removeStoragePaths(bucket: StorageBucket, paths: string[]): Promise<void> {
  if (!paths.length) return;
  const storage = createAdminClient().storage.from(bucket);
  for (let i = 0; i < paths.length; i += REMOVE_BATCH_SIZE) {
    const chunk = paths.slice(i, i + REMOVE_BATCH_SIZE);
    const { error } = await storage.remove(chunk);
    if (error) throw error;
  }
}

export async function listAllStorageEntries(
  bucket: StorageBucket,
  prefix: string,
  pageSize = 1000
): Promise<StorageListEntry[]> {
  const storage = createAdminClient().storage.from(bucket);
  const all: StorageListEntry[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await storage.list(prefix, { limit: pageSize, offset });
    if (error || !Array.isArray(data)) {
      throw error ?? new Error("Storage list failed");
    }
    const page = data as StorageListEntry[];
    all.push(...page);
    if (page.length < pageSize) break;
    offset += page.length;
  }
  return all;
}
