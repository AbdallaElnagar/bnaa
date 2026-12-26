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

export const CLAIM_STATUSES = ['draft','submitted','approved','paid','rejected'] as const;
export type ClaimStatus = typeof CLAIM_STATUSES[number];
// Lifecycle: draft -> submitted -> approved -> paid; submitted -> rejected
// -> draft (edit and resubmit). Owner/admin may return an approved claim
// to draft (إرجاع لمسودة, confirmation + audit) to edit / save price
// differences, then resubmit and re-approve. Paid stays frozen.
export const CLAIM_TRANSITIONS: Record<ClaimStatus, ClaimStatus[]> = {
  draft: ['submitted'],
  submitted: ['approved', 'rejected'],
  approved: ['paid', 'draft'],
  paid: [],
  rejected: ['draft'],
};
export function canClaimTransition(from: string, to: string): boolean {
  return (CLAIM_TRANSITIONS[from as ClaimStatus] ?? []).includes(to as ClaimStatus);
}
export function nextClaimStatuses(from: string): ClaimStatus[] {
  return CLAIM_TRANSITIONS[from as ClaimStatus] ?? [];
}
export function isClaimEditable(status: string): boolean {
  return status === 'draft' || status === 'rejected';
}
