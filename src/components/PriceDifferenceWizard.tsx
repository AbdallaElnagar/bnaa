'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { dict, type Locale } from '@/lib/i18n';
import { savePriceDifferenceBatch } from '@/lib/actions';
import { formatCents, toCents } from '@/lib/money';
import { centsToString } from '@/lib/decimal';
import { parseCsv, sheetsToImport, type ImportItem } from '@/lib/claim-import';
import { parseIndices, parseWeights, computePriceDifferences, pdDeductions,
  indicesTemplateCsv, weightsTemplateCsv,
  type PdClaimLine, type PdIndex, type PdWeight } from '@/lib/price-differences';

const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand';
const label = 'mb-1 block text-xs font-semibold text-muted';
const btn = 'h-fit shrink-0 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-60';
const btnGhost = 'h-fit shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-navy hover:bg-slate-50';
const MAX_BYTES = 10 * 1024 * 1024;

type ClaimOpt = { id: string; claim_number: number; status: string;
  lines: PdClaimLine[]; existingDiffs: number };

async function readSheets(file: File): Promise<{ sheet: string; data: unknown[][] }[]> {
  if (/\.csv$/i.test(file.name)) return [{ sheet: 'CSV', data: parseCsv(await file.text()) }];
  if (/\.xlsx$/i.test(file.name)) {
    const readXlsxFile = (await import('read-excel-file/universal-single-thread')).default;
    const sheets = await readXlsxFile(file);
    return sheets.map(sh => ({ sheet: sh.sheet, data: sh.data as unknown[][] }));
  }
  throw new Error('xlsx/csv only');
}
function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

