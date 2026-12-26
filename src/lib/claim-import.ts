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
  overBoq: boolean;            // cumulative exceeds BOQ qty: needs explicit confirmation
  error: string | null;        // row cannot be imported
};

export type ImportPreview = {
  rows: ImportRow[];
  matched: ImportRow[];
  unmatched: ImportRow[];
  grossCents: bigint;
  headerError: string | null;
  sheetName?: string;
  skippedZero?: number;
  overBoqCount: number;        // matched rows exceeding BOQ (confirmation required)
};

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
export function normalizeDigits(s: string): string {
  return s.replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, d => String(FA_DIGITS.indexOf(d)))
    .replace(/[٫٬]/g, m => (m === '٫' ? '.' : ''));
}
export function normalizeCode(v: unknown): string {
  return normalizeDigits(String(v ?? '')).trim().replace(/\s+/g, '')
    .replace(/[_\-]/g, '.').replace(/\.0+$/, '').toLowerCase()
    .split('.').map(seg => /^\d+$/.test(seg) ? String(Number(seg)) : seg).join('.');
}
function normalizeHeader(v: unknown): string {
  return normalizeDigits(String(v ?? '')).trim().toLowerCase()
    .replace(/[ً-ٰٟ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ').trim();
}

const ALIASES: Record<string, string[]> = {
  code: ['كود البند', 'رقم البند', 'الكود', 'كود', 'item code', 'code', 'item no', 'no'],
  qtyCurrent: ['كميه الفتره', 'كميه هذا المستخلص', 'كميه المستخلص', 'الكميه المنفذه', 'كميه منفذه',
    'الكميه الحاليه', 'كميه حاليه', 'مقدار الاعمال التي تمت خلال هذه المده',
    'الاعمال التي تمت خلال هذه المده', 'مقدار العمل خلال هذه المده',
    'مقدار الاعمال التي تمت خلال المده', 'الاعمال التي تمت خلال المده',
    'qty current', 'current quantity', 'period quantity', 'quantity current'],
  qtyCumulative: ['الكميه التراكميه', 'كميه تراكميه', 'التراكمي',
    'جمله مقدار الاعمال التي تمت الي الان', 'مقدار الاعمال التي تمت الي الان',
    'جمله الاعمال التي تمت الي الان', 'cumulative quantity', 'qty cumulative', 'cumulative'],
  qtyPrevious: ['مقدار العمل السابق تنفيذه', 'مقدار الاعمال السابقه', 'السابق تنفيذه',
    'الكميه السابقه', 'previous quantity', 'qty previous'],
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
  const s = normalizeDigits(String(v)).replace(/[,\s]/g, '').trim();
  if (!/^-?\d+(\.\d{1,3})?$/.test(s)) return null;
  return qtyMilli(s);
}
function cellCents(v: unknown): bigint | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? toCents(v.toFixed(2)) : null;
  const s = normalizeDigits(String(v)).replace(/[,\s]/g, '').trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  return toCents(s);
}

function headerScore(cols: Record<string, number>): number {
  if (cols.code == null || (cols.qtyCurrent == null && cols.qtyCumulative == null)) return -1;
  return 4 + (cols.qtyCumulative != null ? 1 : 0) + (cols.unitPrice != null ? 1 : 0)
    + (cols.qtyPrevious != null ? 1 : 0);
}

// Real extracts (e.g. Sohag) put the header deep in the sheet (~row 42),
// repeat it on every printed page, and sometimes split it over two merged
// rows. Scan every row; also try joining each row with the next one.
function findHeader(rows: unknown[][]): { idx: number; span: number; cols: Record<string, number> } | null {
  let best: { idx: number; span: number; cols: Record<string, number>; score: number } | null = null;
  for (let i = 0; i < rows.length; i++) {
    const single = findColumns(rows[i] ?? []);
    const candidates = [{ span: 1, cols: single }];
    if (i + 1 < rows.length) {
      const a = rows[i] ?? []; const b = rows[i + 1] ?? [];
      const joined = Array.from({ length: Math.max(a.length, b.length) }, (_, j) =>
        [a[j], b[j]].filter(v => v != null && String(v).trim() !== '').join(' '));
      candidates.push({ span: 2, cols: findColumns(joined) });
    }
    for (const c of candidates) {
      const score = headerScore(c.cols);
      if (score > (best?.score ?? -1)) best = { idx: i, span: c.span, cols: c.cols, score };
    }
    if (best && best.score >= 7) break; // code+current+cumulative+price+previous: can't beat
  }
  return best;
}

const SKIP_CODE = /^(اجمالي|الإجمالي|جمله|الجمله|ما قبله|ماقبله|total|subtotal)/;

export function rowsToImport(
  rows: unknown[][],
  items: ImportItem[],
  previous: Record<string, string>,
): ImportPreview {
  const empty: ImportPreview = { rows: [], matched: [], unmatched: [], grossCents: BigInt(0), headerError: null, overBoqCount: 0 };
  const header = findHeader(rows);
  if (!header) {
    return { ...empty, headerError: 'مش لاقي أعمدة «رقم البند» و«مقدار الأعمال التي تمت خلال هذه المدة» في الملف. اتأكد إن الملف مستخلص فيه جدول بنود.' };
  }
  const { cols } = header;
  const byCode = new Map<string, ImportItem>();
  for (const it of items) if (it.item_code) byCode.set(normalizeCode(it.item_code), it);
  const seen = new Set<string>();
  const out: ImportRow[] = [];
  let skippedZero = 0;
  for (let i = header.idx + header.span; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const codeRaw = r[cols.code];
    if (codeRaw == null || String(codeRaw).trim() === '') continue;
    const code = String(codeRaw).trim();
    // Repeated page headers, section headings and totals are not items.
    if (normalizeHeader(code) === 'رقم البند' || normalizeHeader(code) === 'كود البند') continue;
    if (SKIP_CODE.test(normalizeHeader(code))) continue;
    const item = byCode.get(normalizeCode(code)) ?? null;
    const warnings: string[] = [];
    let error: string | null = null;
    const curMilli = cols.qtyCurrent != null ? cellMilli(r[cols.qtyCurrent]) : null;
    const cumMilli = cols.qtyCumulative != null ? cellMilli(r[cols.qtyCumulative]) : null;
    const prevFileMilli = cols.qtyPrevious != null ? cellMilli(r[cols.qtyPrevious]) : null;
    const priceCents = cols.unitPrice != null ? cellCents(r[cols.unitPrice]) : null;
    const prevMilli = item ? qtyMilli(previous[item.id] ?? '0') : BigInt(0);
    let qty: bigint | null = curMilli;
    if (qty == null && cumMilli != null)
      qty = cumMilli - (prevFileMilli ?? prevMilli);
    // Section/total rows carry no period quantity: skip, don't error.
    if (qty == null || qty === BigInt(0)) { skippedZero++; continue; }
    if (!item) error = 'كود غير موجود في بنود العقد';
    else if (seen.has(item.id)) error = 'كود مكرر في الملف';
    else if (qty < BigInt(0)) error = 'كمية سالبة';
    if (item && !error) seen.add(item.id);
    const qtyOk = !error && qty > BigInt(0);
    let overBoq = false;
    if (item && qtyOk) {
      const cumulative = prevMilli + qty;
      if (cumMilli != null && cumMilli !== cumulative)
        warnings.push(`التراكمي في الملف (${milliToString(cumMilli)}) غير المحسوب (${milliToString(cumulative)})، هنعتمد المحسوب`);
      if (cumulative > qtyMilli(item.quantity)) {
        overBoq = true;
        warnings.push(`التراكمي (${milliToString(cumulative)}) تجاوز كمية المقايسة (${item.quantity})`);
      }
      if (priceCents != null && priceCents !== toCents(item.unit_price))
        warnings.push('سعر الوحدة في الملف مختلف عن العقد، هنعتمد سعر العقد');
    }
    out.push({
      rowNumber: i + 1, code, item,
      qtyCurrent: qtyOk ? milliToString(qty) : '',
      qtyCumulative: item && qty > BigInt(0) ? milliToString(prevMilli + qty) : '',
      fileCumulative: cumMilli != null ? milliToString(cumMilli) : null,
      filePrice: priceCents != null ? String(r[cols.unitPrice]) : null,
      amountCents: qtyOk && item ? lineAmountCents(qty, toCents(item.unit_price)) : BigInt(0),
      warnings, overBoq, error,
    });
  }
  const matched = out.filter(r => !r.error && r.qtyCurrent !== '');
  return {
    rows: out, matched,
    unmatched: out.filter(r => r.error),
    grossCents: matched.reduce((a, r) => a + r.amountCents, BigInt(0)),
    headerError: null, skippedZero,
    overBoqCount: matched.filter(r => r.overBoq).length,
  };
}

// Scan every sheet; the extract table may not be on the first one.
export function sheetsToImport(
  sheets: { sheet: string; data: unknown[][] }[],
  items: ImportItem[],
  previous: Record<string, string>,
): ImportPreview {
  let best: ImportPreview | null = null;
  if (sheets.length > 20) return { rows: [], matched: [], unmatched: [],
    grossCents: BigInt(0), overBoqCount: 0,
    headerError: 'الملف فيه شيتات كتير (الحد 20). (Too many sheets, max 20.)' };
  for (const sh of sheets) {
    if ((sh.data?.length ?? 0) > 20000) continue;
    const p = rowsToImport(sh.data ?? [], items, previous);
    if (p.headerError) continue;
    const cand = { ...p, sheetName: sh.sheet };
    if (!best || cand.matched.length > best.matched.length) best = cand;
  }
  if (best) return best;
  return {
    rows: [], matched: [], unmatched: [], grossCents: BigInt(0), overBoqCount: 0,
    headerError: `مش لاقي جدول بنود المستخلص في أي شيت (${sheets.map(s => s.sheet).join('، ') || 'بدون شيتات'}). اتأكد إن الملف مستخلص فيه أعمدة «رقم البند» و«مقدار الأعمال التي تمت خلال هذه المدة».`,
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
  const esc = (s0: string) => { const s = /^[=+\-@\t\r|]/.test(s0) ? `'${s0}` : s0; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = ['كود البند,بيان البند,الوحدة,كمية الفترة,الكمية التراكمية,سعر الوحدة'];
  for (const it of items) {
    lines.push([it.item_code ?? '', it.description, it.unit, '', '', String(it.unit_price)]
      .map(esc).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}
