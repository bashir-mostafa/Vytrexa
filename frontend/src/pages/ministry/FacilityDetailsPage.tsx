import { useEffect, useState } from 'react'
import { useFacilityTypeLabel } from '../../hooks/useFacilityTypeLabel'
import { useNavigate, useParams } from 'react-router-dom'
import { Building2, GitBranch, Layers3, Mail, Pencil, ShieldCheck, Users } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { EmptyState, ErrorAlert, PageHeader, Panel, StatusBadge } from '../../components/OperationalUI'
import { UserOnboardingModal } from '../../components/UserOnboardingModal'
import { moduleLabels } from '../../utils/labels'
import { useAuth } from '../../context/AuthContext'
import { FacilityManagersPanel } from './FacilityManagersPanel'

interface FacilityDetails {
  id: number; name: string; org_type: string; governorate?: string; parent_id: number | null; parent_name: string | null; status: string
  enabled_modules: Record<string, boolean>
  children?: { id: number; name: string; org_type: string; status: string }[]
  departments: { id: number; name: string; code: string; is_active: boolean }[]
  memberships: { id: number; user_id: number; user_name: string; user_email: string; is_active: boolean; is_primary: boolean; permission_groups: { id: number; name: string }[]; licenses: { id: number; specialty: string; license_number: string; status: string }[] }[]
}