export function PriceDifferenceWizard({ locale, contract, items, claims, previous }: {
  locale: Locale; contract: any; items: ImportItem[]; claims: ClaimOpt[];
  previous: Record<string, string>;
}) {
  const t = dict[locale]; const router = useRouter(); const ar = locale === 'ar';
  const [open, setOpen] = useState(false);
  const [claimId, setClaimId] = useState('');
  const [uploadedLines, setUploadedLines] = useState<PdClaimLine[] | null>(null);
  const [claimFileName, setClaimFileName] = useState('');
  const [indices, setIndices] = useState<PdIndex[] | null>(null);
  const [indicesFileName, setIndicesFileName] = useState('');
  const [weights, setWeights] = useState<PdWeight[] | null>(null);
  const [weightsFileName, setWeightsFileName] = useState('');
  const [baseMonth, setBaseMonth] = useState('');
  const [month, setMonth] = useState('');
  const [applyAdvance, setApplyAdvance] = useState(true);
  const [applyTwelve, setApplyTwelve] = useState(false);
  const [replaceOk, setReplaceOk] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const claimFileRef = useRef<HTMLInputElement>(null);
  const indicesFileRef = useRef<HTMLInputElement>(null);
  const weightsFileRef = useRef<HTMLInputElement>(null);

  // Fresh wizard every time: nothing from a previous session (claim,
  // uploaded files, months, toggles, preview) may leak into the next open.
  function resetWizard() {
    setClaimId(''); setUploadedLines(null); setClaimFileName('');
    setIndices(null); setIndicesFileName('');
    setWeights(null); setWeightsFileName('');
    setBaseMonth(''); setMonth('');
    setApplyAdvance(true); setApplyTwelve(false); setReplaceOk(false);
    setError(''); setBusy(false);
    for (const ref of [claimFileRef, indicesFileRef, weightsFileRef])
      if (ref.current) ref.current.value = '';
  }
  function openWizard() { resetWizard(); setOpen(true); }
  function closeWizard() { resetWizard(); setOpen(false); }
  function clearClaimFile() {
    setUploadedLines(null); setClaimFileName(''); setError('');
    if (claimFileRef.current) claimFileRef.current.value = '';
  }
  function clearIndicesFile() {
    setIndices(null); setIndicesFileName(''); setError('');
    if (indicesFileRef.current) indicesFileRef.current.value = '';
  }
  function clearWeightsFile() {
    setWeights(null); setWeightsFileName(''); setError('');
    if (weightsFileRef.current) weightsFileRef.current.value = '';
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeWizard(); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open]);

  const claim = claims.find(c => c.id === claimId) ?? null;
  const claimLines = uploadedLines ?? claim?.lines ?? [];
  const result = useMemo(() => (indices && weights && claimLines.length)
    ? computePriceDifferences(claimLines, indices, weights, month) : null,
    [indices, weights, claimLines, month]);
  const ded = result ? pdDeductions(result.totalCents,
    String(contract.advance_percent ?? 0), applyAdvance, applyTwelve) : null;
  const editable = claim && (claim.status === 'draft' || claim.status === 'rejected');
  const needsReplace = (claim?.existingDiffs ?? 0) > 0;
  const canSave = !!result && result.lines.length > 0 && !result.errors.length
    && !!editable && !busy && (!needsReplace || replaceOk);

  if (!open) return <button className={btn} onClick={openWizard}>
    {ar ? 'حساب فروق الأسعار' : 'Calculate price differences'}</button>;

  const money = (c: bigint) => `${formatCents(c, locale)} ${t.egp}`;

  async function onClaimFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; setError(''); setUploadedLines(null); setClaimFileName('');
    if (!file) return;
    if (file.size > MAX_BYTES) { setError(ar ? 'الملف أكبر من 10 ميجا' : 'File over 10 MB'); return; }
    setClaimFileName(file.name); setBusy(true);
    try {
      const preview = sheetsToImport(await readSheets(file), items, previous);
      if (preview.headerError) { setError(preview.headerError); return; }
      setUploadedLines(preview.matched.map(r => ({
        code: r.item!.item_code ?? r.code, description: r.item!.description,
        quantity: r.qtyCurrent, unitPrice: String(r.item!.unit_price) })));
    } catch { setError(ar ? 'معرفتش أقرأ ملف المستخلص (لازم xlsx أو csv)' : 'Could not read claim file'); }
    finally { setBusy(false); }
  }
  async function onDocFile(kind: 'indices' | 'weights', e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; setError('');
    if (kind === 'indices') { setIndices(null); setIndicesFileName(''); }
    else { setWeights(null); setWeightsFileName(''); }
    if (!file) return;
    if (file.size > MAX_BYTES) { setError(ar ? 'الملف أكبر من 10 ميجا' : 'File over 10 MB'); return; }
    if (kind === 'indices') setIndicesFileName(file.name); else setWeightsFileName(file.name);
    setBusy(true);
    try {
      const sheets = await readSheets(file);
      const parsed = kind === 'indices' ? parseIndices(sheets) : parseWeights(sheets);
      if (parsed.error) { setError(parsed.error); return; }
      if (kind === 'indices') setIndices((parsed as any).indices);
      else setWeights((parsed as any).weights);
    } catch { setError(ar ? 'معرفتش أقرأ الملف (لازم xlsx أو csv، قراءة PDF مش متاحة لسه)' : 'Could not read file (xlsx/csv only)'); }
    finally { setBusy(false); }
  }

  async function confirmSave() {
    if (!result || !ded || !claim || !canSave) return;
    if (!window.confirm(ar
      ? `هيتحفظ ${result.lines.length} سطر فروق أسعار على مستخلص (${claim.claim_number}) بصافي ${money(ded.net)}${needsReplace ? ' وهيستبدل السطور المحفوظة قبل كده' : ''}. تأكيد؟`
      : `Save ${result.lines.length} price-difference lines on claim ${claim.claim_number}, net ${money(ded.net)}?`)) return;
    setBusy(true); setError('');
    const lines = result.lines.map(l => ({
      itemDescription: `${l.code} ${l.description}`.slice(0, 500),
      quantity: l.quantity, unitPrice: l.unitPrice, elementName: l.element,
      weightPercent: l.weightPercent, baseIndex: l.baseIndex,
      currentIndex: l.currentIndex, accountingMonth: l.month,
      notes: l.distributionPercent !== '100'
        ? `كمية الفترة موزعة ${l.distributionPercent}% على شهر ${l.month}` : undefined,
    }));
    // Deductions as explicit negative lines so the claim net is exact:
    // 1 × base × 100% × (75/100 − 1) = −25% of base, etc.
    if (ded.advance !== BigInt(0)) lines.push({
      itemDescription: 'خصم استرداد الدفعة المقدمة من فروق الأسعار',
      quantity: '1', unitPrice: centsToString(result.totalCents),
      elementName: 'استرداد دفعة مقدمة', weightPercent: '100',
      baseIndex: '100',
      currentIndex: String(100 - Number(contract.advance_percent ?? 0)),
      accountingMonth: month,
      notes: `${contract.advance_percent}% من إجمالي فروق الأسعار ${centsToString(result.totalCents)}`,
    } as any);
    if (ded.twelve !== BigInt(0)) lines.push({
      itemDescription: 'خصم 12% من فروق الأسعار بعد الدفعة المقدمة',
      quantity: '1', unitPrice: centsToString(result.totalCents - ded.advance),
      elementName: 'خصم 12%', weightPercent: '100',
      baseIndex: '100', currentIndex: '88', accountingMonth: month,
      notes: `12% من ${centsToString(result.totalCents - ded.advance)}`,
    } as any);
    const res: any = await savePriceDifferenceBatch({
      contractId: contract.id, claimId: claim.id, baseMonth,
      replace: replaceOk, lines });
    setBusy(false);
    if (res?.error) setError(res.error);
    else { closeWizard(); router.refresh(); }
  }

  const th = 'sticky top-0 whitespace-nowrap bg-navy px-3 py-2 text-start text-xs font-bold text-white';
  const td = 'whitespace-nowrap px-3 py-2 text-xs text-muted tabular-nums';

  return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-navy/60 p-3 sm:p-6"
      role="dialog" aria-modal="true" onClick={closeWizard}>
    <div className="w-full max-w-5xl rounded-2xl bg-surface p-5 shadow-xl" onClick={e => e.stopPropagation()}>
      <h3 className="mb-1 text-lg font-bold text-navy">{ar ? 'حساب فروق أسعار مستخلص' : 'Claim price differences'}</h3>
      <p className="mb-4 text-xs text-muted">{ar
        ? 'اختار المستخلص (بنوده المحفوظة هتتستخدم، أو ارفع ملف المستخلص إكسيل)، وارفع جدول الأرقام القياسية وجدول الأوزان/المعادلات (ملحق 2) بصيغة xlsx أو csv. النظام يحسب كل بند: كمية الفترة × سعر الوحدة × الوزن × (الحالي ÷ الأساسي − 1)، وتراجع المعاينة قبل الحفظ. قراءة PDF مش متاحة لسه.'
        : 'Pick a claim (saved lines, or upload its Excel), upload indices + Appendix-2 weights (xlsx/csv), preview, then save. PDF reading is not included yet.'}</p>

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <div><label className={label}>{ar ? 'المستخلص' : 'Claim'} *</label>
          <select value={claimId} onChange={e => { setClaimId(e.target.value); setReplaceOk(false); }} className={input}>
            <option value="">{ar ? 'اختر مستخلصًا' : 'Select a claim'}</option>
            {claims.map(c => <option key={c.id} value={c.id}>
              {t.claimNumber} ({c.claim_number}) · {(t as any)[c.status] ?? c.status} · {c.lines.length} {ar ? 'بند' : 'items'}
            </option>)}
          </select>
          {claim && !editable && <p className="mt-1 text-xs text-amber-700">{ar
            ? 'الحفظ على مسودة أو مرفوض بس؛ المعاينة شغالة، وللحفظ ارفضه لمسودة الأول.'
            : 'Saving needs a draft/rejected claim; preview still works.'}</p>}
          {claim && !claim.lines.length && !uploadedLines && <p className="mt-1 text-xs text-amber-700">{ar
            ? 'المستخلص ده ما عندوش بنود مفصلة محفوظة، ارفع ملف المستخلص إكسيل تحت.'
            : 'No saved item lines; upload the claim Excel below.'}</p>}
        </div>
        <div><label className={label}>{ar ? 'أو ارفع ملف المستخلص (اختياري)' : 'Or upload claim Excel (optional)'}</label>
          <input ref={claimFileRef} type="file" accept=".xlsx,.csv" onChange={onClaimFile} className="text-sm" />
          {claimFileName && <span className="ms-2 text-xs text-muted">{claimFileName}
            {uploadedLines ? ` · ${uploadedLines.length} ${ar ? 'بند' : 'items'}` : ''}</span>}
          {claimFileName && <button type="button" onClick={clearClaimFile}
            className="ms-2 rounded-lg border border-red-300 px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50">
            {ar ? 'مسح الملف' : 'Clear file'}</button>}
        </div>
        <div><label className={label}>{ar ? 'جدول الأرقام القياسية xlsx/csv' : 'Indices table'} *</label>
          <input ref={indicesFileRef} type="file" accept=".xlsx,.csv" onChange={e => onDocFile('indices', e)} className="text-sm" />
          {indicesFileName && <span className="ms-2 text-xs text-muted">{indicesFileName}</span>}
          {indices && <span className="ms-2 text-xs font-bold text-emerald-600">✓ {indices.length} {ar ? 'عنصر' : 'elements'}</span>}
          {indicesFileName && <button type="button" onClick={clearIndicesFile}
            className="ms-2 rounded-lg border border-red-300 px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50">
            {ar ? 'مسح الملف' : 'Clear file'}</button>}
          <button type="button" className={btnGhost + ' ms-2'} onClick={() => download('benaa-indices-template.csv', indicesTemplateCsv())}>
            {ar ? 'قالب الأرقام القياسية' : 'Indices template'}</button>
        </div>
        <div><label className={label}>{ar ? 'جدول الأوزان / المعادلات (ملحق 2) xlsx/csv' : 'Weights table (Appendix 2)'} *</label>
          <input ref={weightsFileRef} type="file" accept=".xlsx,.csv" onChange={e => onDocFile('weights', e)} className="text-sm" />
          {weightsFileName && <span className="ms-2 text-xs text-muted">{weightsFileName}</span>}
          {weights && <span className="ms-2 text-xs font-bold text-emerald-600">✓ {weights.length} {ar ? 'سطر وزن' : 'weight rows'}</span>}
          {weightsFileName && <button type="button" onClick={clearWeightsFile}
            className="ms-2 rounded-lg border border-red-300 px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50">
            {ar ? 'مسح الملف' : 'Clear file'}</button>}
          <button type="button" className={btnGhost + ' ms-2'} onClick={() => download('benaa-weights-template.csv', weightsTemplateCsv(items))}>
            {ar ? 'قالب الأوزان ببنود العقد' : 'Weights template'}</button>
        </div>
        <div><label className={label}>{t.baseMonth}</label>
          <input value={baseMonth} onChange={e => setBaseMonth(e.target.value)} placeholder="2023-11" className={input} /></div>
        <div><label className={label}>{ar ? 'شهر المحاسبة الافتراضي' : 'Default accounting month'}</label>
          <input value={month} onChange={e => setMonth(e.target.value)} placeholder="2025-09" className={input} /></div>
      </div>

      <div className="mb-4 flex flex-wrap gap-4 text-sm">
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={applyAdvance} onChange={e => setApplyAdvance(e.target.checked)} />
          {ar ? `خصم استرداد الدفعة المقدمة (${contract.advance_percent}%) من فروق الأسعار` : `Advance recovery (${contract.advance_percent}%)`}</label>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={applyTwelve} onChange={e => setApplyTwelve(e.target.checked)} />
          {ar ? 'خصم 12% بعد الدفعة المقدمة' : '12% deduction after advance'}</label>
      </div>

      {result && <>
        {result.errors.map(e => <p key={e} className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{e}</p>)}
        {!!result.missingWeights.length && <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {ar ? `بنود في المستخلص من غير أوزان في ملحق 2 (${result.missingWeights.length})، مش هتتحسب: ` : 'Items without weights: '}
          {result.missingWeights.slice(0, 10).join('، ')}{result.missingWeights.length > 10 ? '…' : ''}</p>}
        {!!result.missingIndices.length && <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {ar ? 'عناصر في الأوزان من غير رقم قياسي، مش هتتحسب: ' : 'Elements without indices: '}
          {result.missingIndices.join('، ')}</p>}
        <p className="mb-2 text-sm font-bold text-navy">{ar
          ? `معاينة: ${result.lines.length} سطر فروق أسعار` : `Preview: ${result.lines.length} lines`}</p>
        <div className="mb-4 max-h-[45vh] overflow-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[980px] border-collapse">
            <thead><tr>
              <th className={th}>{ar ? 'كود البند' : 'Code'}</th><th className={th}>{t.itemDescription}</th>
              <th className={th}>{t.element}</th><th className={th}>{ar ? 'شهر المحاسبة' : 'Month'}</th>
              <th className={th}>{t.qtyCurrent}</th><th className={th}>{t.unitPrice}</th>
              <th className={th}>{t.weight}</th><th className={th}>{t.baseIndex}</th>
              <th className={th}>{t.currentIndex}</th><th className={th}>{t.pdAmount}</th>
            </tr></thead>
            <tbody>{result.lines.map((l, i) => (
              <tr key={i} className="border-t border-slate-100 odd:bg-slate-50/60">
                <td className={td + ' font-bold text-navy'}>{l.code}</td>
                <td className="min-w-52 px-3 py-2 text-xs text-navy">{l.description}</td>
                <td className={td}>{l.element}</td><td className={td}>{l.month || '—'}</td>
                <td className={td}>{l.quantity}</td><td className={td}>{money(toCents(l.unitPrice))}</td>
                <td className={td}>{l.weightPercent}%</td><td className={td}>{l.baseIndex}</td>
                <td className={td}>{l.currentIndex}</td>
                <td className={td + ` font-bold ${l.amountCents < BigInt(0) ? 'text-red-600' : 'text-emerald-600'}`}>{money(l.amountCents)}</td>
              </tr>))}</tbody>
          </table>
        </div>
        <div className="mb-4 rounded-xl bg-slate-50 p-4 text-sm">
          {result.byElementMonth.map(g => (
            <div key={g.element + g.month} className="flex justify-between text-muted">
              <span>{g.element}{g.month ? ` · ${g.month}` : ''}</span><b>{money(g.amountCents)}</b></div>))}
          <div className="mt-2 flex justify-between border-t border-slate-200 pt-2">
            <span>{t.pdTotal}</span><b>{money(result.totalCents)}</b></div>
          {!!ded && ded.advance !== BigInt(0) && <div className="flex justify-between">
            <span>{t.advanceRecovery} ({contract.advance_percent}%)</span><b>-{money(ded.advance)}</b></div>}
          {!!ded && ded.twelve !== BigInt(0) && <div className="flex justify-between">
            <span>{ar ? 'خصم 12%' : '12% deduction'}</span><b>-{money(ded.twelve)}</b></div>}
          {!!ded && <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-base text-navy">
            <span className="font-bold">{ar ? 'صافي فروق الأسعار' : 'Net price differences'}</span>
            <b>{money(ded.net)}</b></div>}
        </div>
      </>}

      {needsReplace && editable && <label className="mb-4 flex cursor-pointer items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
        <input type="checkbox" checked={replaceOk} onChange={e => setReplaceOk(e.target.checked)} className="mt-1" />
        <span>{ar
          ? `تحذير: المستخلص عليه ${claim!.existingDiffs} سطر فروق أسعار محفوظ. أنا مؤكد إني عايز أستبدلهم بالحساب الجديد.`
          : `Warning: this claim has ${claim!.existingDiffs} saved lines. I confirm replacing them.`}</span>
      </label>}

      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={!canSave} onClick={confirmSave} className={btn}>
          {ar ? 'تأكيد وحفظ فروق الأسعار على المستخلص' : 'Confirm and save'}</button>
        <button type="button" className={btnGhost} onClick={closeWizard}>{t.cancel}</button>
      </div>
    </div>
  </div>;
}
