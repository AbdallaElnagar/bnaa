import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import type { Locale } from '@/lib/i18n';
export async function requireSession() {
  const locale: Locale = (await cookies()).get('locale')?.value === 'en' ? 'en' : 'ar';
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');
  const { data: memberships } = await supabase
    .from('organization_members')
    .select('organization_id, role_key, organizations(name)')
    .eq('user_id', user.id).eq('status','active');
  return { locale, supabase, user, memberships: memberships ?? [] };
}
