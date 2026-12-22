'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutDashboard, FolderKanban, CheckSquare, Wallet, FileText, ShoppingCart, Package, FolderOpen, BarChart3, Settings, LogOut, Building2, Users, Bell } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { dict, type Locale } from '@/lib/i18n';
import LanguageToggle from './LanguageToggle';
import NotificationBell from './NotificationBell';
import type { ReactNode } from 'react';
export default function Shell({ locale, orgName, children }: { locale: Locale; orgName?: string; children: ReactNode }) {
  const t = dict[locale]; const path = usePathname(); const router = useRouter();
  const items = [
    ['/dashboard', t.dashboard, LayoutDashboard], ['/projects', t.projects, FolderKanban],
    ['/tasks', t.tasks, CheckSquare], ['/finance', t.finance, Wallet],
    ['/contracts', t.contracts, FileText], ['/procurement', t.procurement, ShoppingCart],
    ['/inventory', t.inventory, Package], ['/clients', t.clients, Building2],
    ['/employees', t.employees, Users], ['/documents', t.documents, FolderOpen],
    ['/reports', t.reports, BarChart3], ['/notifications', t.notifications, Bell],
    ['/settings', t.settings, Settings],
  ] as const;
  async function logout() { await createClient().auth.signOut(); router.push('/login'); router.refresh(); }
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-64 shrink-0 flex-col bg-navy text-white md:flex">
        <div className="flex items-center gap-3 px-5 py-5">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald2 font-bold">ب</div>
          <div><div className="font-bold">{t.app}</div>
          <div className="text-xs text-slate-300">{orgName ?? ''}</div></div>
        </div>
        <nav className="flex-1 space-y-1 px-3">
          {items.map(([href,label,Icon]) => (
            <Link key={href} href={href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${path.startsWith(href) ? 'bg-brand font-semibold' : 'text-slate-200 hover:bg-white/10'}`}>
              <Icon size={18} />{label}</Link>))}
        </nav>
        <button onClick={logout} className="m-3 flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-200 hover:bg-white/10">
          <LogOut size={18} />{t.logout}</button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-200 bg-surface px-4 py-3 md:px-6">
          <span className="font-bold text-navy md:hidden">{t.app}</span>
          <span className="hidden text-sm text-muted md:block">{t.tagline}</span>
          <div className="flex items-center gap-2"><NotificationBell locale={locale} /><LanguageToggle locale={locale} /></div>
        </header>
        <nav className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-surface px-2 py-2 md:hidden">
          {items.map(([href,label]) => <Link key={href} href={href}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${path.startsWith(href) ? 'bg-brand text-white' : 'text-navy'}`}>{label}</Link>)}
        </nav>
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
