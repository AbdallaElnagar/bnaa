// Decimal-safe arithmetic with scaled BigInt (never float) for contracts,
// claims and price differences. Money = cents, quantity = milli (3dp),
// percent = basis points (2dp), index = 4dp.
export function parseScaled(v: string | number | null | undefined, scale: number): bigint {
  if (v == null) return BigInt(0);
  const s = String(v).trim();
  const m = new RegExp(`^(-?)(\\d+)(?:\\.(\\d{1,${scale}}))?$`).exec(s);
  if (!m) return BigInt(0);
  const units = BigInt(m[2]) * BigInt(10) ** BigInt(scale)
    + BigInt((m[3] ?? '').padEnd(scale, '0') || '0');
  return m[1] === '-' ? -units : units;
}
export const qtyMilli = (v: string | number | null | undefined) => parseScaled(v, 3);
export const percentBp = (v: string | number | null | undefined) => parseScaled(v, 2);
export const indexScaled = (v: string | number | null | undefined) => parseScaled(v, 4);

// Round half away from zero, matching Postgres numeric round().
export function divRound(numer: bigint, denom: bigint): bigint {
  const neg = (numer < BigInt(0)) !== (denom < BigInt(0));
  const a = numer < BigInt(0) ? -numer : numer;
  const b = denom < BigInt(0) ? -denom : denom;
  const q = (a * BigInt(2) + b) / (b * BigInt(2));
  return neg ? -q : q;
}
// quantity(milli) × unit_price(cents) -> amount cents
export const lineAmountCents = (qty: bigint, priceCents: bigint) => divRound(qty * priceCents, BigInt(1000));
// amount(cents) × percent(bp) -> cents
export const percentOfCents = (cents: bigint, bp: bigint) => divRound(cents * bp, BigInt(10000));
// Egyptian price-difference method:
// amount = qty × unit_price × weight% × (current_index / base_index − 1)
export function priceDifferenceCents(qty: bigint, priceCents: bigint, weightBp: bigint,
  baseIndex: bigint, currentIndex: bigint): bigint {
  if (baseIndex === BigInt(0)) return BigInt(0);
  const numer = qty * priceCents * weightBp * (currentIndex - baseIndex);
  const denom = BigInt(1000) * BigInt(10000) * baseIndex;
  return divRound(numer, denom);
}
export function centsToString(cents: bigint): string {
  const neg = cents < BigInt(0); const abs = neg ? -cents : cents;
  return `${neg ? '-' : ''}${abs / BigInt(100)}.${(abs % BigInt(100)).toString().padStart(2, '0')}`;
}
export function milliToString(milli: bigint): string {
  const neg = milli < BigInt(0); const abs = neg ? -milli : milli;
  const frac = (abs % BigInt(1000)).toString().padStart(3, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${abs / BigInt(1000)}${frac ? '.' + frac : ''}`;
}
