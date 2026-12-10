import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { BadgeCheck, Building2, Landmark, Pencil, Plus, UserPlus, Users } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { PermissionGroupsManager } from '../../components/PermissionGroupsManager'
import {
  EmptyState,
  ErrorAlert,
  PageHeader,
  Panel,
  PrimaryButton,
  StatusBadge,
  SuccessAlert,
  UserOnboardingModal,
} from '../../components/OperationalUI'
import { formatDate } from '../../utils/format'
import { facilityTypeLabels, moduleLabels, roleLabel } from '../../utils/labels'
import { useAuth } from '../../context/AuthContext'
import { useNavigate } from 'react-router-dom'

interface FacilityDepartment {
  id: number
  name: string
  code: string
  is_active: boolean
}

interface FacilityStaffLicense {
  id: number
  license_number: string
  specialty: string
  status: string
  expires_at: string
  issuing_authority: string
}

interface FacilityMembership {
  id: number
  user_id: number
  user_name: string
  user_email: string
  is_active: boolean
  is_primary: boolean
  permission_groups: { id: number; name: string; is_system: boolean }[]
  licenses: FacilityStaffLicense[]
}

interface FacilityNode {
  id: number
  name: string
  org_type: string
  parent_id: number | null
  parent_name: string | null
  parent_type: string | null
  status: string
  enabled_modules: Record<string, boolean>
  departments: FacilityDepartment[]
  memberships: FacilityMembership[]
  children: FacilityNode[]
}

type FacilityType = 'hq' | 'hospital' | 'clinic' | 'lab' | 'pharmacy'

interface FacilityForm {
  name: string
  org_type: FacilityType
  parent_id: string
  enabled_modules: Record<string, boolean>
  is_active: boolean
}

const facilityTypes: { value: FacilityType; label: string }[] = [
  { value: 'hq', label: 'إدارة عامة' },
  { value: 'hospital', label: 'مستشفى' },
  { value: 'clinic', label: 'عيادة' },
  { value: 'lab', label: 'مختبر' },
  { value: 'pharmacy', label: 'صيدلية' },
]

const facilityModules = [
  'patients',
  'clinical',
  'diagnostics',
  'pharmacy',
  'operations',
  'ministry',
  'ai_assistant',
]

const blankFacilityForm = (): FacilityForm => ({
  name: '',
  org_type: 'hospital',
  parent_id: '',
  enabled_modules: Object.fromEntries(facilityModules.map((module) => [module, false])),
  is_active: true,
})

interface ProfessionalLicense {
  id: number
  user_id: number
  user_name: string
  user_email: string
  organization_id: number | null
  organization_name: string | null
  license_number: string
  specialty: string
  status: string
  expires_at: string
  issuing_authority: string
}

interface ProtectedCount {
  value: number | string
  suppressed: boolean
}

interface MinistryStatistics {
  facilities_by_type: Record<string, ProtectedCount>
  encounters: ProtectedCount
  diagnoses_by_icd10_category: Record<string, ProtectedCount>
  lab_orders: ProtectedCount
  admissions: ProtectedCount
}

