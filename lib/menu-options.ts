import { AccessError } from "@/lib/access-error";

export interface MenuOptionChoice {
  id: string;
  name: string;
  priceDeltaCents: number;
  isAvailable: boolean;
}

export interface MenuOptionGroup {
  id: string;
  name: string;
  selectionMode: "single" | "multiple";
  required: boolean;
  maxSelect: number;
  options: MenuOptionChoice[];
}

export interface SelectedOrderOption {
  groupId: string;
  groupName: string;
  optionId: string;
  optionName: string;
  priceDeltaCents: number;
}

export const MAX_OPTION_GROUPS = 10;
export const MAX_OPTIONS_PER_GROUP = 20;
export const MAX_OPTION_PRICE_DELTA_CENTS = 10_000_000;
export const MAX_OPTION_NAME_LENGTH = 80;
export const MAX_OPTION_ID_LENGTH = 64;
export const MAX_SELECTED_OPTION_IDS = 50;

let fallbackIdCounter = 0;

export function createOptionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  fallbackIdCounter += 1;
  return `opt-${Date.now().toString(36)}-${fallbackIdCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const CAFE_OPTION_PRESETS = {
  drink_type: (): MenuOptionGroup => ({
    id: createOptionId(),
    name: "ประเภทเครื่องดื่ม",
    selectionMode: "single",
    required: true,
    maxSelect: 1,
    options: [
      { id: createOptionId(), name: "ร้อน", priceDeltaCents: 0, isAvailable: true },
      { id: createOptionId(), name: "เย็น", priceDeltaCents: 500, isAvailable: true },
      { id: createOptionId(), name: "ปั่น", priceDeltaCents: 1000, isAvailable: true },
    ],
  }),
  sweetness: (): MenuOptionGroup => ({
    id: createOptionId(),
    name: "ระดับความหวาน",
    selectionMode: "single",
    required: true,
    maxSelect: 1,
    options: [
      { id: createOptionId(), name: "ไม่หวาน 0%", priceDeltaCents: 0, isAvailable: true },
      { id: createOptionId(), name: "หวานน้อย 25%", priceDeltaCents: 0, isAvailable: true },
      { id: createOptionId(), name: "หวานกลาง 50%", priceDeltaCents: 0, isAvailable: true },
      { id: createOptionId(), name: "หวานปกติ 100%", priceDeltaCents: 0, isAvailable: true },
    ],
  }),
  toppings: (): MenuOptionGroup => ({
    id: createOptionId(),
    name: "ท็อปปิ้ง / เพิ่มเติม",
    selectionMode: "multiple",
    required: false,
    maxSelect: 5,
    options: [
      { id: createOptionId(), name: "เปลี่ยนนมโอ๊ต", priceDeltaCents: 2000, isAvailable: true },
      { id: createOptionId(), name: "เพิ่มช็อตกาแฟ", priceDeltaCents: 2000, isAvailable: true },
      { id: createOptionId(), name: "ไข่มุก", priceDeltaCents: 1500, isAvailable: true },
      { id: createOptionId(), name: "วิปครีม", priceDeltaCents: 1500, isAvailable: true },
    ],
  }),
} as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function normalizeMenuOptionGroups(raw: unknown): MenuOptionGroup[] {
  if (!Array.isArray(raw)) return [];
  const groups: MenuOptionGroup[] = [];
  const seenGroupIds = new Set<string>();
  const seenOptionIds = new Set<string>();

  for (const entry of raw) {
    if (groups.length >= MAX_OPTION_GROUPS) break;
    if (!isPlainRecord(entry)) continue;

    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    if (!id || id.length > MAX_OPTION_ID_LENGTH || seenGroupIds.has(id)) continue;
    if (!name || name.length > MAX_OPTION_NAME_LENGTH) continue;

    const selectionMode =
      entry.selectionMode === "multiple"
        ? "multiple"
        : entry.selectionMode === "single"
          ? "single"
          : null;
    if (!selectionMode) continue;

    if (!Array.isArray(entry.options)) continue;
    const options: MenuOptionChoice[] = [];
    for (const rawOpt of entry.options) {
      if (options.length >= MAX_OPTIONS_PER_GROUP) break;
      if (!isPlainRecord(rawOpt)) continue;

      const optId = typeof rawOpt.id === "string" ? rawOpt.id.trim() : "";
      const optName = typeof rawOpt.name === "string" ? rawOpt.name.trim() : "";
      if (!optId || optId.length > MAX_OPTION_ID_LENGTH || seenOptionIds.has(optId)) continue;
      if (!optName || optName.length > MAX_OPTION_NAME_LENGTH) continue;

      const delta =
        typeof rawOpt.priceDeltaCents === "number" &&
        Number.isSafeInteger(rawOpt.priceDeltaCents) &&
        rawOpt.priceDeltaCents >= 0 &&
        rawOpt.priceDeltaCents <= MAX_OPTION_PRICE_DELTA_CENTS
          ? rawOpt.priceDeltaCents
          : 0;
      const isAvailable = typeof rawOpt.isAvailable === "boolean" ? rawOpt.isAvailable : true;

      seenOptionIds.add(optId);
      options.push({
        id: optId,
        name: optName,
        priceDeltaCents: delta,
        isAvailable,
      });
    }

    if (options.length === 0) continue;

    const rawMax =
      typeof entry.maxSelect === "number" && Number.isInteger(entry.maxSelect)
        ? entry.maxSelect
        : 1;
    const maxSelect =
      selectionMode === "single"
        ? 1
        : Math.max(1, Math.min(MAX_OPTIONS_PER_GROUP, rawMax));

    seenGroupIds.add(id);
    groups.push({
      id,
      name,
      selectionMode,
      required: Boolean(entry.required),
      maxSelect,
      options,
    });
  }

  return groups;
}

export function normalizeSelectedOptions(raw: unknown): SelectedOrderOption[] {
  if (!Array.isArray(raw)) return [];
  const list: SelectedOrderOption[] = [];
  for (const entry of raw) {
    if (list.length >= MAX_SELECTED_OPTION_IDS) break;
    if (!isPlainRecord(entry)) continue;
    const groupId = typeof entry.groupId === "string" ? entry.groupId.trim() : "";
    const groupName = typeof entry.groupName === "string" ? entry.groupName.trim() : "";
    const optionId = typeof entry.optionId === "string" ? entry.optionId.trim() : "";
    const optionName = typeof entry.optionName === "string" ? entry.optionName.trim() : "";
    const priceDeltaCents =
      typeof entry.priceDeltaCents === "number" &&
      Number.isSafeInteger(entry.priceDeltaCents) &&
      entry.priceDeltaCents >= 0 &&
      entry.priceDeltaCents <= MAX_OPTION_PRICE_DELTA_CENTS
        ? entry.priceDeltaCents
        : null;
    if (!groupId || !groupName || !optionId || !optionName || priceDeltaCents === null) continue;
    list.push({ groupId, groupName, optionId, optionName, priceDeltaCents });
  }
  return list;
}

export function validateMenuOptionGroups(raw: unknown): MenuOptionGroup[] {
  if (!Array.isArray(raw)) {
    throw new AccessError("รูปแบบกลุ่มตัวเลือกเมนูไม่ถูกต้อง", 400);
  }
  if (raw.length > MAX_OPTION_GROUPS) {
    throw new AccessError(`กลุ่มตัวเลือกเมนูต้องไม่เกิน ${MAX_OPTION_GROUPS} กลุ่ม`, 400);
  }

  const seenGroupIds = new Set<string>();
  const seenOptionIds = new Set<string>();
  const validated: MenuOptionGroup[] = [];

  for (const entry of raw) {
    if (!isPlainRecord(entry)) {
      throw new AccessError("ข้อมูลกลุ่มตัวเลือกเมนูไม่ถูกต้อง", 400);
    }

    const groupId = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!groupId || groupId.length > MAX_OPTION_ID_LENGTH) {
      throw new AccessError("รหัสกลุ่มตัวเลือกไม่ถูกต้อง", 400);
    }
    if (seenGroupIds.has(groupId)) {
      throw new AccessError("พบรหัสกลุ่มตัวเลือกซ้ำกัน", 400);
    }
    seenGroupIds.add(groupId);

    if (typeof entry.name !== "string") {
      throw new AccessError("กรุณาระบุชื่อกลุ่มตัวเลือก", 400);
    }
    const groupName = entry.name.trim();
    if (!groupName || entry.name.length > MAX_OPTION_NAME_LENGTH || groupName.length > MAX_OPTION_NAME_LENGTH) {
      throw new AccessError(`ชื่อกลุ่มตัวเลือกต้องมีความยาว 1–${MAX_OPTION_NAME_LENGTH} ตัวอักษร`, 400);
    }

    if (entry.selectionMode !== "single" && entry.selectionMode !== "multiple") {
      throw new AccessError("รูปแบบการเลือกของกลุ่มตัวเลือกไม่ถูกต้อง", 400);
    }
    const selectionMode = entry.selectionMode;

    if (typeof entry.required !== "boolean") {
      throw new AccessError("สถานะบังคับเลือกไม่ถูกต้อง", 400);
    }
    const required = entry.required;

    if (typeof entry.maxSelect !== "number" || !Number.isInteger(entry.maxSelect)) {
      throw new AccessError("จำนวนตัวเลือกสูงสุดไม่ถูกต้อง", 400);
    }
    if (selectionMode === "single" && entry.maxSelect !== 1) {
      throw new AccessError("กลุ่มแบบเลือกได้ 1 อย่างต้องกำหนดเลือกได้สูงสุดเป็น 1", 400);
    }
    if (selectionMode === "multiple" && (entry.maxSelect < 1 || entry.maxSelect > MAX_OPTIONS_PER_GROUP)) {
      throw new AccessError(`จำนวนเลือกได้สูงสุดต้องอยู่ระหว่าง 1–${MAX_OPTIONS_PER_GROUP}`, 400);
    }

    if (!Array.isArray(entry.options) || entry.options.length < 1 || entry.options.length > MAX_OPTIONS_PER_GROUP) {
      throw new AccessError(`กลุ่ม "${groupName}" ต้องมีตัวเลือก 1–${MAX_OPTIONS_PER_GROUP} รายการ`, 400);
    }

    const options: MenuOptionChoice[] = [];
    for (const rawOpt of entry.options) {
      if (!isPlainRecord(rawOpt)) {
        throw new AccessError("ข้อมูลตัวเลือกย่อยไม่ถูกต้อง", 400);
      }

      const optId = typeof rawOpt.id === "string" ? rawOpt.id.trim() : "";
      if (!optId || optId.length > MAX_OPTION_ID_LENGTH) {
        throw new AccessError("รหัสตัวเลือกย่อยไม่ถูกต้อง", 400);
      }
      if (seenOptionIds.has(optId)) {
        throw new AccessError("พบรหัสตัวเลือกย่อยซ้ำกัน", 400);
      }
      seenOptionIds.add(optId);

      if (typeof rawOpt.name !== "string") {
        throw new AccessError("กรุณาระบุชื่อตัวเลือกย่อย", 400);
      }
      const optName = rawOpt.name.trim();
      if (!optName || rawOpt.name.length > MAX_OPTION_NAME_LENGTH || optName.length > MAX_OPTION_NAME_LENGTH) {
        throw new AccessError(`ชื่อตัวเลือกย่อยต้องมีความยาว 1–${MAX_OPTION_NAME_LENGTH} ตัวอักษร`, 400);
      }

      if (
        typeof rawOpt.priceDeltaCents !== "number" ||
        !Number.isSafeInteger(rawOpt.priceDeltaCents) ||
        rawOpt.priceDeltaCents < 0 ||
        rawOpt.priceDeltaCents > MAX_OPTION_PRICE_DELTA_CENTS
      ) {
        throw new AccessError("ราคาเพิ่มของตัวเลือกไม่ถูกต้อง", 400);
      }

      if (typeof rawOpt.isAvailable !== "boolean") {
        throw new AccessError("สถานะความพร้อมของตัวเลือกไม่ถูกต้อง", 400);
      }

      options.push({
        id: optId,
        name: optName,
        priceDeltaCents: rawOpt.priceDeltaCents,
        isAvailable: rawOpt.isAvailable,
      });
    }

    if (required && !options.some((opt) => opt.isAvailable)) {
      throw new AccessError(`กลุ่ม "${groupName}" เป็นกลุ่มบังคับเลือก ต้องมีตัวเลือกที่พร้อมขายอย่างน้อย 1 รายการ`, 400);
    }

    validated.push({
      id: groupId,
      name: groupName,
      selectionMode,
      required,
      maxSelect: entry.maxSelect,
      options,
    });
  }

  return validated;
}

export function resolveSelectedOptions(
  groups: readonly MenuOptionGroup[],
  requestedOptionIds: unknown
): { selectedOptions: SelectedOrderOption[]; deltaCents: number } {
  let ids: string[];
  if (requestedOptionIds === undefined || requestedOptionIds === null) {
    ids = [];
  } else {
    if (!Array.isArray(requestedOptionIds) || requestedOptionIds.length > MAX_SELECTED_OPTION_IDS) {
      throw new AccessError("รายการตัวเลือกเมนูไม่ถูกต้อง", 400);
    }
    ids = [];
    const seen = new Set<string>();
    for (const rawId of requestedOptionIds) {
      if (typeof rawId !== "string" || !rawId.trim() || rawId.length > MAX_OPTION_ID_LENGTH) {
        throw new AccessError("รหัสตัวเลือกเมนูไม่ถูกต้อง", 400);
      }
      if (seen.has(rawId)) {
        throw new AccessError("ห้ามเลือกตัวเลือกซ้ำกัน", 400);
      }
      seen.add(rawId);
      ids.push(rawId);
    }
  }

  const optionLookup = new Map<string, { group: MenuOptionGroup; option: MenuOptionChoice }>();
  for (const group of groups) {
    for (const option of group.options) {
      optionLookup.set(option.id, { group, option });
    }
  }

  const requestedSet = new Set<string>();
  for (const id of ids) {
    const match = optionLookup.get(id);
    if (!match) {
      throw new AccessError("ตัวเลือกเมนูที่เลือกไม่มีอยู่ในร้าน กรุณาเลือกใหม่", 400);
    }
    if (!match.option.isAvailable) {
      throw new AccessError(`ตัวเลือก "${match.option.name}" หมดชั่วคราว กรุณาเลือกใหม่`, 400);
    }
    requestedSet.add(id);
  }

  const selectedOptions: SelectedOrderOption[] = [];
  let deltaCents = 0;

  for (const group of groups) {
    const chosen = group.options.filter((option) => requestedSet.has(option.id));
    if (group.required && chosen.length < 1) {
      throw new AccessError(`กรุณาเลือก "${group.name}"`, 400);
    }
    if (group.selectionMode === "single" && chosen.length > 1) {
      throw new AccessError(`"${group.name}" เลือกได้เพียง 1 อย่าง`, 400);
    }
    if (group.selectionMode === "multiple" && chosen.length > group.maxSelect) {
      throw new AccessError(`"${group.name}" เลือกได้สูงสุด ${group.maxSelect} อย่าง`, 400);
    }

    for (const option of chosen) {
      selectedOptions.push({
        groupId: group.id,
        groupName: group.name,
        optionId: option.id,
        optionName: option.name,
        priceDeltaCents: option.priceDeltaCents,
      });
      deltaCents += option.priceDeltaCents;
    }
  }

  return { selectedOptions, deltaCents };
}

export function safeResolveSelectedOptions(
  groups: readonly MenuOptionGroup[],
  requestedOptionIds: unknown
):
  | { ok: true; selectedOptions: SelectedOrderOption[]; deltaCents: number }
  | { ok: false; error: string } {
  try {
    const result = resolveSelectedOptions(groups, requestedOptionIds);
    return { ok: true, ...result };
  } catch (error) {
    const message =
      error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message
        : "ตัวเลือกของเมนูนี้มีการเปลี่ยนแปลง";
    return { ok: false, error: message };
  }
}

export function buildBestEffortSelectedOptions(
  groups: readonly MenuOptionGroup[],
  optionIds?: readonly string[] | null
): SelectedOrderOption[] {
  if (!optionIds?.length || !groups.length) return [];
  const selectedSet = new Set(optionIds);
  const result: SelectedOrderOption[] = [];
  for (const group of groups) {
    for (const option of group.options) {
      if (selectedSet.has(option.id)) {
        result.push({
          groupId: group.id,
          groupName: group.name,
          optionId: option.id,
          optionName: option.name,
          priceDeltaCents: option.priceDeltaCents,
        });
      }
    }
  }
  return result;
}

export function calculateSelectedDeltaCents(
  groups: readonly MenuOptionGroup[],
  optionIds: readonly string[]
): number {
  if (!optionIds.length || !groups.length) return 0;
  const selectedSet = new Set(optionIds);
  let total = 0;
  for (const group of groups) {
    for (const option of group.options) {
      if (selectedSet.has(option.id)) {
        total += option.priceDeltaCents;
      }
    }
  }
  return total;
}

export function optionSelectionKey(optionIds?: readonly string[] | null): string {
  if (!optionIds || optionIds.length === 0) return "";
  const unique = Array.from(
    new Set(optionIds.filter((id): id is string => typeof id === "string" && id.length > 0))
  ).sort();
  return unique.join(",");
}

export function formatOptionPriceDelta(priceDeltaCents: number): string {
  if (priceDeltaCents <= 0) return "";
  const baht = priceDeltaCents / 100;
  return priceDeltaCents % 100 === 0 ? `+฿${baht}` : `+฿${baht.toFixed(2)}`;
}

export function formatSelectedOptionsSummary(
  options?: readonly SelectedOrderOption[] | null
): string {
  if (!options || options.length === 0) return "";
  return options
    .map((option) => {
      const delta = formatOptionPriceDelta(option.priceDeltaCents);
      return delta ? `${option.optionName} (${delta})` : option.optionName;
    })
    .join(", ");
}

export function hasAnyOptions(groups?: readonly MenuOptionGroup[] | null): boolean {
  return Boolean(groups && groups.some((group) => group.options.length > 0));
}

export function hasRequiredOptions(groups?: readonly MenuOptionGroup[] | null): boolean {
  return Boolean(groups && groups.some((group) => group.required && group.options.length > 0));
}
