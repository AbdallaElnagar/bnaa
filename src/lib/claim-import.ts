import { qtyMilli, milliToString, lineAmountCents } from './decimal.ts';
import { toCents } from './money.ts';

// Pure parsing/matching for claim Excel/CSV import. No I/O: the component
// reads the file, this module turns rows into a preview, and the existing
// saveClaim server action re-validates everything on save.

export type ImportItem = {
  id: string; item_code: string | null; description: string;
  unit: string; quantity: string | number; unit_price: string | number;
};

export type ImportRow = {
  rowNumber: number;
  code: string;
  item: ImportItem | null;
  qtyCurrent: string;          // milli-exact string, '' when invalid/zero
  qtyCumulative: string;       // previous + current
  fileCumulative: string | null;
  filePrice: string | null;
  amountCents: bigint;
  warnings: string[];          // Arabic, shown in preview
  error: string | null;        // row cannot be imported
};

export type ImportPreview = {
  rows: ImportRow[];
  matched: ImportRow[];
  unmatched: ImportRow[];
  grossCents: bigint;
  headerError: string | null;
};

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
export function normalizeDigits(s: string): string {
  return s.replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)))
    .replace(/[٫٬]/g, m => (m === '٫' ? '.' : ''));
}
export function normalizeCode(v: unknown): string {
  return normalizeDigits(String(v ?? '')).trim().replace(/\s+/g, '')
    .replace(/\.0+$/, '').toLowerCase();
}
function normalizeHeader(v: unknown): string {
  return normalizeDigits(String(v ?? '')).trim().toLowerCase()
    .replace(/[ً-ٰٟ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه')
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ').trim();
}

const ALIASES: Record<string, string[]> = {
  code: ['كود البند', 'رقم البند', 'الكود', 'كود', 'item code', 'code', 'item no', 'no'],
  qtyCurrent: ['كميه الفتره', 'كميه هذا المستخلص', 'كميه المستخلص', 'الكميه المنفذه', 'كميه منفذه',
    'الكميه الحاليه', 'كميه حاليه', 'qty current', 'current quantity', 'period quantity', 'quantity current'],
  qtyCumulative: ['الكميه التراكميه', 'كميه تراكميه', 'التراكمي', 'cumulative quantity', 'qty cumulative', 'cumulative'],
  unitPrice: ['سعر الوحده', 'الفئه', 'فئه البند', 'unit price', 'price', 'rate'],
};

function findColumns(header: unknown[]): Record<string, number> {
  const norm = header.map(normalizeHeader);
  const cols: Record<string, number> = {};
  for (const [key, aliases] of Object.entries(ALIASES)) {
    const idx = norm.findIndex(h => aliases.includes(h));
    if (idx >= 0) cols[key] = idx;
  }
  // Fallback: a lone "الكمية/quantity" column counts as period quantity.
  if (cols.qtyCurrent == null && cols.qtyCumulative == null) {
    const idx = norm.findIndex(h => h === 'الكميه' || h === 'كميه' || h === 'quantity' || h === 'qty');
    if (idx >= 0) cols.qtyCurrent = idx;
  }
  return cols;
}

// Parse a numeric cell to milli-units; null when not a clean number.
export function cellMilli(v: unknown): bigint | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    return qtyMilli(v.toFixed(3));
  }
  const s = normalizeDigits(String(v)).replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d{1,3})?$/.test(s)) return null;
  return qtyMilli(s);
}
function cellCents(v: unknown): bigint | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? toCents(v.toFixed(2)) : null;
  const s = normalizeDigits(String(v)).replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  return toCents(s);
}

