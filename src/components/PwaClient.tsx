'use client';

import { useEffect, useState } from 'react';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

// Registers the service worker (production only) and shows an install
// banner when the browser offers installation (Chrome/Edge on Windows
// and Android). On iOS Safari there is no prompt event; users install
// via Share -> Add to Home Screen.
export default function PwaClient() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [offline, setOffline] = useState(false);
  const ar = typeof document !== 'undefined' && document.documentElement.lang !== 'en';

  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // PWA is progressive enhancement; never break the app for it.
      });
    }
    const onPrompt = (e: Event) => {
      e.preventDefault();
      if (!localStorage.getItem('benaa-install-dismissed')) {
        setDeferred(e as BeforeInstallPromptEvent);
      }
    };
    const onInstalled = () => setDeferred(null);
    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);
    setOffline(!navigator.onLine);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  async function install() {
    if (!deferred) return;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    if (outcome === 'dismissed') {
      localStorage.setItem('benaa-install-dismissed', '1');
    }
    setDeferred(null);
  }

  function dismiss() {
    localStorage.setItem('benaa-install-dismissed', '1');
    setDeferred(null);
  }

  return (
    <>
      {offline && (
        <div className="fixed inset-x-0 top-0 z-50 bg-amber-500 px-4 py-2 text-center text-sm font-semibold text-white">
          {ar
            ? 'غير متصل بالإنترنت — البيانات لا تُحفظ على الجهاز، أعد الاتصال للمتابعة'
            : 'You are offline — data is not stored on this device; reconnect to continue'}
        </div>
      )}
      {deferred && (
        <div className="fixed bottom-4 inset-x-4 z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-navy p-4 text-white shadow-lg sm:inset-x-auto sm:end-4 sm:mx-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon-192.png" alt="" className="h-11 w-11 rounded-lg" />
          <div className="min-w-0 flex-1">
            <div className="font-bold">{ar ? 'ثبّت بنّاء على جهازك' : 'Install Benaa on this device'}</div>
            <div className="text-xs text-slate-300">
              {ar ? 'يفتح كتطبيق من سطح المكتب أو الشاشة الرئيسية' : 'Opens as an app from your desktop or home screen'}
            </div>
          </div>
          <button onClick={install} className="shrink-0 rounded-lg bg-emerald2 px-4 py-2 text-sm font-bold hover:opacity-90">
            {ar ? 'تثبيت' : 'Install'}
          </button>
          <button onClick={dismiss} aria-label={ar ? 'إغلاق' : 'Dismiss'} className="shrink-0 rounded-lg px-2 py-2 text-slate-300 hover:text-white">
            ✕
          </button>
        </div>
      )}
    </>
  );
}
