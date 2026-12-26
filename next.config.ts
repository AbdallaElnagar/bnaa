import type { NextConfig } from 'next';

// V-15: Content-Security-Policy ships report-only by default so a missed
// source cannot break the pilot; set CSP_ENFORCE=1 (after watching reports /
// console violations in production) to enforce the same policy. Next.js
// inline bootstrap scripts/styles require 'unsafe-inline' until nonce-based
// CSP via middleware is adopted; everything else is locked to self +
// Supabase (REST/Auth/Storage/Realtime) + Paymob checkout.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://accept.paymob.com",
  "frame-src https://accept.paymob.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
].join('; ');
const cspHeaderKey = process.env.CSP_ENFORCE !== '0'
  ? 'Content-Security-Policy'
  : 'Content-Security-Policy-Report-Only';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          // HSTS: browsers only honour this over HTTPS; no preload (that is
          // hard to undo) — add preload only with a stable custom domain.
          { key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains' },
          { key: cspHeaderKey, value: csp },
        ],
      },
      {
        source: '/invite/:path*',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
      {
        // Service worker must never be HTTP-cached, or updates stall.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
        ],
      },
      {
        source: '/manifest.webmanifest',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=3600' },
          { key: 'Content-Type', value: 'application/manifest+json' },
        ],
      },
    ];
  },
};

export default nextConfig;
