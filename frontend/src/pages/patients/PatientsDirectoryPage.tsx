import { LoadingState } from '../../components/OperationalUI'
import { SearchInput } from '../../components/forms/SearchInput'
import { usePatientDirectory } from './usePatientDirectory'
import { TextField } from '../../components/forms/TextField'
import { DataTable } from '../../components/tables/DataTable'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { Plus, ScanLine, ShieldCheck, UserRound, UsersRound } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { apiClient, getApiErrorMessage } from '../../api/client'
import {
  ConfirmationDialog,
  Modal,
  PageHeader,
  Panel,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  ErrorAlert,
  EmptyState,
} from '../../components/OperationalUI'
import { PatientLookup } from '../../components/patients/PatientLookup'
import { FacilityIdentityRequests } from '../../components/patients/FacilityIdentityRequests'
import { EmergencyCardScanner } from '../../components/patients/EmergencyCardScanner'
import { PatientIdentityDialog } from '../../components/patients/PatientIdentityDialog'
import { TableAction } from '../../components/tables/TableAction'
import { useAuth } from '../../context/AuthContext'
import type { MasterPatient, MatchCandidate, PatientLink } from '../../types/patients'
import { formatDate } from '../../utils/format'

type DirectoryTab = 'patients' | 'matches'
type RegistrationMode = 'new' | 'existing'

const matchReasonLabels: Record<string, string> = {
  name: 'الاسم',
  full_name: 'الاسم الكامل',
  date_of_birth: 'تاريخ الميلاد',
  phone: 'الهاتف',
  vytrexa_uid: 'معرّف Vytrexa',
  national_id: 'المعرّف الوطني',
}

const initialForm = {
  vytrexa_uid: '',
  full_name: '',
  date_of_birth: '',
  gender: '',
  phone: '',
  blood_type: '',
  allergies: '',
  chronic_conditions: '',
  local_mrn: '',
  is_primary: true,
}

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