export function rowsToImport(
  rows: unknown[][],
  items: ImportItem[],
  previous: Record<string, string>,
): ImportPreview {
  const empty: ImportPreview = { rows: [], matched: [], unmatched: [], grossCents: BigInt(0), headerError: null };
  // Header = first row that contains a code column.
  let headerIdx = -1; let cols: Record<string, number> = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const c = findColumns(rows[i] ?? []);
    if (c.code != null && (c.qtyCurrent != null || c.qtyCumulative != null)) {
      headerIdx = i; cols = c; break;
    }
  }
  if (headerIdx < 0) {
    return { ...empty, headerError: 'مش لاقي أعمدة «كود البند» و«كمية الفترة» في الملف. نزّل القالب واملاه بنفس أسماء الأعمدة.' };
  }
  const byCode = new Map<string, ImportItem>();
  for (const it of items) if (it.item_code) byCode.set(normalizeCode(it.item_code), it);
  const seen = new Set<string>();
  const out: ImportRow[] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const codeRaw = r[cols.code];
    if (codeRaw == null || String(codeRaw).trim() === '') continue;
    const code = String(codeRaw).trim();
    const item = byCode.get(normalizeCode(code)) ?? null;
    const warnings: string[] = [];
    let error: string | null = null;
    const curMilli = cols.qtyCurrent != null ? cellMilli(r[cols.qtyCurrent]) : null;
    const cumMilli = cols.qtyCumulative != null ? cellMilli(r[cols.qtyCumulative]) : null;
    const priceCents = cols.unitPrice != null ? cellCents(r[cols.unitPrice]) : null;
    const prevMilli = item ? qtyMilli(previous[item.id] ?? '0') : BigInt(0);
    let qty: bigint | null = curMilli;
    if (qty == null && cumMilli != null) qty = cumMilli - prevMilli;
    if (!item) error = 'كود غير موجود في بنود العقد';
    else if (seen.has(item.id)) error = 'كود مكرر في الملف';
    else if (qty == null) error = 'كمية غير صالحة';
    else if (qty < BigInt(0)) error = 'كمية سالبة';
    if (item) seen.add(item.id);
    const qtyOk = !error && qty != null && qty > BigInt(0);
    if (!error && qty === BigInt(0)) warnings.push('كمية صفر، مش هتتستورد');
    if (item && qtyOk) {
      const cumulative = prevMilli + (qty as bigint);
      if (cumMilli != null && cumMilli !== cumulative)
        warnings.push(`التراكمي في الملف (${milliToString(cumMilli)}) غير المحسوب (${milliToString(cumulative)})، هنعتمد المحسوب`);
      if (cumulative > qtyMilli(item.quantity))
        warnings.push(`التراكمي (${milliToString(cumulative)}) تجاوز كمية المقايسة (${item.quantity})`);
      if (priceCents != null && priceCents !== toCents(item.unit_price))
        warnings.push('سعر الوحدة في الملف مختلف عن العقد، هنعتمد سعر العقد');
    }
    out.push({
      rowNumber: i + 1, code, item,
      qtyCurrent: qtyOk ? milliToString(qty as bigint) : '',
      qtyCumulative: item && qty != null && qty > BigInt(0) ? milliToString(prevMilli + qty) : '',
      fileCumulative: cumMilli != null ? milliToString(cumMilli) : null,
      filePrice: priceCents != null ? String(r[cols.unitPrice]) : null,
      amountCents: qtyOk && item ? lineAmountCents(qty as bigint, toCents(item.unit_price)) : BigInt(0),
      warnings, error,
    });
  }
  const matched = out.filter(r => !r.error && r.qtyCurrent !== '');
  return {
    rows: out, matched,
    unmatched: out.filter(r => r.error),
    grossCents: matched.reduce((a, r) => a + r.amountCents, BigInt(0)),
    headerError: null,
  };
}

// Minimal RFC-4180 CSV parser (quotes, commas/semicolons/tabs, CRLF, BOM).
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = ['\t', ';', ','].sort((a, b) =>
    firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(c => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some(c => c.trim() !== '')) rows.push(row);
  return rows;
}

export function templateCsv(items: ImportItem[]): string {
  const esc = (s: string) => /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  const lines = ['كود البند,بيان البند,الوحدة,كمية الفترة,الكمية التراكمية,سعر الوحدة'];
  for (const it of items) {
    lines.push([it.item_code ?? '', it.description, it.unit, '', '', String(it.unit_price)]
      .map(esc).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}
