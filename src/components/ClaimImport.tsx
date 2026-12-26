'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { dict, type Locale } from '@/lib/i18n';
import { saveClaim } from '@/lib/actions';
import { formatCents, toCents } from '@/lib/money';
import { percentBp, percentOfCents } from '@/lib/decimal';
import { parseCsv, rowsToImport, sheetsToImport, templateCsv,
  type ImportItem, type ImportPreview } from '@/lib/claim-import';

const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand';
const label = 'mb-1 block text-xs font-semibold text-muted';
const btn = 'h-fit shrink-0 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-60';
const btnGhost = 'h-fit shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-navy hover:bg-slate-50';
const MAX_BYTES = 10 * 1024 * 1024;

export function ClaimImport({ locale, contract, items, previous, nextNumber }: {
  locale: Locale; contract: any; items: ImportItem[];
  previous: Record<string, string>; nextNumber: number;
}) {
  const t = dict[locale]; const router = useRouter();
  const ar = locale === 'ar';
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [number, setNumber] = useState(String(nextNumber));
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [deductions, setDeductions] = useState('0');
  const [notes, setNotes] = useState('');
  const [overBoqOk, setOverBoqOk] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open]);

  if (!open) return <button className={btnGhost} onClick={() => setOpen(true)}>
    {ar ? 'استيراد مستخلص من إكسيل' : 'Import claim from Excel'}</button>;

  const money = (c: bigint) => `${formatCents(c, locale)} ${t.egp}`;
  const gross = preview?.grossCents ?? BigInt(0);
  const retention = percentOfCents(gross, percentBp(contract.retention_percent));
  const advance = percentOfCents(gross, percentBp(contract.advance_percent));
  const net = gross - retention - advance - toCents(deductions || '0');
  const needsOverBoq = (preview?.overBoqCount ?? 0) > 0;
  const canSave = !!preview && !preview.headerError && preview.matched.length > 0 && !busy
    && (!needsOverBoq || overBoqOk);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setError(''); setPreview(null); setOverBoqOk(false);
    if (!file) return;
    if (file.size > MAX_BYTES) { setError(ar ? 'الملف أكبر من 10 ميجا' : 'File over 10 MB'); return; }
    setFileName(file.name); setBusy(true);
    try {
      if (/\.csv$/i.test(file.name)) {
        setPreview(rowsToImport(parseCsv(await file.text()), items, previous));
      } else if (/\.xlsx$/i.test(file.name)) {
        const readXlsxFile = (await import('read-excel-file/universal-single-thread')).default;
        const sheets = await readXlsxFile(file);
        setPreview(sheetsToImport(
          sheets.map(sh => ({ sheet: sh.sheet, data: sh.data as unknown[][] })), items, previous));
      } else {
        setError(ar ? 'الملف لازم يكون xlsx أو csv' : 'File must be .xlsx or .csv');
        return;
      }
    } catch {
      setError(ar ? 'معرفتش أقرأ الملف، اتأكد إنه إكسيل سليم' : 'Could not read the file');
    } finally { setBusy(false); }
  }

  function downloadTemplate() {
    const blob = new Blob([templateCsv(items)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'benaa-claim-template.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function confirmSave() {
    if (!preview || !canSave) return;
    if (!window.confirm(ar
      ? `هيتنشأ مستخلص رقم ${number} كمسودة بعدد ${preview.matched.length} بند وصافي ${money(net)}. تأكيد؟`
      : `Create draft claim ${number} with ${preview.matched.length} items, net ${money(net)}?`)) return;
    setBusy(true); setError('');
    const fd = new FormData();
    fd.set('contract_id', contract.id);
    fd.set('claim_number', number);
    fd.set('status', 'draft');
    if (start) fd.set('period_start', start);
    if (end) fd.set('period_end', end);
    fd.set('deductions', deductions || '0');
    if (notes) fd.set('notes', notes);
    if (overBoqOk) fd.set('allow_over_boq', '1');
    for (const r of preview.matched) fd.set(`qty_${r.item!.id}`, r.qtyCurrent);
    const res: any = await saveClaim(fd);
    setBusy(false);
    if (res?.error) setError(res.error);
    else { setOpen(false); router.refresh(); }
  }

  const th = 'sticky top-0 whitespace-nowrap bg-navy px-3 py-2 text-start text-xs font-bold text-white';
  const td = 'whitespace-nowrap px-3 py-2 text-xs text-muted';

  return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-navy/60 p-3 sm:p-6"
      role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
    <div className="w-full max-w-4xl rounded-2xl bg-surface p-5 shadow-xl" onClick={e => e.stopPropagation()}>
      <h3 className="mb-1 text-lg font-bold text-navy">{ar ? 'استيراد مستخلص من إكسيل' : 'Import claim from Excel'}</h3>
      <p className="mb-4 text-xs text-muted">
        {ar ? 'ارفع ملف المستخلص نفسه xlsx أو csv، وهندور على جدول البنود في أي شيت وأي صف (رقم البند ومقدار الأعمال التي تمت خلال هذه المدة). البنود اللي كميتها صفر مش هتتستورد، والمستخلص هيتنشأ كمسودة بعد ما تراجع المعاينة وتأكد.'
          : 'Upload the extract .xlsx/.csv itself; the items table is found on any sheet/row. Zero rows are skipped; the claim is created as a draft after preview.'}
      </p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input type="file" accept=".xlsx,.csv" onChange={onFile} className="text-sm" />
        <button type="button" className={btnGhost} onClick={downloadTemplate}>
          {ar ? 'تنزيل قالب ببنود العقد' : 'Download template'}</button>
        {fileName && <span className="text-xs text-muted">{fileName}</span>}
        {busy && <span className="text-xs text-muted">{ar ? 'بيقرأ الملف…' : 'Reading…'}</span>}
      </div>

      {preview?.headerError && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{preview.headerError}</p>}

      {preview && !preview.headerError && <>
        <div className="mb-4 grid gap-3 sm:grid-cols-4">
          <div><label className={label}>{t.claimNumber} *</label>
            <input type="number" min="1" value={number} onChange={e => setNumber(e.target.value)} className={input} /></div>
          <div><label className={label}>{t.periodStart}</label>
            <input type="date" value={start} onChange={e => setStart(e.target.value)} className={input} /></div>
          <div><label className={label}>{t.periodEnd}</label>
            <input type="date" value={end} onChange={e => setEnd(e.target.value)} className={input} /></div>
          <div><label className={label}>{t.deductions} ({t.egp})</label>
            <input type="number" min="0" step="0.01" value={deductions}
              onChange={e => setDeductions(e.target.value)} className={input} /></div>
        </div>
        <div className="mb-4"><label className={label}>{t.notes}</label>
          <input value={notes} onChange={e => setNotes(e.target.value)} className={input} /></div>

        <p className="mb-2 text-sm font-bold text-navy">
          {ar ? `معاينة: ${preview.matched.length} بند هيتستورد`
            : `Preview: ${preview.matched.length} items to import`}
          {preview.sheetName && <span className="text-muted">{ar ? ` · شيت «${preview.sheetName}»` : ` · sheet ${preview.sheetName}`}</span>}
          {!!preview.skippedZero && <span className="text-muted">{ar ? ` · ${preview.skippedZero} سطر صفر/قسم اتخطى` : ` · ${preview.skippedZero} zero/section rows skipped`}</span>}
          {preview.unmatched.length > 0 && <span className="text-red-600">
            {ar ? ` · ${preview.unmatched.length} سطر مش هيتستورد` : ` · ${preview.unmatched.length} rows skipped`}</span>}
        </p>
        <div className="mb-4 max-h-[45vh] overflow-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[820px] border-collapse">
            <thead><tr>
              <th className={th}>{ar ? 'صف' : 'Row'}</th>
              <th className={th}>{ar ? 'كود البند' : 'Code'}</th>
              <th className={th}>{t.itemDescription}</th>
              <th className={th}>{t.unit}</th>
              <th className={th}>{t.qtyCurrent}</th>
              <th className={th}>{t.qtyCumulative}</th>
              <th className={th}>{t.unitPrice}</th>
              <th className={th}>{ar ? 'القيمة' : 'Value'}</th>
              <th className={th}>{ar ? 'ملاحظات' : 'Notes'}</th>
            </tr></thead>
            <tbody>
              {preview.rows.map(r => (
                <tr key={r.rowNumber} className={`border-t border-slate-100 ${r.error ? 'bg-red-50' : 'odd:bg-slate-50/60'}`}>
                  <td className={td}>{r.rowNumber}</td>
                  <td className={td + ' font-bold text-navy'}>{r.code}</td>
                  <td className="min-w-56 px-3 py-2 text-xs text-navy">{r.item?.description ?? '—'}</td>
                  <td className={td}>{r.item?.unit ?? ''}</td>
                  <td className={td}>{r.qtyCurrent || '—'}</td>
                  <td className={td}>{r.qtyCumulative || '—'}</td>
                  <td className={td}>{r.item ? money(toCents(r.item.unit_price)) : '—'}</td>
                  <td className={td + ' font-bold text-navy'}>{r.qtyCurrent ? money(r.amountCents) : '—'}</td>
                  <td className="min-w-48 px-3 py-2 text-xs">
                    {r.error && <span className="font-bold text-red-600">{r.error}</span>}
                    {r.warnings.map(w => <div key={w} className="text-amber-600">⚠ {w}</div>)}
                  </td>
                </tr>))}
            </tbody>
          </table>
        </div>

        {needsOverBoq && <label className="mb-4 flex cursor-pointer items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <input type="checkbox" checked={overBoqOk} onChange={e => setOverBoqOk(e.target.checked)} className="mt-1" />
          <span>{ar
            ? `${preview.overBoqCount} بند تراكميه تجاوز كمية المقايسة (زي ما هو في المستخلص الفعلي). أنا مؤكد إني عايز أحفظ المستخلص بالتجاوز ده.`
            : `${preview.overBoqCount} item(s) exceed the BOQ quantity. I confirm saving with this overrun.`}</span>
        </label>}

        <div className="mb-4 rounded-xl bg-slate-50 p-4 text-sm">
          <div className="flex justify-between"><span>{t.gross}</span><b>{money(gross)}</b></div>
          <div className="flex justify-between"><span>{t.retentionAmount} ({contract.retention_percent}%)</span><b>-{money(retention)}</b></div>
          <div className="flex justify-between"><span>{t.advanceRecovery} ({contract.advance_percent}%)</span><b>-{money(advance)}</b></div>
          <div className="flex justify-between"><span>{t.deductions}</span><b>-{money(toCents(deductions || '0'))}</b></div>
          <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-base text-navy">
            <span className="font-bold">{t.netClaim}</span><b>{money(net)}</b></div>
        </div>
      </>}

      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={!canSave} onClick={confirmSave} className={btn}>
          {ar ? 'تأكيد وإنشاء مسودة المستخلص' : 'Confirm and create draft'}</button>
        <button type="button" className={btnGhost} onClick={() => setOpen(false)}>{t.cancel}</button>
      </div>
    </div>
  </div>;
}
