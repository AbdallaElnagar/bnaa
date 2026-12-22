import Link from 'next/link';
import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { orgData } from '@/lib/data';
import { dict } from '@/lib/i18n';
import { markNotificationRead, markAllNotificationsRead } from '@/lib/actions';
import { safeNotificationLink } from '@/lib/notify';

export default async function Notifications() {
  const { locale, supabase, user, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const { data } = await supabase.from('notifications')
    .select('*').eq('user_id', user.id)
    .order('created_at', { ascending: false }).limit(100);
  const items = data ?? [];
  const hasUnread = items.some((n: any) => !n.is_read);
  const fmt = (iso: string) => new Intl.DateTimeFormat(
    locale === 'ar' ? 'ar-EG' : 'en-GB',
    { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  return (
    <Shell locale={locale} orgName={org?.organizations?.name}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-navy">{t.notifications}</h1>
        {hasUnread && (
          <form action={async () => { 'use server'; await markAllNotificationsRead(); }}>
            <button className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">
              {t.markAllRead}</button>
          </form>)}
      </div>
      {!items.length
        ? <p className="rounded-2xl bg-surface p-6 text-muted shadow-sm">{t.noNotifications}</p>
        : <ul className="space-y-3">
            {items.map((n: any) => (
              <li key={n.id}
                className={`rounded-2xl p-4 shadow-sm ${n.is_read ? 'bg-surface' : 'bg-blue-50 ring-1 ring-brand/30'}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-navy">
                        {locale === 'ar' ? n.title_ar : n.title_en}</span>
                      {!n.is_read && <span className="rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">{t.unread}</span>}
                    </div>
                    {(locale === 'ar' ? n.body_ar : n.body_en) && (
                      <p className="mt-1 text-sm text-muted">
                        {locale === 'ar' ? n.body_ar : n.body_en}</p>)}
                    <p className="mt-1 text-xs text-muted">{fmt(n.created_at)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {safeNotificationLink(n.link) && (
                      <Link href={safeNotificationLink(n.link) as string}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-navy">
                        {locale === 'ar' ? 'فتح' : 'Open'}</Link>)}
                    {!n.is_read && (
                      <form action={async () => { 'use server'; await markNotificationRead(n.id); }}>
                        <button className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white">
                          {t.markRead}</button>
                      </form>)}
                  </div>
                </div>
              </li>))}
          </ul>}
    </Shell>
  );
}
