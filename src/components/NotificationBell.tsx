'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Bell } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { dict, type Locale } from '@/lib/i18n';

export default function NotificationBell({ locale }: { locale: Locale }) {
  const t = dict[locale];
  const path = usePathname();
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { count } = await supabase.from('notifications')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id).eq('is_read', false);
        if (!cancelled) setUnread(count ?? 0);
      } catch { /* pre-migration: bell stays at zero */ }
    })();
    return () => { cancelled = true; };
  }, [path]);
  return (
    <Link href="/notifications" aria-label={t.notifications} title={t.notifications}
      className="relative rounded-lg border border-slate-300 bg-white p-1.5 text-navy hover:bg-slate-50">
      <Bell size={18} />
      {unread > 0 && (
        <span className="absolute -end-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">
          {unread > 99 ? '99+' : unread}
        </span>)}
    </Link>
  );
}
