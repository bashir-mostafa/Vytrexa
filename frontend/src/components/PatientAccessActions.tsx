import { AlertTriangle, Clock3, FileLock2, KeyRound, Send } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../api/client'
import { useAuth } from '../context/AuthContext'
import type { AccessRequest, EmergencyAccess } from '../types/patients'
import {
  ErrorAlert,
  Modal,
  PrimaryButton,
  SecondaryButton,
} from './OperationalUI'

export function RequestAccessModal({
  patientId,
  onClose,
  onCreated,
}: {
  patientId: number
  onClose: () => void
  onCreated: (request: AccessRequest) => void
}) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      const response = await apiClient.post<AccessRequest>('/api/patients/access-requests/', {
        patient: patientId,
        reason: reason.trim(),
      })
      onCreated(response.data)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Modal title="Request cross-organization access" onClose={onClose}>
      <form className="space-y-5" onSubmit={(event) => void submit(event)}>
        <p className="text-sm leading-6 text-slate-600">
          The organization linked to this patient will review your request. Access is not granted until consent is approved.
        </p>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-700">Clinical reason</span>
          <textarea
            required
            minLength={5}
            rows={4}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Describe the care purpose and records needed."
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
          />
        </label>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
          <PrimaryButton type="submit" disabled={isSubmitting || !reason.trim()}>
            <Send size={15} />
            {isSubmitting ? 'Submitting…' : 'Submit request'}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  )
}

export function EmergencyAccessModal({
  patientId,
  onClose,
  onGranted,
}: {
  patientId: number
  onClose: () => void
  onGranted: (access: EmergencyAccess) => void
}) {
  const [reason, setReason] = useState('')
  const [justificationCode, setJustificationCode] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      const response = await apiClient.post<EmergencyAccess>('/api/patients/emergency-access/', {
        patient: patientId,
        reason: reason.trim(),
        justification_code: justificationCode.trim(),
      })
      onGranted(response.data)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Modal title="Break-the-Glass emergency access" onClose={onClose}>
      <form className="space-y-5" onSubmit={(event) => void submit(event)}>
        <div className="flex gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-900">
          <AlertTriangle className="mt-0.5 shrink-0" size={19} aria-hidden="true" />
          <div>
            <p className="text-sm font-bold">Emergency override — four-hour access</p>
            <p className="mt-1 text-xs leading-5">
              This action is permanently recorded in the append-only audit log and may be reviewed by your organization.
            </p>
          </div>
        </div>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-700">Clinical justification</span>
          <textarea
            required
            minLength={5}
            rows={4}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Explain why immediate access is necessary for patient care."
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-rose-400 focus:ring-4 focus:ring-rose-500/10"
          />
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-700">Justification code</span>
          <input
            required
            maxLength={50}
            value={justificationCode}
            onChange={(event) => setJustificationCode(event.target.value)}
            placeholder="e.g. UNCONSCIOUS_PATIENT"
            className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-rose-400 focus:ring-4 focus:ring-rose-500/10"
          />
        </label>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
          <button
            type="submit"
            disabled={isSubmitting || !reason.trim() || !justificationCode.trim()}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <KeyRound size={15} />
            {isSubmitting ? 'Recording access…' : 'Confirm emergency access'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function AccessGatePrompt({
  patientId,
  onEmergencyAccess,
}: {
  patientId: number
  onEmergencyAccess?: (access: EmergencyAccess) => void
}) {
  const { hasPermission } = useAuth()
  const [showRequest, setShowRequest] = useState(false)
  const [showEmergency, setShowEmergency] = useState(false)
  const [message, setMessage] = useState('')

  return (
    <>
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
        <div className="flex items-start gap-3">
          <FileLock2 className="mt-0.5 shrink-0 text-amber-800" size={20} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-amber-950">Patient access is not available</p>
            <p className="mt-1 text-sm leading-6 text-amber-900/80">
              This organization needs a local patient link, active consent, or time-limited emergency access before viewing or creating this clinical record.
            </p>
            {message && <p className="mt-3 text-sm font-medium text-emerald-800">{message}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              {hasPermission('patients.access_requests.create') && (
                <SecondaryButton onClick={() => setShowRequest(true)}>
                  <Send size={15} />
                  Request consent
                </SecondaryButton>
              )}
              {hasPermission('patients.emergency_access') && (
                <button
                  type="button"
                  onClick={() => setShowEmergency(true)}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800"
                >
                  <Clock3 size={15} />
                  Break-the-Glass
                </button>
              )}
              {!hasPermission('patients.access_requests.create') && !hasPermission('patients.emergency_access') && (
                <p className="text-xs text-amber-900">
                  Your role cannot request or override access. Contact an organization administrator.
                </p>
              )}
            </div>
          </div>
        </div>
      </section>
      {showRequest && (
        <RequestAccessModal
          patientId={patientId}
          onClose={() => setShowRequest(false)}
          onCreated={() => {
            setShowRequest(false)
            setMessage('Request submitted for review. Access is pending approval.')
          }}
        />
      )}
      {showEmergency && (
        <EmergencyAccessModal
          patientId={patientId}
          onClose={() => setShowEmergency(false)}
          onGranted={(access) => {
            setShowEmergency(false)
            setMessage(`Emergency access is active until ${new Date(access.expires_at).toLocaleTimeString()}.`)
            onEmergencyAccess?.(access)
          }}
        />
      )}
    </>
  )
}
