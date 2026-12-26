import { normalizeCode, normalizeDigits } from './claim-import.ts';
import { qtyMilli, milliToString, percentBp, indexScaled, priceDifferenceCents,
  percentOfCents, divRound } from './decimal.ts';
import { toCents } from './money.ts';

// Pure parsing + arithmetic for the price-differences (فروق أسعار) wizard.
// Inputs: claim period lines, an indices table (element, base, current,
// month) and Appendix-2 style weights (item code, element, weight%).
// amount = qty_period × unit_price × weight% × (current/base − 1)

export type PdClaimLine = { code: string; description: string;
  quantity: string; unitPrice: string };
export type PdIndex = { element: string; baseIndex: string;
  currentIndex: string; month: string };
export type PdWeight = { code: string; element: string; weightPercent: string;
  month: string; distributionPercent: string };
export type PdLine = PdClaimLine & { element: string; weightPercent: string;
  baseIndex: string; currentIndex: string; month: string;
  distributionPercent: string; amountCents: bigint };
export type PdResult = {
  lines: PdLine[]; totalCents: bigint;
  byElementMonth: { element: string; month: string; amountCents: bigint }[];
  missingWeights: string[];   // claim items with no weight rows
  missingIndices: string[];   // weight elements with no index row
  errors: string[];
};

function normHeader(v: unknown): string {
  return normalizeDigits(String(v ?? '')).trim().toLowerCase()
    .replace(/[ً-ٰٟ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[^a-z0-9؀-ۿ%]+/g, ' ').trim();
}
const normElement = (v: unknown) => normHeader(v).replace(/\s+/g, ' ');

const ALIASES: Record<string, string[]> = {
  code: ['كود البند', 'رقم البند', 'الكود', 'item code', 'code'],
  element: ['العنصر', 'العنصر المتغير', 'اسم العنصر', 'عنصر', 'البند المتغير', 'element'],
  weight: ['الوزن', 'الوزن %', 'وزن العنصر', 'النسبه', 'نسبه الوزن', 'معامل', 'weight', 'weight %'],
  baseIndex: ['الرقم القياسي الاساسي', 'الرقم القياسي وقت الفتح', 'الرقم القياسي شهر الاساس',
    'رقم قياسي اساسي', 'الاساسي', 'base index', 'base'],
  currentIndex: ['الرقم القياسي الحالي', 'الرقم القياسي شهر المحاسبه', 'الرقم القياسي الجاري',
    'رقم قياسي حالي', 'الحالي', 'current index', 'current'],
  month: ['شهر المحاسبه', 'الشهر', 'شهر التنفيذ', 'accounting month', 'month'],
  distribution: ['نسبه توزيع الكميه', 'توزيع الكميه %', 'نسبه التوزيع', 'distribution %', 'distribution'],
};

function findCols(header: unknown[], keys: string[]): Record<string, number> | null {
  const norm = header.map(normHeader);
  const cols: Record<string, number> = {};
  for (const key of keys) {
    const idx = norm.findIndex(h => ALIASES[key].includes(h));
    if (idx >= 0) cols[key] = idx;
  }
  return cols;
}
// Scan all rows (headers may sit deep / repeat), incl. two-row merged headers.
function findTable(rows: unknown[][], required: string[], optional: string[]) {
  let best: { idx: number; span: number; cols: Record<string, number> } | null = null;
  for (let i = 0; i < rows.length; i++) {
    for (const span of [1, 2]) {
      if (span === 2 && i + 1 >= rows.length) continue;
      const header = span === 1 ? (rows[i] ?? [])
        : Array.from({ length: Math.max(rows[i]?.length ?? 0, rows[i + 1]?.length ?? 0) },
          (_, j) => [rows[i]?.[j], rows[i + 1]?.[j]]
            .filter(v => v != null && String(v).trim() !== '').join(' '));
      const cols = findCols(header, [...required, ...optional]) ?? {};
      if (required.every(k => cols[k] != null)
        && (!best || Object.keys(cols).length > Object.keys(best.cols).length))
        best = { idx: i, span, cols };
    }
  }
  return best;
}

// Decimal cell to exact string at given scale; null when not a clean number.
function cellDecimal(v: unknown, scale: number): string | null {
  if (v == null || v === '') return null;
  let s: string;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    s = v.toFixed(scale);
  } else {
    s = normalizeDigits(String(v)).replace(/[,،\s%٪]/g, '').trim();
    if (!new RegExp(`^-?\\d+(\\.\\d{1,${scale}})?$`).test(s)) return null;
  }
  return s;
}
const cellText = (v: unknown) => String(v ?? '').trim();

