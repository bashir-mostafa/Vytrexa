import { Activity, BrainCircuit, ClipboardList, FilePlus2, FlaskConical, Pill, Save } from 'lucide-react'
import axios from 'axios'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { AccessGatePrompt } from '../../components/PatientAccessActions'
import {
  EmptyState,
  ErrorAlert,
  LoadingState,
  PageHeader,
  Panel,
  PrimaryButton,
  StatusBadge,
  SuccessAlert,
} from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import type {
  ClinicalOrder,
  Diagnosis,
  Encounter,
  EncounterStatus,
  LabResult,
  Prescription,
} from '../../types/clinical'
import { formatDateTime } from '../../utils/format'

type ChartTab = 'chart' | 'diagnoses' | 'prescriptions' | 'orders' | 'ai'

const vitalFields: [string, string, string][] = [
  ['blood_pressure', 'Blood pressure', 'e.g. 120/80 mmHg'],
  ['heart_rate', 'Heart rate', 'beats/min'],
  ['temperature', 'Temperature', '°C'],
  ['respiratory_rate', 'Respiratory rate', 'breaths/min'],
  ['spo2', 'Oxygen saturation', '%'],
  ['weight', 'Weight', 'kg'],
  ['height', 'Height', 'cm'],
]

const tabs: [ChartTab, string, typeof Activity][] = [
  ['chart', 'Chart & vitals', Activity],
  ['diagnoses', 'Diagnoses', ClipboardList],
  ['prescriptions', 'Prescriptions', Pill],
  ['orders', 'Lab & imaging', FlaskConical],
  ['ai', 'AI summary', BrainCircuit],
]

interface EncounterSummaryResponse {
  summary: string | null
  disclaimer: string
  error?: string
}

const aiDisclaimer = 'Advisory only: this AI-generated summary is not a diagnosis or treatment recommendation. A qualified clinician must review all source records and make independent clinical decisions.'

function isForbidden(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response?.status === 403
}

