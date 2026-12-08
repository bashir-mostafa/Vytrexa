import { CheckCircle2, FileCheck2, HeartPulse, KeyRound, Link2, ShieldAlert, UserRound } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { EmergencyAccessModal, RequestAccessModal } from '../../components/PatientAccessActions'
import {
  EmptyState,
  ErrorAlert,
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

const accessScopes: [string, string][] = [
  ['encounters', 'Clinical encounters'],
  ['diagnoses', 'Diagnoses'],
  ['prescriptions', 'Prescriptions'],
  ['clinical_orders', 'Laboratory and imaging orders'],
  ['lab_results', 'Laboratory results'],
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

  const canViewRequests = hasPermission('patients.access_requests.view')
  const canCreateRequest = hasPermission('patients.access_requests.create')
  const canApproveRequests = hasPermission('patients.access_requests.approve')
  const canViewConsents = hasPermission('patients.consents.view')
  const canManageConsents = hasPermission('patients.consents.manage')
  const canViewEmergency = hasPermission('patients.emergency_access.view')
  const canManageEmergency = hasPermission('patients.emergency_access')
  const hasLocalLink = links.some((link) => link.patient === patientId)

  const loadProfile = useCallback(async () => {
    if (!Number.isInteger(patientId) || patientId < 1) {
      setError('The patient identifier is invalid.')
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
      setActionError('Choose an organization and at least one access scope.')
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
        expires_at: expiryValue ? new Date(expiryValue).toISOString() : null,
      })
      setShowConsentModal(false)
      setSuccess('Consent has been granted and recorded.')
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
      setActionError('Choose at least one access scope.')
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
          expires_at: expiryValue ? new Date(expiryValue).toISOString() : null,
        },
      )
      setReviewingRequest(null)
      setSuccess('Request approved. Scoped consent is now active for the requesting organization.')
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
      setSuccess('Access request rejected.')
      await loadProfile()
    } catch (rejectError) {
      setActionError(getApiErrorMessage(rejectError))
    }
  }

  async function revokeConsent(consent: Consent) {
    setActionError('')
    try {
      await apiClient.post(`/api/patients/consents/${consent.id}/revoke/`, {})
      setSuccess('Consent has been revoked.')
      await loadProfile()
    } catch (revokeError) {
      setActionError(getApiErrorMessage(revokeError))
    }
  }

  async function revokeEmergencyAccess(access: EmergencyAccess) {
    setActionError('')
    try {
      await apiClient.post(`/api/patients/emergency-access/${access.id}/revoke/`, {})
      setSuccess('Emergency access has been revoked.')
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

  if (isLoading) {
    return <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">Loading patient profile…</div>
  }
  if (error || !patient) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Patient identity" title="Patient profile" backTo="/patients" />
        <ErrorAlert>{error || 'Patient profile is unavailable.'}</ErrorAlert>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Unified patient identity"
        title={patient.full_name}
        description={patient.vytrexa_uid ? `Vytrexa UID · ${patient.vytrexa_uid}` : `Patient record #${patient.id}`}
        backTo="/patients"
        action={
          <div className="flex flex-wrap gap-2">
            {canCreateRequest && <SecondaryButton onClick={() => setShowRequestModal(true)}><Link2 size={16} /> Request access</SecondaryButton>}
            {canManageConsents && hasLocalLink && <SecondaryButton onClick={() => {
              setActionError('')
              setShowConsentModal(true)
            }}><FileCheck2 size={16} /> Grant consent</SecondaryButton>}
            {canManageEmergency && <button type="button" onClick={() => setShowEmergencyModal(true)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800"><KeyRound size={16} /> Break-the-Glass</button>}
          </div>
        }
      />

      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {activeEmergencyAccesses.length > 0 && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <ShieldAlert className="text-rose-700" size={22} />
              <div>
                <p className="font-bold text-rose-950">Break-the-Glass access is active</p>
                {activeEmergencyAccesses.map((access) => (
                  <p key={access.id} className="mt-1 text-sm text-rose-800">
                    Expires in {remainingTime(access.expires_at, now)} · {access.reason}
                  </p>
                ))}
              </div>
            </div>
            {canManageEmergency && activeEmergencyAccesses.map((access) => (
              <SecondaryButton key={access.id} onClick={() => void revokeEmergencyAccess(access)}>Revoke access</SecondaryButton>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <InfoCard icon={<UserRound size={18} />} label="Date of birth" value={formatDate(patient.date_of_birth)} />
        <InfoCard icon={<HeartPulse size={18} />} label="Gender · blood type" value={`${patient.gender || 'Not specified'} · ${patient.blood_type || 'Unknown'}`} />
        <InfoCard icon={<Link2 size={18} />} label="Organization MRN" value={links.find((link) => link.patient === patientId)?.local_mrn ?? 'No local link'} />
        <InfoCard icon={<CheckCircle2 size={18} />} label="Identity status" value={patient.is_active ? 'Active' : 'Inactive'} />
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        {([
          ['overview', 'Overview'],
          ['requests', `Access requests${patientRequests.filter((request) => request.status === 'pending').length ? ` · ${patientRequests.filter((request) => request.status === 'pending').length} pending` : ''}`],
          ['consents', 'Consent'],
          ['emergency', 'Emergency access'],
        ] as [PatientTab, string][]).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === key ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title="Allergies" description="Patient-reported and recorded allergies">
            <TagList values={displayJsonList(patient.allergies)} empty="No allergies are recorded." />
          </Panel>
          <Panel title="Chronic conditions" description="Known long-term conditions">
            <TagList values={displayJsonList(patient.chronic_conditions)} empty="No chronic conditions are recorded." />
          </Panel>
          <Panel title="Access verification" description="Verify whether this organization currently has a scoped consent for the patient." className="lg:col-span-2">
            <div className="flex flex-wrap items-end gap-3">
              <label className="block min-w-56">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">Requested scope</span>
                <select value={verificationScope} onChange={(event) => setVerificationScope(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                  {accessScopes.map(([scope, label]) => <option key={scope} value={scope}>{label}</option>)}
                </select>
              </label>
              <PrimaryButton disabled={isVerifying} onClick={() => void verifyConsent()}>{isVerifying ? 'Verifying…' : 'Verify active consent'}</PrimaryButton>
              {verification && (
                <div className={`rounded-xl px-4 py-2.5 text-sm ${verification.active ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
                  {verification.active
                    ? `Active consent #${verification.consent_id} · expires ${formatDateTime(verification.expires_at)}`
                    : `No active consent for ${verificationScope.replaceAll('_', ' ')}.`}
                </div>
              )}
            </div>
          </Panel>
        </div>
      )}

      {tab === 'requests' && (
        <Panel title="Cross-organization access requests" description="Pending requests can be approved with explicit scopes or rejected by the linked organization.">
          {!canViewRequests ? (
            <EmptyState title="Request list permission required" description="Your role does not include patients.access_requests.view." />
          ) : patientRequests.length === 0 ? (
            <EmptyState title="No access requests" description="Requests for this patient will appear here." />
          ) : (
            <div className="space-y-3">
              {patientRequests.map((request) => {
                const canReview = canApproveRequests && hasLocalLink && request.status === 'pending'
                const requestExpired = request.status === 'pending' && isExpired(request.expires_at, now)
                return (
                  <article key={request.id} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-slate-900">Organization #{request.requesting_org}</p>
                          <StatusBadge value={requestExpired ? 'expired' : request.status} />
                        </div>
                        <p className="mt-1 text-sm leading-6 text-slate-600">{request.reason}</p>
                        <p className="mt-1 text-xs text-slate-400">Requested {formatDateTime(request.created_at)} · user #{request.requested_by}</p>
                      </div>
                      {canReview && (
                        <div className="flex gap-2">
                          <PrimaryButton onClick={() => {
                            setActionError('')
                            setReviewingRequest(request)
                          }}>Review & approve</PrimaryButton>
                          <button type="button" onClick={() => void rejectRequest(request)} className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">Reject</button>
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
        <Panel title="Consent records" description="Consent is scoped to an organization and may be revoked at any time.">
          {!canViewConsents ? (
            <EmptyState title="Consent list permission required" description="Your role does not include patients.consents.view." />
          ) : patientConsents.length === 0 ? (
            <EmptyState title="No consent records" description="Consent grants and revocations will be listed here." />
          ) : (
            <div className="space-y-3">
              {patientConsents.map((consent) => {
                const effectiveStatus = consent.status === 'active' && isExpired(consent.expires_at, now) ? 'expired' : consent.status
                return (
                  <article key={consent.id} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-slate-900">Organization #{consent.granted_by_org} → #{consent.granted_to_org}</p>
                          <StatusBadge value={effectiveStatus} />
                        </div>
                        <p className="mt-1 text-xs text-slate-500">Granted {formatDateTime(consent.granted_at)} · expires {formatDateTime(consent.expires_at)}</p>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {Object.entries(consent.scope).filter(([, enabled]) => enabled).map(([scope]) => (
                            <span key={scope} className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-600">{scope.replaceAll('_', ' ')}</span>
                          ))}
                        </div>
                      </div>
                      {canManageConsents && consent.status === 'active' && !consent.revoked_at && (
                        <button type="button" onClick={() => void revokeConsent(consent)} className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">Revoke consent</button>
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
        <Panel title="Break-the-Glass events" description="Emergency access is time-limited and recorded in the append-only audit log.">
          {!canViewEmergency ? (
            <EmptyState title="Emergency access list permission required" description="Your role does not include patients.emergency_access.view." />
          ) : emergencyAccesses.length === 0 ? (
            <EmptyState title="No emergency access events" description="Emergency access events for this patient will be listed here." />
          ) : (
            <div className="space-y-3">
              {emergencyAccesses.map((access) => {
                const active = !access.revoked_at && new Date(access.expires_at).getTime() > now
                return (
                  <article key={access.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 p-4">
                    <div>
                      <div className="flex items-center gap-2"><p className="font-semibold text-slate-900">Organization #{access.organization} · user #{access.accessed_by}</p><StatusBadge value={active ? 'active' : access.revoked_at ? 'revoked' : 'expired'} /></div>
                      <p className="mt-1 text-sm text-slate-600">{access.reason}</p>
                      <p className="mt-1 text-xs text-slate-400">Code {access.justification_code} · started {formatDateTime(access.created_at)} · expiry {formatDateTime(access.expires_at)}</p>
                    </div>
                    {active && canManageEmergency && <SecondaryButton onClick={() => void revokeEmergencyAccess(access)}>Revoke</SecondaryButton>}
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
            setSuccess('Cross-organization access request submitted for review.')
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
            setSuccess('Emergency access is active for four hours. The BTG event was permanently audited.')
          }}
        />
      )}
      {showConsentModal && (
        <Modal title="Grant scoped patient consent" onClose={() => setShowConsentModal(false)}>
          <form className="space-y-5" onSubmit={(event) => void handleGrantConsent(event)}>
            <p className="text-sm leading-6 text-slate-600">Consent can only be granted by an organization with an active patient link. Select only the records required for care.</p>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Grant access to organization</span>
              <select name="granted_to_org" required defaultValue="" className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                <option value="" disabled>Select an organization</option>
                {otherOrganizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
              </select>
              {otherOrganizations.length === 0 && <span className="mt-1 block text-xs text-amber-700">No other organizations are available to this account.</span>}
            </label>
            <ScopeChecklist />
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Expires at (optional)</span>
              <input name="expires_at" type="datetime-local" className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
            <div className="flex justify-end gap-2">
              <SecondaryButton onClick={() => setShowConsentModal(false)}>Cancel</SecondaryButton>
              <PrimaryButton type="submit" disabled={isSaving || otherOrganizations.length === 0}>{isSaving ? 'Granting…' : 'Grant consent'}</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
      {reviewingRequest && (
        <Modal title={`Review request from organization #${reviewingRequest.requesting_org}`} onClose={() => setReviewingRequest(null)}>
          <form className="space-y-5" onSubmit={(event) => void handleApproveRequest(event)}>
            <div className="rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-700">{reviewingRequest.reason}</div>
            <p className="text-sm text-slate-600">Approving creates a scoped consent for the requesting organization.</p>
            <ScopeChecklist />
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Consent expiry (optional)</span>
              <input name="expires_at" type="datetime-local" className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
            <div className="flex justify-end gap-2">
              <SecondaryButton onClick={() => setReviewingRequest(null)}>Cancel</SecondaryButton>
              <PrimaryButton type="submit" disabled={isSaving}>{isSaving ? 'Approving…' : 'Approve and grant consent'}</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
    </div>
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

function ScopeChecklist() {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold text-slate-700">Access scope</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {accessScopes.map(([scope, label]) => (
          <label key={scope} className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-700">
            <input name={`scope-${scope}`} type="checkbox" className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
