import { ModernSelect } from '../../components/ModernSelect'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useFacilityTypeLabel } from '../../hooks/useFacilityTypeLabel'
import { BadgeCheck, Building2, Landmark, Plus, UserPlus } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { OrganizationHierarchyTree } from '../../components/OrganizationHierarchyTree'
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
import { moduleLabels } from '../../utils/labels'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'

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
  governorate?: string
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

type FacilityType = string
interface FacilityTypeRecord { id: number; code: string; name: string; default_modules: Record<string, boolean>; allowed_modules: string[]; is_active: boolean }

interface FacilityForm {
  name: string
  governorate: string
  org_type: FacilityType
  parent_id: string
  enabled_modules: Record<string, boolean>
  is_active: boolean
}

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
  governorate: '',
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
  department_name: string | null
  license_number: string
  specialty: string
  status: string
  expires_at: string
  issuing_authority: string
  is_valid: boolean
  days_until_expiry: number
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
  facility_metrics: {
    organization_id: number
    organization_name: string
    organization_type: string
    encounters: ProtectedCount
    lab_orders: ProtectedCount
    admissions: ProtectedCount
    active_admissions: ProtectedCount
    beds: number
    occupied_beds: ProtectedCount
    occupancy_rate: ProtectedCount
  }[]
}

type ListResponse<T> = T[] | { results?: T[] }

function asList<T>(payload: ListResponse<T>): T[] {
  return Array.isArray(payload) ? payload : Array.isArray(payload.results) ? payload.results : []
}