export function FacilityDetailsPage() {
  const { is_superuser, hasGovernoratePermission } = useAuth()
  const getTypeLabel = useFacilityTypeLabel()
  const { id } = useParams()
  const navigate = useNavigate()
  const [facility, setFacility] = useState<FacilityDetails | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [managerModalOpen, setManagerModalOpen] = useState(false)

  useEffect(() => {
    const facilityId = Number(id)
    if (!Number.isInteger(facilityId) || facilityId <= 0) {
      setError('معرّف المؤسسة غير صالح.')
      setLoading(false)
      return
    }
    apiClient.get<FacilityDetails>(`/api/ministry/facilities/${facilityId}/`)
      .then((response) => {
        const data = response.data
        setFacility({ ...data, departments: Array.isArray(data.departments) ? data.departments : [], memberships: Array.isArray(data.memberships) ? data.memberships.map((member) => ({ ...member, permission_groups: Array.isArray(member.permission_groups) ? member.permission_groups : [], licenses: Array.isArray(member.licenses) ? member.licenses : [] })) : [], enabled_modules: data.enabled_modules ?? {} })
        setName(data.name)
      })
      .catch((requestError) => setError(getApiErrorMessage(requestError)))
      .finally(() => setLoading(false))
  }, [id])

  if (loading) return <p className="text-sm text-slate-500">جارٍ تحميل تفاصيل المؤسسة…</p>
  if (error || !facility) return <div className="space-y-4"><ErrorAlert>{error || 'تعذر العثور على المؤسسة.'}</ErrorAlert><button type="button" onClick={() => navigate('/ministry-governance')} className="text-sm font-semibold text-teal-700">العودة إلى الحوكمة</button></div>

  const currentFacility = facility
  const canUpdate = hasGovernoratePermission('facilities.update', facility.governorate)
  const modules = Object.entries(facility.enabled_modules ?? {}).filter(([, enabled]) => enabled).map(([name]) => name)
  async function saveName() {
    if (!canUpdate) return
    if (!name.trim() || name.trim() === currentFacility.name) { setEditing(false); return }
    setSaving(true); setError('')
    try { const response = await apiClient.patch<FacilityDetails>(`/api/ministry/facilities/${currentFacility.id}/`, { name: name.trim() }); setFacility({ ...currentFacility, ...response.data, departments: response.data.departments ?? currentFacility.departments, memberships: response.data.memberships ?? currentFacility.memberships, enabled_modules: response.data.enabled_modules ?? currentFacility.enabled_modules }); setEditing(false) }
    catch (requestError) { setError(getApiErrorMessage(requestError)) } finally { setSaving(false) }
  }
  async function toggleActive() {
    if (!canUpdate) return
    setSaving(true); setError('')
    try { const response = await apiClient.patch<FacilityDetails>(`/api/ministry/facilities/${currentFacility.id}/`, { is_active: currentFacility.status !== 'active' }); setFacility({ ...currentFacility, ...response.data, departments: response.data.departments ?? currentFacility.departments, memberships: response.data.memberships ?? currentFacility.memberships, enabled_modules: response.data.enabled_modules ?? currentFacility.enabled_modules }) }
    catch (requestError) { setError(getApiErrorMessage(requestError)) } finally { setSaving(false) }
  }
  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader eyebrow="تفاصيل المؤسسة" title={facility.name} description={`${getTypeLabel(facility.org_type)} · الرقم التعريفي ${facility.id}`} backTo="/ministry-governance" action={<div className="flex flex-wrap items-center gap-2"><StatusBadge value={facility.status} />{is_superuser && <button type="button" onClick={()=>setManagerModalOpen(true)} className="rounded-lg bg-indigo-700 px-3 py-2 text-sm font-semibold text-white">تعيين مدير / إنشاء حساب</button>}{canUpdate && <button type="button" onClick={()=>setEditing(true)} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm"><Pencil size={14}/>تعديل الاسم</button>}{canUpdate && <button type="button" disabled={saving} onClick={()=>void toggleActive()} className="rounded-lg border border-amber-200 px-3 py-2 text-sm text-amber-700 disabled:opacity-50">{facility.status==='active'?'تعطيل المنشأة':'تفعيل المنشأة'}</button>}</div>} />
      {editing && <div className="rounded-xl border border-teal-200 bg-teal-50 p-4"><label className="block text-sm font-semibold">اسم المنشأة<input autoFocus value={name} onChange={event=>setName(event.target.value)} className="mt-2 h-10 w-full rounded-lg border bg-white px-3" /></label><div className="mt-3 flex gap-2"><button type="button" disabled={saving} onClick={()=>void saveName()} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">حفظ</button><button type="button" onClick={()=>{setName(facility.name);setEditing(false)}} className="rounded-lg border px-4 py-2 text-sm">إلغاء</button></div></div>}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <FacilityManagersPanel facilityId={facility.id} governorate={facility.governorate} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric icon={<Building2 size={18} />} label="نوع المؤسسة" value={getTypeLabel(facility.org_type)} />
        <Metric icon={<GitBranch size={18} />} label="المؤسسة الأم" value={facility.parent_name ?? 'مؤسسة رئيسية'} />
        <Metric icon={<Layers3 size={18} />} label="الأقسام" value={String(facility.departments.length)} />
        <Metric icon={<Users size={18} />} label="الموظفون" value={String(facility.memberships.length)} />
      </div>
      {is_superuser && <UserOnboardingModal isOpen={managerModalOpen} onClose={()=>setManagerModalOpen(false)} defaultOrganizationId={facility.id} />}
      <Panel title="الخدمات والوحدات المفعّلة" description="الوحدات المتاحة لهذه المؤسسة ضمن النظام.">
        {modules.length ? <div className="flex flex-wrap gap-2">{modules.map((module) => <span key={module} className="rounded-full bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800">{moduleLabels[module] ?? module}</span>)}</div> : <EmptyState title="لا توجد وحدات مفعّلة" description="يمكن تفعيل الوحدات من صفحة الحوكمة عبر تعديل المؤسسة." />}
      </Panel>
      <Panel title="الفروع والمنشآت التابعة" description="المنشآت المرتبطة بهذه المنشأة ضمن الهيكل الإداري.">
        {currentFacility.children?.length ? <div className="grid gap-3 sm:grid-cols-2">{currentFacility.children.map((child) => <div key={child.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3"><div><p className="font-semibold">{child.name}</p><p className="text-xs text-slate-500">{getTypeLabel(child.org_type)}</p></div><StatusBadge value={child.status} /></div>)}</div> : <p className="text-sm text-slate-500">لا توجد فروع أو منشآت تابعة.</p>}
      </Panel>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="الأقسام الرئيسية">
          {facility.departments.length ? <div className="space-y-2">{facility.departments.map((department) => <div key={department.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3"><div><p className="font-semibold text-slate-900">{department.name}</p><p className="text-xs text-slate-500">الرمز: {department.code}</p></div><StatusBadge value={department.is_active ? 'active' : 'inactive'} /></div>)}</div> : <p className="text-sm text-slate-500">لا توجد أقسام مسجلة.</p>}
        </Panel>
        <Panel title="الموظفون والصلاحيات">
          {facility.memberships.length ? <div className="space-y-3">{facility.memberships.map((member) => <article key={member.id} className="rounded-xl border border-slate-200 p-3"><div className="flex items-start justify-between gap-3"><div><p className="font-semibold text-slate-900">{member.user_name}</p><p className="mt-1 flex items-center gap-1 text-xs text-slate-500"><Mail size={12} />{member.user_email}</p></div><StatusBadge value={member.is_active ? 'active' : 'inactive'} /></div><div className="mt-2 flex flex-wrap gap-1">{member.permission_groups.map((group) => <span key={group.id} className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700"><ShieldCheck size={11} />{group.name}</span>)}</div></article>)}</div> : <p className="text-sm text-slate-500">لا يوجد موظفون مرتبطون بهذه المؤسسة.</p>}
        </Panel>
      </div>
    </div>
  )
}

function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><span className="grid h-9 w-9 place-items-center rounded-lg bg-teal-50 text-teal-700">{icon}</span><p className="mt-3 text-xs text-slate-500">{label}</p><p className="mt-1 font-bold text-slate-900">{value}</p></article>
}
