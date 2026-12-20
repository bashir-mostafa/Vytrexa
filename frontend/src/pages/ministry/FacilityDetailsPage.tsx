import { LoadingState } from '../../components/OperationalUI'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Building2, GitBranch, Layers3, LayoutDashboard, Plus, Settings2, Users } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { DataTable } from '../../components/tables/DataTable'
import { TableAction } from '../../components/tables/TableAction'
import { FacilityLifecycleActions } from '../../components/tables/FacilityLifecycleActions'
import { EmptyState, ErrorAlert, PageHeader, Panel, PrimaryButton, StatusBadge, SuccessAlert } from '../../components/OperationalUI'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { useFacilityTypeLabel } from '../../hooks/useFacilityTypeLabel'
import { moduleLabels } from '../../utils/labels'
import { useAuth } from '../../context/AuthContext'
import { FacilityManagersPanel } from './FacilityManagersPanel'
import { RecordLifecycleActions } from '../../components/tables/RecordLifecycleActions'
import { CreateChildFacilityDialog } from './CreateChildFacilityDialog'
import { facilitySectionLabels, isFacilitySection, type FacilitySection } from '../../config/facilitySections'

interface Department { id: number; name: string; code: string; is_active: boolean; template_id: number | null }
interface DepartmentCatalog { results: { id: number; name: string; is_active: boolean }[] }
interface Member {
  id: number; user_name: string; user_email: string; is_active: boolean
  permission_groups: { id: number; name: string }[]
}
interface Child { id: number; name: string; org_type: string; status: string; governorate?: string }
interface FacilityDetails {
  id: number; name: string; org_type: string; governorate?: string; parent_name: string | null; status: string
  enabled_modules: Record<string, boolean>; children: Child[]; departments: Department[]
  memberships: Member[]; can_view_members: boolean
}

const sections = [
  { id: 'overview', label: facilitySectionLabels.overview, icon: LayoutDashboard },
  { id: 'staff', label: facilitySectionLabels.staff, icon: Users },
  { id: 'departments', label: facilitySectionLabels.departments, icon: Layers3 },
  { id: 'children', label: facilitySectionLabels.children, icon: GitBranch },
] as const
type Section = FacilitySection