export function parseIndices(sheets: { sheet: string; data: unknown[][] }[]):
  { indices: PdIndex[]; error: string | null } {
  for (const sh of sheets) {
    const rows = sh.data ?? [];
    const table = findTable(rows, ['element', 'baseIndex', 'currentIndex'], ['month']);
    if (!table) continue;
    const out: PdIndex[] = [];
    for (let i = table.idx + table.span; i < rows.length; i++) {
      const r = rows[i] ?? [];
      const element = cellText(r[table.cols.element]);
      const base = cellDecimal(r[table.cols.baseIndex], 4);
      const current = cellDecimal(r[table.cols.currentIndex], 4);
      if (!element || base == null || current == null) continue;
      if (normHeader(element) === 'العنصر') continue; // repeated header
      out.push({ element, baseIndex: base, currentIndex: current,
        month: table.cols.month != null ? cellText(r[table.cols.month]) : '' });
    }
    if (out.length) return { indices: out, error: null };
  }
  return { indices: [], error: 'مش لاقي جدول الأرقام القياسية (العنصر، الرقم القياسي الأساسي، الرقم القياسي الحالي) في الملف.' };
}

export function parseWeights(sheets: { sheet: string; data: unknown[][] }[]):
  { weights: PdWeight[]; error: string | null } {
  for (const sh of sheets) {
    const rows = sh.data ?? [];
    const table = findTable(rows, ['code', 'element', 'weight'], ['month', 'distribution']);
    if (!table) continue;
    const out: PdWeight[] = [];
    for (let i = table.idx + table.span; i < rows.length; i++) {
      const r = rows[i] ?? [];
      const code = cellText(r[table.cols.code]);
      const element = cellText(r[table.cols.element]);
      const weight = cellDecimal(r[table.cols.weight], 2);
      if (!code || !element || weight == null) continue;
      if (normHeader(code) === 'رقم البند' || normHeader(code) === 'كود البند') continue;
      out.push({ code, element, weightPercent: weight,
        month: table.cols.month != null ? cellText(r[table.cols.month]) : '',
        distributionPercent: table.cols.distribution != null
          ? (cellDecimal(r[table.cols.distribution], 2) ?? '100') : '100' });
    }
    if (out.length) return { weights: out, error: null };
  }
  return { weights: [], error: 'مش لاقي جدول الأوزان/المعادلات (رقم البند، العنصر، الوزن %) في الملف.' };
}

