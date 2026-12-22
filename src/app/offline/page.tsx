export const metadata = { title: 'Benaa — غير متصل' };

// Public, static offline fallback. Rendered without auth or data so the
// service worker can precache it safely. Plain anchor (no JS needed) so
// it still works if the app chunks are not cached yet.
export default function OfflinePage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F5F7FA] px-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-sm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="بنّاء — Benaa" width={72} height={72}
          className="mx-auto mb-5 rounded-2xl" />
        <h1 className="text-xl font-extrabold text-navy">أنت غير متصل بالإنترنت</h1>
        <p className="mt-3 text-sm leading-7 text-muted">
          التطبيق مثبت على جهازك، لكن بيانات شركتك محفوظة بأمان على الخادم
          ولا تُخزَّن على الجهاز، لذلك تحتاج اتصالًا بالإنترنت لعرضها أو
          تعديلها. تحقق من الاتصال ثم حاول مرة أخرى.
        </p>
        <p className="mt-3 text-sm leading-6 text-muted" dir="ltr">
          You are offline. Benaa is installed on this device, but your
          company data stays on the server and is never cached here, so an
          internet connection is needed to view or edit it.
        </p>
        <a
          href="/dashboard"
          className="mt-6 inline-block rounded-xl bg-brand px-6 py-3 font-bold text-white hover:opacity-90"
        >
          إعادة المحاولة — Try again
        </a>
      </div>
    </div>
  );
}
