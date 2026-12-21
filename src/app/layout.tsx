import './globals.css';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
export const metadata = { title: 'Benaa — بنّاء', description: 'One Platform. Complete Project Control.' };
export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = (await cookies()).get('locale')?.value === 'en' ? 'en' : 'ar';
  return (
    <html lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <body>{children}</body>
    </html>
  );
}
