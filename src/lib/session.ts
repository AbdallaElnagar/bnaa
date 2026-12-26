import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import type { Locale } from '@/lib/i18n';
export async function requireSession() {
  const locale: Locale = (await cookies()).get('locale')?.value === 'en' ? 'en' : 'ar';
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');
  // V-09: deterministic tenant order (oldest membership first) instead of an
  // unordered memberships[0], and suspended organizations are excluded so a
  // platform suspension actually blocks app access. There is still no org
  // switcher: multi-org users land in their oldest active org (see DEPLOY
  // §10); RLS remains the authorization boundary either way.
  const { data: rows } = await supabase
    .from('organization_members')
    .select('organization_id, role_key, created_at, organizations(name, status, deleted_at)')
    .eq('user_id', user.id).eq('status','active')
    .order('created_at', { ascending: true });
  const all = rows ?? [];
  const memberships = all.filter((m: any) =>
    !m.organizations?.deleted_at && (!m.organizations?.status || m.organizations.status === 'active'));
  const suspendedMemberships = all.filter((m: any) =>
    m.organizations?.status && m.organizations.status !== 'active');
  return { locale, supabase, user, memberships, suspendedMemberships };
}
