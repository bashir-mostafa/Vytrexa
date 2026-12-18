import { AIServiceStatus } from '../../components/AIServiceStatus'
import { ModernSelect } from '../../components/ModernSelect'
import { Activity, Ban, BrainCircuit, ClipboardList, FilePlus2, FlaskConical, Pencil, Pill, Save, Trash2 } from 'lucide-react'
import axios from 'axios'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { AccessGatePrompt } from '../../components/PatientAccessActions'
import {
  ConfirmationDialog,
  EmptyState,
  ErrorAlert,
  LoadingState,
  PageHeader,
  Panel,
  PrimaryButton,
  Modal,
  SecondaryButton,
  StatusBadge,
  SuccessAlert,
  getStatusLabel,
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
type EditRecord = { kind: 'diagnosis' | 'prescription' | 'order'; id: number }
type PendingRecordAction = { kind: 'diagnosis' | 'prescription' | 'order'; id: number; label: string }
type LabOption = { id: number; name: string; governorate: string }

const vitalFields: [string, string, string][] = [
  ['blood_pressure', 'ضغط الدم', 'مثال: 120/80 mmHg'],
  ['heart_rate', 'معدل ضربات القلب', 'ضربة/دقيقة'],
  ['temperature', 'درجة الحرارة', '°C'],
  ['respiratory_rate', 'معدل التنفس', 'نَفَس/دقيقة'],
  ['spo2', 'تشبع الأكسجين', '%'],
  ['weight', 'الوزن', 'kg'],
  ['height', 'الطول', 'cm'],
]

const tabs: [ChartTab, string, typeof Activity][] = [
  ['chart', 'الملف والعلامات الحيوية', Activity],
  ['diagnoses', 'التشخيصات', ClipboardList],
  ['prescriptions', 'الوصفات الطبية', Pill],
  ['orders', 'المختبر والتصوير', FlaskConical],
  ['ai', 'ملخص ذكي', BrainCircuit],
]

interface EncounterSummaryResponse {
  summary: string | null
  disclaimer: string
  error?: string
}

const aiDisclaimer = 'للاسترشاد فقط: هذا الملخص المُنشأ بالذكاء الاصطناعي ليس تشخيصًا أو توصية علاجية. يجب على ممارس صحي مؤهل مراجعة جميع السجلات المصدر واتخاذ القرارات السريرية بصورة مستقلة.'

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
  const [routingOrder, setRoutingOrder] = useState<ClinicalOrder | null>(null)
  const [routingPrescription, setRoutingPrescription] = useState<Prescription | null>(null)
  const [quantityPrescription, setQuantityPrescription] = useState<Prescription | null>(null)
  const [legacyQuantity, setLegacyQuantity] = useState('')
  const [labOptions, setLabOptions] = useState<LabOption[]>([])
  const [labSearch, setLabSearch] = useState('')
  const [labTarget, setLabTarget] = useState('')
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
  const [prescriptionForm, setPrescriptionForm] = useState({ medication_name: '', dosage: '', frequency: '', duration_days: '', quantity_prescribed: '', instructions: '' })
  const [orderForm, setOrderForm] = useState({ order_type: 'lab', loinc_code: '', test_name: '', priority: 'routine', notes: '' })
  const [aiSummary, setAiSummary] = useState('')
  const [aiError, setAiError] = useState('')
  const [aiDisclaimerText, setAiDisclaimerText] = useState(aiDisclaimer)
  const [isSummarizing, setIsSummarizing] = useState(false)
  const [editingRecord, setEditingRecord] = useState<EditRecord | null>(null)
  const [pendingRecordAction, setPendingRecordAction] = useState<PendingRecordAction | null>(null)
  const [pendingEncounterStatus, setPendingEncounterStatus] = useState<EncounterStatus | null>(null)
  const [recordEditForm, setRecordEditForm] = useState({
    icd10_code: '',
    description: '',
    diagnosis_type: 'primary',
    medication_name: '',
    dosage: '',
    frequency: '',
    duration_days: '',
    quantity_prescribed: '',
    instructions: '',
    order_type: 'lab',
    loinc_code: '',
    test_name: '',
    priority: 'routine',
    notes: '',
  })

  const canUpdate = hasPermission('clinical.update')
  const canCreate = hasPermission('clinical.create')
  const canViewLab = hasPermission('clinical.view')
  const canViewPatients = hasPermission('patients.view')
  const canSummarize = hasPermission('ai_assistant.summarize')
  const canEditRecords = Boolean(
    canUpdate && encounter && !['completed', 'cancelled'].includes(encounter.status),
  )

  const loadEncounter = useCallback(async () => {
    if (!Number.isInteger(encounterId) || encounterId < 1) {
      setLoadError('معرّف الزيارة غير صالح.')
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
            const resultResponses = await Promise.all(encounterOrders.filter((order) => order.order_type === 'lab').map(
              (order) => apiClient.get<LabResult[]>(`/api/clinical/orders/${order.id}/published-results/`),
            ))
            setResults(resultResponses.flatMap((response) => response.data))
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
      setSuccess('تم حفظ تعديلات الملف السريري.')
    } catch (error) {
      if (isForbidden(error)) {
        setActionError('لا تملك هذه المنشأة صلاحية تحديث هذا السجل السريري.')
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
      setSuccess('تمت إضافة التشخيص إلى الزيارة.')
      await loadEncounter()
    } catch (error) {
      if (isForbidden(error)) {
        setActionError('لا تملك هذه المنشأة صلاحية الوصول المطلوبة إلى بيانات المريض أو السجل السريري.')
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
        quantity_prescribed: Number(prescriptionForm.quantity_prescribed),
        instructions: prescriptionForm.instructions.trim(),
      })
      setPrescriptionForm({ medication_name: '', dosage: '', frequency: '', duration_days: '', quantity_prescribed: '', instructions: '' })
      setSuccess('تمت إضافة الوصفة الطبية.')
      await loadEncounter()
    } catch (error) {
      if (isForbidden(error)) {
        setActionError('لا تملك هذه المنشأة صلاحية الوصول المطلوبة إلى بيانات المريض أو السجل السريري.')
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
      setSuccess('تمت إضافة الطلب السريري.')
      await loadEncounter()
    } catch (error) {
      if (isForbidden(error)) {
        setActionError('لا تملك هذه المنشأة صلاحية الوصول المطلوبة إلى بيانات المريض أو السجل السريري.')
        setShowAccessGate(true)
      } else setActionError(getApiErrorMessage(error))
    } finally {
      setIsSaving(false)
    }
  }

  async function findLabs(search = '') {
    try {
      const { data } = await apiClient.get<LabOption[]>('/api/clinical/orders/lab-options/', { params: { search } })
      setLabOptions(data)
    } catch (error) { setActionError(getApiErrorMessage(error)) }
  }

  async function openRouting(order: ClinicalOrder) {
    setRoutingOrder(order); setLabTarget(String(order.assigned_organization ?? '')); setLabSearch('')
    setActionError(''); setLabOptions([])
    await findLabs()
  }

  async function routeLab(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!routingOrder || !labTarget) return
    setIsSaving(true); setActionError('')
    try {
      await apiClient.post(`/api/clinical/orders/${routingOrder.id}/route-lab/`, { organization: Number(labTarget) })
      setRoutingOrder(null); setSuccess('تم توجيه الطلب إلى المختبر المحدد.')
      await loadEncounter()
    } catch (error) { setActionError(getApiErrorMessage(error)) }
    finally { setIsSaving(false) }
  }

  async function findPharmacies(search = '') {
    try {
      const { data } = await apiClient.get<LabOption[]>('/api/clinical/prescriptions/pharmacy-options/', { params: { search } })
      setLabOptions(data)
    } catch (error) { setActionError(getApiErrorMessage(error)) }
  }

  async function openPharmacyRouting(prescription: Prescription) {
    setRoutingPrescription(prescription)
    setLabTarget(String(prescription.assigned_organization ?? '')); setLabSearch(''); setLabOptions([]); setActionError('')
    await findPharmacies()
  }

  async function routePharmacy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!routingPrescription || !labTarget) return
    setIsSaving(true); setActionError('')
    try {
      await apiClient.post(`/api/clinical/prescriptions/${routingPrescription.id}/route-pharmacy/`, { organization: Number(labTarget) })
      setRoutingPrescription(null); setSuccess('تم توجيه الوصفة إلى الصيدلية المحددة.')
      await loadEncounter()
    } catch (error) { setActionError(getApiErrorMessage(error)) }
    finally { setIsSaving(false) }
  }

  async function saveLegacyQuantity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!quantityPrescription) return
    setIsSaving(true); setActionError('')
    try {
      await apiClient.post(`/api/clinical/prescriptions/${quantityPrescription.id}/set-quantity/`, { quantity_prescribed: Number(legacyQuantity) })
      setQuantityPrescription(null); setSuccess('تم تحديد كمية الوصفة.')
      await loadEncounter()
    } catch (error) { setActionError(getApiErrorMessage(error)) }
    finally { setIsSaving(false) }
  }

  function startEditingDiagnosis(diagnosis: Diagnosis) {
    setEditingRecord({ kind: 'diagnosis', id: diagnosis.id })
    setRecordEditForm({
      ...recordEditForm,
      icd10_code: diagnosis.icd10_code,
      description: diagnosis.description,
      diagnosis_type: diagnosis.diagnosis_type,
    })
    setActionError('')
  }

  function startEditingPrescription(prescription: Prescription) {
    setEditingRecord({ kind: 'prescription', id: prescription.id })
    setRecordEditForm({
      ...recordEditForm,
      medication_name: prescription.medication_name,
      dosage: prescription.dosage,
      frequency: prescription.frequency,
      duration_days: String(prescription.duration_days),
      quantity_prescribed: String(prescription.quantity_prescribed ?? ''),
      instructions: prescription.instructions,
    })
    setActionError('')
  }

  function startEditingOrder(order: ClinicalOrder) {
    setEditingRecord({ kind: 'order', id: order.id })
    setRecordEditForm({
      ...recordEditForm,
      order_type: order.order_type,
      loinc_code: order.loinc_code ?? '',
      test_name: order.test_name,
      priority: order.priority,
      notes: order.notes,
    })
    setActionError('')
  }

  async function saveClinicalRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingRecord) return
    const route = editingRecord.kind === 'diagnosis'
      ? 'diagnoses'
      : editingRecord.kind === 'prescription' ? 'prescriptions' : 'orders'
    const payload = editingRecord.kind === 'diagnosis'
      ? {
          icd10_code: recordEditForm.icd10_code.trim(),
          description: recordEditForm.description.trim(),
          diagnosis_type: recordEditForm.diagnosis_type,
        }
      : editingRecord.kind === 'prescription'
        ? {
            medication_name: recordEditForm.medication_name.trim(),
            dosage: recordEditForm.dosage.trim(),
            frequency: recordEditForm.frequency.trim(),
            duration_days: Number(recordEditForm.duration_days),
            quantity_prescribed: Number(recordEditForm.quantity_prescribed),
            instructions: recordEditForm.instructions.trim(),
          }
        : {
            order_type: recordEditForm.order_type,
            loinc_code: recordEditForm.loinc_code.trim() || null,
            test_name: recordEditForm.test_name.trim(),
            priority: recordEditForm.priority,
            notes: recordEditForm.notes.trim(),
          }
    setIsSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.patch(`/api/clinical/${route}/${editingRecord.id}/`, payload)
      setEditingRecord(null)
      setSuccess('تم تحديث السجل السريري.')
      await loadEncounter()
    } catch (error) {
      if (isForbidden(error)) {
        setActionError('لا تملك هذه المنشأة صلاحية الوصول المطلوبة إلى بيانات المريض أو السجل السريري.')
        setShowAccessGate(true)
      } else setActionError(getApiErrorMessage(error))
    } finally {
      setIsSaving(false)
    }
  }

  async function applyRecordAction() {
    if (!pendingRecordAction) return
    const { kind, id } = pendingRecordAction
    setIsSaving(true)
    setActionError('')
    setSuccess('')
    try {
      if (kind === 'diagnosis') {
        await apiClient.delete(`/api/clinical/diagnoses/${id}/`)
        setSuccess('تم حذف التشخيص من العرض مع الاحتفاظ بأثر التدقيق.')
      } else {
        const route = kind === 'prescription' ? 'prescriptions' : 'orders'
        await apiClient.patch(`/api/clinical/${route}/${id}/`, { status: 'cancelled' })
        setSuccess(kind === 'prescription' ? 'تم إلغاء الوصفة الطبية.' : 'تم إلغاء الطلب السريري.')
      }
      setPendingRecordAction(null)
      await loadEncounter()
    } catch (error) {
      if (isForbidden(error)) {
        setActionError('لا تملك هذه المنشأة صلاحية الوصول المطلوبة إلى بيانات المريض أو السجل السريري.')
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
      setAiDisclaimerText(aiDisclaimer)
    } catch (error) {
      setAiError(
        axios.isAxiosError(error) && error.response?.status === 503
          ? 'خدمة Ollama المحلية غير متاحة حاليًا. تحقق من تشغيلها وحاول مجددًا.'
          : getApiErrorMessage(error),
      )
      if (axios.isAxiosError(error)) {
        if (isForbidden(error)) {
          setShowAccessGate(true)
        }
      }
    } finally {
      setIsSummarizing(false)
    }
  }

  if (isLoading) return <LoadingState label="جارٍ تحميل الزيارة والسجلات السريرية المصرح بها…" />

  if (loadError || !encounter) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="مساحة العمل السريرية" title="ملف الزيارة" backTo="/clinical" />
        <ErrorAlert>{loadError || 'الزيارة غير متاحة.'}</ErrorAlert>
        <p className="text-sm text-slate-500">قد تكون الزيارة أُزيلت، أو قد لا تشمل موافقة المريض السجلات السريرية.</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="زيارة سريرية"
        title={`الزيارة رقم ${encounter.id}`}
        description={`${getStatusLabel(encounter.encounter_type)} · المريض رقم ${encounter.patient} · ${encounter.chief_complaint || 'لم تُسجل شكوى رئيسية'}`}
        backTo="/clinical"
        action={<StatusBadge value={encounter.status} />}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-600">
          <span><span className="font-semibold text-slate-800">المريض:</span> {canViewPatients ? <Link to={`/patients/${encounter.patient}`} className="text-teal-800 hover:underline">{encounter.patient}</Link> : encounter.patient}</span>
          <span><span className="font-semibold text-slate-800">القسم:</span> {encounter.department}</span>
          <span><span className="font-semibold text-slate-800">مقدم الرعاية:</span> {encounter.provider}</span>
          <span><span className="font-semibold text-slate-800">تاريخ البدء:</span> {formatDateTime(encounter.started_at)}</span>
          {encounter.appointment && <span>موعد مرتبط #{encounter.appointment}</span>}
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700"><ShieldIcon /> وصول مقيّد للمريض</span>
      </div>

      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {(scopeErrors.length > 0 || showAccessGate) && (
        <div className="space-y-3">
          {scopeErrors.length > 0 && <ErrorAlert>تعذر تحميل بعض الأقسام السريرية: {scopeErrors.map((section) => ({ diagnoses: 'التشخيصات', prescriptions: 'الوصفات الطبية', 'lab results': 'نتائج المختبر', 'clinical orders': 'الطلبات السريرية' }[section] ?? 'قسم سريري')).join('، ')}.</ErrorAlert>}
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
        <Panel title="الملف السريري" description="سجّل الملاحظات السريرية والعلامات الحيوية. تُسجل التغييرات في سجل التدقيق.">
          <form className="space-y-6" onSubmit={(event) => void saveChart(event)}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {vitalFields.map(([key, label, placeholder]) => (
                <label key={key} className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
                  <input disabled={!canEditRecords} value={vitals[key] ?? ''} onChange={(event) => setVitals({ ...vitals, [key]: event.target.value })} placeholder={placeholder} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500" />
                </label>
              ))}
            </div>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">الملاحظات السريرية</span>
              <textarea disabled={!canEditRecords} rows={9} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="وثّق النتائج السريرية والتقييم والخطة العلاجية." className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-6 outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500" />
            </label>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <label className="block min-w-48">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">حالة الزيارة</span>
                <ModernSelect disabled={!canEditRecords} value={status} onChange={(event) => {
                  const nextStatus = event.target.value as EncounterStatus
                  if (nextStatus === 'completed' || nextStatus === 'cancelled') {
                    setPendingEncounterStatus(nextStatus)
                  } else {
                    setStatus(nextStatus)
                  }
                }} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500">
                  {!encounter.appointment && <option value="scheduled">مجدولة</option>}
                  <option value="in_progress">قيد التنفيذ</option>
                  <option value="completed">مكتملة</option>
                  <option value="cancelled">ملغاة</option>
                </ModernSelect>
              </label>
              {canEditRecords && <PrimaryButton type="submit" disabled={isSaving}><Save size={16} />{isSaving ? 'جارٍ الحفظ…' : 'حفظ الملف'}</PrimaryButton>}
              {!canUpdate && <p className="text-xs text-slate-500">يتطلب التعديل صلاحية <code>clinical.update</code>.</p>}
              {canUpdate && !canEditRecords && <p className="text-xs text-slate-500">الزيارة مكتملة أو ملغاة؛ السجل للقراءة فقط.</p>}
            </div>
          </form>
        </Panel>
      )}

      {tab === 'diagnoses' && (
        <div className="space-y-5">
          {canCreate && canEditRecords && (
            <Panel title="إضافة تشخيص" description="استخدم رمز ICD-10 صحيحًا للتشخيص.">
              <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => void addDiagnosis(event)}>
                <FormInput label="رمز ICD-10" required value={diagnosisForm.icd10_code} onChange={(value) => setDiagnosisForm({ ...diagnosisForm, icd10_code: value })} placeholder="مثال: J06.9" />
                <FormInput label="الوصف" required value={diagnosisForm.description} onChange={(value) => setDiagnosisForm({ ...diagnosisForm, description: value })} placeholder="وصف التشخيص" />
                <FormSelect label="نوع التشخيص" value={diagnosisForm.diagnosis_type} onChange={(value) => setDiagnosisForm({ ...diagnosisForm, diagnosis_type: value })} options={ [['primary','أساسي'], ['secondary','ثانوي'], ['differential','تفريقي']] } />
                <div className="flex items-end"><PrimaryButton type="submit" disabled={isSaving}><FilePlus2 size={15} />إضافة تشخيص</PrimaryButton></div>
              </form>
            </Panel>
          )}
          <Panel title="تشخيصات الزيارة">
            {diagnoses.length === 0 ? <EmptyState title="لم تُسجل تشخيصات" description="ستظهر هنا التشخيصات المدخلة لهذه الزيارة." /> : (
              <div className="divide-y divide-slate-100">
                {diagnoses.map((diagnosis) => (
                  <div key={diagnosis.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div><p className="font-semibold text-slate-900">{diagnosis.description}</p><p className="mt-1 text-xs text-slate-500">ICD-10 {diagnosis.icd10_code} · سُجل في {formatDateTime(diagnosis.created_at)}</p></div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge value={diagnosis.diagnosis_type} />
                      {canEditRecords && <div className="flex gap-2 whitespace-nowrap"><SecondaryButton disabled={isSaving} onClick={() => startEditingDiagnosis(diagnosis)}><Pencil size={14} />تعديل</SecondaryButton><SecondaryButton disabled={isSaving} onClick={() => setPendingRecordAction({ kind: 'diagnosis', id: diagnosis.id, label: diagnosis.description })} className="text-rose-700"><Trash2 size={14} />حذف</SecondaryButton></div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {tab === 'prescriptions' && (
        <div className="space-y-5">
          {canCreate && canEditRecords && (
            <Panel title="إصدار وصفة طبية">
              <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(event) => void addPrescription(event)}>
                <FormInput label="الدواء" required value={prescriptionForm.medication_name} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, medication_name: value })} placeholder="اسم الدواء" />
                <FormInput label="الجرعة" required value={prescriptionForm.dosage} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, dosage: value })} placeholder="مثال: 500 mg" />
                <FormInput label="معدل الاستخدام" required value={prescriptionForm.frequency} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, frequency: value })} placeholder="مثال: مرتين يوميًا" />
                <FormInput label="المدة (بالأيام)" type="number" min="1" required value={prescriptionForm.duration_days} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, duration_days: value })} placeholder="7" />
                <FormInput label="الكمية الإجمالية للصرف" type="number" min="1" required value={prescriptionForm.quantity_prescribed} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, quantity_prescribed: value })} />
                <FormInput label="التعليمات" value={prescriptionForm.instructions} onChange={(value) => setPrescriptionForm({ ...prescriptionForm, instructions: value })} placeholder="تعليمات إضافية (اختياري)" />
                <div className="flex items-end"><PrimaryButton type="submit" disabled={isSaving}><Pill size={15} />إصدار الوصفة</PrimaryButton></div>
              </form>
            </Panel>
          )}
          <Panel title="الوصفات الطبية">
            {prescriptions.length === 0 ? <EmptyState title="لا توجد وصفات طبية" description="ستظهر هنا الوصفات المرتبطة بهذه الزيارة." /> : (
              <div className="space-y-3">
                {prescriptions.map((prescription) => (
                  <article key={prescription.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 p-4">
                    <div><p className="font-semibold text-slate-900">{prescription.medication_name} · {prescription.dosage}</p><p className="mt-1 text-sm text-slate-600">{prescription.frequency} لمدة {prescription.duration_days} يومًا</p><p className="mt-1 text-xs text-slate-500">الكمية الموصوفة · {prescription.quantity_prescribed ?? 'غير محددة'}{prescription.assigned_organization ? ` · صيدلية رقم ${prescription.assigned_organization}` : ''}</p>{prescription.instructions && <p className="mt-1 text-xs text-slate-500">{prescription.instructions}</p>}</div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge value={prescription.status} />
                      {canUpdate && prescription.status === 'active' && (prescription.quantity_prescribed == null
                        ? <SecondaryButton onClick={() => { setQuantityPrescription(prescription); setLegacyQuantity(''); setActionError('') }}>تحديد الكمية</SecondaryButton>
                        : <SecondaryButton onClick={() => void openPharmacyRouting(prescription)}>توجيه للصيدلية</SecondaryButton>)}
                      {canEditRecords && prescription.status === 'active' && <div className="flex gap-2 whitespace-nowrap"><SecondaryButton disabled={isSaving} onClick={() => startEditingPrescription(prescription)}><Pencil size={14} />تعديل</SecondaryButton><SecondaryButton disabled={isSaving} onClick={() => setPendingRecordAction({ kind: 'prescription', id: prescription.id, label: prescription.medication_name })} className="text-rose-700"><Ban size={14} />إلغاء</SecondaryButton></div>}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {tab === 'orders' && (
        <div className="space-y-5">
          {canCreate && canEditRecords && (
            <Panel title="إنشاء طلب مختبر أو تصوير" description="يتطلب طلب المختبر رمز LOINC.">
              <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(event) => void addOrder(event)}>
                <FormSelect label="نوع الطلب" value={orderForm.order_type} onChange={(value) => setOrderForm({ ...orderForm, order_type: value })} options={[['lab', 'مختبر'], ['radiology', 'أشعة'], ['procedure', 'إجراء']]} />
                <FormInput label="الفحص / الإجراء" required value={orderForm.test_name} onChange={(value) => setOrderForm({ ...orderForm, test_name: value })} placeholder="اسم الطلب" />
                <FormInput label={`رمز LOINC${orderForm.order_type === 'lab' ? ' (مطلوب)' : ''}`} required={orderForm.order_type === 'lab'} value={orderForm.loinc_code} onChange={(value) => setOrderForm({ ...orderForm, loinc_code: value })} placeholder="مثال: 24323-8" />
                <FormSelect label="الأولوية" value={orderForm.priority} onChange={(value) => setOrderForm({ ...orderForm, priority: value })} options={[['routine', 'اعتيادي'], ['urgent', 'عاجل'], ['stat', 'فوري']]} />
                <FormInput label="ملاحظات" value={orderForm.notes} onChange={(value) => setOrderForm({ ...orderForm, notes: value })} placeholder="تعليمات إضافية (اختياري)" />
                <div className="flex items-end"><PrimaryButton type="submit" disabled={isSaving}><FlaskConical size={15} />إنشاء طلب</PrimaryButton></div>
              </form>
            </Panel>
          )}
          <Panel title="طلبات المختبر والأشعة والإجراءات">
            {orders.length === 0 ? <EmptyState title="لا توجد طلبات سريرية" description="ستظهر هنا الطلبات المرتبطة بهذه الزيارة." /> : (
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
                          <p className="mt-1 text-xs text-slate-500">الطلب رقم {order.id}{order.loinc_code ? ` · LOINC ${order.loinc_code}` : ''} · أُنشئ في {formatDateTime(order.created_at)}</p>
                          {order.assigned_organization && <p className="mt-1 text-xs text-teal-700">منشأة المختبر المحددة #{order.assigned_organization}</p>}
                          {order.notes && <p className="mt-2 text-sm text-slate-600">{order.notes}</p>}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge value={order.status} />
                          {canUpdate && order.order_type === 'lab' && order.status === 'pending' &&
                            <SecondaryButton disabled={isSaving} onClick={() => void openRouting(order)}>توجيه للمختبر</SecondaryButton>}
                          {canEditRecords && order.status === 'pending' && orderResults.length === 0 && <div className="flex gap-2 whitespace-nowrap"><SecondaryButton disabled={isSaving} onClick={() => startEditingOrder(order)}><Pencil size={14} />تعديل</SecondaryButton><SecondaryButton disabled={isSaving} onClick={() => setPendingRecordAction({ kind: 'order', id: order.id, label: order.test_name })} className="text-rose-700"><Ban size={14} />إلغاء</SecondaryButton></div>}
                        </div>
                      </div>
                      {orderResults.length > 0 && (
                        <div className="mt-4 border-t border-slate-100 pt-4">
                          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">النتائج المرفقة</p>
                          <div className="space-y-2">
                            {orderResults.map((result) => (
                              <div key={result.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3">
                                <div>
                                  <p className="text-sm font-semibold text-slate-800">{result.result_value}{result.unit ? ` ${result.unit}` : ''}</p>
                                  <p className="mt-0.5 text-xs text-slate-500">{result.reference_range ? `النطاق المرجعي ${result.reference_range} · ` : ''}{formatDateTime(result.reported_at)}</p>
                                  {result.interpretation && <p className="mt-1 text-xs text-slate-600">{result.interpretation}</p>}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <StatusBadge value={result.status} />
                                  {result.is_abnormal && <StatusBadge value="urgent" />}
                                  {result.is_critical && <span className="rounded-full bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-800">حرجة</span>}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {order.order_type === 'lab' && order.status === 'completed' && orderResults.length === 0 && (
                        <p className="mt-3 text-xs text-slate-500">لا توجد نتيجة معتمدة متاحة للعرض.</p>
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
        <Panel title="ملخص الزيارة بالذكاء الاصطناعي" description="ينشئ نموذج Ollama محلي ملخصًا للملف السريري المصرح به. راجع جميع السجلات المصدر بصورة مستقلة.">
          <AIServiceStatus />
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
              <p className="font-semibold">للاسترشاد فقط</p>
              <p>{aiDisclaimerText}</p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-2xl text-sm leading-6 text-slate-500">يُنشأ الملخص عند الطلب ولا يُحفظ ضمن السجل الطبي.</p>
              <PrimaryButton disabled={isSummarizing} onClick={() => void requestAiSummary()}>
                <BrainCircuit size={16} />
                {isSummarizing ? 'جارٍ إنشاء الملخص…' : aiSummary ? 'إنشاء ملخص جديد' : 'إنشاء الملخص'}
              </PrimaryButton>
            </div>
            {aiError && <ErrorAlert>{aiError}</ErrorAlert>}
            {aiSummary && <div className="rounded-xl border border-slate-200 bg-slate-50 p-5"><h3 className="mb-2 text-sm font-semibold text-slate-800">الملخص المُنشأ</h3><p className="whitespace-pre-wrap text-sm leading-7 text-slate-700">{aiSummary}</p></div>}
            {!aiSummary && !aiError && <EmptyState title="لم يُنشأ ملخص بعد" description="اطلب ملخصًا موجزًا للملاحظات والعلامات الحيوية والتشخيصات والوصفات ونتائج المختبر المصرح بها في الزيارة." />}
          </div>
        </Panel>
      )}
      {editingRecord && (
        <Modal
          title={editingRecord.kind === 'diagnosis' ? 'تعديل التشخيص' : editingRecord.kind === 'prescription' ? 'تعديل الوصفة الطبية' : 'تعديل الطلب السريري'}
          onClose={() => setEditingRecord(null)}
        >
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => void saveClinicalRecord(event)}>
            {editingRecord.kind === 'diagnosis' && (
              <>
                <FormInput label="رمز ICD-10" required value={recordEditForm.icd10_code} onChange={(value) => setRecordEditForm({ ...recordEditForm, icd10_code: value })} />
                <FormInput label="الوصف" required value={recordEditForm.description} onChange={(value) => setRecordEditForm({ ...recordEditForm, description: value })} />
                <FormSelect label="نوع التشخيص" value={recordEditForm.diagnosis_type} onChange={(value) => setRecordEditForm({ ...recordEditForm, diagnosis_type: value })} options={[['primary', 'أساسي'], ['secondary', 'ثانوي'], ['differential', 'تفريقي']]} />
              </>
            )}
            {editingRecord.kind === 'prescription' && (
              <>
                <FormInput label="الدواء" required value={recordEditForm.medication_name} onChange={(value) => setRecordEditForm({ ...recordEditForm, medication_name: value })} />
                <FormInput label="الجرعة" required value={recordEditForm.dosage} onChange={(value) => setRecordEditForm({ ...recordEditForm, dosage: value })} />
                <FormInput label="معدل الاستخدام" required value={recordEditForm.frequency} onChange={(value) => setRecordEditForm({ ...recordEditForm, frequency: value })} />
                <FormInput label="المدة (بالأيام)" required type="number" min="1" value={recordEditForm.duration_days} onChange={(value) => setRecordEditForm({ ...recordEditForm, duration_days: value })} />
                <FormInput label="الكمية الإجمالية للصرف" required type="number" min="1" value={recordEditForm.quantity_prescribed} onChange={(value) => setRecordEditForm({ ...recordEditForm, quantity_prescribed: value })} />
                <FormInput label="التعليمات" value={recordEditForm.instructions} onChange={(value) => setRecordEditForm({ ...recordEditForm, instructions: value })} />
              </>
            )}
            {editingRecord.kind === 'order' && (
              <>
                <FormSelect label="نوع الطلب" value={recordEditForm.order_type} onChange={(value) => setRecordEditForm({ ...recordEditForm, order_type: value })} options={[['lab', 'مختبر'], ['radiology', 'أشعة'], ['procedure', 'إجراء']]} />
                <FormInput label="الفحص / الإجراء" required value={recordEditForm.test_name} onChange={(value) => setRecordEditForm({ ...recordEditForm, test_name: value })} />
                <FormInput label="رمز LOINC" value={recordEditForm.loinc_code} onChange={(value) => setRecordEditForm({ ...recordEditForm, loinc_code: value })} />
                <FormSelect label="الأولوية" value={recordEditForm.priority} onChange={(value) => setRecordEditForm({ ...recordEditForm, priority: value })} options={[['routine', 'اعتيادي'], ['urgent', 'عاجل'], ['stat', 'فوري']]} />
                <FormInput label="ملاحظات" value={recordEditForm.notes} onChange={(value) => setRecordEditForm({ ...recordEditForm, notes: value })} />
              </>
            )}
            {actionError && <div className="sm:col-span-2"><ErrorAlert>{actionError}</ErrorAlert></div>}
            <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
              <SecondaryButton disabled={isSaving} onClick={() => setEditingRecord(null)}>إلغاء</SecondaryButton>
              <PrimaryButton type="submit" disabled={isSaving}>حفظ التعديلات</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
      {quantityPrescription && <Modal title="تحديد كمية الوصفة" onClose={() => { if (!isSaving) setQuantityPrescription(null) }}>
        <form className="space-y-4" onSubmit={(event) => void saveLegacyQuantity(event)}>
          <p className="text-sm text-slate-600">{quantityPrescription.medication_name} · أدخل الكمية الإجمالية المعتمدة للصرف.</p>
          <FormInput label="الكمية الإجمالية" type="number" min="1" required value={legacyQuantity} onChange={setLegacyQuantity} />
          {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
          <PrimaryButton type="submit" disabled={isSaving}>حفظ الكمية</PrimaryButton>
        </form>
      </Modal>}
      {routingPrescription && <Modal title="توجيه الوصفة للصيدلية" onClose={() => { if (!isSaving) setRoutingPrescription(null) }}>
        <form className="space-y-4" onSubmit={(event) => void routePharmacy(event)}>
          <p className="text-sm text-slate-600">{routingPrescription.medication_name} · اختر صيدلية واحدة لاستلام الوصفة بعد توفر إذن المريض.</p>
          <FormInput label="البحث عن صيدلية" value={labSearch} onChange={(value) => { setLabSearch(value); void findPharmacies(value) }} />
          <ModernSelect required value={labTarget} onChange={(event) => setLabTarget(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
            <option value="">اختر الصيدلية</option>
            {labOptions.map((item) => <option key={item.id} value={item.id}>{item.name}{item.governorate ? ` · ${item.governorate}` : ''}</option>)}
          </ModernSelect>
          {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
          <PrimaryButton type="submit" disabled={isSaving || !labTarget}>توجيه الوصفة</PrimaryButton>
        </form>
      </Modal>}
      {routingOrder && <Modal title="توجيه طلب المختبر" onClose={() => { if (!isSaving) setRoutingOrder(null) }}>
        <form className="space-y-4" onSubmit={(event) => void routeLab(event)}>
          <p className="text-sm text-slate-600">{routingOrder.test_name} · اختر منشأة واحدة لاستلام الطلب.</p>
          <div className="flex gap-2">
            <input value={labSearch} onChange={(event) => setLabSearch(event.target.value)} placeholder="ابحث عن المختبر" className="min-w-0 flex-1 rounded-xl border px-3" />
            <SecondaryButton onClick={() => void findLabs(labSearch)}>بحث</SecondaryButton>
          </div>
          <ModernSelect required value={labTarget} onChange={(event) => setLabTarget(event.target.value)}>
            <option value="">اختر المختبر</option>
            {labOptions.map((lab) => <option key={lab.id} value={lab.id}>{lab.name}{lab.governorate ? ` · ${lab.governorate}` : ''}</option>)}
          </ModernSelect>
          {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
          <PrimaryButton type="submit" disabled={isSaving || !labTarget || !labOptions.some((lab) => String(lab.id) === labTarget)}>توجيه الطلب</PrimaryButton>
        </form>
      </Modal>}
      {pendingRecordAction && (
        <ConfirmationDialog
          message={pendingRecordAction.kind === 'diagnosis'
            ? `سيُحذف التشخيص «${pendingRecordAction.label}» من العرض، مع الاحتفاظ بأثره في سجل التدقيق.`
            : `سيتم إلغاء ${pendingRecordAction.kind === 'prescription' ? 'الوصفة' : 'الطلب'} «${pendingRecordAction.label}». لا يمكن إلغاء سجل مصروف أو طلب قيد التنفيذ.`}
          confirmLabel={isSaving ? 'جارٍ التنفيذ…' : pendingRecordAction.kind === 'diagnosis' ? 'حذف التشخيص' : 'تأكيد الإلغاء'}
          disabled={isSaving}
          error={actionError}
          onClose={() => setPendingRecordAction(null)}
          onConfirm={() => void applyRecordAction()}
        />
      )}
      {pendingEncounterStatus && (
        <ConfirmationDialog
          message={pendingEncounterStatus === 'completed'
            ? 'سيؤدي إكمال الزيارة إلى جعل الملف السريري للقراءة فقط.'
            : 'سيؤدي إلغاء الزيارة إلى منع إضافة سجلات سريرية جديدة.'}
          confirmLabel={pendingEncounterStatus === 'completed' ? 'إكمال الزيارة' : 'إلغاء الزيارة'}
          disabled={isSaving}
          error={actionError}
          onClose={() => setPendingEncounterStatus(null)}
          onConfirm={() => {
            setStatus(pendingEncounterStatus)
            setPendingEncounterStatus(null)
          }}
        />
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
      <ModernSelect value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10">
        {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </ModernSelect>
    </label>
  )
}
