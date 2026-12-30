// Pure satang (1/100 THB) conversion helpers shared across client and server.
export function bahtToCents(value: string | number | null | undefined): number {
  return Math.round((Number(value) || 0) * 100);
}

export function centsToBahtNumber(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

export function formatBaht(cents: number): string {
  return (cents / 100).toFixed(2);
}