export function EncounterDetailPage() {
  const { id } = useParams()
  const encounterId = Number(id)
  const { hasPermission } = useAuth()
  const [encounter, setEncounter] = useState<Encounter | null>(null)
  const [diagnoses, setDiagnoses] = useState<Diagnosis[]>([])
  const [prescriptions, setPrescriptions] = useState<Prescription[]>([])
  const [orders, setOrders] = useState<ClinicalOrder[]>([])
  const [results, setResults] = useState<LabResult[]>([])
  const [tab, setTab] = useState<ChartTab>('chart')
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [scopeErrors, setScopeErrors] = useState<string[]>([])
  const [actionError, setActionError] = useState('')
  const [showAccessGate, setShowAccessGate] = useState(false)
  const [success, setSuccess] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [notes, setNotes] = useState('')
  const [vitals, setVitals] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<EncounterStatus>('in_progress')
  const [diagnosisForm, setDiagnosisForm] = useState({ icd10_code: '', description: '', diagnosis_type: 'primary' })
  const [prescriptionForm, setPrescriptionForm] = useState({ medication_name: '', dosage: '', frequency: '', duration_days: '', instructions: '' })
  const [orderForm, setOrderForm] = useState({ order_type: 'lab', loinc_code: '', test_name: '', priority: 'routine', notes: '' })
  const [aiSummary, setAiSummary] = useState('')
  const [aiError, setAiError] = useState('')
  const [aiDisclaimerText, setAiDisclaimerText] = useState(aiDisclaimer)
  const [isSummarizing, setIsSummarizing] = useState(false)

  const canUpdate = hasPermission('clinical.update')
  const canCreate = hasPermission('clinical.create')
  const canViewLab = hasPermission('lab.view')
  const canViewPatients = hasPermission('patients.view')
  const canSummarize = hasPermission('ai_assistant.summarize')

  const loadEncounter = useCallback(async () => {
    if (!Number.isInteger(encounterId) || encounterId < 1) {
      setLoadError('The encounter identifier is invalid.')
      setIsLoading(false)
      return
    }

    setIsLoading(true)
    setLoadError('')
    setActionError('')
    setScopeErrors([])
    setShowAccessGate(false)
    try {
      const encounterResponse = await apiClient.get<Encounter>(`/api/clinical/encounters/${encounterId}/`)
      const loadedEncounter = encounterResponse.data
      setEncounter(loadedEncounter)
      setNotes(loadedEncounter.clinical_notes ?? '')
      setStatus(loadedEncounter.status)
      setVitals(Object.fromEntries(
        vitalFields.map(([key]) => {
          const value = loadedEncounter.vital_signs?.[key]
          return [key, value === null || value === undefined ? '' : String(value)]
        }),
      ))

      const [diagnosisResult, prescriptionResult, orderResult] = await Promise.allSettled([
        apiClient.get<Diagnosis[]>('/api/clinical/diagnoses/'),
        apiClient.get<Prescription[]>('/api/clinical/prescriptions/'),
        apiClient.get<ClinicalOrder[]>('/api/clinical/orders/'),
      ])
      const nextScopeErrors: string[] = []
      if (diagnosisResult.status === 'fulfilled') {
        setDiagnoses(diagnosisResult.value.data.filter((item) => item.encounter === encounterId && item.deleted_at === null))
      } else {
        nextScopeErrors.push('diagnoses')
      }
      if (prescriptionResult.status === 'fulfilled') {
        setPrescriptions(prescriptionResult.value.data.filter((item) => item.encounter === encounterId && item.deleted_at === null))
      } else {
        nextScopeErrors.push('prescriptions')
      }
      if (orderResult.status === 'fulfilled') {
        const encounterOrders = orderResult.value.data.filter((item) => item.encounter === encounterId && item.deleted_at === null)
        setOrders(encounterOrders)
        if (canViewLab && encounterOrders.some((order) => order.order_type === 'lab')) {
          try {
            const resultResponse = await apiClient.get<LabResult[]>('/api/diagnostics/results/')
            setResults(resultResponse.data.filter((result) => encounterOrders.some((order) => order.id === result.clinical_order)))
          } catch {
            nextScopeErrors.push('lab results')
          }
        } else {
          setResults([])
        }
      } else {
        nextScopeErrors.push('clinical orders')
      }
      setScopeErrors(nextScopeErrors)
    } catch (error) {
      setLoadError(getApiErrorMessage(error))
    } finally {
      setIsLoading(false)
    }
  }, [canViewLab, encounterId])

  useEffect(() => {
    void loadEncounter()
  }, [loadEncounter])

  async function saveChart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!encounter) return
    setIsSaving(true)
    setActionError('')
    setSuccess('')
    const vitalSigns = Object.fromEntries(
      Object.entries(vitals).filter(([, value]) => value.trim()).map(([key, value]) => [key, value.trim()]),
    )
    try {
      const response = await apiClient.patch<Encounter>(`/api/clinical/encounters/${encounter.id}/`, {
        clinical_notes: notes,
        vital_signs: vitalSigns,
        status,
      })
      setEncounter(response.data)
      setSuccess('Clinical chart changes saved.')
    } catch (error) {
      if (isForbidden(error)) {
        setActionError('This organization cannot update this clinical record.')
        setShowAccessGate(true)
      } else {
        setActionError(getApiErrorMessage(error))
      }
    } finally {
      setIsSaving(false)
    }
  }

  async function addDiagnosis(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!encounter) return
    setIsSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.post<Diagnosis>('/api/clinical/diagnoses/', {
        encounter: encounter.id,
        icd10_code: diagnosisForm.icd10_code.trim(),
        description: diagnosisForm.description.trim(),
        diagnosis_type: diagnosisForm.diagnosis_type,
      })
      setDiagnosisForm({ icd10_code: '', description: '', diagnosis_type: 'primary' })
      setSuccess('Diagnosis added to the encounter.')
      await loadEncounter()
    } catch (error) {
      if (isForbidden(error)) {
        setActionError('This organization does not have the required patient or clinical access.')
        setShowAccessGate(true)
      } else setActionError(getApiErrorMessage(error))
    } finally {
      setIsSaving(false)
    }
  }

  async function addPrescription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!encounter) return
    setIsSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.post<Prescription>('/api/clinical/prescriptions/', {
        encounter: encounter.id,
        medication_name: prescriptionForm.medication_name.trim(),
        dosage: prescriptionForm.dosage.trim(),
        frequency: prescriptionForm.frequency.trim(),
        duration_days: Number(prescriptionForm.duration_days),
        instructions: prescriptionForm.instructions.trim(),
      })
      setPrescriptionForm({ medication_name: '', dosage: '', frequency: '', duration_days: '', instructions: '' })
      setSuccess('Prescription order added.')
      await loadEncounter()
    } catch (error) {
      if (isForbidden(error)) {
        setActionError('This organization does not have the required patient or clinical access.')
        setShowAccessGate(true)
      } else setActionError(getApiErrorMessage(error))
    } finally {
      setIsSaving(false)
    }
  }

  async function addOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!encounter) return
    setIsSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.post<ClinicalOrder>('/api/clinical/orders/', {
        encounter: encounter.id,
        order_type: orderForm.order_type,
        loinc_code: orderForm.loinc_code.trim() || null,
        test_name: orderForm.test_name.trim(),
        priority: orderForm.priority,
        notes: orderForm.notes.trim(),
      })
      setOrderForm({ order_type: 'lab', loinc_code: '', test_name: '', priority: 'routine', notes: '' })
      setSuccess('Clinical order added.')
      await loadEncounter()
    } catch (error) {
      if (isForbidden(error)) {
        setActionError('This organization does not have the required patient or clinical access.')
        setShowAccessGate(true)
      } else setActionError(getApiErrorMessage(error))
    } finally {
      setIsSaving(false)
    }
  }

  async function requestAiSummary() {
    setIsSummarizing(true)
    setAiError('')
    setAiSummary('')
    try {
      const response = await apiClient.post<EncounterSummaryResponse>(`/api/ai/summarize-encounter/${encounterId}/`)
      setAiSummary(response.data.summary ?? '')
      setAiDisclaimerText(response.data.disclaimer || aiDisclaimer)
    } catch (error) {
      setAiError(getApiErrorMessage(error))
      if (axios.isAxiosError(error)) {
        const data: unknown = error.response?.data
        if (data && typeof data === 'object' && 'disclaimer' in data && typeof data.disclaimer === 'string') {
          setAiDisclaimerText(data.disclaimer)
        }
        if (isForbidden(error)) {
          setShowAccessGate(true)
        }
      }
    } finally {
      setIsSummarizing(false)
    }
  }

  if (isLoading) return <LoadingState label="Loading encounter and scoped clinical records…" />

  if (loadError || !encounter) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Clinical workspace" title="Encounter chart" backTo="/clinical" />
        <ErrorAlert>{loadError || 'Encounter is unavailable.'}</ErrorAlert>
        <p className="text-sm text-slate-500">The encounter may have been removed or your patient consent may not include clinical records.</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Clinical encounter"
        title={`Encounter #${encounter.id}`}
        description={`${encounter.encounter_type.replaceAll('_', ' ')} · Patient #${encounter.patient} · ${encounter.chief_complaint || 'No chief complaint recorded'}`}
        backTo="/clinical"
        action={<StatusBadge value={encounter.status} />}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-600">
          <span><span className="font-semibold text-slate-800">Patient:</span> {canViewPatients ? <Link to={`/patients/${encounter.patient}`} className="text-teal-800 hover:underline">#{encounter.patient}</Link> : `#${encounter.patient}`}</span>
          <span><span className="font-semibold text-slate-800">Department:</span> #{encounter.department}</span>
          <span><span className="font-semibold text-slate-800">Provider:</span> #{encounter.provider}</span>
          <span><span className="font-semibold text-slate-800">Started:</span> {formatDateTime(encounter.started_at)}</span>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700"><ShieldIcon /> Scoped patient access</span>
      </div>

      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {(scopeErrors.length > 0 || showAccessGate) && (
        <div className="space-y-3">
          {scopeErrors.length > 0 && <ErrorAlert>Some clinical sections could not be loaded: {scopeErrors.join(', ')}.</ErrorAlert>}
          <AccessGatePrompt patientId={encounter.patient} />
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        {tabs.filter(([key]) => key !== 'ai' || canSummarize).map(([key, label, Icon]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold ${tab === key ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            <Icon size={16} />
            {label}
          </button>
        ))}
      </div>

      {tab === 'chart' && (
        <Panel title="Clinical chart" description="Record observations and clinical notes. Changes are audit logged.">
          <form className="space-y-6" onSubmit={(event) => void saveChart(event)}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {vitalFields.map(([key, label, placeholder]) => (
                <label key={key} className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
                  <input disabled={!canUpdate} value={vitals[key] ?? ''} onChange={(event) => setVitals({ ...vitals, [key]: event.target.value })} placeholder={placeholder} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500" />
                </label>
              ))}
            </div>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Clinical notes</span>
              <textarea disabled={!canUpdate} rows={9} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Document clinical findings, assessment, and plan." className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-6 outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500" />
            </label>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <label className="block min-w-48">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">Encounter status</span>
                <select disabled={!canUpdate} value={status} onChange={(event) => setStatus(event.target.value as EncounterStatus)} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500">
                  <option value="scheduled">Scheduled</option>
                  <option value="in_progress">In progress</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </label>
              {canUpdate && <PrimaryButton type="submit" disabled={isSaving}><Save size={16} />{isSaving ? 'Saving…' : 'Save chart'}</PrimaryButton>}
              {!canUpdate && <p className="text-xs text-slate-500">Editing requires <code>clinical.update</code>.</p>}
            </div>
          </form>
        </Panel>
      )}

      {tab === 'diagnoses' && (
        <div className="space-y-5">
          {canCreate && (
            <Panel title="Add diagnosis" description="Use a valid ICD-10 code for the diagnosis.">
              <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => void addDiagnosis(event)}>
                <FormInput label="ICD-10 code" required value={diagnosisForm.icd10_code} onChange={(value) => setDiagnosisForm({ ...diagnosisForm, icd10_code: value })} placeholder="e.g. J06.9" />
                <FormInput label="Description" required value={diagnosisForm.description} onChange={(value) => setDiagnosisForm({ ...diagnosisForm, description: value })} placeholder="Diagnosis description" />
                <FormSelect label="Diagnosis type" value={diagnosisForm.diagnosis_type} onChange={(value) => setDiagnosisForm({ ...diagnosisForm, diagnosis_type: value })} options={[['primary', 'Primary'], ['secondary', 'Secondary'], ['differential', 'Differential']]} />
                <div className="flex items-end"><PrimaryButton type="submit" disabled={isSaving}><FilePlus2 size={15} />Add diagnosis</PrimaryButton></div>
              </form>
            </Panel>
          )}
          <Panel title="Encounter diagnoses">
            {diagnoses.length === 0 ? <EmptyState title="No diagnoses recorded" description="Diagnoses entered for this encounter will appear here." /> : (
              <div className="divide-y divide-slate-100">
                {diagnoses.map((diagnosis) => (
                  <div key={diagnosis.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div><p className="font-semibold text-slate-900">{diagnosis.description}</p><p className="mt-1 text-xs text-slate-500">ICD-10 {diagnosis.icd10_code} · Recorded {formatDateTime(diagnosis.created_at)}</p></div>
                    <StatusBadge value={diagnosis.diagnosis_type} />
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {tab === 'prescriptions' && (
        <div className="space-y-5">
          {canCreate && (
            <Panel title="Issue a prescription">
              <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(event) => void addPrescription(event)}>
                <FormInput label="Medication" required value={prescriptionForm.medication_name} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, medication_name: value })} placeholder="Medication name" />
                <FormInput label="Dosage" required value={prescriptionForm.dosage} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, dosage: value })} placeholder="e.g. 500 mg" />
                <FormInput label="Frequency" required value={prescriptionForm.frequency} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, frequency: value })} placeholder="e.g. twice daily" />
                <FormInput label="Duration (days)" type="number" min="1" required value={prescriptionForm.duration_days} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, duration_days: value })} placeholder="7" />
                <FormInput label="Instructions" value={prescriptionForm.instructions} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, instructions: value })} placeholder="Optional directions" />
                <div className="flex items-end"><PrimaryButton type="submit" disabled={isSaving}><Pill size={15} />Issue prescription</PrimaryButton></div>
              </form>
            </Panel>
          )}
          <Panel title="Prescriptions">
            {prescriptions.length === 0 ? <EmptyState title="No prescriptions" description="Prescriptions associated with this encounter will appear here." /> : (
              <div className="space-y-3">
                {prescriptions.map((prescription) => (
                  <article key={prescription.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 p-4">
                    <div><p className="font-semibold text-slate-900">{prescription.medication_name} · {prescription.dosage}</p><p className="mt-1 text-sm text-slate-600">{prescription.frequency} for {prescription.duration_days} days</p>{prescription.instructions && <p className="mt-1 text-xs text-slate-500">{prescription.instructions}</p>}</div>
                    <StatusBadge value={prescription.status} />
                  </article>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {tab === 'orders' && (
        <div className="space-y-5">
          {canCreate && (
            <Panel title="Create lab or imaging order" description="A LOINC code is required for laboratory orders.">
              <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(event) => void addOrder(event)}>
                <FormSelect label="Order type" value={orderForm.order_type} onChange={(value) => setOrderForm({ ...orderForm, order_type: value })} options={[['lab', 'Laboratory'], ['radiology', 'Radiology'], ['procedure', 'Procedure']]} />
                <FormInput label="Test / procedure" required value={orderForm.test_name} onChange={(value) => setOrderForm({ ...orderForm, test_name: value })} placeholder="Order name" />
                <FormInput label={`LOINC code${orderForm.order_type === 'lab' ? ' (required)' : ''}`} required={orderForm.order_type === 'lab'} value={orderForm.loinc_code} onChange={(value) => setOrderForm({ ...orderForm, loinc_code: value })} placeholder="e.g. 24323-8" />
                <FormSelect label="Priority" value={orderForm.priority} onChange={(value) => setOrderForm({ ...orderForm, priority: value })} options={[['routine', 'Routine'], ['urgent', 'Urgent'], ['stat', 'STAT']]} />
                <FormInput label="Notes" value={orderForm.notes} onChange={(value) => setOrderForm({ ...orderForm, notes: value })} placeholder="Optional instructions" />
                <div className="flex items-end"><PrimaryButton type="submit" disabled={isSaving}><FlaskConical size={15} />Create order</PrimaryButton></div>
              </form>
            </Panel>
          )}
          <Panel title="Lab, radiology & procedure orders">
            {orders.length === 0 ? <EmptyState title="No clinical orders" description="Orders attached to this encounter will appear here." /> : (
              <div className="space-y-3">
                {orders.map((order) => {
                  const orderResults = results.filter((result) => result.clinical_order === order.id)
                  return (
                    <article key={order.id} className="rounded-xl border border-slate-200 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-slate-900">{order.test_name}</p>
                            <StatusBadge value={order.order_type} />
                            <StatusBadge value={order.priority} />
                          </div>
                          <p className="mt-1 text-xs text-slate-500">Order #{order.id}{order.loinc_code ? ` · LOINC ${order.loinc_code}` : ''} · Created {formatDateTime(order.created_at)}</p>
                          {order.notes && <p className="mt-2 text-sm text-slate-600">{order.notes}</p>}
                        </div>
                        <StatusBadge value={order.status} />
                      </div>
                      {orderResults.length > 0 && (
                        <div className="mt-4 border-t border-slate-100 pt-4">
                          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Attached results</p>
                          <div className="space-y-2">
                            {orderResults.map((result) => (
                              <div key={result.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3">
                                <div>
                                  <p className="text-sm font-semibold text-slate-800">{result.result_value}{result.unit ? ` ${result.unit}` : ''}</p>
                                  <p className="mt-0.5 text-xs text-slate-500">{result.reference_range ? `Reference ${result.reference_range} · ` : ''}{formatDateTime(result.reported_at)}</p>
                                  {result.interpretation && <p className="mt-1 text-xs text-slate-600">{result.interpretation}</p>}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <StatusBadge value={result.status} />
                                  {result.is_abnormal && <StatusBadge value="urgent" />}
                                  {result.is_critical && <span className="rounded-full bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-800">Critical</span>}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {order.order_type === 'lab' && order.status === 'completed' && orderResults.length === 0 && (
                        <p className="mt-3 text-xs text-slate-500">{canViewLab ? 'No result record is attached.' : 'Result details require lab.view.'}</p>
                      )}
                    </article>
                  )
                })}
              </div>
            )}
          </Panel>
        </div>
      )}

      {tab === 'ai' && canSummarize && (
        <Panel title="AI encounter summary" description="A local Ollama model summarizes the authorized encounter chart. Review all source records independently.">
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
              <p className="font-semibold">Advisory only</p>
              <p>{aiDisclaimerText}</p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-2xl text-sm leading-6 text-slate-500">The summary is generated on request and is not saved as part of the medical record.</p>
              <PrimaryButton disabled={isSummarizing} onClick={() => void requestAiSummary()}>
                <BrainCircuit size={16} />
                {isSummarizing ? 'Generating summary…' : aiSummary ? 'Generate again' : 'Generate summary'}
              </PrimaryButton>
            </div>
            {aiError && <ErrorAlert>{aiError}{aiError.toLowerCase().includes('unavailable') ? ' Check that the local Ollama service is running, then try again.' : ''}</ErrorAlert>}
            {aiSummary && <div className="rounded-xl border border-slate-200 bg-slate-50 p-5"><h3 className="mb-2 text-sm font-semibold text-slate-800">Generated summary</h3><p className="whitespace-pre-wrap text-sm leading-7 text-slate-700">{aiSummary}</p></div>}
            {!aiSummary && !aiError && <EmptyState title="No summary generated" description="Request a summary to review a concise overview of authorized encounter notes, vitals, diagnoses, prescriptions, and laboratory results." />}
          </div>
        </Panel>
      )}
    </div>
  )
}

function ShieldIcon() {
  return <span aria-hidden="true" className="inline-flex h-2 w-2 rounded-full bg-emerald-500" />
}

function FormInput({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  required = false,
  min,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  type?: string
  required?: boolean
  min?: string
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
      <input type={type} min={min} required={required} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10" />
    </label>
  )
}

function FormSelect({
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
