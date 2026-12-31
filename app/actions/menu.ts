"use server";

import { revalidatePath } from "next/cache";
import { AccessError } from "@/lib/access-error";
import { requireStoreAccess } from "@/lib/auth";
import { deleteMenuItemForStore, updateMenuItemFromFormForStore } from "@/lib/services/menu";
import { assertStoreAllowsOwnerDashboardWrite } from "@/lib/store-governance";
import { WriteRateLimitError } from "@/lib/write-rate-limit";

export async function deleteMenuItem(menuItemId: string) {
  try {
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    await deleteMenuItemForStore(store.id, user.id, menuItemId);
    revalidatePath("/dashboard/menu");
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof AccessError ? error.message : "ไม่สามารถลบเมนูได้",
      status: error instanceof AccessError ? error.status : 500,
    };
  }
}

export async function updateMenuItem(menuItemId: string, form: FormData) {
  try {
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    const data = await updateMenuItemFromFormForStore(store.id, user.id, menuItemId, form);
    revalidatePath("/dashboard/menu");
    return { success: true as const, data };
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof AccessError ? error.message : "ไม่สามารถแก้ไขเมนูได้",
      status: error instanceof AccessError ? error.status : 500,
      ...(error instanceof WriteRateLimitError ? { retryAfter: error.retryAfter } : {}),
    };
  }
}
