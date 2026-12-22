import { percentBp, percentOfCents } from './decimal.ts';
import { toCents } from './money.ts';

// Pure claim arithmetic, shared by server actions and unit tests.
// gross = sum(claim item amounts); retention/advance are percentages of
// gross; net = gross - retention - advance - deductions + price differences.
export function computeClaimTotals(input: {
  itemAmounts: Array<string | number>;
  priceDifferenceAmounts: Array<string | number>;
  retentionPercent: string | number | null | undefined;
  advancePercent: string | number | null | undefined;
  deductions: string | number | null | undefined;
}) {
  const gross = input.itemAmounts.reduce((a, v) => a + toCents(v), BigInt(0));
  const priceDifferencesTotal = input.priceDifferenceAmounts
    .reduce((a, v) => a + toCents(v), BigInt(0));
  const retention = percentOfCents(gross, percentBp(input.retentionPercent ?? 0));
  const advanceRecovery = percentOfCents(gross, percentBp(input.advancePercent ?? 0));
  const deductions = toCents(input.deductions ?? 0);
  const net = gross - retention - advanceRecovery - deductions + priceDifferencesTotal;
  return { gross, retention, advanceRecovery, deductions, priceDifferencesTotal, net };
}
