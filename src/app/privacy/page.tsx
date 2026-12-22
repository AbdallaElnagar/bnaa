import LegalPage, { legalLocale } from '@/components/LegalPage';

export const metadata = { title: 'Privacy Policy — Benaa | سياسة الخصوصية — بنّاء' };

export default async function PrivacyPage() {
  const locale = await legalLocale();
  const ar = locale === 'ar';
  return (
    <LegalPage locale={locale} updated="2026-12-22"
      title={ar ? 'سياسة الخصوصية' : 'Privacy Policy'}
      sections={ar ? [
        { heading: 'ما البيانات التي نجمعها؟', body: [
          'بيانات الحساب: الاسم والبريد الإلكتروني وكلمة المرور المشفرة لدى مزود المصادقة.',
          'بيانات شركتك التي تدخلها بنفسك: المشاريع والمهام والعقود والمستخلصات والبيانات المالية والمشتريات والمخزون والموظفون والمستندات المرفوعة.',
          'بيانات تشغيلية محدودة: سجلات الأمان والتدقيق اللازمة لحماية الحساب وتشخيص الأعطال.',
        ]},
        { heading: 'كيف نستخدم البيانات؟', body: [
          'لتشغيل المنصة فقط: إدارة مشاريع شركتك وحساباتها ومستنداتها، وإرسال دعوات الفريق والتنبيهات التي تطلبها.',
          'لا نبيع بياناتك ولا نستخدم بيانات شركتك في الإعلانات. كل شركة معزولة عن غيرها بصلاحيات على مستوى قاعدة البيانات.',
        ]},
        { heading: 'المدفوعات', body: [
          'تتم المدفوعات عبر بوابة دفع خارجية (Paymob عند تفعيلها). لا نخزن أرقام بطاقات ائتمان على خوادمنا؛ نحتفظ فقط بسجل الاشتراك وحالة الدفع ورقم العملية.',
        ]},
        { heading: 'المشاركة مع مزودي الخدمة', body: [
          'نعتمد على مزودين لتشغيل الخدمة: الاستضافة وقاعدة البيانات والتخزين الخاص (Supabase وVercel)، وبوابة الدفع، وخدمة البريد عند تفعيلها. يصل كل مزود إلى الحد الأدنى اللازم لأداء دوره.',
        ]},
        { heading: 'الأمان والاحتفاظ', body: [
          'المستندات المرفوعة خاصة بشركتك وتُتاح بروابط تحميل موقعة قصيرة العمر. نحتفظ ببياناتك طوال فترة اشتراكك، ويمكنك طلب تصديرها أو حذفها عبر صفحة التواصل.',
        ]},
        { heading: 'حقوقك', body: [
          'يمكنك طلب الاطلاع على بياناتك أو تصحيحها أو حذف حسابك وبيانات شركتك. قد نحتفظ بسجلات الفواتير والتدقيق للمدة التي يفرضها القانون.',
        ]},
      ] : [
        { heading: 'What we collect', body: [
          'Account data: name, email, and your password hashed by the authentication provider.',
          'Company data you enter yourself: projects, tasks, contracts, claims, financial records, procurement, inventory, employees, and uploaded documents.',
          'Limited operational data: security and audit logs needed to protect accounts and diagnose faults.',
        ]},
        { heading: 'How we use it', body: [
          'Only to run the platform: managing your company projects, calculations and documents, and sending the invitations and notifications you request.',
          'We do not sell your data or use company data for advertising. Every company is isolated from others with database-level row security.',
        ]},
        { heading: 'Payments', body: [
          'Payments run through an external gateway (Paymob when enabled). We never store card numbers; we keep only the subscription record, payment status, and transaction reference.',
        ]},
        { heading: 'Service providers', body: [
          'We rely on providers to operate the service: hosting, database and private storage (Supabase and Vercel), the payment gateway, and email delivery when enabled. Each provider gets the minimum access needed for its role.',
        ]},
        { heading: 'Security and retention', body: [
          'Uploaded documents are private to your company and served through short-lived signed download links. We keep your data while your subscription is active; you can request export or deletion via the contact page.',
        ]},
        { heading: 'Your rights', body: [
          'You may request access to, correction of, or deletion of your account and company data. Invoice and audit records may be retained for the period required by law.',
        ]},
      ]} />
  );
}
