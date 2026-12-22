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

// V-06: notification links must be same-site paths. Reject protocol-relative
// (//evil.example), backslash, absolute-URL and control-char links so a forged
// notification cannot phish from inside the app. Also cap text lengths.
export function safeNotificationLink(link?: string | null): string | null {
  if (!link) return null;
  const v = String(link).trim();
  if (v.length > 500 || /[\s\\\u0000-\u001f]/.test(v)) return null;
  if (v === '/') return v;
  return /^\/[^/]/.test(v) ? v : null;
}

function sanitizeNotice(notice: Notice): Notice {
  return {
    ...notice,
    title_ar: String(notice.title_ar ?? '').slice(0, 200),
    title_en: String(notice.title_en ?? '').slice(0, 200),
    body_ar: notice.body_ar?.slice(0, 1000),
    body_en: notice.body_en?.slice(0, 1000),
    link: safeNotificationLink(notice.link) ?? undefined,
  };
}

export async function notifyUsers(supabase: any, orgId: string,
  userIds: string[], rawNotice: Notice, exceptUserId?: string) {
  const notice = sanitizeNotice(rawNotice);
  const targets = [...new Set(userIds)].filter(id => id && id !== exceptUserId);
  if (!targets.length) return;
  // Insert in-app rows. Deduped notices insert one row per user: a unique
  // violation on (user_id, dedup_key) means that user was already notified
  // today, so only successful first inserts get the email — dashboard
  // reloads don't re-email. (RETURNING can't be used to detect this: the
  // select policy only exposes the actor's own rows.)
  let inserted: string[] = [];
  try {
    for (const user_id of targets) {
      const { data, error } = await supabase.rpc('create_notification', {
        p_organization_id: orgId, p_user_id: user_id, p_type: notice.type,
        p_title_ar: notice.title_ar, p_title_en: notice.title_en,
        p_body_ar: notice.body_ar ?? null, p_body_en: notice.body_en ?? null,
        p_link: notice.link ?? null, p_dedup_key: notice.dedup_key ?? null,
      });
      if (!error && data) inserted.push(user_id);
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
