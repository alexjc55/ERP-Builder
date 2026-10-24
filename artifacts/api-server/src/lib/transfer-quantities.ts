const SCALE = 1_000_000n;
/** Quantities are exact fixed-point values, never accumulated with float addition. */
export function quantityUnits(value: unknown): bigint {
  const raw = typeof value === "number" ? String(value) : value;
  if (typeof raw !== "string" || !/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/.test(raw)) {
    throw new Error("Quantity must be between 0 and 999999999 with at most 6 decimals");
  }
  const [whole, fraction = ""] = raw.split(".");
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(6, "0"));
}
export function quantityString(units: bigint): string {
  return `${units / SCALE}.${(units % SCALE).toString().padStart(6, "0")}`;
}
export function allocateQuantities(
  available: { id: number; total: unknown; allocated: unknown }[],
  requested: { id: number; quantity: number }[],
) {
  if (!requested.length || requested.length > 200) throw new Error("Select between 1 and 200 positions");
  const byId = new Map(available.map(row => [row.id, quantityUnits(row.total) - quantityUnits(row.allocated)]));
  const selected = new Set<number>();
  let partial = false;
  const rows = requested.map(row => {
    if (selected.has(row.id)) throw new Error("Position was selected twice");
    selected.add(row.id);
    const remaining = byId.get(row.id);
    const units = quantityUnits(row.quantity);
    if (remaining == null || units <= 0 || units > remaining) throw new Error("Quantity exceeds the available remainder");
    byId.set(row.id, remaining - units);
    return { id: row.id, quantity: quantityString(units) };
  });
  for (const remaining of byId.values()) {
    if (remaining < 0) throw new Error("Transferred quantity exceeds the source quantity");
    if (remaining > 0) partial = true;
  }
  return { rows, partial };
}
