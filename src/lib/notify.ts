// Best-effort in-app notifications. Failures (e.g. migration 12 not run yet)
// never break the underlying action.
export type Notice = {
  type: 'invite_accepted' | 'claim_status' | 'low_stock' | 'task_assigned'
    | 'trial_ending' | 'general';
  title_ar: string; title_en: string;
  body_ar?: string; body_en?: string;
  link?: string; dedup_key?: string;
};

export async function notifyUsers(supabase: any, orgId: string,
  userIds: string[], notice: Notice, exceptUserId?: string) {
  const targets = [...new Set(userIds)].filter(id => id && id !== exceptUserId);
  if (!targets.length) return;
  try {
    await supabase.from('notifications').upsert(
      targets.map(user_id => ({ organization_id: orgId, user_id, ...notice })),
      { onConflict: 'user_id,dedup_key', ignoreDuplicates: true });
  } catch { /* notifications are best-effort */ }
}

export async function notifyRoles(supabase: any, orgId: string,
  roles: string[], notice: Notice, exceptUserId?: string) {
  try {
    const { data } = await supabase.from('organization_members')
      .select('user_id').eq('organization_id', orgId).eq('status', 'active')
      .in('role_key', roles);
    await notifyUsers(supabase, orgId,
      (data ?? []).map((m: any) => m.user_id), notice, exceptUserId);
  } catch { /* best-effort */ }
}

// Dashboard-load check: warn owners/admins once per day when the free trial
// ends within 7 days (dedup_key prevents repeats on every page load).
export async function ensureTrialEndingNotice(supabase: any, orgId: string,
  userId: string, subscription: any) {
  if (!subscription || subscription.status !== 'trial'
      || !subscription.trial_ends_at) return;
  const ends = new Date(subscription.trial_ends_at).getTime();
  const daysLeft = Math.ceil((ends - Date.now()) / 86400000);
  if (daysLeft < 0 || daysLeft > 7) return;
  const day = new Date().toISOString().slice(0, 10);
  await notifyUsers(supabase, orgId, [userId], {
    type: 'trial_ending',
    title_ar: 'الشهر التجريبي قرب يخلص',
    title_en: 'Your free trial is ending soon',
    body_ar: daysLeft === 0
      ? 'الشهر التجريبي بيخلص النهاردة. اختر خطة اشتراك عشان تكمل من غير توقف.'
      : `فاضل ${daysLeft} يوم على نهاية الشهر التجريبي. اختر خطة اشتراك عشان تكمل من غير توقف.`,
    body_en: daysLeft === 0
      ? 'Your free month ends today. Choose a subscription plan to continue without interruption.'
      : `${daysLeft} day(s) left in your free month. Choose a subscription plan to continue without interruption.`,
    link: '/settings/subscription',
    dedup_key: `trial-ending:${orgId}:${day}`,
  });
}
