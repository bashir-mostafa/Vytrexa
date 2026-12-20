import { LoadingState } from '../../components/OperationalUI'
import { SearchInput } from '../../components/forms/SearchInput'
import { DataTable } from '../../components/tables/DataTable'
import { TableAction } from '../../components/tables/TableAction'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { Activity, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import axios from 'axios'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { AccessGatePrompt } from '../../components/patients/PatientAccessActions'
import { PatientLookup } from '../../components/patients/PatientLookup'
import {
  EmptyState,
  ErrorAlert,
  Modal,
  PageHeader,
  Panel,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  getStatusLabel,
} from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import type { Department, Encounter, EncounterStatus, EncounterType } from '../../types/clinical'
import type { MasterPatient } from '../../types/patients'
import { formatDateTime } from '../../utils/format'

const encounterTypes: [EncounterType, string][] = [
  ['outpatient', 'عيادات خارجية'],
  ['emergency', 'طوارئ'],
  ['inpatient', 'تنويم'],
  ['telehealth', 'رعاية عن بُعد'],
]

const encounterStatuses: EncounterStatus[] = ['scheduled', 'in_progress', 'completed', 'cancelled']

export function EncountersPage() {
  const navigate = useNavigate()
  const { hasPermission } = useAuth()
  const canViewPatients = hasPermission('patients.view')
  const [encounters, setEncounters] = useState<Encounter[]>([])
  const [departments, setDepartments] = useState<Department[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [showNewEncounter, setShowNewEncounter] = useState(false)
  const [selectedPatient, setSelectedPatient] = useState<MasterPatient | null>(null)
  const [departmentId, setDepartmentId] = useState('')
  const [encounterType, setEncounterType] = useState<EncounterType>('outpatient')
  const [chiefComplaint, setChiefComplaint] = useState('')
  const [formError, setFormError] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const [filters, setFilters] = useState({
    status: '',
    type: '',
    provider: '',
    from: '',
    to: '',
  })

  const loadEncounters = useCallback(async () => {
    setIsLoading(true)
    setLoadError('')
    try {
      const [encounterResponse, departmentResponse] = await Promise.all([
        apiClient.get<Encounter[]>('/api/clinical/encounters/'),
        apiClient.get<Department[]>('/api/core/departments/'),
      ])
      setEncounters(encounterResponse.data.filter((encounter) => encounter.deleted_at === null))
      setDepartments(departmentResponse.data)
    } catch (error) {
      setLoadError(getApiErrorMessage(error))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadEncounters()
  }, [loadEncounters])

  const departmentNames = useMemo(
    () => new Map(departments.map((department) => [department.id, department.name])),
    [departments],
  )

  const filteredEncounters = useMemo(() => {
    return encounters.filter((encounter) => {
      const encounterDate = encounter.started_at ? new Date(encounter.started_at).toISOString().slice(0, 10) : ''
      if (filters.status && encounter.status !== filters.status) return false
      if (filters.type && encounter.encounter_type !== filters.type) return false
      if (filters.provider && !String(encounter.provider).includes(filters.provider.trim())) return false
      if (filters.from && encounterDate < filters.from) return false
      if (filters.to && encounterDate > filters.to) return false
      return true
    })
  }, [encounters, filters])

  async function createEncounter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedPatient) {
      setFormError('اختر مريضًا للمتابعة.')
      return
    }
    if (!departmentId) {
      setFormError('اختر قسمًا في المنشأة النشطة.')
      return
    }
    setIsCreating(true)
    setFormError('')
    try {
      const response = await apiClient.post<Encounter>('/api/clinical/encounters/', {
        department: Number(departmentId),
        patient: selectedPatient.id,
        encounter_type: encounterType,
        status: 'in_progress',
        chief_complaint: chiefComplaint.trim(),
        vital_signs: {},
        clinical_notes: '',
        started_at: new Date().toISOString(),
      })
      setShowNewEncounter(false)
      navigate(`/clinical/${response.data.id}`)
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 403 && selectedPatient) {
        setFormError('لا تملك هذه المنشأة وصولًا حاليًا إلى المريض المحدد.')
      } else {
        setFormError(getApiErrorMessage(error))
      }
    } finally {
      setIsCreating(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="مساحة العمل السريرية"
        title="الزيارات السريرية"
        description="راجع الزيارات وابدأ زيارة سريرية للمريض ضمن نطاق وصول آمن."
        action={hasPermission('clinical.create') ? (
          <PrimaryButton onClick={() => {
            setFormError('')
            setSelectedPatient(null)
            setShowNewEncounter(true)
          }}>
            <Plus size={17} />
            زيارة جديدة
          </PrimaryButton>
        ) : undefined}
      />

      <Panel title="سجل الزيارات" description="تقتصر السجلات على منشأتك النشطة وصلاحيات الوصول إلى بيانات المرضى.">
        <div className="mb-5 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">الحالة</span>
            <ModernSelect value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
              <option value="">كل الحالات</option>
              {encounterStatuses.map((status) => <option key={status} value={status}>{getStatusLabel(status)}</option>)}
            </ModernSelect>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">نوع الزيارة</span>
            <ModernSelect value={filters.type} onChange={(event) => setFilters({ ...filters, type: event.target.value })} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
              <option value="">كل الأنواع</option>
              {encounterTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </ModernSelect>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">معرّف مقدم الرعاية</span>
            <SearchInput value={filters.provider} onChange={(event) => setFilters({ ...filters, provider: event.target.value })} inputMode="numeric" placeholder="أي مقدم رعاية"  />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">من تاريخ</span>
            <input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">إلى تاريخ</span>
            <input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm" />
          </label>
        </div>

        {loadError && <div className="mb-4"><ErrorAlert>{loadError}</ErrorAlert></div>}
        {isLoading ? (
          <LoadingState label="جارٍ تحميل الزيارات…" />
        ) : filteredEncounters.length === 0 ? (
          <EmptyState title={encounters.length ? 'لا توجد زيارات تطابق عوامل التصفية' : 'لا توجد زيارات بعد'} description={encounters.length ? 'عدّل عوامل التصفية لعرض نتائج أخرى.' : 'ستظهر الزيارات الجديدة في هذا السجل.'} />
        ) : (
          <div className="overflow-x-auto">
            <DataTable sortableColumns={[0, 1, 2, 3, 4, 5]} className="w-full min-w-[800px] text-start">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <th className="px-3 py-3">المريض</th>
                  <th className="px-3 py-3">الزيارة</th>
                  <th className="px-3 py-3">القسم</th>
                  <th className="px-3 py-3">مقدم الرعاية</th>
                  <th className="px-3 py-3">تاريخ البدء</th>
                  <th className="px-3 py-3">الحالة</th>
                  <th className="px-3 py-3"><span className="sr-only">فتح الزيارة</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEncounters.map((encounter) => (
                  <tr key={encounter.id} className="hover:bg-slate-50/80">
                    <td data-sort={encounter.patient} className="px-3 py-4">
                      <LinkPatient id={encounter.patient} canViewPatient={canViewPatients} />
                    </td>
                    <td className="px-3 py-4">
                      <span className="block text-sm font-semibold text-slate-800">{encounterTypes.find(([value]) => value === encounter.encounter_type)?.[1] ?? encounter.encounter_type}</span>
                      <span className="mt-0.5 block max-w-xs truncate text-xs text-slate-500">{encounter.chief_complaint || `الزيارة رقم ${encounter.id}`}</span>
                    </td>
                    <td className="px-3 py-4 text-sm text-slate-600">{departmentNames.get(encounter.department) ?? `القسم رقم ${encounter.department}`}</td>
                    <td className="px-3 py-4 text-sm text-slate-600">مقدم الرعاية رقم {encounter.provider}</td>
                    <td data-sort={encounter.started_at} className="px-3 py-4 text-sm text-slate-600">{formatDateTime(encounter.started_at)}</td>
                    <td className="px-3 py-4"><StatusBadge value={encounter.status} /></td>
                    <td className="whitespace-nowrap px-3 py-4 text-end"><TableAction action="open" label="فتح الملف السريري" onClick={() => navigate(`/clinical/${encounter.id}`)} /></td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </div>
        )}
      </Panel>

      {showNewEncounter && (
        <Modal title="بدء زيارة سريرية جديدة" onClose={() => setShowNewEncounter(false)}>
          <form className="space-y-5" onSubmit={(event) => void createEncounter(event)}>
            <PatientLookup selected={selectedPatient} onSelect={(patient) => {
              setSelectedPatient(patient)
              setFormError('')
            }} />
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">القسم</span>
                <ModernSelect required value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                  <option value="">اختر قسمًا</option>
                  {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                </ModernSelect>
                {departments.length === 0 && <span className="mt-1 block text-xs text-amber-700">لا توجد أقسام نشطة متاحة في هذه المنشأة.</span>}
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">نوع الزيارة</span>
                <ModernSelect value={encounterType} onChange={(event) => setEncounterType(event.target.value as EncounterType)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                  {encounterTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </ModernSelect>
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">الشكوى الرئيسية</span>
              <textarea rows={3} value={chiefComplaint} onChange={(event) => setChiefComplaint(event.target.value)} placeholder="اكتب سبب الزيارة بإيجاز" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10" />
            </label>
            {formError && <ErrorAlert>{formError}</ErrorAlert>}
            <div className="flex justify-end gap-2">
              <SecondaryButton onClick={() => setShowNewEncounter(false)}>إلغاء</SecondaryButton>
              <PrimaryButton type="submit" disabled={isCreating || !selectedPatient || !departmentId}>{isCreating ? 'جارٍ البدء…' : 'بدء الزيارة'}</PrimaryButton>
            </div>
          </form>
          {formError.includes('وصولًا حاليًا') && selectedPatient && (
            <div className="mt-5"><AccessGatePrompt patientId={selectedPatient.id} /></div>
          )}
        </Modal>
      )}
    </div>
  )
}

function LinkPatient({ id, canViewPatient }: { id: number; canViewPatient: boolean }) {
  const content = (
    <>
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-50 text-teal-800"><Activity size={15} /></span>
      <span>
        <span className="block text-sm font-semibold text-slate-800">المريض رقم {id}</span>
        <span className="block text-xs text-slate-500">هوية موحدة</span>
      </span>
    </>
  )
  return canViewPatient
    ? <Link to={`/patients/${id}`} className="inline-flex items-center gap-2 hover:text-teal-800">{content}</Link>
    : <span className="inline-flex items-center gap-2">{content}</span>
}
