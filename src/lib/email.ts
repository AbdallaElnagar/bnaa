// Transactional email via Resend — SERVER ONLY. Never import this from a
// client component: it reads RESEND_API_KEY. Env-gated: without both
// RESEND_API_KEY and EMAIL_FROM, sending is skipped and callers keep their
// manual fallback (e.g. copyable invite link). Sending never throws, so an
// email failure can never break the underlying action.
const RESEND_URL = 'https://api.resend.com/emails';

export function emailConfig() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) return null;
  return { apiKey, from };
}
export function emailConfigured() { return emailConfig() !== null; }

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c] as string));
}

// Absolute app URL for links inside emails. Returns null when
// NEXT_PUBLIC_APP_URL is unset/invalid; templates then omit the button.
export function appUrl(path = '/') {
  const base = (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/$/, '');
  if (!/^https?:\/\/[^/\s]+/.test(base)) return null;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export type EmailResult = { sent: boolean; skipped?: boolean };

export async function sendEmail(opts: {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  kind: string;
  idempotencyKey?: string;
}): Promise<EmailResult> {
  const cfg = emailConfig();
  const to = (Array.isArray(opts.to) ? opts.to : [opts.to])
    .map(v => v?.trim()).filter(v => v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
  if (!cfg || !to.length) return { sent: false, skipped: true };
  try {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
        ...(opts.idempotencyKey
          ? { 'Idempotency-Key': opts.idempotencyKey.slice(0, 256) } : {}),
      },
      body: JSON.stringify({
        from: cfg.from, to, subject: opts.subject,
        html: opts.html, text: opts.text,
        tags: [{ name: 'kind', value: opts.kind.replace(/[^A-Za-z0-9_-]/g, '_') }],
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      // Log status only — never the payload (invite links, addresses).
      console.error(`[email] Resend send failed kind=${opts.kind} status=${res.status}`);
      return { sent: false };
    }
    return { sent: true };
  } catch (err) {
    console.error(`[email] Resend send error kind=${opts.kind}`,
      err instanceof Error ? err.message : 'unknown');
    return { sent: false };
  }
}

// Simple Arabic RTL template matching the Benaa brand colours.
export function arabicEmailHtml(opts: {
  heading: string; body: string;
  ctaLabel?: string; ctaUrl?: string | null;
  footer?: string;
}) {
  const button = opts.ctaUrl && opts.ctaLabel
    ? `<p style="margin:24px 0"><a href="${escapeHtml(opts.ctaUrl)}"
        style="background:#2563EB;color:#ffffff;text-decoration:none;
        padding:12px 24px;border-radius:8px;display:inline-block;font-weight:bold">
        ${escapeHtml(opts.ctaLabel)}</a></p>
       <p style="color:#64748B;font-size:13px;direction:ltr;text-align:left">
        ${escapeHtml(opts.ctaUrl)}</p>`
    : '';
  return `<!doctype html>
<html lang="ar" dir="rtl"><body style="margin:0;background:#F5F7FA;
  font-family:Tahoma,Arial,sans-serif;color:#172033">
  <div style="max-width:560px;margin:24px auto;background:#ffffff;
    border-radius:16px;padding:32px">
    ${appUrl('/logo.png')
      ? `<div style="margin-bottom:20px"><img src="${escapeHtml(appUrl('/logo.png') as string)}" width="64" height="64" alt="بنّاء — Benaa" style="border-radius:14px;display:block"></div>`
      : '<div style="color:#14243A;font-size:22px;font-weight:bold;margin-bottom:20px">بنّاء</div>'}
    <h1 style="font-size:19px;color:#14243A;margin:0 0 12px">${escapeHtml(opts.heading)}</h1>
    <p style="font-size:15px;line-height:1.9;margin:0">${escapeHtml(opts.body)}</p>
    ${button}
    <p style="color:#64748B;font-size:13px;line-height:1.8;margin-top:24px">
      ${escapeHtml(opts.footer ?? 'وصلتك الرسالة دي من منصة بنّاء لإدارة مشاريع المقاولات والهندسة.')}</p>
  </div>
</body></html>`;
}

export async function sendInviteEmail(opts: {
  to: string; inviteLink: string; orgName?: string | null;
  roleKey: string; inviterName?: string | null;
}): Promise<EmailResult> {
  const org = opts.orgName?.trim();
  const heading = org ? `دعوة للانضمام إلى ${org} على بنّاء` : 'دعوة للانضمام إلى بنّاء';
  const body = `${opts.inviterName?.trim() ? `${opts.inviterName.trim()} دعاك` : 'تمت دعوتك'}`
    + `${org ? ` للانضمام إلى شركة ${org}` : ' للانضمام'} بدور ${opts.roleKey}. `
    + 'افتح الرابط وسجّل الدخول أو أنشئ حسابًا بنفس البريد ده عشان تقبل الدعوة. '
    + 'الرابط صالح لمدة ٧ أيام.';
  return sendEmail({
    to: opts.to, kind: 'invite',
    subject: heading,
    html: arabicEmailHtml({
      heading, body, ctaLabel: 'قبول الدعوة', ctaUrl: opts.inviteLink,
      footer: 'لو ما كنتش متوقع الدعوة دي، تجاهل الرسالة ومش هيحصل أي حاجة.',
    }),
    text: `${heading}\n\n${body}\n\n${opts.inviteLink}`,
  });
}

export async function sendNoticeEmail(opts: {
  to: string; kind: string; subject: string; body: string;
  link?: string; idempotencyKey?: string;
}): Promise<EmailResult> {
  const url = opts.link ? appUrl(opts.link) : null;
  return sendEmail({
    to: opts.to, kind: opts.kind, subject: opts.subject,
    html: arabicEmailHtml({
      heading: opts.subject, body: opts.body,
      ctaLabel: 'فتح بنّاء', ctaUrl: url,
    }),
    text: `${opts.subject}\n\n${opts.body}${url ? `\n\n${url}` : ''}`,
    idempotencyKey: opts.idempotencyKey,
  });
}
