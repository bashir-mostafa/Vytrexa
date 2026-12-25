import { FacilityLocationPicker } from './FacilityLocationPicker'
import { LoadingState } from '../../components/OperationalUI'
import { SearchInput } from '../../components/forms/SearchInput'
import { useFacilities } from './useFacilities'
import { flattenFacilities, descendantIds, type FacilityNode } from './facilityTree'
import { pageRows, TablePagination, useTablePageSize } from '../../components/tables/TablePagination'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { useMemo, useEffect, useState, type FormEvent } from 'react'
import { useFacilityTypeLabel } from '../../hooks/useFacilityTypeLabel'
import { ArrowRight, Building2, Eye, Plus } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { DataTable, type TableSort } from '../../components/tables/DataTable'
import { TableAction } from '../../components/tables/TableAction'
import { FacilityLifecycleActions } from '../../components/tables/FacilityLifecycleActions'
import {
  Modal,
  SecondaryButton,
  EmptyState,
  ErrorAlert,
  PageHeader,
  Panel,
  PrimaryButton,
  StatusBadge,
  SuccessAlert,
} from '../../components/OperationalUI'
import { moduleLabels } from '../../utils/labels'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'

interface FacilityForm {
  latitude: string
  longitude: string
  name: string
  governorate: string
  org_type: string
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
  latitude: '', longitude: '',
  governorate: '',
  org_type: 'hospital',
  parent_id: '',
  enabled_modules: Object.fromEntries(facilityModules.map((module) => [module, false])),
  is_active: true,
})

