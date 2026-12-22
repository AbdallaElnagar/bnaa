'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { dict, type Locale } from '@/lib/i18n';
export default function CreateOrg({ locale }: { locale: Locale }) {
  const t = dict[locale]; const router = useRouter();
  const [name, setName] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    const { error } = await createClient().rpc('create_organization', { org_name: name });
    if (error) { setError(error.message); setBusy(false); } else router.refresh();
  }
  return <form onSubmit={submit} className="max-w-md rounded-2xl bg-surface p-6 shadow-sm">
    <h2 className="mb-2 text-lg font-bold text-navy">{t.createOrg}</h2>
    <p className="mb-2 text-sm text-muted">{t.noOrg}</p>
    <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">{t.freeTrialMonth} — {t.freeTrialMonthHint}</p>
    <input className="mb-4 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-brand"
      placeholder={t.orgName} value={name} onChange={e=>setName(e.target.value)} required minLength={2} />
    {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    <button disabled={busy} className="rounded-lg bg-brand px-5 py-2.5 font-semibold text-white disabled:opacity-60">{t.createOrg}</button>
  </form>;
}
