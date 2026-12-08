import { Activity, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import axios from 'axios'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { AccessGatePrompt } from '../../components/PatientAccessActions'
import { PatientLookup } from '../../components/PatientLookup'
import {
  EmptyState,
  ErrorAlert,
  Modal,
  PageHeader,
  Panel,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
} from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import type { Department, Encounter, EncounterStatus, EncounterType } from '../../types/clinical'
import type { MasterPatient } from '../../types/patients'
import { formatDateTime } from '../../utils/format'

const encounterTypes: [EncounterType, string][] = [
  ['outpatient', 'Outpatient'],
  ['emergency', 'Emergency'],
  ['inpatient', 'Inpatient'],
  ['telehealth', 'Telehealth'],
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
      setFormError('Choose a patient to continue.')
      return
    }
    if (!departmentId) {
      setFormError('Choose a department in the active organization.')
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
        setFormError('This organization does not currently have access to the selected patient.')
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
        eyebrow="Clinical workspace"
        title="Encounters"
        description="Review visits and start a securely scoped clinical encounter for a patient."
        action={hasPermission('clinical.create') ? (
          <PrimaryButton onClick={() => {
            setFormError('')
            setSelectedPatient(null)
            setShowNewEncounter(true)
          }}>
            <Plus size={17} />
            New encounter
          </PrimaryButton>
        ) : undefined}
      />

      <Panel title="Encounter register" description="Records are limited to your active organization and patient access rights.">
        <div className="mb-5 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">Status</span>
            <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
              <option value="">All statuses</option>
              {encounterStatuses.map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">Encounter type</span>
            <select value={filters.type} onChange={(event) => setFilters({ ...filters, type: event.target.value })} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
              <option value="">All types</option>
              {encounterTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">Provider ID</span>
            <input value={filters.provider} onChange={(event) => setFilters({ ...filters, provider: event.target.value })} inputMode="numeric" placeholder="Any provider" className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">From date</span>
            <input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">To date</span>
            <input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm" />
          </label>
        </div>

        {loadError && <div className="mb-4"><ErrorAlert>{loadError}</ErrorAlert></div>}
        {isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading encounters…</div>
        ) : filteredEncounters.length === 0 ? (
          <EmptyState title={encounters.length ? 'No encounters match these filters' : 'No encounters yet'} description={encounters.length ? 'Adjust the filters to see more results.' : 'New encounters will appear in this register.'} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-start">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <th className="px-3 py-3">Patient</th>
                  <th className="px-3 py-3">Visit</th>
                  <th className="px-3 py-3">Department</th>
                  <th className="px-3 py-3">Provider</th>
                  <th className="px-3 py-3">Started</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3"><span className="sr-only">Open encounter</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEncounters.map((encounter) => (
                  <tr key={encounter.id} className="hover:bg-slate-50/80">
                    <td className="px-3 py-4">
                      <LinkPatient id={encounter.patient} canViewPatient={canViewPatients} />
                    </td>
                    <td className="px-3 py-4">
                      <span className="block text-sm font-semibold capitalize text-slate-800">{encounter.encounter_type}</span>
                      <span className="mt-0.5 block max-w-xs truncate text-xs text-slate-500">{encounter.chief_complaint || `Encounter #${encounter.id}`}</span>
                    </td>
                    <td className="px-3 py-4 text-sm text-slate-600">{departmentNames.get(encounter.department) ?? `Department #${encounter.department}`}</td>
                    <td className="px-3 py-4 text-sm text-slate-600">Provider #{encounter.provider}</td>
                    <td className="px-3 py-4 text-sm text-slate-600">{formatDateTime(encounter.started_at)}</td>
                    <td className="px-3 py-4"><StatusBadge value={encounter.status} /></td>
                    <td className="px-3 py-4 text-end"><button type="button" onClick={() => navigate(`/clinical/${encounter.id}`)} className="text-sm font-semibold text-teal-800 hover:underline">Open chart</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {showNewEncounter && (
        <Modal title="Start a new encounter" onClose={() => setShowNewEncounter(false)}>
          <form className="space-y-5" onSubmit={(event) => void createEncounter(event)}>
            <PatientLookup selected={selectedPatient} onSelect={(patient) => {
              setSelectedPatient(patient)
              setFormError('')
            }} />
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">Department</span>
                <select required value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                  <option value="">Select department</option>
                  {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                </select>
                {departments.length === 0 && <span className="mt-1 block text-xs text-amber-700">No active departments are available in this organization.</span>}
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">Encounter type</span>
                <select value={encounterType} onChange={(event) => setEncounterType(event.target.value as EncounterType)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                  {encounterTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Chief complaint</span>
              <textarea rows={3} value={chiefComplaint} onChange={(event) => setChiefComplaint(event.target.value)} placeholder="Brief reason for today's visit" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10" />
            </label>
            {formError && <ErrorAlert>{formError}</ErrorAlert>}
            <div className="flex justify-end gap-2">
              <SecondaryButton onClick={() => setShowNewEncounter(false)}>Cancel</SecondaryButton>
              <PrimaryButton type="submit" disabled={isCreating || !selectedPatient || !departmentId}>{isCreating ? 'Starting…' : 'Start encounter'}</PrimaryButton>
            </div>
          </form>
          {formError.includes('does not currently have access') && selectedPatient && (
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
        <span className="block text-sm font-semibold text-slate-800">Patient #{id}</span>
        <span className="block text-xs text-slate-500">Unified identity</span>
      </span>
    </>
  )
  return canViewPatient
    ? <Link to={`/patients/${id}`} className="inline-flex items-center gap-2 hover:text-teal-800">{content}</Link>
    : <span className="inline-flex items-center gap-2">{content}</span>
}
