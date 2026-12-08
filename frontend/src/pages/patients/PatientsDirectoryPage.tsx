import { Plus, Search, ShieldCheck, UserRound, UsersRound } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { Modal, PageHeader, Panel, PrimaryButton, SecondaryButton, StatusBadge, ErrorAlert, EmptyState } from '../../components/OperationalUI'
import { PatientLookup } from '../../components/PatientLookup'
import { useAuth } from '../../context/AuthContext'
import type { MasterPatient, MatchCandidate, PatientLink } from '../../types/patients'
import { formatDate } from '../../utils/format'

interface PatientRow {
  link: PatientLink
  patient: MasterPatient
}

type DirectoryTab = 'patients' | 'matches'
type RegistrationMode = 'new' | 'existing'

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
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

export function PatientsDirectoryPage() {
  const { hasPermission } = useAuth()
  const [rows, setRows] = useState<PatientRow[]>([])
  const [candidates, setCandidates] = useState<MatchCandidate[]>([])
  const [tab, setTab] = useState<DirectoryTab>('patients')
  const [search, setSearch] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMatches, setIsLoadingMatches] = useState(false)
  const [matchesLoaded, setMatchesLoaded] = useState(false)
  const [error, setError] = useState('')
  const [matchError, setMatchError] = useState('')
  const [showRegistration, setShowRegistration] = useState(false)
  const [registrationMode, setRegistrationMode] = useState<RegistrationMode>('new')
  const [form, setForm] = useState(initialForm)
  const [existingPatient, setExistingPatient] = useState<MasterPatient | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [createdPatientId, setCreatedPatientId] = useState<number | null>(null)
  const [registrationError, setRegistrationError] = useState('')

  const canCreateAndLink =
    hasPermission('patients.create') && hasPermission('patients.manage')
  const canLink = hasPermission('patients.manage')
  const canResolveMatches = hasPermission('patients.matches.resolve')

  const loadPatients = useCallback(async () => {
    setIsLoading(true)
    setError('')
    try {
      const linksResponse = await apiClient.get<PatientLink[]>('/api/patients/links/')
      const loadedRows = linksResponse.data.map((link) => ({
        link,
        patient: link.patient_summary,
      }))
      setRows(loadedRows)
    } catch (loadError) {
      setError(getApiErrorMessage(loadError))
    } finally {
      setIsLoading(false)
    }
  }, [])

  const loadMatches = useCallback(async () => {
    setIsLoadingMatches(true)
    setMatchError('')
    try {
      const uniquePatientIds = [...new Set(rows.map(({ patient }) => patient.id))]
      const collected: MatchCandidate[] = []
      for (let index = 0; index < uniquePatientIds.length; index += 6) {
        const batch = uniquePatientIds.slice(index, index + 6)
        const responses = await Promise.all(
          batch.map((patientId) =>
            apiClient.get<MatchCandidate[]>(
              `/api/patients/master-patients/${patientId}/candidates/`,
            ),
          ),
        )
        collected.push(...responses.flatMap((response) => response.data))
      }
      const uniqueCandidates = new Map<number, MatchCandidate>()
      for (const candidate of collected) uniqueCandidates.set(candidate.id, candidate)
      setCandidates([...uniqueCandidates.values()])
      setMatchesLoaded(true)
    } catch (loadError) {
      setMatchError(getApiErrorMessage(loadError))
    } finally {
      setIsLoadingMatches(false)
    }
  }, [rows])

  useEffect(() => {
    void loadPatients()
  }, [loadPatients])

  useEffect(() => {
    if (tab === 'matches' && !matchesLoaded && rows.length > 0) {
      void loadMatches()
    }
  }, [loadMatches, matchesLoaded, rows.length, tab])

  const filteredRows = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    if (!needle) return rows
    return rows.filter(({ link, patient }) =>
      [
        patient.full_name,
        patient.vytrexa_uid ?? '',
        patient.phone,
        link.local_mrn,
        String(patient.id),
      ].some((value) => value.toLocaleLowerCase().includes(needle)),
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
          ? `Patient #${newPatientId} was created, but the organization link failed: ${getApiErrorMessage(saveError)}`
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
      setCandidates((previous) =>
        previous.map((item) => item.id === candidate.id ? response.data : item),
      )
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
      setCandidates((previous) =>
        previous.map((item) => item.id === candidate.id ? response.data : item),
      )
    } catch (resolveError) {
      setMatchError(getApiErrorMessage(resolveError))
    }
  }

  const pendingCandidates = candidates.filter((candidate) => candidate.status === 'pending')

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Patient identity"
        title="Patients & consent"
        description="Search patients linked to this organization, manage local medical record numbers, and review possible duplicate identities."
        action={canCreateAndLink || canLink ? (
          <PrimaryButton onClick={() => {
            setRegistrationError('')
            setCreatedPatientId(null)
            setShowRegistration(true)
          }}>
            <Plus size={17} />
            Add patient
          </PrimaryButton>
        ) : undefined}
      />

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab('patients')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold transition ${tab === 'patients' ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          <span className="inline-flex items-center gap-2"><UsersRound size={16} /> Organization patients <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{rows.length}</span></span>
        </button>
        <button
          type="button"
          onClick={() => setTab('matches')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold transition ${tab === 'matches' ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          <span className="inline-flex items-center gap-2"><ShieldCheck size={16} /> Duplicate review <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{pendingCandidates.length}</span></span>
        </button>
      </div>

      {tab === 'patients' ? (
        <Panel
          title="Linked patient directory"
          description="Only patient identities linked to the active organization are shown here."
        >
          <div className="relative mb-5 max-w-md">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" size={17} aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, UID, phone, or local MRN"
              className="h-11 w-full rounded-xl border border-slate-200 bg-white ps-10 pe-4 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
              aria-label="Search linked patients"
            />
          </div>
          {error && <ErrorAlert>{error}</ErrorAlert>}
          {isLoading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading linked patient records…</div>
          ) : filteredRows.length === 0 ? (
            <EmptyState
              title={search ? 'No patients match this search' : 'No patients linked yet'}
              description={search ? 'Try another name, UID, phone number, or local MRN.' : 'Add a new patient identity or link an existing record to begin.'}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-start">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    <th className="px-3 py-3">Patient</th>
                    <th className="px-3 py-3">Local MRN</th>
                    <th className="px-3 py-3">Date of birth</th>
                    <th className="px-3 py-3">Blood type</th>
                    <th className="px-3 py-3">Linked</th>
                    <th className="px-3 py-3"><span className="sr-only">Open profile</span></th>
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
                            <span className="block truncate text-sm font-semibold text-slate-900 group-hover:text-teal-800">{patient.full_name}</span>
                            <span className="mt-0.5 block truncate text-xs text-slate-500">
                              {patient.vytrexa_uid ? `UID ${patient.vytrexa_uid}` : `Patient #${patient.id}`}
                            </span>
                          </span>
                        </Link>
                      </td>
                      <td className="px-3 py-4 text-sm font-medium text-slate-700">{link.local_mrn}</td>
                      <td className="px-3 py-4 text-sm text-slate-600">{formatDate(patient.date_of_birth)}</td>
                      <td className="px-3 py-4 text-sm text-slate-600">{patient.blood_type || '—'}</td>
                      <td className="px-3 py-4">
                        {link.is_primary ? <StatusBadge value="primary" /> : <span className="text-sm text-slate-500">{formatDate(link.created_at)}</span>}
                      </td>
                      <td className="px-3 py-4 text-end">
                        <Link to={`/patients/${patient.id}`} className="text-sm font-semibold text-teal-800 hover:underline">View profile</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      ) : (
        <Panel
          title="Potential duplicate identities"
          description="Review candidates generated during patient registration. Confirming a match merges one identity into the selected canonical record."
          action={<SecondaryButton disabled={isLoadingMatches} onClick={() => void loadMatches()}>{isLoadingMatches ? 'Refreshing…' : 'Refresh matches'}</SecondaryButton>}
        >
          {matchError && <div className="mb-4"><ErrorAlert>{matchError}</ErrorAlert></div>}
          {isLoadingMatches ? (
            <div className="p-8 text-center text-sm text-slate-500">Checking linked patient identities for candidate matches…</div>
          ) : candidates.length === 0 ? (
            <EmptyState title="No match candidates" description="No possible duplicates were found among this organization’s linked patients." />
          ) : (
            <div className="space-y-3">
              {candidates.map((candidate) => (
                <article key={candidate.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-slate-900">Patient #{candidate.source_patient} ↔ Patient #{candidate.target_patient}</p>
                        <StatusBadge value={candidate.status} />
                      </div>
                      <p className="mt-1 text-sm text-slate-500">
                        Similarity {(Number(candidate.similarity_score) * 100).toFixed(0)}%
                        {candidate.match_reasons.length ? ` · matched on ${candidate.match_reasons.join(', ').replaceAll('_', ' ')}` : ''}
                      </p>
                    </div>
                    {candidate.status === 'pending' && canResolveMatches && (
                      <div className="flex flex-wrap gap-2">
                        <SecondaryButton onClick={() => void resolveCandidate(candidate, candidate.target_patient)}>
                          Keep #{candidate.target_patient}
                        </SecondaryButton>
                        <SecondaryButton onClick={() => void resolveCandidate(candidate, candidate.source_patient)}>
                          Keep #{candidate.source_patient}
                        </SecondaryButton>
                        <button type="button" onClick={() => void rejectCandidate(candidate)} className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">Not a match</button>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          {!canResolveMatches && candidates.some((candidate) => candidate.status === 'pending') && (
            <p className="mt-4 text-xs text-slate-500">You can review possible matches, but resolving them requires <code>patients.matches.resolve</code>.</p>
          )}
        </Panel>
      )}

      {showRegistration && (
        <Modal title="Add patient to this organization" onClose={() => {
          setShowRegistration(false)
          setRegistrationError('')
        }}>
          <div className="mb-5 flex gap-2 border-b border-slate-100">
            <button type="button" onClick={() => setRegistrationMode('new')} className={`border-b-2 px-3 py-2 text-sm font-semibold ${registrationMode === 'new' ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500'}`}>Register new identity</button>
            <button type="button" onClick={() => setRegistrationMode('existing')} className={`border-b-2 px-3 py-2 text-sm font-semibold ${registrationMode === 'existing' ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500'}`}>Link existing identity</button>
          </div>
          {registrationError && <div className="mb-4"><ErrorAlert>{registrationError}</ErrorAlert></div>}
          {createdPatientId && (
            <div className="mb-4">
              <SecondaryButton disabled={isSaving} onClick={() => void retryLink()}>
                Retry link for patient #{createdPatientId}
              </SecondaryButton>
            </div>
          )}
          {registrationMode === 'new' ? (
            <form className="space-y-4" onSubmit={(event) => void registerAndLink(event)}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Full name" required value={form.full_name} onChange={(value) => setForm({ ...form, full_name: value })} />
                <Field label="Date of birth" type="date" required value={form.date_of_birth} onChange={(value) => setForm({ ...form, date_of_birth: value })} />
                <Field label="Vytrexa UID / national identifier" value={form.vytrexa_uid} onChange={(value) => setForm({ ...form, vytrexa_uid: value })} />
                <Field label="Phone" value={form.phone} onChange={(value) => setForm({ ...form, phone: value })} />
                <SelectField label="Gender" value={form.gender} onChange={(value) => setForm({ ...form, gender: value })} options={[['', 'Not specified'], ['female', 'Female'], ['male', 'Male'], ['other', 'Other']]} />
                <SelectField label="Blood type" value={form.blood_type} onChange={(value) => setForm({ ...form, blood_type: value })} options={[['', 'Not specified'], ['A+', 'A+'], ['A-', 'A-'], ['B+', 'B+'], ['B-', 'B-'], ['AB+', 'AB+'], ['AB-', 'AB-'], ['O+', 'O+'], ['O-', 'O-']]} />
                <Field label="Local MRN" required value={form.local_mrn} onChange={(value) => setForm({ ...form, local_mrn: value })} />
                <TextListField label="Allergies (comma separated)" value={form.allergies} onChange={(value) => setForm({ ...form, allergies: value })} />
                <TextListField label="Chronic conditions (comma separated)" value={form.chronic_conditions} onChange={(value) => setForm({ ...form, chronic_conditions: value })} />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={form.is_primary} onChange={(event) => setForm({ ...form, is_primary: event.target.checked })} className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600" />
                Set as primary organization link
              </label>
              {!canCreateAndLink && (
                <ErrorAlert>Registering a new identity and linking it requires both <code>patients.create</code> and <code>patients.manage</code>.</ErrorAlert>
              )}
              <div className="flex justify-end gap-2">
                <SecondaryButton onClick={() => setShowRegistration(false)}>Cancel</SecondaryButton>
                <PrimaryButton type="submit" disabled={!canCreateAndLink || isSaving}>{isSaving ? 'Saving…' : 'Register and link'}</PrimaryButton>
              </div>
            </form>
          ) : (
            <form className="space-y-5" onSubmit={(event) => void linkExistingPatient(event)}>
              <PatientLookup selected={existingPatient} onSelect={setExistingPatient} />
              <Field label="Local MRN" required value={form.local_mrn} onChange={(value) => setForm({ ...form, local_mrn: value })} />
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={form.is_primary} onChange={(event) => setForm({ ...form, is_primary: event.target.checked })} className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600" />
                Set as primary organization link
              </label>
              {!canLink && <ErrorAlert>Linking an existing patient requires <code>patients.manage</code>.</ErrorAlert>}
              <div className="flex justify-end gap-2">
                <SecondaryButton onClick={() => setShowRegistration(false)}>Cancel</SecondaryButton>
                <PrimaryButton type="submit" disabled={!canLink || !existingPatient || !form.local_mrn.trim() || isSaving}>{isSaving ? 'Linking…' : 'Link patient'}</PrimaryButton>
              </div>
            </form>
          )}
        </Modal>
      )}
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  required = false,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  type?: string
  required?: boolean
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
      <input type={type} required={required} value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10" />
    </label>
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
      <input value={value} onChange={(event) => onChange(event.target.value)} placeholder="Separate items with commas" className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10" />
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
      <select value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10">
        {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </select>
    </label>
  )
}