export function FacilityDetailsPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { hasGovernoratePermission, governorate_permissions, is_superuser } = useAuth()
  const getTypeLabel = useFacilityTypeLabel()
  const [facility, setFacility] = useState<FacilityDetails | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedSection = searchParams.get('section')
  const section: Section = isFacilitySection(requestedSection) ? requestedSection : 'overview'
  function setSection(next: Section) {
    const params = new URLSearchParams(searchParams)
    if (next === 'overview') params.delete('section')
    else params.set('section', next)
    setSearchParams(params)
  }
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedDepartment, setSelectedDepartment] = useState('')
  const [templates, setTemplates] = useState<DepartmentCatalog['results']>([])
  const [newTemplate, setNewTemplate] = useState('')
  const [assigning, setAssigning] = useState(false)
  const [success, setSuccess] = useState('')
  const [childDialogOpen, setChildDialogOpen] = useState(false)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => { setSuccess(''); setNewTemplate('') }, [id])

  useEffect(() => {
    let active = true
    setLoading(true); setError(''); setFacility(null); setSelectedDepartment('')
    // Load independently so a response from the previous facility cannot replace the current one.
    const facilityId = Number(id)
    if (!Number.isInteger(facilityId) || facilityId <= 0) {
      setError('معرّف المنشأة غير صالح.'); setLoading(false)
      return
    }
    apiClient.get<FacilityDetails>(`/api/ministry/facilities/${facilityId}/`).then(({ data }) => {
      if (active) setFacility({
        ...data, children: data.children ?? [], departments: data.departments ?? [],
        memberships: (data.memberships ?? []).map((member) => ({ ...member, permission_groups: member.permission_groups ?? [] })),
        enabled_modules: data.enabled_modules ?? {},
      })
    }).catch((failure) => { if (active) setError(getApiErrorMessage(failure)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [id, refresh])

  const canAssign = Boolean(facility && hasGovernoratePermission('facilities.update', facility.governorate))
  const canCreateChild = Boolean(facility?.status === 'active' && (facility.governorate
    ? hasGovernoratePermission('facilities.create', facility.governorate)
    : is_superuser || Object.values(governorate_permissions).some((scope) => scope['facilities.create'])))
  useEffect(() => {
    if (section !== 'departments' || !canAssign) return
    let active = true
    apiClient.get<DepartmentCatalog>('/api/ministry/department-templates/')
      .then(({ data }) => { if (active) setTemplates(data.results) })
      .catch((failure) => { if (active) setError(getApiErrorMessage(failure)) })
    return () => { active = false }
  }, [section, canAssign])

  async function assignDepartment() {
    if (!facility || !newTemplate || !canAssign || assigning) return
    setAssigning(true); setError(''); setSuccess('')
    try {
      await apiClient.post(`/api/ministry/department-templates/${newTemplate}/assign/`, { organization_ids: [facility.id] })
      setNewTemplate(''); setSuccess('تمت إضافة القسم إلى المنشأة.'); setRefresh((n) => n + 1)
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setAssigning(false) }
  }

  if (loading) return <LoadingState label="جارٍ تحميل تفاصيل المنشأة…" />
  if (!facility) return <div className="space-y-4"><ErrorAlert>{error || 'تعذر العثور على المنشأة.'}</ErrorAlert>
    <button type="button" onClick={() => navigate('/ministry-facilities')} className="text-sm font-semibold text-teal-700">العودة إلى إدارة المنشآت</button></div>

  const modules = Object.entries(facility.enabled_modules).filter(([, enabled]) => enabled).map(([key]) => key)
  const counts: Partial<Record<Section, number>> = {
    staff: facility.can_view_members ? facility.memberships.length : undefined,
    departments: facility.departments.length, children: facility.children.length,
  }

  return <div dir="rtl" className="space-y-6">
    <PageHeader eyebrow="تفاصيل المنشأة" title={facility.name} backTo="/ministry-facilities"
      description={`${getTypeLabel(facility.org_type)} · ${facility.governorate || 'على مستوى الوزارة'}`}
      action={<StatusBadge value={facility.status} />} />
    {error && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_13rem]">
      <main className="min-w-0 space-y-5">
        {section === 'overview' && <>
          <Panel title="معلومات المنشأة">
            <div className="grid gap-3 sm:grid-cols-2">
              <Info icon={<Building2 size={18} />} label="نوع المنشأة" value={getTypeLabel(facility.org_type)} />
              <Info icon={<GitBranch size={18} />} label="الجهة الأم" value={facility.parent_name || 'جهة رئيسية'} />
              <Info icon={<LayoutDashboard size={18} />} label="المعرّف" value={String(facility.id)} />
            </div>
          </Panel>
          <Panel title="الخدمات والوحدات المفعّلة">
            {modules.length ? <div className="flex flex-wrap gap-2">{modules.map((key) => <span key={key} className="rounded-full bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800">{moduleLabels[key] ?? key}</span>)}</div>
              : <p className="text-sm text-slate-500">لا توجد وحدات مفعّلة.</p>}
          </Panel>
        </>}
        {section === 'staff' && <>
          <FacilityManagersPanel key={facility.id} facilityName={facility.name} active={facility.status === 'active'} facilityId={facility.id} governorate={facility.governorate} />
          {facility.can_view_members ? <Panel title="الموظفون والصلاحيات" description="العضويات المسجلة في هذه المنشأة.">
            {facility.memberships.length ? <div className="overflow-x-auto rounded-xl border border-slate-200">
              <DataTable className="min-w-[440px] text-sm" sortableColumns={[0, 1]}>
                <thead><tr><th>الموظف</th><th>مجموعات الصلاحيات</th><th>الحالة</th></tr></thead>
                <tbody>{facility.memberships.map((member) => <tr key={member.id}>
                  <td><p className="font-semibold">{member.user_name}</p><p className="mt-1 text-xs text-slate-500"><bdi dir="ltr">{member.user_email}</bdi></p></td>
                  <td>{member.permission_groups.map((group) => group.name).join('، ') || '—'}</td>
                  <td><StatusBadge value={member.is_active ? 'active' : 'inactive'} /></td>
                </tr>)}</tbody>
              </DataTable>
            </div> : <EmptyState title="لا توجد عضويات مسجلة" description="ستظهر هنا عضويات الموظفين عند تسجيلها." />}
          </Panel> : <Panel title="الموظفون والصلاحيات"><p className="text-sm text-slate-500">عرض قائمة الموظفين التفصيلية غير متاح لهذا الحساب.</p></Panel>}
        </>}
        {section === 'departments' && <Panel title="الأقسام الرئيسية" description="الأقسام الداخلية المسجلة في المنشأة."
          action={<Link to="/ministry-departments" className="inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold text-teal-700"><Settings2 size={16} />سجل أسماء الأقسام</Link>}>
          {canAssign && <div className="mb-5 flex flex-wrap items-end gap-3">
            <label className="min-w-52 flex-1 text-sm font-semibold">إضافة قسم للمنشأة
              <ModernSelect value={newTemplate} onChange={(event) => setNewTemplate(event.target.value)} className="mt-2 h-11 w-full rounded-xl border bg-white px-3">
                <option value="">اختر قسمًا من السجل</option>
                {templates.filter((item) => item.is_active && !facility.departments.some((department) =>
                  department.template_id === item.id || department.name.trim() === item.name.trim(),
                )).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </ModernSelect>
            </label>
            <PrimaryButton disabled={!newTemplate || assigning} onClick={() => void assignDepartment()}><Plus size={16} />إضافة للمنشأة</PrimaryButton>
          </div>}
          {facility.departments.length ? <>
            <label className="block text-sm font-semibold">اختر القسم
              <ModernSelect value={selectedDepartment} onChange={(event) => setSelectedDepartment(event.target.value)} className="mt-2 h-11 w-full rounded-xl border bg-white px-3">
                <option value="">جميع الأقسام</option>
                {facility.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </ModernSelect>
            </label>
            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
              <DataTable className="min-w-[360px] text-sm" sortableColumns={[0, 1, 2]}>
                <thead><tr><th>القسم</th><th>الرمز</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
                <tbody>{facility.departments.filter((item) => !selectedDepartment || String(item.id) === selectedDepartment).map((item) => <tr key={item.id}>
                  <td className="font-semibold">{item.name}</td><td><bdi dir="auto">{item.code}</bdi></td>
                  <td><StatusBadge value={item.is_active ? 'active' : 'inactive'} /></td>
                  <td><div className="flex gap-2"><RecordLifecycleActions name={item.name} active={item.is_active}
                    canToggle={hasGovernoratePermission('facilities.update', facility.governorate)}
                    canDelete={hasGovernoratePermission('facilities.delete', facility.governorate)}
                    onToggle={() => apiClient.patch(`/api/ministry/departments/${item.id}/`, { is_active: !item.is_active })}
                    onDelete={() => apiClient.delete(`/api/ministry/departments/${item.id}/`)}
                    onChanged={() => setRefresh((n) => n + 1)} /></div></td>
                </tr>)}</tbody>
              </DataTable>
            </div>
          </> : <EmptyState title="لا توجد أقسام مسجلة" description="يمكن إضافة الأقسام من صفحة إدارة الأقسام." />}
        </Panel>}
        {section === 'children' && <Panel title="الفروع والمنشآت" description="الجهات التابعة مباشرة لهذه الجهة."
          action={canCreateChild && <PrimaryButton onClick={() => setChildDialogOpen(true)}><Plus size={16} />إضافة منشأة تابعة</PrimaryButton>}>
          {facility.children.length ? <div className="overflow-x-auto rounded-xl border border-slate-200">
            <DataTable className="min-w-[440px] text-sm" sortableColumns={[0, 1, 2]}>
              <thead><tr><th>الجهة</th><th>النوع</th><th>الحالة</th><th>التفاصيل</th></tr></thead>
              <tbody>{facility.children.map((child) => <tr key={child.id}>
                <td className="font-semibold">{child.name}</td><td>{getTypeLabel(child.org_type)}</td><td><StatusBadge value={child.status} /></td>
                <td><div className="flex items-center gap-2"><TableAction action="view" label={`تفاصيل ${child.name}`} to={`/ministry-facilities/${child.id}`} />
                  <FacilityLifecycleActions facility={{ ...child, governorate: child.governorate || facility.governorate }}
                    onChanged={() => setRefresh((n) => n + 1)} /></div></td>
              </tr>)}</tbody>
            </DataTable>
          </div> : <EmptyState title="لا توجد جهات تابعة" description="ستظهر هنا الفروع والمنشآت المتاحة ضمن نطاقك." />}
        </Panel>}
      </main>
      <aside className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm lg:sticky lg:top-24">
        <p className="px-2 pb-3 pt-1 text-xs font-bold text-slate-500">أقسام التفاصيل</p>
        <nav aria-label="أقسام تفاصيل المنشأة" className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1">
          {sections.map(({ id: key, label, icon: Icon }) => <button key={key} type="button" aria-current={section === key ? 'page' : undefined}
            onClick={() => { setSection(key); setError('') }}
            className={`flex items-center gap-2 rounded-xl px-3 py-3 text-start text-sm font-semibold transition ${section === key ? 'bg-teal-50 text-teal-800' : 'text-slate-600 hover:bg-slate-50'}`}>
            <Icon size={17} className="shrink-0" /><span className="flex-1">{label}</span>
            {counts[key] !== undefined && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{counts[key]}</span>}
          </button>)}
        </nav>
      </aside>
    </div>
    {childDialogOpen && <CreateChildFacilityDialog parent={facility} onClose={() => setChildDialogOpen(false)}
      onCreated={() => {
        setChildDialogOpen(false); setSuccess('تم إنشاء المنشأة التابعة.'); setRefresh((n) => n + 1)
      }} />}
  </div>
}

function Info({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="flex items-center gap-3 rounded-xl border border-slate-200 p-3">
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-teal-50 text-teal-700">{icon}</span>
    <div><p className="text-xs text-slate-500">{label}</p><p className="mt-1 font-semibold text-slate-900">{value}</p></div>
  </div>
}
