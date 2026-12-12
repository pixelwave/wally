export const CHARGE = {
  low: "#e10600",
  mid: "#ffd000",
  high: "#1f8f3a",
} as const;

export function chargeTone(percent: number) {
  if (percent < 20) return CHARGE.low;
  if (percent < 40) return CHARGE.mid;
  return CHARGE.high;
}