export function computePriceDifferences(
  claimLines: PdClaimLine[], indices: PdIndex[], weights: PdWeight[],
  defaultMonth: string,
): PdResult {
  const errors: string[] = [];
  const indexByKey = new Map<string, PdIndex>();
  for (const ix of indices) {
    const key = `${normElement(ix.element)}|${ix.month || defaultMonth}`;
    if (indexByKey.has(key)) errors.push(`رقم قياسي مكرر للعنصر «${ix.element}» شهر ${ix.month || defaultMonth}`);
    indexByKey.set(key, ix);
    if (indexScaled(ix.baseIndex) <= BigInt(0))
      errors.push(`الرقم القياسي الأساسي للعنصر «${ix.element}» لازم يكون أكبر من صفر`);
  }
  const weightsByCode = new Map<string, PdWeight[]>();
  for (const w of weights) {
    const key = normalizeCode(w.code);
    weightsByCode.set(key, [...(weightsByCode.get(key) ?? []), w]);
    const bp = percentBp(w.weightPercent);
    if (bp <= BigInt(0) || bp > BigInt(10000))
      errors.push(`وزن البند ${w.code} عنصر «${w.element}» (${w.weightPercent}%) خارج 0–100%`);
  }
  const lines: PdLine[] = [];
  const missingWeights: string[] = [];
  const missingIndices = new Set<string>();
  for (const cl of claimLines) {
    const ws = weightsByCode.get(normalizeCode(cl.code)) ?? [];
    if (!ws.length) { missingWeights.push(`${cl.code} ${cl.description}`); continue; }
    for (const w of ws) {
      const month = w.month || defaultMonth;
      const ix = indexByKey.get(`${normElement(w.element)}|${month}`)
        ?? [...indexByKey.values()].find(v => normElement(v.element) === normElement(w.element)
          && !v.month);
      if (!ix) { missingIndices.add(`${w.element}${month ? ` (${month})` : ''}`); continue; }
      // qty share for this accounting month (100% unless distributed)
      const qty = divRound(qtyMilli(cl.quantity) * percentBp(w.distributionPercent), BigInt(10000));
      if (qty === BigInt(0)) continue;
      const amountCents = priceDifferenceCents(qty, toCents(cl.unitPrice),
        percentBp(w.weightPercent), indexScaled(ix.baseIndex), indexScaled(ix.currentIndex));
      lines.push({ ...cl, quantity: milliToString(qty), element: w.element,
        weightPercent: w.weightPercent, baseIndex: ix.baseIndex,
        currentIndex: ix.currentIndex, month: ix.month || month,
        distributionPercent: w.distributionPercent, amountCents });
    }
  }
  const groups = new Map<string, { element: string; month: string; amountCents: bigint }>();
  for (const l of lines) {
    const key = `${l.element}|${l.month}`;
    const g = groups.get(key) ?? { element: l.element, month: l.month, amountCents: BigInt(0) };
    g.amountCents += l.amountCents; groups.set(key, g);
  }
  return { lines,
    totalCents: lines.reduce((a, l) => a + l.amountCents, BigInt(0)),
    byElementMonth: [...groups.values()],
    missingWeights, missingIndices: [...missingIndices], errors };
}

// Sohag method: advance recovery % on the PD total, then 12% on the rest.
export function pdDeductions(totalCents: bigint, advancePercent: string,
  applyAdvance: boolean, applyTwelve: boolean) {
  const advance = applyAdvance
    ? percentOfCents(totalCents, percentBp(advancePercent)) : BigInt(0);
  const twelve = applyTwelve
    ? percentOfCents(totalCents - advance, BigInt(1200)) : BigInt(0);
  return { advance, twelve, net: totalCents - advance - twelve };
}

export const indicesTemplateCsv = () => '﻿' + [
  'العنصر,الرقم القياسي الأساسي,الرقم القياسي الحالي,شهر المحاسبة',
  'وقود سائل,417.0,541.5,2024-09',
  'حديد تسليح,998.5,1128.9,2024-09',
].join('\r\n');
const csvCell = (s0: string) => { const s = /^[=+\-@\t\r|]/.test(s0) ? `'${s0}` : s0;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const weightsTemplateCsv = (items: { item_code: string | null }[] = []) => '\uFEFF' + [
  'رقم البند,العنصر,الوزن %,شهر المحاسبة,نسبة توزيع الكمية',
  ...(items.length ? items.filter(i => i.item_code)
      .map(i => [csvCell(String(i.item_code)), 'وقود سائل', '', '', '100'].join(','))
    : ['1.1,وقود سائل,97,,100']),
].join('\r\n');
