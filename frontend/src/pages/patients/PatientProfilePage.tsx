import { ModernSelect } from '../../components/ModernSelect'
import { CheckCircle2, FileCheck2, HeartPulse, KeyRound, Link2, Pencil, ShieldAlert, Unlink, UserRound } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { EmergencyAccessModal, RequestAccessModal } from '../../components/PatientAccessActions'
import {
  EmptyState,
  ErrorAlert,
  ConfirmationDialog,
  Modal,
  PageHeader,
  Panel,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  SuccessAlert,
} from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import type { AccessRequest, Consent, EmergencyAccess, MasterPatient, PatientLink } from '../../types/patients'
import { displayJsonList, formatDate, formatDateTime } from '../../utils/format'
import { accessScopeLabels, patientGenderLabels } from '../../utils/labels'

const accessScopes: [string, string][] = [
  ['encounters', accessScopeLabels.encounters],
  ['diagnoses', accessScopeLabels.diagnoses],
  ['prescriptions', accessScopeLabels.prescriptions],
  ['clinical_orders', accessScopeLabels.clinical_orders],
  ['lab_results', accessScopeLabels.lab_results],
]

interface ConsentVerification {
  patient_id: number
  active: boolean
  consent_id: number | null
  scope: Record<string, boolean> | null
  expires_at: string | null
}

type PatientTab = 'overview' | 'requests' | 'consents' | 'emergency'

function isExpired(expiry: string | null, now: number): boolean {
  return expiry !== null && new Date(expiry).getTime() <= now
}