export function MinistryGovernancePage() {
  const { switchOrganization } = useAuth()
  const navigate = useNavigate()

  const [facilities, setFacilities] = useState<FacilityNode[]>([])
  const [licenses, setLicenses] = useState<ProfessionalLicense[]>([])
  const [statistics, setStatistics] = useState<MinistryStatistics | null>(null)
  const [licenseDates, setLicenseDates] = useState<Record<number, string>>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [success, setSuccess] = useState('')
  const [savingId, setSavingId] = useState<number | null>(null)
  const [facilityForm, setFacilityForm] = useState<FacilityForm>(blankFacilityForm)
  const [editingFacility, setEditingFacility] = useState<FacilityNode | null>(null)
  const [facilityFormOpen, setFacilityFormOpen] = useState(false)
  const [userOnboardingOpen, setUserOnboardingOpen] = useState(false)
  const [userOnboardingDefaultOrg, setUserOnboardingDefaultOrg] = useState<number | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const [facilityResponse, licenseResponse, statisticsResponse] = await Promise.all([
        apiClient.get<FacilityNode[]>('/api/ministry/facilities/'),
        apiClient.get<ProfessionalLicense[]>('/api/ministry/licenses/'),
        apiClient.get<MinistryStatistics>('/api/ministry/statistics/'),
      ])
      setFacilities(facilityResponse.data)
      setLicenses(licenseResponse.data)
      setLicenseDates(Object.fromEntries(licenseResponse.data.map((license) => [license.id, license.expires_at])))
      setStatistics(statisticsResponse.data)
    } catch (error) {
      setLoadError(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  async function licenseAction(licenseId: number, action: 'verify' | 'suspend') {
    setSavingId(licenseId)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.post(`/api/ministry/licenses/${licenseId}/${action}/`)
      setSuccess(action === 'verify' ? 'تم التحقق من الترخيص.' : 'تم إيقاف الترخيص.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSavingId(null)
    }
  }

  async function updateExpiry(license: ProfessionalLicense) {
    setSavingId(license.id)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.patch(`/api/ministry/licenses/${license.id}/`, {
        expires_at: licenseDates[license.id],
      })
      setSuccess('تم تحديث تاريخ انتهاء الترخيص المهني.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSavingId(null)
    }
  }

  const flatFacilities = flattenFacilities(facilities)

  function startCreateFacility() {
    setEditingFacility(null)
    setFacilityForm(blankFacilityForm())
    setFacilityFormOpen(true)
    setActionError('')
  }

  function startEditFacility(facility: FacilityNode) {
    setEditingFacility(facility)
    setFacilityForm({
      name: facility.name,
      org_type: facility.org_type as FacilityType,
      parent_id: facility.parent_id ? String(facility.parent_id) : '',
      enabled_modules: Object.fromEntries(
        facilityModules.map((module) => [module, facility.enabled_modules?.[module] === true]),
      ),
      is_active: facility.status === 'active',
    })
    setFacilityFormOpen(true)
    setActionError('')
  }

  async function saveFacility(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSavingId(editingFacility?.id ?? -1)
    setActionError('')
    setSuccess('')
    const payload = {
      name: facilityForm.name.trim(),
      org_type: facilityForm.org_type,
      parent_id: facilityForm.parent_id ? Number(facilityForm.parent_id) : null,
      enabled_modules: facilityForm.enabled_modules,
      is_active: facilityForm.is_active,
    }
    try {
      if (editingFacility) {
        await apiClient.patch(`/api/ministry/facilities/${editingFacility.id}/`, payload)
      } else {
        await apiClient.post('/api/ministry/facilities/', payload)
      }
      setFacilityFormOpen(false)
      setEditingFacility(null)
      setSuccess(editingFacility ? 'تم تحديث بيانات المنشأة.' : 'تم إنشاء المنشأة.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSavingId(null)
    }
  }

  // Open UserOnboardingModal with default organization
  const openUserOnboarding = useCallback((organizationId?: number) => {
    setUserOnboardingDefaultOrg(organizationId ?? null)
    setUserOnboardingOpen(true)
  }, [])

  // Switch to organization and navigate to staff page
  const handleSwitchOrg = useCallback(async (organizationId: number) => {
    try {
      await switchOrganization(organizationId)
      navigate('/staff')
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    }
  }, [switchOrganization, navigate])

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="حوكمة الوزارة"
        title="الإشراف على المنشآت"
        description="راجع التسلسل الهرمي للمنشآت وحالة التراخيص المهنية والإحصاءات المجمّعة المحمية للخصوصية."
        action={<div className="flex flex-wrap items-center gap-2"><button type="button" onClick={startCreateFacility} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"><Plus size={15} />إضافة منشأة</button><button type="button" onClick={() => openUserOnboarding()} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800"><UserPlus size={15} />إنشاء حساب مستخدم / مدير منشأة</button><span className="inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800"><Landmark size={15} /> بيانات مجمّعة فقط</span></div>}
      />
      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {loading && <p className="text-sm text-slate-500">جارٍ تحميل بيانات الحوكمة…</p>}

      {facilityFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-3 sm:p-6">
          <section className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-4 shadow-xl sm:p-6">
            <div className="mb-5 flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold text-slate-900">{editingFacility ? 'تعديل بيانات المنشأة' : 'إنشاء منشأة جديدة'}</h2>
              <button type="button" onClick={() => setFacilityFormOpen(false)} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">إغلاق</button>
            </div>
            <form className="space-y-5" onSubmit={(event) => void saveFacility(event)}>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">اسم المنشأة</span>
                  <input required maxLength={255} value={facilityForm.name} onChange={(event) => setFacilityForm({ ...facilityForm, name: event.target.value })} className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">نوع المنشأة</span>
                  <select value={facilityForm.org_type} onChange={(event) => setFacilityForm({ ...facilityForm, org_type: event.target.value as FacilityType })} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                    {facilityTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                  </select>
                </label>
                <label className="block sm:col-span-2">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">المنشأة الأم</span>
                  <select value={facilityForm.parent_id} onChange={(event) => setFacilityForm({ ...facilityForm, parent_id: event.target.value })} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                    <option value="">منشأة رئيسية بلا منشأة أم</option>
                    {flatFacilities.filter((facility) => facility.id !== editingFacility?.id).map((facility) => (
                      <option key={facility.id} value={facility.id}>{facility.name} · {facilityTypeLabels[facility.org_type] ?? facility.org_type}</option>
                    ))}
                  </select>
                </label>
              </div>
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-slate-700">الوحدات المفعّلة</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {facilityModules.map((module) => (
                    <label key={module} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">
                      <input type="checkbox" checked={facilityForm.enabled_modules[module] === true} onChange={(event) => setFacilityForm({
                        ...facilityForm,
                        enabled_modules: { ...facilityForm.enabled_modules, [module]: event.target.checked },
                      })} />
                      {moduleLabels[module] ?? module}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700">
                <input type="checkbox" checked={facilityForm.is_active} onChange={(event) => setFacilityForm({ ...facilityForm, is_active: event.target.checked })} />
                المنشأة نشطة
              </label>
              <div className="flex flex-wrap gap-2">
                <PrimaryButton type="submit" disabled={savingId !== null}>
                  {savingId !== null ? 'جارٍ الحفظ…' : editingFacility ? 'حفظ التعديلات' : 'إنشاء المنشأة'}
                </PrimaryButton>
                <button type="button" onClick={() => setFacilityFormOpen(false)} className="min-h-10 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">إلغاء</button>
              </div>
            </form>
          </section>
        </div>
      )}

      <Panel title="التسلسل الهرمي للمنشآت" description="هيكل المنشآت والوحدات المفعّلة؛ لا تتضمن هذه البيانات سجلات فردية للمرضى.">
        {facilities.length === 0 && !loading ? (
          <EmptyState title="لا توجد منشآت متاحة" description="ستظهر هنا سجلات المنشآت المصرح بها." />
        ) : (
          <div className="space-y-2">
            {facilities.map((facility) => <FacilityTree key={facility.id} facility={facility} depth={0} onEdit={startEditFacility} onOpenOnboarding={openUserOnboarding} onSwitchOrg={handleSwitchOrg} />)}
          </div>
        )}
      </Panel>

      <Panel title="التراخيص المهنية" description="تحقق من الترخيص أو أوقفه أو حدّث تاريخ انتهائه.">
        {licenses.length === 0 && !loading ? (
          <EmptyState title="لا توجد تراخيص متاحة" description="ستظهر هنا التراخيص المهنية في المنشآت." />
        ) : (
          <div className="space-y-3">
            {licenses.map((license) => (
              <article key={license.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{license.user_name} · {license.specialty}</p>
                    <p className="mt-1 text-xs text-slate-500">{license.user_email} · {license.organization_name ?? 'لا توجد منشأة'} · الترخيص {license.license_number}</p>
                    <p className="mt-1 text-xs text-slate-500">جهة الإصدار: {license.issuing_authority}</p>
                  </div>
                  <StatusBadge value={license.status} />
                </div>
                <div className="mt-4 flex flex-wrap items-end gap-3">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-semibold text-slate-600">تاريخ الانتهاء</span>
                    <input type="date" value={licenseDates[license.id] ?? ''} onChange={(event) => setLicenseDates({ ...licenseDates, [license.id]: event.target.value })} className="h-10 rounded-lg border border-slate-200 px-3 text-sm" />
                  </label>
                  <PrimaryButton disabled={savingId === license.id || !licenseDates[license.id]} onClick={() => void updateExpiry(license)}>حفظ تاريخ الانتهاء</PrimaryButton>
                  {license.status !== 'active' && <PrimaryButton disabled={savingId === license.id} onClick={() => void licenseAction(license.id, 'verify')}><BadgeCheck size={15} />تحقق</PrimaryButton>}
                  {license.status !== 'suspended' && <button type="button" disabled={savingId === license.id} onClick={() => void licenseAction(license.id, 'suspend')} className="min-h-10 rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">إيقاف</button>}
                  <span className="text-xs text-slate-500">تاريخ الانتهاء الحالي: {formatDate(license.expires_at)}</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </Panel>

      {statistics && (
        <Panel title="إحصاءات الخدمات المجمّعة" description="تُحجب الأعداد غير الصفرية الأقل من خمسة لحماية المجموعات الصغيرة. لا تُعرض هنا أي بيانات فردية من السجل الصحي.">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <CountCard label="الزيارات السريرية" count={statistics.encounters} />
            <CountCard label="طلبات المختبر" count={statistics.lab_orders} />
            <CountCard label="حالات التنويم" count={statistics.admissions} />
            {Object.entries(statistics.facilities_by_type).map(([type, count]) => <CountCard key={`facility-${type}`} label={`المنشآت · ${facilityTypeLabels[type] ?? 'نوع آخر'}`} count={count} />)}
          </div>
          <div className="mt-5">
            <h3 className="mb-3 text-sm font-semibold text-slate-800">التشخيصات حسب فئة ICD-10</h3>
            {Object.keys(statistics.diagnoses_by_icd10_category).length === 0 ? (
              <p className="text-sm text-slate-500">لا تتوفر أعداد تشخيصات مجمّعة.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {Object.entries(statistics.diagnoses_by_icd10_category).map(([category, count]) => <CountCard key={category} label={category} count={count} />)}
              </div>
            )}
          </div>
        </Panel>
      )}
      
      <PermissionGroupsManager mode="ministry" />

      <p className="flex items-center gap-2 text-xs text-slate-500"><Building2 size={14} /> تعرض واجهات الوزارة بيانات المنشآت والأعداد المجمّعة فقط.</p>

      {/* User Onboarding Modal */}
      <UserOnboardingModal
        isOpen={userOnboardingOpen}
        onClose={() => setUserOnboardingOpen(false)}
        defaultOrganizationId={userOnboardingDefaultOrg}
      />
    </div>
  )
}

function flattenFacilities(nodes: FacilityNode[]): FacilityNode[] {
  return nodes.flatMap((node) => [node, ...flattenFacilities(node.children)])
}

function FacilityTree({
  facility,
  depth,
  onEdit,
  onOpenOnboarding,
  onSwitchOrg,
}: {
  facility: FacilityNode
  depth: number
  onEdit: (facility: FacilityNode) => void
  onOpenOnboarding: (organizationId?: number) => void
  onSwitchOrg: (organizationId: number) => void
}) {
  const modules = Object.entries(facility.enabled_modules ?? {}).filter(([, enabled]) => enabled).map(([name]) => name)
  return (
    <div>
      <article style={{ marginInlineStart: `${depth * 1.25}rem` }} className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div onClick={() => { if (facility.id !== undefined) onSwitchOrg(facility.id); }} className="cursor-pointer hover:bg-teal-50 rounded-lg p-1 -m-1 transition-colors">
            <p className="font-semibold text-slate-800 hover:text-teal-700 underline-offset-2 hover:underline">{facility.name}</p>
            <p className="mt-1 text-xs text-slate-500">
              {facilityTypeLabels[facility.org_type] ?? 'منشأة'} · المنشأة رقم {facility.id}
              {facility.parent_id
                ? ` · تتبع ${facility.parent_name ?? `المنشأة رقم ${facility.parent_id}`}${facility.parent_type ? ` (${facilityTypeLabels[facility.parent_type] ?? facility.parent_type})` : ''}`
                : ' · منشأة رئيسية'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge value={facility.status} />
            <button type="button" onClick={() => onEdit(facility)} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Pencil size={13} />تعديل</button>
            <button type="button" onClick={() => onOpenOnboarding(facility.id)} className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-teal-100 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-200"><Users size={13} />إضافة مدير / موظف</button>
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-500">الوحدات المفعّلة: {modules.length > 0 ? modules.map((module) => moduleLabels[module] ?? module).join('، ') : 'لم يتم إعداد وحدات'}</p>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <section className="rounded-lg bg-slate-50 p-3">
            <h4 className="text-xs font-bold text-slate-700">الأقسام ({facility.departments.length})</h4>
            {facility.departments.length ? (
              <ul className="mt-2 flex flex-wrap gap-2">
                {facility.departments.map((department) => (
                  <li key={department.id} className="rounded-full bg-white px-2.5 py-1 text-xs text-slate-700">
                    {department.name} · {department.code}
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-xs text-slate-500">لا توجد أقسام نشطة مسجلة.</p>}
          </section>
          <section className="rounded-lg bg-slate-50 p-3">
            <h4 className="text-xs font-bold text-slate-700">الموظفون والعضويات ({facility.memberships.length})</h4>
            {facility.memberships.length ? (
              <div className="mt-2 space-y-2">
                {facility.memberships.map((membership) => (
                  <div key={membership.id} className="rounded-lg border border-slate-200 bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-slate-800">{membership.user_name}</p>
                        <p className="mt-0.5 text-xs text-slate-500">{membership.user_email} · عضوية {membership.id}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge value={membership.is_active ? 'active' : 'inactive'} />
                        {membership.is_primary && <span className="text-[11px] font-semibold text-teal-800">أساسية</span>}
                      </div>
                    </div>
                    <p className="mt-2 text-xs text-slate-600">
                      المجموعات: {membership.permission_groups.length
                        ? membership.permission_groups.map((group) => roleLabel(group.name)).join('، ')
                        : 'لا توجد مجموعات مسندة'}
                    </p>
                    <div className="mt-2 border-t border-slate-100 pt-2">
                      <p className="text-[11px] font-semibold text-slate-600">التراخيص المهنية</p>
                      {membership.licenses.length ? (
                        <ul className="mt-1 space-y-1">
                          {membership.licenses.map((license) => (
                            <li key={license.id} className="text-xs text-slate-600">
                              {license.specialty} · {license.license_number} · {license.status}
                              {' · '}ينتهي {formatDate(license.expires_at)}
                            </li>
                          ))}
                        </ul>
                      ) : <p className="mt-1 text-xs text-slate-500">لا توجد تراخيص مسجلة.</p>}
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="mt-2 text-xs text-slate-500">لا توجد عضويات موظفين نشطة.</p>}
          </section>
        </div>
      </article>
      {facility.children.map((child) => <div key={child.id} className="mt-2"><FacilityTree facility={child} depth={depth + 1} onEdit={onEdit} onOpenOnboarding={onOpenOnboarding} onSwitchOrg={onSwitchOrg} /></div>)}
    </div>
  )
}

function CountCard({ label, count }: { label: string; count: ProtectedCount }) {
  return (
    <article className={`rounded-xl border p-4 ${count.suppressed ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className={`mt-2 text-2xl font-bold ${count.suppressed ? 'text-amber-800' : 'text-slate-900'}`}>{count.value}</p>
      {count.suppressed && <p className="mt-1 text-[11px] text-amber-800">حُجب العدد لحماية الخصوصية</p>}
    </article>
  )
}
