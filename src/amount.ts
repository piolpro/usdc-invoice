import { formatUnits, parseUnits } from "viem";

export const USDC_DECIMALS = 6;
/** Max offset (in micro-USDC) added to make each pending amount unique: up to 0.009999 USDC. */
export const MAX_OFFSET = 9999n;
export const MAX_AMOUNT = parseUnits("1000000", USDC_DECIMALS);

/** Parses a human amount like "25" or "25.50" (max 2 decimals, so the unique offset never collides with it). */
export function parseUsdc(input: string): bigint {
  const s = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error("Amount must be a number with at most 2 decimals");
  const v = parseUnits(s, USDC_DECIMALS);
  if (v <= 0n) throw new Error("Amount must be greater than zero");
  if (v > MAX_AMOUNT) throw new Error("Amount is too large");
  return v;
}

export function formatUsdc(units: bigint | string): string {
  return formatUnits(BigInt(units), USDC_DECIMALS);
}
