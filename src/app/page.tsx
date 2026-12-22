import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  FolderKanban, Wallet, FileText, ShoppingCart, Users, FolderOpen, Check,
  CalendarCheck, LayoutGrid, Languages, Calculator, ArrowDown,
  Building2, ClipboardList, TrendingUp, Sparkles,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { dict, type Locale } from '@/lib/i18n';
import LanguageToggle from '@/components/LanguageToggle';
import Logo from '@/components/Logo';
import Reveal from '@/components/Reveal';

// Fallback mirrors the seeded placeholder prices; used only until migration
// 12 makes active plans publicly readable (or if the DB is unreachable).
const FALLBACK_PLANS = [
  { key: 'starter', name_ar: 'الأساسية', name_en: 'Starter', price_monthly: 499, price_annual: 4990, limits: { users: 5, projects: 10, storage_mb: 1024 } },
  { key: 'professional', name_ar: 'الاحترافية', name_en: 'Professional', price_monthly: 999, price_annual: 9990, limits: { users: 25, projects: 50, storage_mb: 10240 } },
  { key: 'business', name_ar: 'الأعمال', name_en: 'Business', price_monthly: 1999, price_annual: 19990, limits: { users: 100, projects: 500, storage_mb: 51200 } },
];

// Landing-only copy (kept local so the shared i18n dictionary stays lean).
const COPY = {
  ar: {
    stats: [
      [CalendarCheck, '٣٠ يوم', 'شهر كامل تجريبي مجانًا'],
      [LayoutGrid, '٦ وحدات', 'مشاريع ومالية وعقود ومخزون'],
      [Calculator, 'فروق أسعار', 'بالمعادلة المصرية والأرقام القياسية'],
      [Languages, 'عربي + English', 'واجهة كاملة باللغتين'],
    ],
    stepsTitle: 'ابدأ في ثلاث خطوات',
    steps: [
      [Building2, 'أنشئ شركتك', 'سجل وأنشئ شركتك وادعُ فريقك بأدوار وصلاحيات محددة.'],
      [ClipboardList, 'أضف مشروعك الأول', 'مراحل ومهام وعقود وبنود، كلها مرتبطة بمشروع واحد.'],
      [TrendingUp, 'تابع المستخلصات والأرباح', 'مستخلصات وفروق أسعار وتقارير مالية لحظة بلحظة.'],
    ],
    recommended: 'الموصى بها',
    ctaTitle: 'مشروعك الجاي يستاهل إدارة أذكى',
    ctaBody: 'ابدأ شهرك التجريبي المجاني النهاردة، من غير بطاقة ائتمان.',
    scroll: 'اكتشف المميزات',
  },
  en: {
    stats: [
      [CalendarCheck, '30 days', 'A full free trial month'],
      [LayoutGrid, '6 modules', 'Projects, finance, contracts, inventory'],
      [Calculator, 'Price differences', 'Egyptian formula with official indices'],
      [Languages, 'Arabic + English', 'Full bilingual interface'],
    ],
    stepsTitle: 'Start in three steps',
    steps: [
      [Building2, 'Create your company', 'Register, create your company and invite your team with roles.'],
      [ClipboardList, 'Add your first project', 'Phases, tasks, contracts and items linked to one project.'],
      [TrendingUp, 'Track claims & profit', 'Claims, price differences and live financial reports.'],
    ],
    recommended: 'Recommended',
    ctaTitle: 'Your next project deserves smarter management',
    ctaBody: 'Start your free month today — no credit card required.',
    scroll: 'Explore features',
  },
} as const;

// Animated blueprint crane linework drawn over the hero photo.
function CraneArt({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 420" fill="none" aria-hidden="true" className={className}>
      {/* tower */}
      <path d="M150 420 V70 M182 420 V70" stroke="rgba(147,197,253,.5)" strokeWidth="2" className="landing-crane-draw" />
      <path d="M150 380 L182 340 L150 300 L182 260 L150 220 L182 180 L150 140 L182 100"
        stroke="rgba(147,197,253,.35)" strokeWidth="1.5" className="landing-crane-line" />
      {/* jib + counter-jib */}
      <path d="M40 84 H312 M166 34 L312 84 M166 34 L52 84" stroke="rgba(52,211,153,.65)" strokeWidth="2" className="landing-crane-draw" />
      <path d="M166 70 V34" stroke="rgba(52,211,153,.65)" strokeWidth="2" />
      <rect x="34" y="84" width="26" height="34" rx="3" stroke="rgba(147,197,253,.5)" strokeWidth="1.5" />
      {/* trolley, cable and swaying hook */}
      <g className="landing-hook" style={{ transformOrigin: '272px 84px' }}>
        <path d="M272 84 V210" stroke="rgba(52,211,153,.8)" strokeWidth="1.5" className="landing-crane-line" />
        <rect x="258" y="210" width="28" height="20" rx="3" stroke="rgba(52,211,153,.8)" strokeWidth="1.5" />
        <path d="M272 230 v14 a10 10 0 1 1 -10 -10" stroke="rgba(52,211,153,.9)" strokeWidth="2" />
      </g>
      {/* dimension ticks */}
      <path d="M150 404 H182 M150 398 v12 M182 398 v12" stroke="rgba(147,197,253,.45)" strokeWidth="1.2" />
    </svg>
  );
}

