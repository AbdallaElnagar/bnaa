import LegalPage, { legalLocale } from '@/components/LegalPage';

export const metadata = { title: 'Terms of Use — Benaa | شروط الاستخدام — بنّاء' };

export default async function TermsPage() {
  const locale = await legalLocale();
  const ar = locale === 'ar';
  return (
    <LegalPage locale={locale} updated="2026-12-22"
      title={ar ? 'شروط الاستخدام' : 'Terms of Use'}
      sections={ar ? [
        { heading: 'الخدمة', body: [
          'بنّاء منصة سحابية لإدارة مشاريع شركات المقاولات والمكاتب الهندسية: مشاريع ومهام ومالية وعقود ومستخلصات وفروق أسعار ومشتريات ومخزون ومستندات.',
          'تبدأ كل شركة بشهر تجريبي مجاني كامل، ثم تختار خطة اشتراك شهرية أو سنوية. حدود كل خطة (مستخدمون ومشاريع ومساحة تخزين) معروضة قبل الاشتراك ومفروضة داخل النظام.',
        ]},
        { heading: 'حسابك ومسؤوليتك', body: [
          'أنت مسؤول عن صحة البيانات التي تدخلها وعن سرية بيانات دخولك وعن صلاحيات أعضاء فريقك. أبلغنا فورًا عند الاشتباه في استخدام غير مصرح به لحسابك.',
          'الحسابات المالية وفروق الأسعار أدوات مساعدة تعرض المدخلات والمعادلة والنتيجة؛ مراجعة المستخلصات واعتمادها مسؤولية شركتك والجهات الاستشارية المختصة، ولا تغني المنصة عن المحاسب أو المهندس المسؤول.',
        ]},
        { heading: 'الاشتراك والدفع والإلغاء', body: [
          'تُفعّل الخطة بعد تأكيد الدفع من بوابة الدفع، لا بمجرد اختيارها. عند انتهاء الفترة التجريبية أو الاشتراك دون تجديد تتوقف إضافة بيانات جديدة مع بقاء بياناتك متاحة للاطلاع والتصدير لفترة معقولة.',
          'يمكنك إلغاء التجديد في أي وقت من إعدادات الاشتراك أو عبر صفحة التواصل، ويستمر وصولك حتى نهاية الفترة المدفوعة. المبالغ المدفوعة عن فترة بدأت لا تُسترد إلا إذا تعذرت الخدمة من جانبنا.',
        ]},
        { heading: 'الاستخدام المقبول', body: [
          'يُحظر استخدام المنصة في نشاط غير قانوني، أو محاولة الوصول إلى بيانات شركات أخرى، أو إساءة استخدام واجهات النظام بما يضر بالخدمة أو بالمستخدمين الآخرين. يجوز تعليق الحسابات المخالفة.',
        ]},
        { heading: 'البيانات والملكية', body: [
          'بيانات شركتك ملك لك. تمنحنا فقط حق معالجتها لتشغيل الخدمة. يمكنك تصدير بياناتك المالية والمشاريع بصيغة CSV من داخل النظام.',
        ]},
        { heading: 'التوافر والمسؤولية', body: [
          'نسعى لتشغيل مستمر ونسخ احتياطي دوري، لكن الخدمة تُقدم كما هي دون ضمان خلوها من الأعطال. لا نتحمل مسؤولية قرارات مالية أو تعاقدية اتُّخذت بناءً على بيانات أدخلها المستخدم.',
        ]},
        { heading: 'تعديل الشروط', body: [
          'قد نحدّث هذه الشروط، وسنعلن التعديلات الجوهرية داخل المنصة قبل سريانها. استمرارك في الاستخدام بعد السريان يعني قبولك الشروط المعدلة.',
        ]},
      ] : [
        { heading: 'The service', body: [
          'Benaa is a cloud platform for construction companies and engineering offices: projects, tasks, finance, contracts, claims, price differences, procurement, inventory, and documents.',
          'Every company starts with a full free trial month, then chooses a monthly or annual plan. Plan limits (users, projects, storage) are shown before subscribing and enforced in the system.',
        ]},
        { heading: 'Your account and responsibilities', body: [
          'You are responsible for the accuracy of data you enter, for keeping your credentials secret, and for your team members’ permissions. Tell us immediately if you suspect unauthorized use.',
          'Financial and price-difference calculations are aids that show inputs, formula, and result. Reviewing and approving claims remains your company’s and its consultants’ responsibility; the platform does not replace your accountant or responsible engineer.',
        ]},
        { heading: 'Subscription, payment, cancellation', body: [
          'A plan activates only after the payment gateway confirms payment, not merely when selected. When a trial or subscription ends without renewal, adding new data pauses while your data stays available to view and export for a reasonable period.',
          'You may cancel renewal at any time from subscription settings or the contact page; access continues until the end of the paid period. Amounts for a period already started are non-refundable unless the service fails on our side.',
        ]},
        { heading: 'Acceptable use', body: [
          'You may not use the platform for unlawful activity, attempt to access other companies’ data, or abuse system interfaces in ways that harm the service or other users. Violating accounts may be suspended.',
        ]},
        { heading: 'Data and ownership', body: [
          'Your company data belongs to you. You grant us only the right to process it to operate the service. You can export financial and project data as CSV from inside the system.',
        ]},
        { heading: 'Availability and liability', body: [
          'We aim for continuous operation and periodic backups, but the service is provided as-is without a guarantee of being error-free. We are not liable for financial or contractual decisions made based on data entered by the user.',
        ]},
        { heading: 'Changes to these terms', body: [
          'We may update these terms and will announce material changes inside the platform before they take effect. Continued use after that means you accept the updated terms.',
        ]},
      ]} />
  );
}
