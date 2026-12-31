import type { MenuOptionGroup } from "@/lib/menu-options";

// Shared by browser forms and server validation. Length matches textarea maxLength.
export const MENU_DESCRIPTION_MAX_LENGTH = 1_000;
export const MENU_DESCRIPTION_LENGTH_ERROR = "คำอธิบายเมนูต้องไม่เกิน 1,000 ตัวอักษร";

export interface Category {
  id: string;
  name: string;
  sortOrder: number | null;
}

export interface MenuItem {
  id: string;
  name: string;
  description: string | null;
  price: string | number;
  imageUrl: string | null;
  isAvailable: boolean;
  categoryId: string | null;
  category?: Category | null;
  optionGroups?: MenuOptionGroup[];
}
