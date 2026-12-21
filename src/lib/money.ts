// Decimal-safe money: work in integer cents (BigInt), never float arithmetic.
export function toCents(amount: string | number | null | undefined): bigint {
  if (amount == null) return BigInt(0);
  const s = String(amount).trim();
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return BigInt(0);
  const cents = BigInt(m[2]) * BigInt(100) + BigInt((m[3] ?? '').padEnd(2, '0') || '0');
  return m[1] === '-' ? -cents : cents;
}
export function sumCents(rows: { amount: string | number }[]): bigint {
  return rows.reduce((acc, r) => acc + toCents(r.amount), BigInt(0));
}
export function formatCents(cents: bigint, locale: 'ar' | 'en' = 'ar'): string {
  const neg = cents < BigInt(0);
  const abs = neg ? -cents : cents;
  const whole = (abs / BigInt(100)).toString();
  const frac = (abs % BigInt(100)).toString().padStart(2, '0');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'ar' ? '٬' : ',');
  const digits = locale === 'ar'
    ? `${grouped}٫${frac}`.replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)])
    : `${grouped}.${frac}`;
  return neg ? `-${digits}` : digits;
}
export function formatMoney(amount: string | number | null | undefined, locale: 'ar' | 'en' = 'ar'): string {
  return formatCents(toCents(amount), locale);
}
