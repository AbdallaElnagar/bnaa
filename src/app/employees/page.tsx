import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { EmployeeForm, AttendanceForm, ArchivePeopleButton } from '@/components/Forms';
import { orgData } from '@/lib/data';
import { formatMoney } from '@/lib/money';
import { dict } from '@/lib/i18n';

export default async function Page() {
  const { locale, supabase, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: employees }, { data: attendance }] = await Promise.all([
    supabase.from('employees').select('*').eq('organization_id', orgId)
      .is('deleted_at', null).order('name'),
    supabase.from('attendance').select('*').eq('organization_id', orgId)
      .eq('attendance_date', today).is('deleted_at', null),
  ]);
  const todayByEmployee = new Map((attendance ?? []).map((a: any) => [a.employee_id, a]));
  const active = (employees ?? []).filter((e: any) => e.status === 'active');
  const presentToday = (attendance ?? [])
    .filter((a: any) => a.status === 'present' || a.status === 'late').length;
  const cards = [
    [t.totalEmployees, String(employees?.length ?? 0)],
    [t.active, String(active.length)],
    [t.presentToday, String(presentToday)],
  ] as const;
  const badge = (status: string) => status === 'present'
    ? 'bg-emerald-100 text-emerald-700' : status === 'late'
    ? 'bg-amber-100 text-amber-700' : status === 'absent'
    ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700';
  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-bold text-navy">{t.employees}</h1>
      <EmployeeForm locale={locale} />
    </div>
    <div className="mb-6 grid gap-4 sm:grid-cols-3">{cards.map(([label, value]) => (
      <div key={label} className="rounded-2xl bg-surface p-5 shadow-sm">
        <div className="text-2xl font-bold text-navy">{value}</div>
        <div className="mt-1 text-sm text-muted">{label}</div>
      </div>))}</div>
    {!employees?.length
      ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-10 text-center text-muted">{t.noEmployees}</div>
      : <div className="space-y-3">{employees.map((e: any) => {
        const a = todayByEmployee.get(e.id);
        return <div key={e.id} className="rounded-2xl bg-surface p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-48 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-navy">{e.name}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                  {(t as any)[e.status]}</span>
                {a
                  ? <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge(a.status)}`}>
                      {t.attendanceToday}: {(t as any)[a.status]}</span>
                  : <span className="text-xs text-muted">{t.attendanceToday}: {t.notMarked}</span>}
              </div>
              <div className="text-xs text-muted">
                {[e.job_title, e.department, e.phone, e.email,
                  e.hire_date ? `${t.hireDate}: ${e.hire_date}` : '',
                  Number(e.salary) > 0 ? `${t.salary}: ${formatMoney(e.salary, locale)}` : '']
                  .filter(Boolean).join(' · ')}
              </div>
            </div>
            <EmployeeForm locale={locale} employee={e} />
            <ArchivePeopleButton locale={locale} table="employees" id={e.id} />
          </div>
          {e.status === 'active' && <div className="mt-3 border-t border-slate-100 pt-3">
            <AttendanceForm locale={locale} employeeId={e.id} today={a} />
          </div>}
        </div>;
      })}</div>}
  </Shell>;
}
