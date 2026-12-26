// Same-site redirect target only: rejects protocol-relative, backslash and
// control-char tricks (/\\evil.com resolves externally in WHATWG URL).
export function safeNextPath(next?: string | null): string {
  if (!next) return '/dashboard';
  const v = String(next).trim();
  if (!v.startsWith('/') || v.startsWith('//') || /[\\\s\u0000-\u001f]/.test(v))
    return '/dashboard';
  try {
    const u = new URL(v, 'https://benaa.invalid');
    if (u.origin !== 'https://benaa.invalid') return '/dashboard';
    return u.pathname + u.search + u.hash;
  } catch { return '/dashboard'; }
}
