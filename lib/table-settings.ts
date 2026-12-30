export const MIN_TABLE_COUNT = 1;
export const MAX_TABLE_COUNT = 15;
// Customer/bill endpoints still accept legacy table numbers up to 50 for older stores
// configured before MAX_TABLE_COUNT was tightened to 15.
export const MAX_LEGACY_TABLE_NUMBER = 50;

export const TABLE_STATUS_LABELS = {
  available: "ว่าง",
  occupied: "กำลังใช้งาน",
  reserved: "จองแล้ว",
} as const;

export function isValidTableCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
    && value >= MIN_TABLE_COUNT && value <= MAX_TABLE_COUNT;
}

export function isValidOperationalTableNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
    && value >= MIN_TABLE_COUNT && value <= MAX_LEGACY_TABLE_NUMBER;
}
