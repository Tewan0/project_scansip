import { redirect } from "next/navigation";
import { MAX_LEGACY_TABLE_NUMBER } from "@/lib/table-settings";

export default async function CustomerStorePage({
  params,
  searchParams,
}: {
  params: Promise<{ storeSlug: string }>;
  searchParams: Promise<{ table?: string }>;
}) {
  const { storeSlug } = await params;
  const { table } = await searchParams;
  const encodedSlug = encodeURIComponent(storeSlug);
  const validTable = typeof table === "string" && /^\d{1,2}$/.test(table) && Number(table) >= 1 && Number(table) <= MAX_LEGACY_TABLE_NUMBER
    ? String(Number(table))
    : "1";

  redirect(`/r/${encodedSlug}/table/${validTable}`);
}
