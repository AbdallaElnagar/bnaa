import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  FolderKanban, Wallet, FileText, ShoppingCart, Users, FolderOpen, Check,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { dict, type Locale } from '@/lib/i18n';
import LanguageToggle from '@/components/LanguageToggle';
import Logo from '@/components/Logo';

// Fallback mirrors the seeded placeholder prices; used only until migration
// 12 makes active plans publicly readable (or if the DB is unreachable).
const FALLBACK_PLANS = [
  { key: 'starter', name_ar: 'الأساسية', name_en: 'Starter', price_monthly: 499, price_annual: 4990, limits: { users: 5, projects: 10, storage_mb: 1024 } },
  { key: 'professional', name_ar: 'الاحترافية', name_en: 'Professional', price_monthly: 999, price_annual: 9990, limits: { users: 25, projects: 50, storage_mb: 10240 } },
  { key: 'business', name_ar: 'الأعمال', name_en: 'Business', price_monthly: 1999, price_annual: 19990, limits: { users: 100, projects: 500, storage_mb: 51200 } },
];

export default async function Home() {
  const locale: Locale = (await cookies()).get('locale')?.value === 'en' ? 'en' : 'ar';
  const t = dict[locale];
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) redirect('/dashboard');

  const { data: dbPlans } = await supabase.from('subscription_plans')
    .select('*').eq('is_active', true).order('sort_order');
  const plans = dbPlans?.length ? dbPlans : FALLBACK_PLANS;
  const money = (v: number) => new Intl.NumberFormat(
    locale === 'ar' ? 'ar-EG' : 'en-EG', { maximumFractionDigits: 0 }).format(Number(v));
  const features = [
    [FolderKanban, t.featProjects, t.featProjectsBody],
    [Wallet, t.featFinance, t.featFinanceBody],
    [FileText, t.featContracts, t.featContractsBody],
    [ShoppingCart, t.featProcurement, t.featProcurementBody],
    [Users, t.featTeam, t.featTeamBody],
    [FolderOpen, t.featDocs, t.featDocsBody],
  ] as const;

  return (
    <div className="min-h-screen bg-[#F5F7FA]">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 md:px-6">
        <div className="flex items-center gap-3">
          <Logo size={44} />
          <div>
            <div className="font-bold text-navy">{t.app}</div>
            <div className="text-xs text-muted">{t.tagline}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <LanguageToggle locale={locale} />
          <Link href="/login"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-navy">
            {t.login}</Link>
          <Link href="/register"
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">
            {t.register}</Link>
        </div>
      </header>

      <section className="bg-navy text-white">
        <div className="mx-auto max-w-6xl px-4 py-16 text-center md:px-6 md:py-24">
          <Logo size={112} className="mx-auto mb-6 rounded-3xl shadow-lg" />
          <span className="inline-block rounded-full bg-emerald2/20 px-4 py-1.5 text-sm font-semibold text-emerald-300">
            {t.freeTrialMonth}</span>
          <h1 className="mx-auto mt-6 max-w-3xl text-3xl font-extrabold leading-snug md:text-5xl md:leading-snug">
            {t.landingHero}</h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-slate-300 md:text-lg">
            {t.landingSub}</p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/register"
              className="rounded-xl bg-emerald2 px-6 py-3 font-bold text-white hover:opacity-90">
              {t.startFreeMonth}</Link>
            <Link href="/login"
              className="rounded-xl border border-white/40 px-6 py-3 font-semibold text-white hover:bg-white/10">
              {t.haveAccountCta}</Link>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14 md:px-6">
        <h2 className="mb-8 text-center text-2xl font-bold text-navy">{t.features}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(([Icon, title, body]) => (
            <div key={title} className="rounded-2xl bg-surface p-6 shadow-sm">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand/10 text-brand">
                <Icon size={22} /></div>
              <h3 className="mt-4 font-bold text-navy">{title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">{body}</p>
            </div>))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-16 md:px-6">
        <h2 className="mb-2 text-center text-2xl font-bold text-navy">{t.pricing}</h2>
        <p className="mb-8 text-center text-sm text-muted">{t.chooseAfterTrial}</p>
        <div className="grid gap-4 md:grid-cols-3">
          {plans.map((plan: any) => {
            const limits = plan.limits ?? {};
            const rows = [
              limits.users != null && `${limits.users} ${t.usersLimit}`,
              limits.projects != null && `${limits.projects} ${t.projectsLimit}`,
              limits.storage_mb != null && `${limits.storage_mb >= 1024
                ? `${limits.storage_mb / 1024} GB` : `${limits.storage_mb} MB`} ${t.storageLimit}`,
            ].filter(Boolean) as string[];
            return (
              <div key={plan.key}
                className={`rounded-2xl bg-surface p-6 shadow-sm ${plan.key === 'professional' ? 'ring-2 ring-brand' : ''}`}>
                <h3 className="font-bold text-navy">
                  {locale === 'ar' ? plan.name_ar : plan.name_en}</h3>
                <div className="mt-3 text-3xl font-extrabold text-navy">
                  {money(plan.price_monthly)}
                  <span className="text-sm font-medium text-muted"> {t.egp} / {t.perMonth}</span>
                </div>
                <div className="mt-1 text-sm text-muted">
                  {money(plan.price_annual)} {t.egp} / {t.perYear}</div>
                <ul className="mt-5 space-y-2 text-sm text-navy">
                  {rows.map(r => (
                    <li key={r} className="flex items-center gap-2">
                      <Check size={16} className="text-emerald2" />{r}</li>))}
                </ul>
                <Link href="/register"
                  className="mt-6 block rounded-xl bg-brand px-4 py-2.5 text-center font-semibold text-white hover:opacity-90">
                  {t.startFreeMonth}</Link>
              </div>);
          })}
        </div>
      </section>

      <footer className="border-t border-slate-200 py-6 text-center text-sm text-muted">
        <span className="inline-flex items-center gap-2"><Logo size={24} />{t.app} — {t.tagline}</span>
      </footer>
    </div>
  );
}