export function MinistryGovernancePage() {
  const getTypeLabel = useFacilityTypeLabel()
  const navigate = useNavigate()
  const { hasPermission, hasGovernoratePermission } = useAuth()

  const [actionError, setActionError] = useState('')
  const [governorates, setGovernorates] = useState<{ id: number; name: string; is_active: boolean }[]>([])
  useEffect(() => {
    apiClient
      .get<{ id: number; name: string; is_active: boolean }[]>('/api/ministry/governorates/')
      .then(({ data }) => setGovernorates(data))
      .catch(() => setActionError('تعذر تحميل سجل المحافظات.'))
  }, [])
  const [success, setSuccess] = useState('')
  const [savingId, setSavingId] = useState<number | null>(null)
  const [facilityForm, setFacilityForm] = useState<FacilityForm>(blankFacilityForm)
  const [editingFacility, setEditingFacility] = useState<FacilityNode | null>(null)
  const [facilityFormOpen, setFacilityFormOpen] = useState(false)
  const [facilityFormErrors, setFacilityFormErrors] = useState<Record<string, string>>({})

  const { facilities, facilityTypeRecords, loading, loadError, loadData } = useFacilities()
  const flatFacilities = useMemo(() => flattenFacilities(facilities), [facilities])
  const [facilityPage, setFacilityPage] = useState(1)
  const { pageSize: facilityPageSize, changePageSize: changeFacilityPageSize } = useTablePageSize(() =>
    setFacilityPage(1),
  )
  const [facilitySort, setFacilitySort] = useState<TableSort | null>(null)
  const [facilitySearch, setFacilitySearch] = useState('')
  const [parentId, setParentId] = useState<number | null>(null)
  const selectedParent = flatFacilities.find((facility) => facility.id === parentId)
  const formParent = flatFacilities.find((facility) => String(facility.id) === facilityForm.parent_id)
  const inheritedGovernorate = formParent?.governorate || ''
  const ministryRoots = facilities.flatMap((facility) =>
    facility.org_type === 'hq' ? facility.children : [facility],
  )
  const query = facilitySearch.trim().toLocaleLowerCase('ar')
  const levelFacilities = selectedParent ? selectedParent.children : ministryRoots
  const filteredFacilities = query
    ? flatFacilities.filter(
        (facility) =>
          facility.org_type !== 'hq' &&
          [facility.name, facility.governorate ?? '', getTypeLabel(facility.org_type)].some((value) =>
            value.toLocaleLowerCase('ar').includes(query),
          ),
      )
    : levelFacilities
  const sortedFacilities = [...filteredFacilities].sort((a, b) => {
    if (!facilitySort) return 0
    const values = (facility: FacilityNode) => [
      facility.name,
      getTypeLabel(facility.org_type),
      facility.governorate ?? '',
      facility.parent_name ?? 'وزارة الصحة',
      facility.children.length,
      facility.status,
    ]
    const left = values(a)[facilitySort.column]
    const right = values(b)[facilitySort.column]
    return (
      (facilitySort.direction === 'asc' ? 1 : -1) *
      String(left).localeCompare(String(right), 'ar', { numeric: true })
    )
  })
  const visibleFacilities = pageRows(sortedFacilities, facilityPage, facilityPageSize)

  const breadcrumbs: FacilityNode[] = []
  const visited = new Set<number>()
  let ancestor = selectedParent
  while (ancestor && ancestor.org_type !== 'hq' && !visited.has(ancestor.id)) {
    breadcrumbs.unshift(ancestor)
    visited.add(ancestor.id)
    ancestor = flatFacilities.find((facility) => facility.id === ancestor?.parent_id)
  }

  function openChildren(id: number | null) {
    setParentId(id)
    setFacilitySearch('')
    setFacilityPage(1)
    setFacilitySort(null)
  }

  function startCreateFacility(parentId?: number) {
    setEditingFacility(null)
    const blank = blankFacilityForm()
    const rootHeadquarters = facilities.filter((facility) => facility.org_type === 'hq')
    const effectiveParentId = parentId ?? (rootHeadquarters.length === 1 ? rootHeadquarters[0].id : undefined)
    const parent = flatFacilities.find((facility) => facility.id === effectiveParentId)
    if (parent?.org_type === 'directorate' && facilityTypeRecords.some((type) => type.code === 'district'))
      blank.org_type = 'district'
    else if (
      (!parent || parent.org_type === 'hq') &&
      facilityTypeRecords.some((type) => type.code === 'directorate')
    )
      blank.org_type = 'directorate'
    const selectedType = facilityTypeRecords.find((type) => type.code === blank.org_type)
    if (selectedType) blank.enabled_modules = { ...selectedType.default_modules }
    if (effectiveParentId) {
      blank.parent_id = String(effectiveParentId)
      blank.governorate = parent?.governorate ?? ''
    }
    setFacilityForm(blank)
    setFacilityFormOpen(true)
    setFacilityFormErrors({})
    setActionError('')
  }

  function startEditFacility(facility: FacilityNode) {
    setEditingFacility(facility)
    setFacilityForm({
      name: facility.name,
      latitude: facility.latitude?.toString() ?? '',
      longitude: facility.longitude?.toString() ?? '',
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
    if (
      facilityForm.parent_id &&
      (!editingFacility || Number(facilityForm.parent_id) !== editingFacility.parent_id) &&
      !flatFacilities.some((facility) => facility.id === Number(facilityForm.parent_id))
    )
      errors.parent_id = 'المنشأة الأم المحددة غير موجودة.'
    if (editingFacility && descendantIds(editingFacility).has(Number(facilityForm.parent_id)))
      errors.parent_id = 'لا يمكن ربط المنشأة بنفسها أو بأحد فروعها.'
    if (Object.keys(errors).length > 0) {
      setFacilityFormErrors(errors)
      return
    }
    setSavingId(editingFacility?.id ?? -1)
    setActionError('')
    setSuccess('')
    const payload = {
      name: trimmedName,
      latitude: facilityForm.latitude ? Number(facilityForm.latitude) : null,
      longitude: facilityForm.longitude ? Number(facilityForm.longitude) : null,
      governorate: inheritedGovernorate || facilityForm.governorate,
      org_type: facilityForm.org_type,
      parent_id: facilityForm.parent_id ? Number(facilityForm.parent_id) : null,
      enabled_modules: facilityForm.enabled_modules,
      is_active: facilityForm.is_active,
    }
    try {
      if (editingFacility) {
        const locationOnly = payload.name === editingFacility.name &&
          payload.governorate === (editingFacility.governorate ?? '') &&
          payload.org_type === editingFacility.org_type && payload.parent_id === editingFacility.parent_id &&
          payload.is_active === (editingFacility.status === 'active') &&
          JSON.stringify(payload.enabled_modules) === JSON.stringify(editingFacility.enabled_modules)
        await apiClient.patch(`/api/ministry/facilities/${editingFacility.id}/`, locationOnly
          ? { latitude: payload.latitude, longitude: payload.longitude }
          : (() => {
              const { parent_id, ...changes } = payload
              return parent_id === editingFacility.parent_id ? changes : payload
            })())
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

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="إدارة المنشآت"
        title="إدارة المنشآت الصحية"
        description="أدر المديريات والمناطق الصحية والمنشآت التابعة لها ضمن نطاق صلاحياتك."
        action={
          (selectedParent?.governorate
            ? hasGovernoratePermission('facilities.create', selectedParent.governorate)
            : hasPermission('facilities.create')) && (
            <button
              type="button"
              onClick={() => startCreateFacility(parentId ?? undefined)}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
            >
              <Plus size={15} />
              إضافة منشأة
            </button>
          )
        }
      />
      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {loading && <LoadingState label="جارٍ تحميل بيانات الحوكمة…" />}

      {facilityFormOpen && (
        <Modal
          title={editingFacility ? 'تعديل بيانات المنشأة' : 'إنشاء منشأة جديدة'}
          busy={savingId !== null}
          closeOnBackdrop={false}
          onClose={() => setFacilityFormOpen(false)}
        >
          <form className="space-y-5" onSubmit={(event) => void saveFacility(event)}>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">اسم المنشأة</span>
                <input
                  required
                  maxLength={255}
                  value={facilityForm.name}
                  onChange={(event) => setFacilityForm({ ...facilityForm, name: event.target.value })}
                  className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
                {facilityFormErrors.name && (
                  <span className="mt-1 block text-xs font-medium text-rose-600">
                    {facilityFormErrors.name}
                  </span>
                )}
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">المحافظة</span>
                <ModernSelect
                  required
                  disabled={Boolean(inheritedGovernorate)}
                  value={inheritedGovernorate || facilityForm.governorate}
                  onChange={(event) =>
                    setFacilityForm({ ...facilityForm, governorate: event.target.value, parent_id: '' })
                  }
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="">اختر المحافظة</option>
                  {governorates
                    .filter(
                      (item) =>
                        (item.is_active ||
                          item.name === facilityForm.governorate ||
                          item.name === inheritedGovernorate) &&
                        (item.name === inheritedGovernorate ||
                          hasGovernoratePermission(
                            editingFacility ? 'facilities.update' : 'facilities.create',
                            item.name,
                          )),
                    )
                    .map((item) => (
                      <option key={item.id} value={item.name}>
                        {item.name}
                      </option>
                    ))}
                </ModernSelect>
                {inheritedGovernorate && (
                  <span className="mt-1 block text-xs text-slate-500">
                    المحافظة محددة تلقائيًا من الجهة الأم.
                  </span>
                )}
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">نوع المنشأة</span>
                <ModernSelect
                  value={facilityForm.org_type}
                  onChange={(event) => {
                    const type = facilityTypeRecords.find((item) => item.code === event.target.value)
                    setFacilityForm({
                      ...facilityForm,
                      org_type: event.target.value,
                      enabled_modules: type ? { ...type.default_modules } : facilityForm.enabled_modules,
                    })
                  }}
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                >
                  {facilityTypeRecords
                    .filter((type) => type.code !== 'hq' || editingFacility?.org_type === 'hq')
                    .map((type) => (
                      <option key={type.id} value={type.code}>
                        {type.name}
                      </option>
                    ))}
                </ModernSelect>
              </label>
              <label className="block sm:col-span-2">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">المنشأة الأم</span>
                <ModernSelect
                  disabled
                  value={facilityForm.parent_id}
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="">{editingFacility?.parent_name || 'وزارة الصحة'}</option>
                  {facilityForm.parent_id && (
                    <option value={facilityForm.parent_id}>
                      {formParent?.name || editingFacility?.parent_name || 'الجهة الأم'}
                    </option>
                  )}
                </ModernSelect>
                <span className="mt-1 block text-xs text-slate-500">
                  المنشأة الأم محددة حسب موقع الجهة في التسلسل الإداري.
                </span>
                {facilityFormErrors.parent_id && (
                  <span className="mt-1 block text-xs font-medium text-rose-600">
                    {facilityFormErrors.parent_id}
                  </span>
                )}
              </label>
            </div>
            <FacilityLocationPicker latitude={facilityForm.latitude} longitude={facilityForm.longitude}
              governorate={inheritedGovernorate || facilityForm.governorate}
              onChange={position => setFacilityForm(current => ({...current, ...position}))} />
            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-slate-700">الوحدات المفعّلة</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  facilityTypeRecords.find((type) => type.code === facilityForm.org_type)?.allowed_modules ??
                  []
                ).map((module) => (
                  <label
                    key={module}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={facilityForm.enabled_modules[module] === true}
                      onChange={(event) =>
                        setFacilityForm({
                          ...facilityForm,
                          enabled_modules: {
                            ...facilityForm.enabled_modules,
                            [module]: event.target.checked,
                          },
                        })
                      }
                    />
                    {moduleLabels[module] ?? module}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={facilityForm.is_active}
                onChange={(event) => setFacilityForm({ ...facilityForm, is_active: event.target.checked })}
              />
              المنشأة نشطة
            </label>
            <div className="flex flex-wrap gap-2">
              <PrimaryButton type="submit" disabled={savingId !== null}>
                {savingId !== null ? 'جارٍ الحفظ…' : editingFacility ? 'حفظ التعديلات' : 'إنشاء المنشأة'}
              </PrimaryButton>
              <SecondaryButton disabled={savingId !== null} onClick={() => setFacilityFormOpen(false)}>
                إلغاء
              </SecondaryButton>
            </div>
          </form>
        </Modal>
      )}

      <Panel
        title={
          query ? 'نتائج البحث' : selectedParent ? selectedParent.name : 'الجهات المرتبطة مباشرة بوزارة الصحة'
        }
        description={
          selectedParent && !query
            ? 'الجهات التابعة لهذه الجهة مباشرة.'
            : 'ابدأ بالجهات الرئيسية وافتح أي جهة لعرض الجهات التابعة لها.'
        }
      >
        <nav aria-label="مسار الجهات" className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => openChildren(null)}
            className="rounded-lg bg-teal-50 px-3 py-1.5 font-semibold text-teal-800"
          >
            وزارة الصحة
          </button>
          {breadcrumbs.map((node) => (
            <span key={node.id} className="inline-flex items-center gap-2">
              <ArrowRight size={14} className="rotate-180 text-slate-400" />
              <button
                type="button"
                onClick={() => openChildren(node.id)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-slate-700"
              >
                {node.name}
              </button>
            </span>
          ))}
        </nav>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <label className="min-w-52 flex-1 text-sm font-semibold">
            البحث في جميع الجهات
            <SearchInput
              value={facilitySearch}
              onChange={(event) => {
                setFacilitySearch(event.target.value)
                setFacilityPage(1)
              }}
              className="mt-1"
              placeholder="اسم الجهة أو المحافظة أو النوع"
            />
          </label>
          <span className="text-sm text-slate-500">{filteredFacilities.length.toLocaleString('ar')} جهة</span>
          {selectedParent && hasGovernoratePermission('facilities.view', selectedParent.governorate) && (
            <button
              type="button"
              onClick={() => navigate('/ministry-facilities/' + selectedParent.id)}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 text-sm font-semibold text-teal-800"
            >
              <Eye size={16} />
              تفاصيل الجهة الحالية
            </button>
          )}
        </div>
        {query && <p className="mb-3 text-sm text-slate-600">نتائج البحث في جميع الجهات المصرّح بها</p>}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <DataTable
            sortableColumns={[0, 1, 2, 3, 4, 5]}
            sort={facilitySort}
            onSortChange={(next) => {
              setFacilitySort(next)
              setFacilityPage(1)
            }}
            className="min-w-[900px] text-sm"
          >
            <thead>
              <tr>
                <th>الجهة</th>
                <th>النوع</th>
                <th>المحافظة</th>
                <th>الجهة الأم</th>
                <th>الجهات التابعة</th>
                <th>الحالة</th>
                <th>الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {visibleFacilities.map((facility) => (
                <tr key={facility.id}>
                  <td>
                    <div className="flex items-center gap-3">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-teal-100 bg-teal-50 text-teal-700">
                        <Building2 size={20} />
                      </span>
                      <button
                        type="button"
                        onClick={() => openChildren(facility.id)}
                        className="text-start font-bold text-slate-800 hover:text-teal-700"
                      >
                        {facility.name}
                      </button>
                    </div>
                  </td>
                  <td>{getTypeLabel(facility.org_type)}</td>
                  <td>{facility.governorate || '—'}</td>
                  <td>{facility.parent_name ?? 'وزارة الصحة'}</td>
                  <td>{facility.children.length.toLocaleString('ar')}</td>
                  <td>
                    <StatusBadge value={facility.status} />
                  </td>
                  <td>
                    <div className="flex items-center gap-2">
                      <TableAction
                        action="regions"
                        label={'عرض الجهات التابعة لـ ' + facility.name}
                        onClick={() => openChildren(facility.id)}
                      />
                      {hasGovernoratePermission('facilities.view', facility.governorate) && (
                        <TableAction
                          action="view"
                          label={'تفاصيل ' + facility.name}
                          onClick={() => navigate('/ministry-facilities/' + facility.id)}
                        />
                      )}
                      {hasGovernoratePermission('facilities.update', facility.governorate) && (
                        <TableAction
                          action="edit"
                          label={'تعديل ' + facility.name}
                          onClick={() => startEditFacility(facility)}
                        />
                      )}
                      {hasGovernoratePermission('facilities.create', facility.governorate) && (
                        <TableAction
                          action="add"
                          label={'إضافة جهة تابعة لـ ' + facility.name}
                          onClick={() => startCreateFacility(facility.id)}
                        />
                      )}
                      <FacilityLifecycleActions
                        facility={facility}
                        onChanged={() => {
                          setSuccess('')
                          void loadData()
                        }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
        {!filteredFacilities.length && !loading && (
          <EmptyState title="لا توجد جهات" description="لا توجد جهات تابعة ضمن هذا العرض أو نتائج البحث." />
        )}
        <TablePagination
          page={facilityPage}
          total={filteredFacilities.length}
          pageSize={facilityPageSize}
          onPageChange={setFacilityPage}
          onPageSizeChange={changeFacilityPageSize}
        />
      </Panel>
    </div>
  )
}