export function MinistryGovernancePage() {
  const getTypeLabel = useFacilityTypeLabel()
  const navigate = useNavigate()
  const { active_organization_id, is_superuser, hasPermission, hasGovernoratePermission } = useAuth()

  const [facilities, setFacilities] = useState<FacilityNode[]>([])
  const [facilityTypeRecords, setFacilityTypeRecords] = useState<FacilityTypeRecord[]>([])
  const [governorates, setGovernorates] = useState<{ id: number; name: string; is_active: boolean }[]>([])
  useEffect(() => {
    apiClient.get<{ id: number; name: string; is_active: boolean }[]>('/api/ministry/governorates/')
      .then(({ data }) => setGovernorates(data))
      .catch(() => setActionError('تعذر تحميل سجل المحافظات.'))
  }, [])
  const [licenses, setLicenses] = useState<ProfessionalLicense[]>([])
  const [statistics, setStatistics] = useState<MinistryStatistics | null>(null)
  const [statisticsGovernorate, setStatisticsGovernorate] = useState('')
  const [statisticsDistrict, setStatisticsDistrict] = useState('')
  const [statisticsDistricts, setStatisticsDistricts] = useState<{ id: number; name: string }[]>([])
  const [districtsLoading, setDistrictsLoading] = useState(false)
  const [districtsError, setDistrictsError] = useState('')
  useEffect(() => {
    let active = true
    if (!statisticsGovernorate) return () => { active = false }
    setDistrictsLoading(true)
    setDistrictsError('')
    apiClient.get<{ id: number; name: string }[]>(`/api/ministry/statistics/districts/?governorate=${statisticsGovernorate}`)
      .then(({ data }) => { if (active) setStatisticsDistricts(data) })
      .catch(() => { if (active) setDistrictsError('تعذر تحميل المناطق الصحية.') })
      .finally(() => { if (active) setDistrictsLoading(false) })
    return () => { active = false }
  }, [statisticsGovernorate])
  const [licenseDates, setLicenseDates] = useState<Record<number, string>>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [success, setSuccess] = useState('')
  const [savingId, setSavingId] = useState<number | null>(null)
  const [facilityForm, setFacilityForm] = useState<FacilityForm>(blankFacilityForm)
  const [editingFacility, setEditingFacility] = useState<FacilityNode | null>(null)
  const [facilityFormOpen, setFacilityFormOpen] = useState(false)
  const [facilityFormErrors, setFacilityFormErrors] = useState<Record<string, string>>({})
  const [userOnboardingOpen, setUserOnboardingOpen] = useState(false)
  const [userOnboardingDefaultOrg, setUserOnboardingDefaultOrg] = useState<number | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const statisticsParams = new URLSearchParams()
      if (active_organization_id) statisticsParams.set('organization', String(active_organization_id))
      if (statisticsGovernorate) statisticsParams.set('governorate', statisticsGovernorate)
      if (statisticsDistrict) statisticsParams.set('district', statisticsDistrict)
      const statisticsQuery = statisticsParams.toString()
      const [facilityResponse, licenseResponse, statisticsResponse] = await Promise.all([
        apiClient.get<ListResponse<FacilityNode>>('/api/ministry/facilities/'),
        is_superuser ? apiClient.get<ListResponse<ProfessionalLicense>>('/api/ministry/licenses/') : Promise.resolve({ data: [] as ProfessionalLicense[] }),
        hasPermission('statistics.view') ? apiClient.get<MinistryStatistics>(`/api/ministry/statistics/${statisticsQuery ? `?${statisticsQuery}` : ''}`) : Promise.resolve({ data: null }),
      ])
      const typeResponse = await apiClient.get<FacilityTypeRecord[]>('/api/core/facility-type-catalog/')
      const licenseList = asList(licenseResponse.data)
      setFacilities(asList(facilityResponse.data))
      setFacilityTypeRecords(typeResponse.data.filter((type) => type.is_active))
      setLicenses(licenseList)
      setLicenseDates(Object.fromEntries(licenseList.map((license) => [license.id, license.expires_at])))
      setStatistics(statisticsResponse.data)
    } catch (error) {
      setLoadError(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [active_organization_id, is_superuser, hasPermission, statisticsGovernorate, statisticsDistrict])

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
  const [facilityPage, setFacilityPage] = useState(1)
  const [facilitySearch, setFacilitySearch] = useState('')
  const filteredFacilities = flatFacilities.filter((facility) => facility.name.toLowerCase().includes(facilitySearch.toLowerCase()))
  const facilityPageCount = Math.max(1, Math.ceil(filteredFacilities.length / 10))
  const visibleFacilities = filteredFacilities.slice((facilityPage - 1) * 10, facilityPage * 10)

  function startCreateFacility(parentId?: number | unknown) {
    setEditingFacility(null)
    const blank = blankFacilityForm()
    const selectedType = facilityTypeRecords.find((type) => type.code === blank.org_type)
    if (selectedType) blank.enabled_modules = { ...selectedType.default_modules }
    if (typeof parentId === 'number') {
      blank.parent_id = String(parentId)
      blank.governorate = flatFacilities.find((facility) => facility.id === parentId)?.governorate ?? ''
    }
    setFacilityForm(blank)
    setFacilityFormOpen(true)
    setFacilityFormErrors({})
    setActionError('')
  }

  function startEditFacility(facility: FacilityNode) {
    if (['directorate', 'district'].includes(facility.org_type)) {
      navigate('/ministry-administrative-units')
      return
    }
    setEditingFacility(facility)
    setFacilityForm({
      name: facility.name,
      governorate: facility.governorate ?? '',
      org_type: facility.org_type,
      parent_id: facility.parent_id ? String(facility.parent_id) : '',
      enabled_modules: { ...facility.enabled_modules },
      is_active: facility.status === 'active',
    })
    setFacilityFormOpen(true)
    setFacilityFormErrors({})
    setActionError('')
  }

  async function saveFacility(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const errors: Record<string, string> = {}
    const trimmedName = facilityForm.name.trim()
    if (trimmedName.length < 3) errors.name = 'اسم المنشأة يجب أن يتكون من 3 أحرف على الأقل.'
    if (trimmedName.length > 255) errors.name = 'اسم المنشأة يجب ألا يتجاوز 255 حرفاً.'
    if (facilityForm.parent_id && !flatFacilities.some((facility) => facility.id === Number(facilityForm.parent_id))) errors.parent_id = 'المنشأة الأم المحددة غير موجودة.'
    if (editingFacility && descendantIds(editingFacility).has(Number(facilityForm.parent_id))) errors.parent_id = 'لا يمكن ربط المنشأة بنفسها أو بأحد فروعها.'
    if (Object.keys(errors).length > 0) {
      setFacilityFormErrors(errors)
      return
    }
    setSavingId(editingFacility?.id ?? -1)
    setActionError('')
    setSuccess('')
    const payload = {
      name: trimmedName,
      governorate: facilityForm.governorate,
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

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="حوكمة الوزارة"
        title="الإشراف على المنشآت"
        description="راجع التسلسل الهرمي للمنشآت وحالة التراخيص المهنية والإحصاءات المجمّعة المحمية للخصوصية."
        action={<div className="flex flex-wrap items-center gap-2">{hasPermission('facilities.create') && <button type="button" onClick={startCreateFacility} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"><Plus size={15} />إضافة منشأة</button>}{is_superuser && <button type="button" onClick={() => openUserOnboarding()} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800"><UserPlus size={15} />إنشاء حساب مستخدم / مدير منشأة</button>}<span className="inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800"><Landmark size={15} /> بيانات مجمّعة فقط</span></div>}
      />
      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      {is_superuser && (<section className="rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-700">تنظيم حسابات الوزارة</p><h2 className="mt-1 text-lg font-semibold text-slate-900">اختر دور الموظف بدل إعطائه كل الصلاحيات</h2></div><button type="button" onClick={() => navigate('/ministry-permission-groups')} className="rounded-lg bg-indigo-700 px-3 py-2 text-xs font-semibold text-white">إدارة الأدوار</button></div><div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5"><RoleCard title="مدير الوزارة" text="إدارة كاملة" /><RoleCard title="الهوية الوطنية" text="إضافة وتعديل المواطنين" /><RoleCard title="الكوادر" text="الأطباء والصيادلة والتراخيص" /><RoleCard title="المدقق" text="قراءة وتدقيق فقط" /><RoleCard title="الإحصائيات" text="تقارير مجمعة" /></div></section>)}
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
                  {facilityFormErrors.name && <span className="mt-1 block text-xs font-medium text-rose-600">{facilityFormErrors.name}</span>}
                </label>
                <label className="block"><span className="mb-1.5 block text-sm font-semibold text-slate-700">المحافظة</span><ModernSelect required value={facilityForm.governorate} onChange={(event) => setFacilityForm({ ...facilityForm, governorate: event.target.value, parent_id: '' })} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"><option value="">اختر المحافظة</option>{governorates.filter((item) => (item.is_active || item.name === facilityForm.governorate) && hasGovernoratePermission(editingFacility ? 'facilities.update' : 'facilities.create', item.name)).map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</ModernSelect></label>
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">نوع المنشأة</span>
                  <ModernSelect value={facilityForm.org_type} onChange={(event) => { const type = facilityTypeRecords.find((item) => item.code === event.target.value); setFacilityForm({ ...facilityForm, org_type: event.target.value, enabled_modules: type ? { ...type.default_modules } : facilityForm.enabled_modules }) }} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                  {facilityTypeRecords.filter((type) => !['directorate', 'district'].includes(type.code)).map((type) => <option key={type.id} value={type.code}>{type.name}</option>)}
                  </ModernSelect>
                </label>
                <label className="block sm:col-span-2">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">المنشأة الأم</span>
                  <ModernSelect value={facilityForm.parent_id} onChange={(event) => {
                    const parent = flatFacilities.find((facility) => String(facility.id) === event.target.value)
                    setFacilityForm({ ...facilityForm, parent_id: event.target.value, governorate: parent?.governorate || facilityForm.governorate })
                  }} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                    <option value="">منشأة رئيسية بلا منشأة أم</option>
                    {flatFacilities.filter((facility) => facility.status === 'active' && (!facility.governorate || !facilityForm.governorate || facility.governorate === facilityForm.governorate) && (!editingFacility || !descendantIds(editingFacility).has(facility.id))).map((facility) => (
                      <option key={facility.id} value={facility.id}>{facility.name} · {getTypeLabel(facility.org_type)}</option>
                    ))}
                  </ModernSelect>
                  {facilityFormErrors.parent_id && <span className="mt-1 block text-xs font-medium text-rose-600">{facilityFormErrors.parent_id}</span>}
                </label>
              </div>
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-slate-700">الوحدات المفعّلة</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(facilityTypeRecords.find((type) => type.code === facilityForm.org_type)?.allowed_modules ?? []).map((module) => (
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
          <OrganizationHierarchyTree
            facilities={facilities}
            onEdit={startEditFacility}
            onOpenOnboarding={openUserOnboarding}
            onOpenDetails={(organizationId) => navigate(`/ministry-governance/facilities/${organizationId}`)}
            onAddChild={startCreateFacility as (parentId: number) => void}
          />
        )}
      </Panel>

      {false && <Panel title="التراخيص المهنية" description="تحقق من الترخيص أو أوقفه أو حدّث تاريخ انتهائه.">
        {false && licenses.length === 0 && !loading ? (
          <EmptyState title="لا توجد تراخيص متاحة" description="ستظهر هنا التراخيص المهنية في المنشآت." />
        ) : (
          <div className="space-y-3">
            {licenses.map((license) => (
              <article key={license.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{license.user_name} · {license.specialty}</p>
                    <p className="mt-1 text-xs text-slate-500">{license.user_email} · {license.organization_name ?? 'لا توجد منشأة'}{license.department_name ? ` · ${license.department_name}` : ''} · الترخيص {license.license_number}</p>
                    <p className="mt-1 text-xs text-slate-500">جهة الإصدار: {license.issuing_authority}</p>
                    {license.days_until_expiry <= 30 && <p className={`mt-2 text-xs font-semibold ${license.days_until_expiry < 0 ? 'text-rose-700' : 'text-amber-700'}`}>{license.days_until_expiry < 0 ? `منتهي منذ ${Math.abs(license.days_until_expiry)} يوم` : `ينتهي خلال ${license.days_until_expiry} يوم`}</p>}
                  </div>
                  <StatusBadge value={license.status} />
                </div>
                <div className="mt-4 flex flex-wrap items-end gap-3">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-semibold text-slate-600">تاريخ الانتهاء</span>
                    <input type="date" value={licenseDates[license.id] ?? ''} onChange={(event) => setLicenseDates({ ...licenseDates, [license.id]: event.target.value })} className="h-10 rounded-lg border border-slate-200 px-3 text-sm" />
                  </label>
                  <PrimaryButton disabled={savingId === license.id || !licenseDates[license.id]} onClick={() => void updateExpiry(license)}>حفظ تاريخ الانتهاء</PrimaryButton>
                  {!license.is_valid && license.status !== 'expired' && <PrimaryButton disabled={savingId === license.id} onClick={() => void licenseAction(license.id, 'verify')}><BadgeCheck size={15} />تحقق</PrimaryButton>}
                  {license.status !== 'suspended' && <button type="button" disabled={savingId === license.id} onClick={() => void licenseAction(license.id, 'suspend')} className="min-h-10 rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">إيقاف</button>}
                  <span className="text-xs text-slate-500">تاريخ الانتهاء الحالي: {formatDate(license.expires_at)}</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </Panel>}

      <Panel title="المنشآت التابعة للوزارة" description="جدول المنشآت مع البحث والتصفح وخيارات الإدارة."><div className="mb-4 flex flex-wrap items-end justify-between gap-3"><label className="text-sm font-semibold">بحث عن منشأة<input value={facilitySearch} onChange={(event) => { setFacilitySearch(event.target.value); setFacilityPage(1) }} className="mt-1 h-10 w-64 rounded-lg border px-3 font-normal" placeholder="اسم المنشأة" /></label><span className="text-sm text-slate-500">إجمالي المنشآت: {filteredFacilities.length}</span></div><div className="overflow-x-auto rounded-xl border border-slate-200"><table className="min-w-[760px] w-full text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-3 text-right">المنشأة</th><th className="px-4 py-3">النوع</th><th className="px-4 py-3">المنشأة الأم</th><th className="px-4 py-3">الأقسام</th><th className="px-4 py-3">الحالة</th><th className="px-4 py-3">الخيارات</th></tr></thead><tbody>{visibleFacilities.map((facility) => <tr key={facility.id} className="border-t border-slate-100"><td className="px-4 py-3 font-semibold">{facility.name}</td><td className="px-4 py-3 text-center">{getTypeLabel(facility.org_type)}</td><td className="px-4 py-3 text-center">{facility.parent_name ?? 'رئيسية'}</td><td className="px-4 py-3 text-center">{facility.departments.length}</td><td className="px-4 py-3 text-center"><StatusBadge value={facility.status} /></td><td className="px-4 py-3 text-center"><button type="button" onClick={() => navigate(`/ministry-governance/facilities/${facility.id}`)} className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white">التفاصيل</button> {hasGovernoratePermission('facilities.update', facility.governorate) && <button type="button" onClick={() => startEditFacility(facility)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold">تعديل</button>}</td></tr>)}</tbody></table></div><div className="mt-4 flex items-center justify-between"><span className="text-xs text-slate-500">صفحة {facilityPage} من {facilityPageCount} · 10 لكل صفحة</span><div className="flex gap-2"><button type="button" disabled={facilityPage <= 1} onClick={() => setFacilityPage((page) => page - 1)} className="rounded-lg border px-3 py-1.5 text-xs disabled:opacity-40">السابق</button><button type="button" disabled={facilityPage >= facilityPageCount} onClick={() => setFacilityPage((page) => page + 1)} className="rounded-lg border px-3 py-1.5 text-xs disabled:opacity-40">التالي</button></div></div></Panel>
      {statistics && (
        <Panel title="إحصاءات الخدمات المجمّعة" description="تُحجب الأعداد غير الصفرية الأقل من خمسة لحماية المجموعات الصغيرة. لا تُعرض هنا أي بيانات فردية من السجل الصحي.">
          <div className="mb-5 grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold">تصفية الإحصاءات حسب المحافظة
            <ModernSelect value={statisticsGovernorate} onChange={(event) => {
              setStatisticsDistrict('')
              setStatisticsDistricts([])
              setDistrictsError('')
              setDistrictsLoading(false)
              setStatisticsGovernorate(event.target.value)
            }} className="mt-2 h-11 w-full rounded-xl border bg-white px-3 font-normal">
              <option value="">كل المحافظات المصرّح بها</option>
              {governorates.filter((item) => item.is_active && hasGovernoratePermission('statistics.view', item.name))
                .sort((a, b) => a.name.localeCompare(b.name, 'ar')).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </ModernSelect>
          </label>
          <label className="block text-sm font-semibold">المنطقة الصحية
            <ModernSelect value={statisticsDistrict} disabled={!statisticsGovernorate || districtsLoading || Boolean(districtsError)}
              onChange={(event) => setStatisticsDistrict(event.target.value)} className="mt-2 h-11 w-full rounded-xl border bg-white px-3 font-normal disabled:bg-slate-50">
              <option value="">{districtsLoading ? 'جارٍ تحميل المناطق…' : 'كل المناطق الصحية'}</option>
              {statisticsDistricts.map((district) => <option key={district.id} value={district.id}>{district.name}</option>)}
            </ModernSelect>
            {districtsError && <span className="mt-1 block text-xs text-rose-700">{districtsError}</span>}
          </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <CountCard label="الزيارات السريرية" count={statistics.encounters} />
            <CountCard label="طلبات المختبر" count={statistics.lab_orders} />
            <CountCard label="حالات التنويم" count={statistics.admissions} />
            {Object.entries(statistics.facilities_by_type).map(([type, count]) => <CountCard key={`facility-${type}`} label={`المنشآت · ${getTypeLabel(type)}`} count={count} />)}
          </div>
          <div className="mt-6 overflow-hidden rounded-xl border border-slate-200">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-3"><h3 className="font-semibold text-slate-900">المؤشرات الإشغالية حسب المنشأة</h3><p className="mt-1 text-xs text-slate-500">الأعداد الصغيرة محجوبة تلقائياً، ولا تتضمن النتائج أي هوية أو سجل مريض.</p></div>
            <div className="overflow-x-auto"><table className="min-w-[850px] w-full text-sm"><thead className="bg-white text-xs text-slate-500"><tr><th className="px-4 py-3 text-right">المنشأة</th><th className="px-4 py-3">الزيارات</th><th className="px-4 py-3">طلبات المختبر</th><th className="px-4 py-3">التنويم</th><th className="px-4 py-3">التنويم النشط</th><th className="px-4 py-3">الأسرة</th><th className="px-4 py-3">المشغولة</th><th className="px-4 py-3">الإشغال</th></tr></thead><tbody>
              {statistics.facility_metrics.map((metric) => <tr key={metric.organization_id} className="border-t border-slate-100 text-center"><td className="px-4 py-3 text-right"><button type="button" onClick={() => navigate(`/ministry-governance/facilities/${metric.organization_id}`)} className="font-semibold text-teal-700 hover:underline">{metric.organization_name}</button><span className="block text-xs text-slate-400">{getTypeLabel(metric.organization_type)}</span></td><MetricCell count={metric.encounters} /><MetricCell count={metric.lab_orders} /><MetricCell count={metric.admissions} /><MetricCell count={metric.active_admissions} /><td className="px-4 py-3">{metric.beds}</td><MetricCell count={metric.occupied_beds} /><td className={`px-4 py-3 font-semibold ${metric.occupancy_rate.suppressed ? 'text-amber-700' : 'text-slate-800'}`}>{metric.occupancy_rate.value}{metric.occupancy_rate.suppressed ? '' : '%'}</td></tr>)}
              {statistics.facility_metrics.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">لا تتوفر مؤشرات منشآت حالياً.</td></tr>}
            </tbody></table></div>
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

function RoleCard({ title, text }: { title: string; text: string }) {
  return <div className="rounded-xl border border-white bg-white p-3"><p className="text-sm font-semibold text-slate-900">{title}</p><p className="mt-1 text-xs text-slate-500">{text}</p></div>
}

function MetricCell({ count }: { count: ProtectedCount }) {
  return <td className={`px-4 py-3 font-semibold ${count.suppressed ? 'bg-amber-50 text-amber-800' : 'text-slate-700'}`}>{count.value}</td>
}

function flattenFacilities(nodes: FacilityNode[]): FacilityNode[] {
  return nodes.flatMap((node) => [node, ...flattenFacilities(node.children)])
}

function descendantIds(node: FacilityNode): Set<number> {
  return new Set([node.id, ...flattenFacilities(node.children).map((child) => child.id)])
}

function CountCard({ label, count }: { label: string; count: any }) {
  return (
    <article className={`rounded-xl border p-4 ${count.suppressed ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className={`mt-2 text-2xl font-bold ${count.suppressed ? 'text-amber-800' : 'text-slate-900'}`}>{count.value}</p>
      {count.suppressed && <p className="mt-1 text-[11px] text-amber-800">حُجب العدد لحماية الخصوصية</p>}
    </article>
  )
}
