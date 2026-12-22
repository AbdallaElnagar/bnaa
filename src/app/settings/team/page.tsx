import Shell from '@/components/Shell';
import CreateOrg from '@/components/CreateOrg';
import { InviteForm, MemberActions, RevokeInviteButton } from '@/components/Forms';
import { orgData } from '@/lib/data';
import { dict } from '@/lib/i18n';

export default async function Page() {
  const { locale, supabase, user, org, orgId } = await orgData();
  const t = dict[locale];
  if (!orgId) return <Shell locale={locale}><CreateOrg locale={locale} /></Shell>;
  const myRole = (org as any)?.role_key as string | undefined;
  const canManage = myRole === 'owner' || myRole === 'admin';

  const [{ data: members }, { data: invites }, { data: roles }] = await Promise.all([
    supabase.from('organization_members')
      .select('id, user_id, role_key, status, created_at')
      .eq('organization_id', orgId).order('created_at'),
    canManage
      ? supabase.from('organization_invites')
          .select('id, email, role_key, status, expires_at, created_at')
          .eq('organization_id', orgId).eq('status', 'pending')
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    supabase.from('roles').select('key, name_ar, name_en'),
  ]);
  const ids = (members ?? []).map((m: any) => m.user_id);
  const { data: profiles } = ids.length
    ? await supabase.from('user_profiles').select('id, full_name, email').in('id', ids)
    : { data: [] };
  const profileById = new Map((profiles ?? []).map((p: any) => [p.id, p]));
  const roleName = (key: string) => {
    const r = (roles ?? []).find((x: any) => x.key === key);
    return r ? (locale === 'ar' ? r.name_ar : r.name_en) : key;
  };
  const fmtDate = (v?: string | null) => v ? String(v).slice(0, 10) : '—';

  return <Shell locale={locale} orgName={org?.organizations?.name}>
    <h1 className="mb-6 text-2xl font-bold text-navy">{t.team}</h1>
    {!canManage && <p className="mb-6 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
      {t.teamOwnerAdminOnly}</p>}
    {canManage && <InviteForm locale={locale} canInviteOwner={myRole === 'owner'} />}

    <h2 className="mb-3 text-lg font-bold text-navy">{t.members}</h2>
    <div className="mb-8 space-y-3">
      {(members ?? []).map((m: any) => {
        const p: any = profileById.get(m.user_id);
        const isSelf = m.user_id === user.id;
        return <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
          <div className="min-w-48 flex-1">
            <div className="font-bold text-navy">
              {p?.full_name || p?.email || m.user_id.slice(0, 8)}
              {isSelf && <span className="ms-2 text-sm text-muted">({t.you})</span>}
            </div>
            <div className="text-xs text-muted" dir="ltr">{p?.email ?? ''}</div>
            <div className="mt-1 text-sm text-muted">
              {t.role}: {roleName(m.role_key)} · {(t as any)[m.status] ?? m.status}
            </div>
          </div>
          {canManage && <MemberActions locale={locale} memberId={m.id}
            roleKey={m.role_key} canGrantOwner={myRole === 'owner'} isSelf={isSelf} />}
        </div>;
      })}
    </div>

    {canManage && <>
      <h2 className="mb-3 text-lg font-bold text-navy">{t.pendingInvites}</h2>
      {!(invites ?? []).length
        ? <div className="rounded-2xl border border-dashed border-slate-300 bg-surface p-8 text-center text-muted">{t.noInvites}</div>
        : <div className="space-y-3">{(invites ?? []).map((inv: any) => (
          <div key={inv.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm">
            <div className="min-w-48 flex-1">
              <div className="font-bold text-navy" dir="ltr">{inv.email}</div>
              <div className="text-sm text-muted">
                {t.role}: {roleName(inv.role_key)} · {t.expires}: {fmtDate(inv.expires_at)}
              </div>
            </div>
            <RevokeInviteButton locale={locale} id={inv.id} />
          </div>))}</div>}
    </>}
  </Shell>;
}
