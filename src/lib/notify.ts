// Best-effort in-app notifications + transactional email for selected types.
// Failures (e.g. migration 12 not run yet, Resend not configured/down) never
// break the underlying action.
import { emailConfigured, sendNoticeEmail } from '@/lib/email';

export type Notice = {
  type: 'invite_accepted' | 'claim_status' | 'low_stock' | 'task_assigned'
    | 'trial_ending' | 'general';
  title_ar: string; title_en: string;
  body_ar?: string; body_en?: string;
  link?: string; dedup_key?: string;
};

// Notice types that also go out by email (when Resend is configured).
// Task assignment / invite-accepted stay in-app only.
const EMAILED_TYPES = new Set(['claim_status', 'low_stock', 'trial_ending']);

export async function notifyUsers(supabase: any, orgId: string,
  userIds: string[], notice: Notice, exceptUserId?: string) {
  const targets = [...new Set(userIds)].filter(id => id && id !== exceptUserId);
  if (!targets.length) return;
  // Insert in-app rows. Deduped notices insert one row per user: a unique
  // violation on (user_id, dedup_key) means that user was already notified
  // today, so only successful first inserts get the email — dashboard
  // reloads don't re-email. (RETURNING can't be used to detect this: the
  // select policy only exposes the actor's own rows.)
  let inserted: string[] = [];
  try {
    if (notice.dedup_key) {
      for (const user_id of targets) {
        const { error } = await supabase.from('notifications')
          .insert({ organization_id: orgId, user_id, ...notice });
        if (!error) inserted.push(user_id);
      }
    } else {
      await supabase.from('notifications').insert(
        targets.map(user_id => ({ organization_id: orgId, user_id, ...notice })));
      inserted = targets;
    }
  } catch { /* notifications are best-effort */ }

  if (!emailConfigured() || !EMAILED_TYPES.has(notice.type)) return;
  // Deduped notices (trial ending) email only on first insert; if the
  // notifications table is unavailable we cannot dedupe, so skip the email
  // rather than spam on every dashboard load. One-off notices email all
  // targets even if the in-app insert failed.
  const emailTargets = notice.dedup_key ? inserted : targets;
  if (!emailTargets.length) return;
  try {
    const { data: profiles } = await supabase.from('user_profiles')
      .select('id, email').in('id', emailTargets);
    await Promise.all((profiles ?? [])
      .filter((p: any) => p.email)
      .map((p: any) => sendNoticeEmail({
        to: p.email,
        kind: notice.type,
        subject: notice.title_ar,
        body: notice.body_ar || notice.title_ar,
        link: notice.link,
        idempotencyKey: notice.dedup_key
          ? `${notice.dedup_key}:${p.id}` : undefined,
      })));
  } catch (err) {
    console.error('[email] notice email lookup failed',
      err instanceof Error ? err.message : 'unknown');
  }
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
// ends within 7 days (dedup_key prevents repeats on every page load, for
// both the in-app notice and the email).
export async function ensureTrialEndingNotice(supabase: any, orgId: string,
  userId: string, subscription: any) {
  if (!subscription || subscription.status !== 'trial'
      || !subscription.trial_ends_at) return;
  const ends = new Date(subscription.trial_ends_at).getTime();
  const daysLeft = Math.ceil((ends - Date.now()) / 86400000);
  if (daysLeft < 0 || daysLeft > 7) return;
  const day = new Date().toISOString().slice(0, 10);
  const notice: Notice = {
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
  };
  // Owners/admins own billing; if the roles lookup yields nobody (e.g. RLS
  // quirks), fall back to the current user so the warning is not lost.
  const { data: admins } = await supabase.from('organization_members')
    .select('user_id').eq('organization_id', orgId).eq('status', 'active')
    .in('role_key', ['owner', 'admin']);
  const ids = (admins ?? []).map((m: any) => m.user_id);
  await notifyUsers(supabase, orgId, ids.length ? ids : [userId], notice);
}