function remainingTime(expiry: string, now: number): string {
  const seconds = Math.max(0, Math.floor((new Date(expiry).getTime() - now) / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${remainder.toString().padStart(2, '0')}`
}

export function PatientProfilePage() {
  const { id } = useParams()
  const patientId = Number(id)
  const { activeOrganization, organizations, hasPermission } = useAuth()
  const [patient, setPatient] = useState<MasterPatient | null>(null)
  const [identityPhoto, setIdentityPhoto] = useState('')
  const [links, setLinks] = useState<PatientLink[]>([])
  const [requests, setRequests] = useState<AccessRequest[]>([])
  const [consents, setConsents] = useState<Consent[]>([])
  const [emergencyAccesses, setEmergencyAccesses] = useState<EmergencyAccess[]>([])
  const [tab, setTab] = useState<PatientTab>('overview')
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [success, setSuccess] = useState('')
  const [showRequestModal, setShowRequestModal] = useState(false)
  const [showEmergencyModal, setShowEmergencyModal] = useState(false)
  const [showConsentModal, setShowConsentModal] = useState(false)
  const [reviewingRequest, setReviewingRequest] = useState<AccessRequest | null>(null)
  const [verificationScope, setVerificationScope] = useState('encounters')
  const [verification, setVerification] = useState<ConsentVerification | null>(null)
  const [isVerifying, setIsVerifying] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [showEditModal, setShowEditModal] = useState(false)
  const [unlinkingLink, setUnlinkingLink] = useState<PatientLink | null>(null)
  const [pendingPatientAction, setPendingPatientAction] = useState<{ message: string; run: () => Promise<void> } | null>(null)
  const [editForm, setEditForm] = useState({
    vytrexa_uid: '',
    full_name: '',
    date_of_birth: '',
    gender: '',
    phone: '',
    blood_type: '',
    allergies: '',
    chronic_conditions: '',
  })

  const canViewRequests = hasPermission('patients.access_requests.view')
  const canCreateRequest = hasPermission('patients.access_requests.create')
  const canApproveRequests = hasPermission('patients.access_requests.approve')
  const canViewConsents = hasPermission('patients.consents.view')
  const canManageConsents = hasPermission('patients.consents.manage')
  const canViewEmergency = hasPermission('patients.emergency_access.view')
  const canManageEmergency = hasPermission('patients.emergency_access')
  const hasLocalLink = links.some((link) => link.patient === patientId)
  const canEditPatient = hasPermission('patients.manage') && hasLocalLink

  const loadProfile = useCallback(async () => {
    if (!Number.isInteger(patientId) || patientId < 1) {
      setError('معرّف المريض غير صالح.')
      setIsLoading(false)
      return
    }

    setIsLoading(true)
    setError('')
    try {
      const linksResponse = await apiClient.get<PatientLink[]>('/api/patients/links/')
      const localPatientLink = linksResponse.data.find((link) => link.patient === patientId)
      const patient = localPatientLink?.patient_summary ?? (
        await apiClient.get<MasterPatient>(`/api/patients/master-patients/${patientId}/`)
      ).data
      const [requestResponse, consentResponse, emergencyResponse] = await Promise.all([
        canViewRequests
          ? apiClient.get<AccessRequest[]>('/api/patients/access-requests/')
          : Promise.resolve({ data: [] as AccessRequest[] }),
        canViewConsents
          ? apiClient.get<Consent[]>('/api/patients/consents/')
          : Promise.resolve({ data: [] as Consent[] }),
        canViewEmergency
          ? apiClient.get<EmergencyAccess[]>('/api/patients/emergency-access/')
          : Promise.resolve({ data: [] as EmergencyAccess[] }),
      ])
      setPatient(patient)
      setLinks(linksResponse.data.filter((link) => link.deleted_at === null))
      setRequests(requestResponse.data.filter((request) => request.patient === patientId))
      setConsents(consentResponse.data.filter((consent) => consent.patient === patientId))
      setEmergencyAccesses(emergencyResponse.data.filter((access) => access.patient === patientId))
    } catch (loadError) {
      setError(getApiErrorMessage(loadError))
    } finally {
      setIsLoading(false)
    }
  }, [canViewConsents, canViewEmergency, canViewRequests, patientId])

  useEffect(() => {
    void loadProfile()
  }, [loadProfile])

  useEffect(() => {
    let active = true
    let url = ''
    setIdentityPhoto('')
    if (patient?.has_photo && hasLocalLink) {
      apiClient.get<Blob>(`/api/patients/master-patients/${patient.id}/identity-photo/`, { responseType: 'blob' })
        .then(({ data }) => {
          if (active) { url = URL.createObjectURL(data); setIdentityPhoto(url) }
        }).catch(() => { /* The photo is optional. */ })
    }
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [patient?.id, patient?.has_photo, hasLocalLink])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const activeEmergencyAccesses = useMemo(
    () => emergencyAccesses.filter((access) => !access.revoked_at && new Date(access.expires_at).getTime() > now),
    [emergencyAccesses, now],
  )

  const patientRequests = requests
    .slice()
    .sort((left, right) => new Date(right.created_at).getTime() - new Date(left.created_at).getTime())
  const patientConsents = consents
    .slice()
    .sort((left, right) => new Date(right.granted_at).getTime() - new Date(left.granted_at).getTime())
  const otherOrganizations = organizations.filter((organization) => organization.id !== activeOrganization?.id)

  async function handleGrantConsent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    const targetOrganization = Number(formData.get('granted_to_org'))
    const selectedScopes = Object.fromEntries(
      accessScopes
        .filter(([scope]) => formData.get(`scope-${scope}`) === 'on')
        .map(([scope]) => [scope, true]),
    )
    if (!targetOrganization || Object.keys(selectedScopes).length === 0) {
      setActionError('اختر منشأة ونطاق وصول واحدًا على الأقل.')
      return
    }

    const expiryValue = String(formData.get('expires_at') ?? '')
    setIsSaving(true)
    setActionError('')
    try {
      await apiClient.post<Consent>('/api/patients/consents/', {
        patient: patientId,
        granted_to_org: targetOrganization,
        scope: selectedScopes,
        authorization_reference: String(formData.get('authorization_reference') ?? '').trim(),
        expires_at: expiryValue ? new Date(expiryValue).toISOString() : null,
      })
      setShowConsentModal(false)
      setSuccess('تم منح الموافقة وتسجيلها.')
      await loadProfile()
    } catch (saveError) {
      setActionError(getApiErrorMessage(saveError))
    } finally {
      setIsSaving(false)
    }
  }

  async function handleApproveRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!reviewingRequest) return
    const formData = new FormData(event.currentTarget)
    const selectedScopes = Object.fromEntries(
      accessScopes
        .filter(([scope]) => formData.get(`scope-${scope}`) === 'on')
        .map(([scope]) => [scope, true]),
    )
    if (Object.keys(selectedScopes).length === 0) {
      setActionError('اختر نطاق وصول واحدًا على الأقل.')
      return
    }
    const expiryValue = String(formData.get('expires_at') ?? '')
    setIsSaving(true)
    setActionError('')
    try {
      await apiClient.post(
        `/api/patients/access-requests/${reviewingRequest.id}/approve/`,
        {
          scope: selectedScopes,
          authorization_reference: String(formData.get('authorization_reference') ?? '').trim(),
          expires_at: expiryValue ? new Date(expiryValue).toISOString() : null,
        },
      )
      setReviewingRequest(null)
      setSuccess('تمت الموافقة على الطلب، وأصبحت الموافقة المحددة النطاق نشطة للمنشأة الطالبة.')
      await loadProfile()
    } catch (saveError) {
      setActionError(getApiErrorMessage(saveError))
    } finally {
      setIsSaving(false)
    }
  }

  async function rejectRequest(request: AccessRequest) {
    setActionError('')
    try {
      await apiClient.post(`/api/patients/access-requests/${request.id}/reject/`, {})
      setPendingPatientAction(null)
      setSuccess('تم رفض طلب الوصول.')
      await loadProfile()
    } catch (rejectError) {
      setActionError(getApiErrorMessage(rejectError))
    }
  }

  async function revokeConsent(consent: Consent) {
    setActionError('')
    try {
      await apiClient.post(`/api/patients/consents/${consent.id}/revoke/`, {})
      setPendingPatientAction(null)
      setSuccess('تم إلغاء الموافقة.')
      await loadProfile()
    } catch (revokeError) {
      setActionError(getApiErrorMessage(revokeError))
    }
  }

  async function revokeEmergencyAccess(access: EmergencyAccess) {
    setActionError('')
    try {
      await apiClient.post(`/api/patients/emergency-access/${access.id}/revoke/`, {})
      setPendingPatientAction(null)
      setSuccess('تم إلغاء الوصول الطارئ.')
      await loadProfile()
    } catch (revokeError) {
      setActionError(getApiErrorMessage(revokeError))
    }
  }

  async function verifyConsent() {
    setIsVerifying(true)
    setActionError('')
    try {
      const response = await apiClient.get<ConsentVerification>('/api/patients/consents/verify/', {
        params: { patient_id: patientId, scope: verificationScope },
      })
      setVerification(response.data)
    } catch (verifyError) {
      setActionError(getApiErrorMessage(verifyError))
    } finally {
      setIsVerifying(false)
    }
  }

  function startEditingPatient() {
    if (!patient) return
    setEditForm({
      vytrexa_uid: patient.vytrexa_uid ?? '',
      full_name: patient.full_name,
      date_of_birth: patient.date_of_birth,
      gender: patient.gender,
      phone: patient.phone,
      blood_type: patient.blood_type,
      allergies: displayJsonList(patient.allergies).join(', '),
      chronic_conditions: displayJsonList(patient.chronic_conditions).join(', '),
    })
    setActionError('')
    setShowEditModal(true)
  }

  async function savePatient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!patient) return
    setIsSaving(true)
    setActionError('')
    setSuccess('')
    try {
      const response = await apiClient.patch<MasterPatient>(`/api/patients/master-patients/${patient.id}/`, {
        vytrexa_uid: editForm.vytrexa_uid.trim() || null,
        full_name: editForm.full_name.trim(),
        date_of_birth: editForm.date_of_birth,
        gender: editForm.gender,
        phone: editForm.phone.trim(),
        blood_type: editForm.blood_type,
        allergies: editForm.allergies.split(',').map((item) => item.trim()).filter(Boolean),
        chronic_conditions: editForm.chronic_conditions.split(',').map((item) => item.trim()).filter(Boolean),
      })
      setPatient(response.data)
      setShowEditModal(false)
      setSuccess('تم تحديث بيانات المريض.')
    } catch (saveError) {
      setActionError(getApiErrorMessage(saveError))
    } finally {
      setIsSaving(false)
    }
  }

  async function unlinkPatient() {
    if (!unlinkingLink) return
    setIsSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.delete(`/api/patients/links/${unlinkingLink.id}/`)
      setUnlinkingLink(null)
      setSuccess('تم إلغاء ربط المريض بهذه المنشأة.')
      await loadProfile()
    } catch (unlinkError) {
      setActionError(getApiErrorMessage(unlinkError))
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) {
    return <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">جارٍ تحميل ملف المريض…</div>
  }
  if (error || !patient) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="هوية المريض" title="ملف المريض" backTo="/patients" />
        <ErrorAlert>{error || 'ملف المريض غير متاح.'}</ErrorAlert>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="هوية المريض الموحدة"
        title={patient.full_name}
        description={patient.vytrexa_uid ? `معرّف Vytrexa · ${patient.vytrexa_uid}` : `سجل المريض رقم ${patient.id}`}
        backTo="/patients"
        action={
          <div className="flex flex-wrap gap-2">
            {canEditPatient && <SecondaryButton onClick={startEditingPatient}><Pencil size={15} />تعديل البيانات</SecondaryButton>}
            {canCreateRequest && <SecondaryButton onClick={() => setShowRequestModal(true)}><Link2 size={16} /> طلب الوصول</SecondaryButton>}
            {canManageConsents && hasLocalLink && !patient?.has_portal_account && <SecondaryButton onClick={() => {
              setActionError('')
              setShowConsentModal(true)
            }}><FileCheck2 size={16} /> منح الموافقة</SecondaryButton>}
            {canManageEmergency && <button type="button" onClick={() => setShowEmergencyModal(true)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800"><KeyRound size={16} /> وصول الطوارئ الاستثنائي</button>}
          </div>
        }
      />

      {identityPhoto && <div className="flex items-center gap-3 rounded-xl border border-teal-100 bg-white p-3">
        <img src={identityPhoto} alt="صورة المريض" className="h-20 w-16 rounded-lg object-cover" />
        <div><p className="text-sm font-semibold">صورة المريض</p><p className="text-xs text-slate-500">الهوية الصحية</p></div>
      </div>}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {activeEmergencyAccesses.length > 0 && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <ShieldAlert className="text-rose-700" size={22} />
              <div>
                <p className="font-bold text-rose-950">وصول الطوارئ الاستثنائي نشط</p>
                {activeEmergencyAccesses.map((access) => (
                  <p key={access.id} className="mt-1 text-sm text-rose-800">
                    ينتهي خلال {remainingTime(access.expires_at, now)} · {access.reason}
                  </p>
                ))}
              </div>
            </div>
            {canManageEmergency && activeEmergencyAccesses.map((access) => (
              <SecondaryButton key={access.id} onClick={() => setPendingPatientAction({ message: 'سيُنهى الوصول الطارئ لهذا المريض قبل موعد انتهائه.', run: () => revokeEmergencyAccess(access) })}>إلغاء الوصول</SecondaryButton>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <InfoCard icon={<UserRound size={18} />} label="تاريخ الميلاد" value={formatDate(patient.date_of_birth)} />
        <InfoCard icon={<HeartPulse size={18} />} label="الجنس · فصيلة الدم" value={`${patientGenderLabels[patient.gender] ?? patient.gender ?? 'غير محدد'} · ${patient.blood_type || 'غير معروفة'}`} />
        <InfoCard icon={<Link2 size={18} />} label="MRN الخاص بالمنشأة" value={links.find((link) => link.patient === patientId)?.local_mrn ?? 'لا يوجد ربط محلي'} />
        <InfoCard icon={<CheckCircle2 size={18} />} label="حالة الهوية" value={patient.is_active ? 'نشطة' : 'غير نشطة'} />
      </div>

      {hasLocalLink && (
        <Panel title="الربط المحلي بالمنشأة">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-4 text-sm text-slate-600">
              {links.filter((link) => link.patient === patientId).map((link) => (
                <span key={link.id}>MRN: <strong className="text-slate-900">{link.local_mrn}</strong>{link.is_primary ? ' · أساسي' : ''}</span>
              ))}
            </div>
            {canEditPatient && links.filter((link) => link.patient === patientId).map((link) => (
              <SecondaryButton key={link.id} disabled={isSaving} onClick={() => setUnlinkingLink(link)} className="text-rose-700"><Unlink size={15} />إلغاء الربط</SecondaryButton>
            ))}
          </div>
        </Panel>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        {([
          ['overview', 'نظرة عامة'],
          ['requests', `طلبات الوصول${patientRequests.filter((request) => request.status === 'pending').length ? ` · ${patientRequests.filter((request) => request.status === 'pending').length} قيد الانتظار` : ''}`],
          ['consents', 'الموافقات'],
          ['emergency', 'وصول الطوارئ'],
        ] as [PatientTab, string][]).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === key ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title="الحساسية" description="حالات الحساسية التي أبلغ عنها المريض أو سُجلت في الملف">
            <TagList values={displayJsonList(patient.allergies)} empty="لم تُسجل أي حالات حساسية." />
          </Panel>
          <Panel title="الأمراض المزمنة" description="الحالات طويلة الأمد المعروفة">
            <TagList values={displayJsonList(patient.chronic_conditions)} empty="لم تُسجل أي أمراض مزمنة." />
          </Panel>
          <Panel title="التحقق من الوصول" description="تحقق مما إذا كانت لدى هذه المنشأة موافقة محددة النطاق وسارية لهذا المريض." className="lg:col-span-2">
            <div className="flex flex-wrap items-end gap-3">
              <label className="block min-w-56">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">نطاق الوصول المطلوب</span>
                <ModernSelect value={verificationScope} onChange={(event) => setVerificationScope(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                  {accessScopes.map(([scope, label]) => <option key={scope} value={scope}>{label}</option>)}
                </ModernSelect>
              </label>
              <PrimaryButton disabled={isVerifying} onClick={() => void verifyConsent()}>{isVerifying ? 'جارٍ التحقق…' : 'التحقق من الموافقة النشطة'}</PrimaryButton>
              {verification && (
                <div className={`rounded-xl px-4 py-2.5 text-sm ${verification.active ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
                  {verification.active
                    ? `موافقة نشطة رقم ${verification.consent_id} · تنتهي في ${formatDateTime(verification.expires_at)}`
                    : `لا توجد موافقة نشطة لنطاق ${accessScopeLabels[verificationScope] ?? verificationScope}.`}
                </div>
              )}
            </div>
          </Panel>
        </div>
      )}

      {tab === 'requests' && (
        <Panel title="طلبات الوصول بين المنشآت" description="يمكن للمنشأة المرتبطة الموافقة على الطلبات المعلّقة مع تحديد النطاقات أو رفضها.">
          {!canViewRequests ? (
            <EmptyState title="تتطلب القائمة صلاحية عرض الطلبات" description="لا يتضمن دورك صلاحية patients.access_requests.view." />
          ) : patientRequests.length === 0 ? (
            <EmptyState title="لا توجد طلبات وصول" description="ستظهر هنا الطلبات الخاصة بهذا المريض." />
          ) : (
            <div className="space-y-3">
              {patientRequests.map((request) => {
                const canReview = canApproveRequests && hasLocalLink && !patient?.has_portal_account && request.status === 'pending'
                const requestExpired = request.status === 'pending' && isExpired(request.expires_at, now)
                return (
                  <article key={request.id} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-slate-900">المنشأة رقم {request.requesting_org}</p>
                          <StatusBadge value={requestExpired ? 'expired' : request.status} />
                        </div>
                        <p className="mt-1 text-sm leading-6 text-slate-600">{request.reason}</p>
                        {patient?.has_portal_account && request.status === 'pending' && <p className="mt-1 text-xs text-teal-700">بانتظار قرار المريض من بوابته.</p>}
                        <p className="mt-1 text-xs text-slate-400">تاريخ الطلب {formatDateTime(request.created_at)} · المستخدم رقم {request.requested_by}</p>
                      </div>
                      {canReview && (
                        <div className="flex gap-2">
                          <PrimaryButton onClick={() => {
                            setActionError('')
                            setReviewingRequest(request)
                          }}>مراجعة وموافقة</PrimaryButton>
                          <button type="button" onClick={() => setPendingPatientAction({ message: `هل تريد رفض طلب الوصول من المنشأة رقم ${request.requesting_org}؟`, run: () => rejectRequest(request) })} className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">رفض</button>
                        </div>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </Panel>
      )}

      {tab === 'consents' && (
        <Panel title="سجلات الموافقات" description="تُحدد الموافقة بنطاق لمنشأة ويمكن إلغاؤها في أي وقت.">
          {!canViewConsents ? (
            <EmptyState title="تتطلب القائمة صلاحية عرض الموافقات" description="لا يتضمن دورك صلاحية patients.consents.view." />
          ) : patientConsents.length === 0 ? (
            <EmptyState title="لا توجد سجلات موافقة" description="ستظهر هنا الموافقات الممنوحة والملغاة." />
          ) : (
            <div className="space-y-3">
              {patientConsents.map((consent) => {
                const effectiveStatus = consent.status === 'active' && isExpired(consent.expires_at, now) ? 'expired' : consent.status
                return (
                  <article key={consent.id} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-slate-900">المنشأة رقم {consent.granted_by_org} ← {consent.granted_to_org}</p>
                          <StatusBadge value={effectiveStatus} />
                        </div>
                        <p className="mt-1 text-xs text-slate-500">مُنحت في {formatDateTime(consent.granted_at)} · تنتهي في {formatDateTime(consent.expires_at)}</p>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {Object.entries(consent.scope).filter(([, enabled]) => enabled).map(([scope]) => (
                            <span key={scope} className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-600">{accessScopeLabels[scope] ?? scope.replaceAll('_', ' ')}</span>
                          ))}
                        </div>
                      </div>
                      {canManageConsents && consent.status === 'active' && !consent.revoked_at && (
                        <button type="button" onClick={() => setPendingPatientAction({ message: `سيُلغى الإذن الممنوح للمنشأة رقم ${consent.granted_to_org} فورًا.`, run: () => revokeConsent(consent) })} className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">إلغاء الموافقة</button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </Panel>
      )}

      {tab === 'emergency' && (
        <Panel title="أحداث الوصول الطارئ الاستثنائي" description="الوصول الطارئ محدد المدة ويُسجل في سجل تدقيق غير قابل للتعديل.">
          {!canViewEmergency ? (
            <EmptyState title="تتطلب القائمة صلاحية عرض الوصول الطارئ" description="لا يتضمن دورك صلاحية patients.emergency_access.view." />
          ) : emergencyAccesses.length === 0 ? (
            <EmptyState title="لا توجد أحداث وصول طارئ" description="ستظهر هنا أحداث الوصول الطارئ الخاصة بهذا المريض." />
          ) : (
            <div className="space-y-3">
              {emergencyAccesses.map((access) => {
                const active = !access.revoked_at && new Date(access.expires_at).getTime() > now
                return (
                  <article key={access.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 p-4">
                    <div>
                      <div className="flex items-center gap-2"><p className="font-semibold text-slate-900">المنشأة رقم {access.organization} · المستخدم رقم {access.accessed_by}</p><StatusBadge value={active ? 'active' : access.revoked_at ? 'revoked' : 'expired'} /></div>
                      <p className="mt-1 text-sm text-slate-600">{access.reason}</p>
                      <p className="mt-1 text-xs text-slate-400">الرمز {access.justification_code} · بدأ في {formatDateTime(access.created_at)} · ينتهي في {formatDateTime(access.expires_at)}</p>
                    </div>
                    {active && canManageEmergency && <SecondaryButton onClick={() => setPendingPatientAction({ message: 'سيُنهى الوصول الطارئ لهذا المريض قبل موعد انتهائه.', run: () => revokeEmergencyAccess(access) })}>إلغاء</SecondaryButton>}
                  </article>
                )
              })}
            </div>
          )}
        </Panel>
      )}

      {showRequestModal && (
        <RequestAccessModal
          patientId={patientId}
          onClose={() => setShowRequestModal(false)}
          onCreated={(request) => {
            setRequests((previous) => [request, ...previous])
            setShowRequestModal(false)
            setSuccess('تم إرسال طلب الوصول بين المنشآت للمراجعة.')
          }}
        />
      )}
      {showEmergencyModal && (
        <EmergencyAccessModal
          patientId={patientId}
          onClose={() => setShowEmergencyModal(false)}
          onGranted={(access) => {
            setEmergencyAccesses((previous) => [access, ...previous])
            setShowEmergencyModal(false)
            setSuccess('الوصول الطارئ نشط لمدة أربع ساعات، وقد سُجل حدث BTG نهائيًا.')
          }}
        />
      )}
      {showConsentModal && (
        <Modal title="منح موافقة محددة النطاق للمريض" onClose={() => setShowConsentModal(false)}>
          <form className="space-y-5" onSubmit={(event) => void handleGrantConsent(event)}>
            <p className="text-sm leading-6 text-slate-600">لا يمكن منح الموافقة إلا من منشأة لديها ربط نشط بالمريض. حدد السجلات اللازمة للرعاية فقط.</p>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">منح الوصول إلى المنشأة</span>
              <ModernSelect name="granted_to_org" required defaultValue="" className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                <option value="" disabled>اختر منشأة</option>
                {otherOrganizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
              </ModernSelect>
              {otherOrganizations.length === 0 && <span className="mt-1 block text-xs text-amber-700">لا توجد منشآت أخرى متاحة لهذا الحساب.</span>}
            </label>
            <ScopeChecklist />
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">مرجع موافقة المريض الموثقة</span>
              <input name="authorization_reference" required maxLength={255} className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">تاريخ الانتهاء (اختياري)</span>
              <input name="expires_at" type="datetime-local" className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
            <div className="flex justify-end gap-2">
              <SecondaryButton onClick={() => setShowConsentModal(false)}>إلغاء</SecondaryButton>
              <PrimaryButton type="submit" disabled={isSaving || otherOrganizations.length === 0}>{isSaving ? 'جارٍ المنح…' : 'منح الموافقة'}</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
      {reviewingRequest && (
        <Modal title={`مراجعة طلب المنشأة رقم ${reviewingRequest.requesting_org}`} onClose={() => setReviewingRequest(null)}>
          <form className="space-y-5" onSubmit={(event) => void handleApproveRequest(event)}>
            <div className="rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-700">{reviewingRequest.reason}</div>
            <p className="text-sm text-slate-600">تؤدي الموافقة إلى إنشاء إذن محدد النطاق للمنشأة الطالبة.</p>
            <ScopeChecklist allowed={reviewingRequest.requested_scope} />
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">مرجع موافقة المريض الموثقة</span>
              <input name="authorization_reference" required maxLength={255} className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">انتهاء الموافقة (اختياري)</span>
              <input name="expires_at" type="datetime-local" className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
            <div className="flex justify-end gap-2">
              <SecondaryButton onClick={() => setReviewingRequest(null)}>إلغاء</SecondaryButton>
              <PrimaryButton type="submit" disabled={isSaving}>{isSaving ? 'جارٍ اعتماد الطلب…' : 'الموافقة ومنح الإذن'}</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
      {showEditModal && (
        <Modal title="تعديل بيانات المريض" onClose={() => setShowEditModal(false)}>
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => void savePatient(event)}>
            <EditField label="الاسم الكامل" required value={editForm.full_name} onChange={(value) => setEditForm({ ...editForm, full_name: value })} />
            <EditField label="تاريخ الميلاد" type="date" required value={editForm.date_of_birth} onChange={(value) => setEditForm({ ...editForm, date_of_birth: value })} />
            <EditField label="معرّف Vytrexa / المعرّف الوطني" value={editForm.vytrexa_uid} onChange={(value) => setEditForm({ ...editForm, vytrexa_uid: value })} />
            <EditField label="رقم الهاتف" value={editForm.phone} onChange={(value) => setEditForm({ ...editForm, phone: value })} />
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">الجنس</span>
              <ModernSelect value={editForm.gender} onChange={(event) => setEditForm({ ...editForm, gender: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                <option value="">غير محدد</option><option value="female">أنثى</option><option value="male">ذكر</option><option value="other">أخرى</option>
              </ModernSelect>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">فصيلة الدم</span>
              <ModernSelect value={editForm.blood_type} onChange={(event) => setEditForm({ ...editForm, blood_type: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                <option value="">غير محددة</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((value) => <option key={value} value={value}>{value}</option>)}
              </ModernSelect>
            </label>
            <EditField label="الحساسية (افصل بينها بفواصل)" value={editForm.allergies} onChange={(value) => setEditForm({ ...editForm, allergies: value })} />
            <EditField label="الأمراض المزمنة (افصل بينها بفواصل)" value={editForm.chronic_conditions} onChange={(value) => setEditForm({ ...editForm, chronic_conditions: value })} />
            {actionError && <div className="sm:col-span-2"><ErrorAlert>{actionError}</ErrorAlert></div>}
            <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
              <SecondaryButton disabled={isSaving} onClick={() => setShowEditModal(false)}>إلغاء</SecondaryButton>
              <PrimaryButton type="submit" disabled={isSaving}>حفظ البيانات</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
      {unlinkingLink && (
        <ConfirmationDialog
          message={`سيُلغى ربط MRN ${unlinkingLink.local_mrn} بهذه المنشأة. تبقى هوية المريض والسجلات التاريخية محفوظة.`}
          confirmLabel={isSaving ? 'جارٍ إلغاء الربط…' : 'إلغاء الربط'}
          disabled={isSaving}
          error={actionError}
          onClose={() => setUnlinkingLink(null)}
          onConfirm={() => void unlinkPatient()}
        />
      )}
      {pendingPatientAction && (
        <ConfirmationDialog
          message={pendingPatientAction.message}
          confirmLabel={isSaving ? 'جارٍ التنفيذ…' : 'تأكيد الإجراء'}
          disabled={isSaving}
          error={actionError}
          onClose={() => setPendingPatientAction(null)}
          onConfirm={() => void pendingPatientAction.run()}
        />
      )}
    </div>
  )
}

function EditField({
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
      <input type={type} required={required} value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
    </label>
  )
}

function InfoCard({
  icon,
  label,
  value,
}: {
  icon: ReactNode
  label: string
  value: string
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 text-teal-800">{icon}<span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span></div>
      <p className="mt-3 font-semibold text-slate-900">{value}</p>
    </div>
  )
}

function TagList({ values, empty }: { values: string[]; empty: string }) {
  return values.length ? (
    <div className="flex flex-wrap gap-2">{values.map((value, index) => <span key={`${value}-${index}`} className="rounded-full bg-slate-100 px-3 py-1.5 text-sm text-slate-700">{value}</span>)}</div>
  ) : (
    <p className="text-sm text-slate-400">{empty}</p>
  )
}

function ScopeChecklist({ allowed }: { allowed?: Record<string, boolean> }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold text-slate-700">نطاق الوصول</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {accessScopes.filter(([scope]) => !allowed || Object.keys(allowed).length === 0 || allowed[scope]).map(([scope, label]) => (
          <label key={scope} className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-700">
            <input name={`scope-${scope}`} type="checkbox" className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
