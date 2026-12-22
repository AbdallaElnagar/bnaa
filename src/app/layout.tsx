import './globals.css';
import { cookies } from 'next/headers';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import PwaClient from '@/components/PwaClient';

export const metadata: Metadata = {
  title: 'Benaa — بنّاء',
  description: 'One Platform. Complete Project Control.',
  manifest: '/manifest.webmanifest',
  applicationName: 'Benaa',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Benaa' },
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  themeColor: '#14243A',
  width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = (await cookies()).get('locale')?.value === 'en' ? 'en' : 'ar';
  return (
    <html lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <body>
        {children}
        <PwaClient />
      </body>
    </html>
  );
}