export function PatientsDirectoryPage() {
  const { hasPermission, activeOrganization } = useAuth()
  const [tab, setTab] = useState<DirectoryTab>('patients')
  const [search, setSearch] = useState('')
  const [showRegistration, setShowRegistration] = useState(false)
  const [showScanner, setShowScanner] = useState(false)
  const [identityPatientId, setIdentityPatientId] = useState<number | null>(null)
  const [registrationMode, setRegistrationMode] = useState<RegistrationMode>('new')
  const [form, setForm] = useState(initialForm)
  const [existingPatient, setExistingPatient] = useState<MasterPatient | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [createdPatientId, setCreatedPatientId] = useState<number | null>(null)
  const [registrationError, setRegistrationError] = useState('')
  const [pendingMatchAction, setPendingMatchAction] = useState<{
    candidate: MatchCandidate
    canonicalPatientId?: number
    reject?: boolean
  } | null>(null)

  const canCreateAndLink = hasPermission('patients.create') && hasPermission('patients.manage')
  const canLink = hasPermission('patients.manage')
  const canResolveMatches = hasPermission('patients.matches.resolve')

  const {
    rows,
    candidates,
    setCandidates,
    isLoading,
    isLoadingMatches,
    setMatchesLoaded,
    error,
    matchError,
    setMatchError,
    loadPatients,
    loadMatches,
  } = usePatientDirectory(tab === 'matches')
  const filteredRows = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    if (!needle) return rows
    return rows.filter(({ link, patient }) =>
      [patient.full_name, patient.vytrexa_uid ?? '', patient.phone, link.local_mrn, String(patient.id)].some(
        (value) => value.toLocaleLowerCase().includes(needle),
      ),
    )
  }, [rows, search])

  async function linkPatient(patientId: number, mrn: string, isPrimary: boolean) {
    await apiClient.post<PatientLink>('/api/patients/links/', {
      patient: patientId,
      local_mrn: mrn.trim(),
      is_primary: isPrimary,
    })
    await loadPatients()
    setMatchesLoaded(false)
    setShowRegistration(false)
    setExistingPatient(null)
    setCreatedPatientId(null)
    setForm(initialForm)
    setRegistrationError('')
  }

  async function registerAndLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setRegistrationError('')
    setIsSaving(true)
    let newPatientId: number | null = null
    try {
      const response = await apiClient.post<MasterPatient>('/api/patients/master-patients/', {
        vytrexa_uid: form.vytrexa_uid.trim() || null,
        full_name: form.full_name.trim(),
        date_of_birth: form.date_of_birth,
        gender: form.gender,
        phone: form.phone.trim(),
        blood_type: form.blood_type,
        allergies: splitList(form.allergies),
        chronic_conditions: splitList(form.chronic_conditions),
      })
      newPatientId = response.data.id
      setCreatedPatientId(newPatientId)
      await linkPatient(newPatientId, form.local_mrn, form.is_primary)
    } catch (saveError) {
      setRegistrationError(
        newPatientId
          ? `تم إنشاء سجل المريض رقم ${newPatientId}، لكن تعذر ربطه بالمنشأة: ${getApiErrorMessage(saveError)}`
          : getApiErrorMessage(saveError),
      )
    } finally {
      setIsSaving(false)
    }
  }

  async function retryLink() {
    if (!createdPatientId) return
    setIsSaving(true)
    setRegistrationError('')
    try {
      await linkPatient(createdPatientId, form.local_mrn, form.is_primary)
    } catch (saveError) {
      setRegistrationError(getApiErrorMessage(saveError))
    } finally {
      setIsSaving(false)
    }
  }

  async function linkExistingPatient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!existingPatient) return
    setIsSaving(true)
    setRegistrationError('')
    try {
      await linkPatient(existingPatient.id, form.local_mrn, form.is_primary)
    } catch (saveError) {
      setRegistrationError(getApiErrorMessage(saveError))
    } finally {
      setIsSaving(false)
    }
  }

  async function resolveCandidate(candidate: MatchCandidate, canonicalPatientId: number) {
    try {
      const response = await apiClient.post<MatchCandidate>(
        `/api/patients/match-candidates/${candidate.id}/confirm/`,
        { canonical_patient_id: canonicalPatientId },
      )
      setCandidates((previous) => previous.map((item) => (item.id === candidate.id ? response.data : item)))
      setPendingMatchAction(null)
      setMatchesLoaded(true)
      await loadPatients()
    } catch (resolveError) {
      setMatchError(getApiErrorMessage(resolveError))
    }
  }

  async function rejectCandidate(candidate: MatchCandidate) {
    try {
      const response = await apiClient.post<MatchCandidate>(
        `/api/patients/match-candidates/${candidate.id}/reject/`,
        {},
      )
      setCandidates((previous) => previous.map((item) => (item.id === candidate.id ? response.data : item)))
      setPendingMatchAction(null)
    } catch (resolveError) {
      setMatchError(getApiErrorMessage(resolveError))
    }
  }

  const pendingCandidates = candidates.filter((candidate) => candidate.status === 'pending')

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="هوية المريض"
        title="المرضى والموافقات"
        description="ابحث عن المرضى المرتبطين بهذه المنشأة، وأدر أرقام الملفات الطبية المحلية، وراجع الهويات المحتمل تكرارها."
        action={
          canCreateAndLink || canLink ? (
            <PrimaryButton
              onClick={() => {
                setRegistrationError('')
                setCreatedPatientId(null)
                setShowRegistration(true)
              }}
            >
              <Plus size={17} />
              إضافة مريض
            </PrimaryButton>
          ) : undefined
        }
      />

      {hasPermission('patients.emergency_card.scan') && (
        <SecondaryButton onClick={() => setShowScanner(true)}>
          <ScanLine size={16} />
          مسح بطاقة الطوارئ
        </SecondaryButton>
      )}
      {showScanner && <EmergencyCardScanner onClose={() => setShowScanner(false)} />}
      {identityPatientId !== null && (
        <PatientIdentityDialog
          patientId={identityPatientId}
          source="facility"
          onClose={() => setIdentityPatientId(null)}
        />
      )}
      {canLink && (
        <FacilityIdentityRequests
          organizationId={activeOrganization?.id ?? null}
          onLinked={() => void loadPatients()}
        />
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab('patients')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold transition ${tab === 'patients' ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          <span className="inline-flex items-center gap-2">
            <UsersRound size={16} /> مرضى المنشأة{' '}
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{rows.length}</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setTab('matches')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold transition ${tab === 'matches' ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          <span className="inline-flex items-center gap-2">
            <ShieldCheck size={16} /> مراجعة التكرار{' '}
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
              {pendingCandidates.length}
            </span>
          </span>
        </button>
      </div>

      {tab === 'patients' ? (
        <Panel
          title="دليل المرضى المرتبطين"
          description="تُعرض هنا هويات المرضى المرتبطة بالمنشأة النشطة فقط."
        >
          <div className="relative mb-5 max-w-md">

            <SearchInput
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="ابحث بالاسم أو UID أو الهاتف أو MRN المحلي"

              aria-label="البحث بين المرضى المرتبطين"
            />
          </div>
          {error && <ErrorAlert>{error}</ErrorAlert>}
          {isLoading ? (
            <LoadingState label="جارٍ تحميل سجلات المرضى المرتبطين…" />
          ) : filteredRows.length === 0 ? (
            <EmptyState
              title={search ? 'لا يوجد مرضى مطابقون للبحث' : 'لا يوجد مرضى مرتبطون بعد'}
              description={
                search
                  ? 'جرّب اسمًا أو UID أو رقم هاتف أو MRN محليًا آخر.'
                  : 'أضف هوية مريض جديدة أو اربط سجلًا موجودًا للبدء.'
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <DataTable sortableColumns={[0, 1, 2, 3, 4]} className="w-full min-w-[700px] text-start">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    <th className="px-3 py-3">المريض</th>
                    <th className="px-3 py-3">MRN المحلي</th>
                    <th className="px-3 py-3">تاريخ الميلاد</th>
                    <th className="px-3 py-3">فصيلة الدم</th>
                    <th className="px-3 py-3">تاريخ الربط</th>
                    <th className="px-3 py-3">
                      <span className="sr-only">فتح الملف</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map(({ link, patient }) => (
                    <tr key={link.id} className="group hover:bg-slate-50/80">
                      <td className="px-3 py-4">
                        <Link to={`/patients/${patient.id}`} className="flex items-center gap-3">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-50 text-teal-800">
                            <UserRound size={18} />
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-slate-900 group-hover:text-teal-800">
                              {patient.full_name}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-slate-500">
                              {patient.vytrexa_uid
                                ? `UID ${patient.vytrexa_uid}`
                                : `المريض رقم ${patient.id}`}
                            </span>
                          </span>
                        </Link>
                      </td>
                      <td className="px-3 py-4 text-sm font-medium text-slate-700">{link.local_mrn}</td>
                      <td data-sort={patient.date_of_birth} className="px-3 py-4 text-sm text-slate-600">
                        {formatDate(patient.date_of_birth)}
                      </td>
                      <td className="px-3 py-4 text-sm text-slate-600">{patient.blood_type || '—'}</td>
                      <td data-sort={link.created_at} className="px-3 py-4">
                        {link.is_primary ? (
                          <StatusBadge value="primary" />
                        ) : (
                          <span className="text-sm text-slate-500">{formatDate(link.created_at)}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-4 text-end">
                        <div className="flex items-center gap-3">
                          <TableAction
                            action="view"
                            label={`البيانات الشخصية · ${patient.full_name}`}
                            onClick={() => setIdentityPatientId(patient.id)}
                          />
                          <TableAction
                            action="open"
                            label={`فتح ملف ${patient.full_name}`}
                            to={`/patients/${patient.id}`}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
          )}
        </Panel>
      ) : (
        <Panel
          title="الهويات المحتمل تكرارها"
          description="راجع المرشحين الذين تم تحديدهم أثناء تسجيل المرضى. يؤدي تأكيد التطابق إلى دمج هوية في السجل الأساسي المحدد."
          action={
            <SecondaryButton disabled={isLoadingMatches} onClick={() => void loadMatches()}>
              {isLoadingMatches ? 'جارٍ التحديث…' : 'تحديث المرشحين'}
            </SecondaryButton>
          }
        >
          {matchError && (
            <div className="mb-4">
              <ErrorAlert>{matchError}</ErrorAlert>
            </div>
          )}
          {isLoadingMatches ? (
            <div className="p-8 text-center text-sm text-slate-500">
              جارٍ فحص هويات المرضى المرتبطين بحثًا عن تطابقات محتملة…
            </div>
          ) : candidates.length === 0 ? (
            <EmptyState
              title="لا توجد مرشحات تطابق"
              description="لم يُعثر على هويات مكررة محتملة بين المرضى المرتبطين بهذه المنشأة."
            />
          ) : (
            <div className="space-y-3">
              {candidates.map((candidate) => (
                <article key={candidate.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-slate-900">
                          المريض رقم {candidate.source_patient} ↔ المريض رقم {candidate.target_patient}
                        </p>
                        <StatusBadge value={candidate.status} />
                      </div>
                      <p className="mt-1 text-sm text-slate-500">
                        نسبة التشابه {(Number(candidate.similarity_score) * 100).toFixed(0)}%
                        {candidate.match_reasons.length
                          ? ` · أوجه التطابق: ${candidate.match_reasons.map((reason) => matchReasonLabels[reason] ?? 'بيانات المريض').join('، ')}`
                          : ''}
                      </p>
                    </div>
                    {candidate.status === 'pending' && canResolveMatches && (
                      <div className="flex flex-wrap gap-2">
                        <SecondaryButton
                          onClick={() =>
                            setPendingMatchAction({ candidate, canonicalPatientId: candidate.target_patient })
                          }
                        >
                          الإبقاء على رقم {candidate.target_patient}
                        </SecondaryButton>
                        <SecondaryButton
                          onClick={() =>
                            setPendingMatchAction({ candidate, canonicalPatientId: candidate.source_patient })
                          }
                        >
                          الإبقاء على رقم {candidate.source_patient}
                        </SecondaryButton>
                        <button
                          type="button"
                          onClick={() => setPendingMatchAction({ candidate, reject: true })}
                          className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          ليس تطابقًا
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          {!canResolveMatches && candidates.some((candidate) => candidate.status === 'pending') && (
            <p className="mt-4 text-xs text-slate-500">
              يمكنك مراجعة التطابقات المحتملة، لكن حسمها يتطلب صلاحية <code>patients.matches.resolve</code>.
            </p>
          )}
        </Panel>
      )}

      {showRegistration && (
        <Modal
          title="إضافة مريض إلى هذه المنشأة"
          onClose={() => {
            setShowRegistration(false)
            setRegistrationError('')
          }}
        >
          <div className="mb-5 flex gap-2 border-b border-slate-100">
            <button
              type="button"
              onClick={() => setRegistrationMode('new')}
              className={`border-b-2 px-3 py-2 text-sm font-semibold ${registrationMode === 'new' ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500'}`}
            >
              تسجيل هوية جديدة
            </button>
            <button
              type="button"
              onClick={() => setRegistrationMode('existing')}
              className={`border-b-2 px-3 py-2 text-sm font-semibold ${registrationMode === 'existing' ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500'}`}
            >
              ربط هوية موجودة
            </button>
          </div>
          {registrationError && (
            <div className="mb-4">
              <ErrorAlert>{registrationError}</ErrorAlert>
            </div>
          )}
          {createdPatientId && (
            <div className="mb-4">
              <SecondaryButton disabled={isSaving} onClick={() => void retryLink()}>
                إعادة محاولة ربط المريض رقم {createdPatientId}
              </SecondaryButton>
            </div>
          )}
          {registrationMode === 'new' ? (
            <form className="space-y-4" onSubmit={(event) => void registerAndLink(event)}>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label="الاسم الكامل"
                  required
                  value={form.full_name}
                  onChange={(value) => setForm({ ...form, full_name: value })}
                />
                <TextField
                  label="تاريخ الميلاد"
                  type="date"
                  required
                  value={form.date_of_birth}
                  onChange={(value) => setForm({ ...form, date_of_birth: value })}
                />
                <TextField
                  label="معرّف Vytrexa / المعرّف الوطني"
                  value={form.vytrexa_uid}
                  onChange={(value) => setForm({ ...form, vytrexa_uid: value })}
                />
                <TextField
                  label="رقم الهاتف"
                  value={form.phone}
                  onChange={(value) => setForm({ ...form, phone: value })}
                />
                <SelectField
                  label="الجنس"
                  value={form.gender}
                  onChange={(value) => setForm({ ...form, gender: value })}
                  options={[
                    ['', 'غير محدد'],
                    ['female', 'أنثى'],
                    ['male', 'ذكر'],
                    ['other', 'أخرى'],
                  ]}
                />
                <SelectField
                  label="فصيلة الدم"
                  value={form.blood_type}
                  onChange={(value) => setForm({ ...form, blood_type: value })}
                  options={[
                    ['', 'غير محددة'],
                    ['A+', 'A+'],
                    ['A-', 'A-'],
                    ['B+', 'B+'],
                    ['B-', 'B-'],
                    ['AB+', 'AB+'],
                    ['AB-', 'AB-'],
                    ['O+', 'O+'],
                    ['O-', 'O-'],
                  ]}
                />
                <TextField
                  label="MRN المحلي"
                  required
                  value={form.local_mrn}
                  onChange={(value) => setForm({ ...form, local_mrn: value })}
                />
                <TextListField
                  label="الحساسية (افصل بينها بفواصل)"
                  value={form.allergies}
                  onChange={(value) => setForm({ ...form, allergies: value })}
                />
                <TextListField
                  label="الأمراض المزمنة (افصل بينها بفواصل)"
                  value={form.chronic_conditions}
                  onChange={(value) => setForm({ ...form, chronic_conditions: value })}
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form.is_primary}
                  onChange={(event) => setForm({ ...form, is_primary: event.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                تعيين هذا الربط كرابط أساسي للمنشأة
              </label>
              {!canCreateAndLink && (
                <ErrorAlert>
                  يتطلب تسجيل هوية جديدة وربطها الصلاحيتين <code>patients.create</code> و
                  <code>patients.manage</code>.
                </ErrorAlert>
              )}
              <div className="flex justify-end gap-2">
                <SecondaryButton onClick={() => setShowRegistration(false)}>إلغاء</SecondaryButton>
                <PrimaryButton type="submit" disabled={!canCreateAndLink || isSaving}>
                  {isSaving ? 'جارٍ الحفظ…' : 'تسجيل وربط'}
                </PrimaryButton>
              </div>
            </form>
          ) : (
            <form className="space-y-5" onSubmit={(event) => void linkExistingPatient(event)}>
              <PatientLookup selected={existingPatient} onSelect={setExistingPatient} />
              <TextField
                label="MRN المحلي"
                required
                value={form.local_mrn}
                onChange={(value) => setForm({ ...form, local_mrn: value })}
              />
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form.is_primary}
                  onChange={(event) => setForm({ ...form, is_primary: event.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                تعيين هذا الربط كرابط أساسي للمنشأة
              </label>
              {!canLink && (
                <ErrorAlert>
                  يتطلب ربط مريض موجود صلاحية <code>patients.manage</code>.
                </ErrorAlert>
              )}
              <div className="flex justify-end gap-2">
                <SecondaryButton onClick={() => setShowRegistration(false)}>إلغاء</SecondaryButton>
                <PrimaryButton
                  type="submit"
                  disabled={!canLink || !existingPatient || !form.local_mrn.trim() || isSaving}
                >
                  {isSaving ? 'جارٍ الربط…' : 'ربط المريض'}
                </PrimaryButton>
              </div>
            </form>
          )}
        </Modal>
      )}
      {pendingMatchAction && (
        <ConfirmationDialog
          message={
            pendingMatchAction.reject
              ? `سيُرفض مرشح التطابق بين المريضين ${pendingMatchAction.candidate.source_patient} و${pendingMatchAction.candidate.target_patient}.`
              : `سيتم دمج إحدى هويتي المريضين ${pendingMatchAction.candidate.source_patient} و${pendingMatchAction.candidate.target_patient} ضمن السجل الأساسي رقم ${pendingMatchAction.canonicalPatientId}. هذا الإجراء لا يمكن التراجع عنه.`
          }
          confirmLabel={pendingMatchAction.reject ? 'رفض التطابق' : 'تأكيد الدمج'}
          error={matchError}
          onClose={() => setPendingMatchAction(null)}
          onConfirm={() =>
            void (pendingMatchAction.reject
              ? rejectCandidate(pendingMatchAction.candidate)
              : resolveCandidate(
                  pendingMatchAction.candidate,
                  pendingMatchAction.canonicalPatientId ?? pendingMatchAction.candidate.target_patient,
                ))
          }
        />
      )}
    </div>
  )
}

function TextListField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <label className="block sm:col-span-2">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="افصل بين العناصر بفواصل"
        className="form-control outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
      />
    </label>
  )
}

function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: [string, string][]
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
      <ModernSelect
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="form-control outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
      >
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </ModernSelect>
    </label>
  )
}
