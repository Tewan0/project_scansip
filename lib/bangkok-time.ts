// Bangkok (UTC+7) calendar helpers using UTC accessors so host timezone cannot shift boundaries.
export const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

export function toBangkokDate(input: Date | number | string): Date {
  const ms = input instanceof Date ? input.getTime() : typeof input === "number" ? input : new Date(input).getTime();
  return new Date(ms + BANGKOK_OFFSET_MS);
}

export function bangkokDateKey(input: Date | number | string): string {
  return toBangkokDate(input).toISOString().slice(0, 10);
}

export function bangkokMonthKey(input: Date | number | string): string {
  return toBangkokDate(input).toISOString().slice(0, 7);
}