export default async function Home() {
  const locale: Locale = (await cookies()).get('locale')?.value === 'en' ? 'en' : 'ar';
  const t = dict[locale];
  const c = COPY[locale];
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
    <div className="min-h-screen overflow-x-clip bg-[#F5F7FA]">
      <noscript><style>{'.landing-reveal{opacity:1!important;transform:none!important}'}</style></noscript>

      {/* ---------- Hero: architectural photo + navy overlay + motion ---------- */}
      <section className="relative isolate overflow-hidden bg-navy text-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/hero.webp" alt="" aria-hidden="true"
          className="landing-hero-img absolute inset-0 -z-20 h-full w-full object-cover object-center" />
        <div aria-hidden="true"
          className="absolute inset-0 -z-10 bg-gradient-to-b from-[#0B1728]/85 via-[#14243A]/55 to-[#0B1728]/95" />
        <div aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_60%_50%_at_50%_38%,rgba(37,99,235,.28),transparent_70%)]" />
        <div aria-hidden="true" className="landing-blueprint absolute inset-0 -z-10" />
        <CraneArt className="pointer-events-none absolute -bottom-6 end-2 -z-10 hidden h-[480px] opacity-70 lg:block xl:end-16" />
        <CraneArt className="pointer-events-none absolute -bottom-10 start-0 -z-10 hidden h-[340px] -scale-x-100 opacity-40 xl:block" />

        <header className="relative mx-auto flex max-w-6xl items-center justify-between px-4 py-4 md:px-6">
          <div className="flex items-center gap-3">
            <Logo size={46} className="shadow-lg shadow-black/40 ring-1 ring-white/25" />
            <div>
              <div className="text-lg font-extrabold leading-tight">{t.app}</div>
              <div className="text-xs text-slate-300">{t.tagline}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle locale={locale} />
            <Link href="/login"
              className="rounded-lg border border-white/35 bg-white/10 px-4 py-2 text-sm font-semibold text-white backdrop-blur transition hover:bg-white/20">
              {t.login}</Link>
            <Link href="/register"
              className="landing-cta rounded-lg bg-emerald2 px-4 py-2 text-sm font-bold text-white shadow-lg shadow-emerald-900/40 transition hover:brightness-110">
              {t.register}</Link>
          </div>
        </header>

        <div className="relative mx-auto max-w-6xl px-4 pb-10 pt-6 text-center md:px-6 md:pb-14 md:pt-10">
          <span className="landing-fade-up inline-flex items-center gap-2 rounded-full border border-emerald-300/40 bg-emerald2/20 px-4 py-1.5 text-sm font-semibold text-emerald-200 backdrop-blur">
            <span className="landing-pulse-dot h-2 w-2 rounded-full bg-emerald-400" />
            {t.freeTrialMonth}</span>
          <h1 className="landing-fade-up mx-auto mt-4 max-w-3xl bg-gradient-to-b from-white via-white to-emerald-200/90 bg-clip-text text-4xl font-extrabold leading-snug text-transparent drop-shadow md:text-5xl md:leading-snug xl:text-6xl xl:leading-snug"
            style={{ animationDelay: '120ms' }}>
            {t.landingHero}</h1>
          <p className="landing-fade-up mx-auto mt-4 max-w-2xl text-base leading-relaxed text-slate-200 md:text-lg"
            style={{ animationDelay: '260ms' }}>
            {t.landingSub}</p>
          <div className="landing-fade-up mt-7 flex flex-wrap items-center justify-center gap-3"
            style={{ animationDelay: '400ms' }}>
            <Link href="/register"
              className="landing-cta rounded-xl bg-emerald2 px-7 py-3.5 font-bold text-white shadow-xl shadow-emerald-900/50 transition hover:-translate-y-0.5 hover:brightness-110">
              {t.startFreeMonth}</Link>
            <Link href="/login"
              className="rounded-xl border border-white/40 bg-white/10 px-7 py-3.5 font-semibold text-white backdrop-blur transition hover:-translate-y-0.5 hover:bg-white/20">
              {t.haveAccountCta}</Link>
          </div>

          {/* Floating glass stat cards */}
          <div className="mx-auto mt-10 grid max-w-4xl grid-cols-2 gap-3 text-start lg:grid-cols-4">
            {c.stats.map(([Icon, value, label], i) => (
              <div key={label}
                className="landing-fade-up rounded-2xl border border-white/15 bg-white/10 p-3.5 shadow-xl shadow-black/25 backdrop-blur-md transition hover:bg-white/15"
                style={{ animationDelay: `${540 + i * 140}ms` }}>
                <div className="landing-float" style={{ animationDelay: `${i * 0.9}s` }}>
                  <Icon size={22} className="text-emerald-300" />
                  <div className="mt-2 text-lg font-extrabold leading-tight">{value}</div>
                  <div className="mt-0.5 text-xs leading-relaxed text-slate-300">{label}</div>
                </div>
              </div>))}
          </div>

          <a href="#features"
            className="landing-fade-up mt-7 inline-flex flex-col items-center gap-1 text-xs font-medium text-slate-300 transition hover:text-white"
            style={{ animationDelay: '1130ms' }}>
            {c.scroll}
            <ArrowDown size={16} className="animate-bounce" />
          </a>
        </div>
      </section>

      {/* ---------- Features ---------- */}
      <section id="features" className="mx-auto max-w-6xl scroll-mt-8 px-4 py-16 md:px-6 md:py-20">
        <Reveal>
          <h2 className="text-center text-3xl font-extrabold text-navy">{t.features}</h2>
          <div className="mx-auto mt-3 h-1.5 w-16 rounded-full bg-gradient-to-l from-brand to-emerald2" />
        </Reveal>
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(([Icon, title, body], i) => (
            <Reveal key={title} delay={(i % 3) * 130}>
              <div className="group relative h-full overflow-hidden rounded-2xl bg-surface p-6 shadow-sm ring-1 ring-slate-100 transition duration-300 hover:-translate-y-2 hover:shadow-2xl hover:shadow-blue-900/10">
                <div aria-hidden="true"
                  className="absolute inset-x-0 top-0 h-1 origin-right scale-x-0 bg-gradient-to-l from-brand to-emerald2 transition-transform duration-500 group-hover:scale-x-100" />
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-brand to-emerald2 text-white shadow-lg shadow-blue-900/20 transition duration-300 group-hover:scale-110 group-hover:-rotate-3">
                  <Icon size={23} /></div>
                <h3 className="mt-4 text-lg font-bold text-navy">{title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{body}</p>
              </div>
            </Reveal>))}
        </div>
      </section>

      {/* ---------- How it works: blueprint band ---------- */}
      <section className="relative isolate overflow-hidden bg-navy py-16 text-white md:py-20">
        <div aria-hidden="true" className="landing-blueprint absolute inset-0 -z-10 opacity-70" />
        <div aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_55%_60%_at_50%_0%,rgba(16,185,129,.18),transparent_70%)]" />
        <div className="mx-auto max-w-6xl px-4 md:px-6">
          <Reveal>
            <h2 className="text-center text-3xl font-extrabold">{c.stepsTitle}</h2>
            <div className="mx-auto mt-3 h-1.5 w-16 rounded-full bg-gradient-to-l from-brand to-emerald2" />
          </Reveal>
          <div className="relative mt-12 grid gap-8 md:grid-cols-3">
            <div aria-hidden="true"
              className="absolute inset-x-16 top-7 hidden border-t-2 border-dashed border-emerald-300/30 md:block" />
            {c.steps.map(([Icon, title, body], i) => (
              <Reveal key={title} delay={i * 160} className="relative text-center">
                <div className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-brand to-emerald2 shadow-xl shadow-black/40 ring-4 ring-navy">
                  <Icon size={26} />
                  <span className="absolute -top-2 -end-2 flex h-6 w-6 items-center justify-center rounded-full bg-white text-xs font-extrabold text-navy shadow">
                    {locale === 'ar' ? ['١', '٢', '٣'][i] : i + 1}</span>
                </div>
                <h3 className="mt-4 text-lg font-bold">{title}</h3>
                <p className="mx-auto mt-1.5 max-w-xs text-sm leading-relaxed text-slate-300">{body}</p>
              </Reveal>))}
          </div>
        </div>
      </section>

      {/* ---------- Pricing ---------- */}
      <section className="mx-auto max-w-6xl px-4 py-16 md:px-6 md:py-20">
        <Reveal>
          <h2 className="text-center text-3xl font-extrabold text-navy">{t.pricing}</h2>
          <div className="mx-auto mt-3 h-1.5 w-16 rounded-full bg-gradient-to-l from-brand to-emerald2" />
          <p className="mt-4 text-center text-sm text-muted">{t.chooseAfterTrial}</p>
        </Reveal>
        <div className="mt-10 grid items-stretch gap-5 md:grid-cols-3">
          {plans.map((plan: any, i: number) => {
            const limits = plan.limits ?? {};
            const rows = [
              limits.users != null && `${limits.users} ${t.usersLimit}`,
              limits.projects != null && `${limits.projects} ${t.projectsLimit}`,
              limits.storage_mb != null && `${limits.storage_mb >= 1024
                ? `${limits.storage_mb / 1024} GB` : `${limits.storage_mb} MB`} ${t.storageLimit}`,
            ].filter(Boolean) as string[];
            const featured = plan.key === 'professional';
            return (
              <Reveal key={plan.key} delay={i * 140} className="h-full">
                <div className={`relative flex h-full flex-col rounded-3xl p-7 transition duration-300 hover:-translate-y-2 ${
                  featured
                    ? 'bg-navy text-white shadow-2xl shadow-blue-950/30 ring-2 ring-emerald2 md:scale-[1.04] md:hover:scale-[1.06]'
                    : 'bg-surface shadow-sm ring-1 ring-slate-200 hover:shadow-2xl hover:shadow-blue-900/10'}`}>
                  {featured && (
                    <span className="absolute -top-3.5 start-6 inline-flex items-center gap-1 rounded-full bg-emerald2 px-3 py-1 text-xs font-bold text-white shadow-lg">
                      <Sparkles size={13} />{c.recommended}</span>)}
                  <h3 className={`text-lg font-bold ${featured ? 'text-white' : 'text-navy'}`}>
                    {locale === 'ar' ? plan.name_ar : plan.name_en}</h3>
                  <div className={`mt-4 text-4xl font-extrabold ${featured ? 'text-white' : 'text-navy'}`}>
                    {money(plan.price_monthly)}
                    <span className={`text-sm font-medium ${featured ? 'text-slate-300' : 'text-muted'}`}> {t.egp} / {t.perMonth}</span>
                  </div>
                  <div className={`mt-1 text-sm ${featured ? 'text-slate-300' : 'text-muted'}`}>
                    {money(plan.price_annual)} {t.egp} / {t.perYear}</div>
                  <ul className={`mt-6 flex-1 space-y-2.5 text-sm ${featured ? 'text-slate-100' : 'text-navy'}`}>
                    {rows.map(r => (
                      <li key={r} className="flex items-center gap-2">
                        <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${featured ? 'bg-emerald2/25 text-emerald-300' : 'bg-emerald2/10 text-emerald2'}`}>
                          <Check size={13} /></span>{r}</li>))}
                  </ul>
                  <Link href="/register"
                    className={`mt-7 block rounded-xl px-4 py-3 text-center font-bold transition hover:brightness-110 ${
                      featured ? 'landing-cta bg-emerald2 text-white shadow-lg shadow-emerald-900/40'
                        : 'bg-brand text-white shadow-lg shadow-blue-900/20'}`}>
                    {t.startFreeMonth}</Link>
                </div>
              </Reveal>);
          })}
        </div>
      </section>

      {/* ---------- Final CTA over the hero photo ---------- */}
      <section className="relative isolate overflow-hidden py-20 text-center text-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/hero.webp" alt="" aria-hidden="true" loading="lazy"
          className="absolute inset-0 -z-20 h-full w-full object-cover object-[50%_72%]" />
        <div aria-hidden="true"
          className="absolute inset-0 -z-10 bg-gradient-to-b from-[#0B1728]/80 via-[#14243A]/70 to-[#0B1728]/90" />
        <Reveal className="mx-auto max-w-3xl px-4 md:px-6">
          <Logo size={72} className="mx-auto mb-5 rounded-2xl shadow-2xl shadow-black/50 ring-1 ring-white/25" />
          <h2 className="text-3xl font-extrabold leading-snug md:text-4xl md:leading-snug">{c.ctaTitle}</h2>
          <p className="mt-3 text-slate-200">{c.ctaBody}</p>
          <Link href="/register"
            className="landing-cta mt-8 inline-block rounded-xl bg-emerald2 px-8 py-3.5 font-bold text-white shadow-xl shadow-emerald-900/50 transition hover:-translate-y-0.5 hover:brightness-110">
            {t.startFreeMonth}</Link>
        </Reveal>
      </section>

      <footer className="bg-[#0B1728] py-7 text-center text-sm text-slate-300">
        <span className="inline-flex items-center gap-2">
          <Logo size={26} />{t.app} — {t.tagline}</span>
        <nav className="mt-3 flex flex-wrap justify-center gap-5 font-semibold">
          <Link href="/privacy" className="hover:text-white">{locale === 'ar' ? 'سياسة الخصوصية' : 'Privacy Policy'}</Link>
          <Link href="/terms" className="hover:text-white">{locale === 'ar' ? 'شروط الاستخدام' : 'Terms of Use'}</Link>
          <Link href="/contact" className="hover:text-white">{locale === 'ar' ? 'تواصل معنا' : 'Contact us'}</Link>
        </nav>
      </footer>
    </div>
  );
}
