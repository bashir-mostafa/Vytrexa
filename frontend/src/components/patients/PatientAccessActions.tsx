import { AlertTriangle, Clock3, FileLock2, KeyRound, Send } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { accessScopes } from '../../config/accessScopes'
import type { AccessRequest, EmergencyAccess } from '../../types/patients'
import {
  ErrorAlert,
  Modal,
  PrimaryButton,
  SecondaryButton,
} from '../OperationalUI'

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
  const [scopes, setScopes] = useState<string[]>([])
  const [expiry, setExpiry] = useState('')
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
        requested_scope: Object.fromEntries(scopes.map((scope) => [scope, true])),
        requested_expires_at: expiry ? new Date(expiry).toISOString() : null,
      })
      onCreated(response.data)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Modal title="طلب الوصول من منشأة أخرى" onClose={onClose}>
      <form className="space-y-5" onSubmit={(event) => void submit(event)}>
        <p className="text-sm leading-6 text-slate-600">
          حدّد السجلات اللازمة للرعاية. يراجع المريض الطلب من حسابه إن كان مرتبطًا بالبوابة، وإلا تراجع المنشأة المرتبطة موافقته المسجلة.
        </p>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-700">سبب سريري</span>
          <textarea
            required
            minLength={5}
            rows={4}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="وضّح الغرض من الرعاية والسجلات المطلوبة."
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
          />
        </label>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-slate-700">السجلات المطلوبة</legend>
          <div className="flex flex-wrap gap-2">
            {accessScopes.map(([scope, label]) => <button key={scope} type="button" aria-pressed={scopes.includes(scope)}
              onClick={() => setScopes((previous) => previous.includes(scope) ? previous.filter((item) => item !== scope) : [...previous, scope])}
              className={`rounded-xl border px-3 py-2 text-sm font-medium ${scopes.includes(scope) ? 'border-teal-600 bg-teal-50 text-teal-800' : 'border-slate-200 text-slate-600'}`}>{label}</button>)}
          </div>
        </fieldset>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-700">انتهاء الوصول المطلوب</span>
          <input type="datetime-local" value={expiry} onChange={(event) => setExpiry(event.target.value)} className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" />
          <span className="mt-1 block text-xs text-slate-500">تركه فارغًا يعني طلب وصول دون تاريخ انتهاء.</span>
        </label>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryButton onClick={onClose}>إلغاء</SecondaryButton>
          <PrimaryButton type="submit" disabled={isSubmitting || !reason.trim() || scopes.length === 0}>
            <Send size={15} />
            {isSubmitting ? 'جارٍ الإرسال…' : 'إرسال الطلب'}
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
    <Modal title="وصول الطوارئ الاستثنائي" onClose={onClose}>
      <form className="space-y-5" onSubmit={(event) => void submit(event)}>
        <div className="flex gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-900">
          <AlertTriangle className="mt-0.5 shrink-0" size={19} aria-hidden="true" />
          <div>
            <p className="text-sm font-bold">تجاوز طارئ — وصول لمدة أربع ساعات</p>
            <p className="mt-1 text-xs leading-5">
              يُسجَّل هذا الإجراء نهائيًا في سجل التدقيق غير القابل للتعديل، وقد تراجعه منشأتك.
            </p>
          </div>
        </div>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-700">المبرر السريري</span>
          <textarea
            required
            minLength={5}
            rows={4}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="وضّح سبب الحاجة إلى الوصول الفوري لرعاية المريض."
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-rose-400 focus:ring-4 focus:ring-rose-500/10"
          />
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-700">رمز المبرر</span>
          <input
            required
            maxLength={50}
            value={justificationCode}
            onChange={(event) => setJustificationCode(event.target.value)}
            placeholder="مثال: UNCONSCIOUS_PATIENT"
            className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-rose-400 focus:ring-4 focus:ring-rose-500/10"
          />
        </label>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryButton onClick={onClose}>إلغاء</SecondaryButton>
          <button
            type="submit"
            disabled={isSubmitting || !reason.trim() || !justificationCode.trim()}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <KeyRound size={15} />
            {isSubmitting ? 'جارٍ تسجيل الوصول…' : 'تأكيد وصول الطوارئ'}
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
            <p className="font-semibold text-amber-950">الوصول إلى بيانات المريض غير متاح</p>
            <p className="mt-1 text-sm leading-6 text-amber-900/80">
              تحتاج هذه المنشأة إلى ربط محلي بالمريض أو إذن نشط أو وصول طارئ محدد المدة قبل عرض هذا السجل السريري أو إنشائه.
            </p>
            {message && <p className="mt-3 text-sm font-medium text-emerald-800">{message}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              {hasPermission('patients.access_requests.create') && (
                <SecondaryButton onClick={() => setShowRequest(true)}>
                  <Send size={15} />
                  طلب الإذن
                </SecondaryButton>
              )}
              {hasPermission('patients.emergency_access') && (
                <button
                  type="button"
                  onClick={() => setShowEmergency(true)}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800"
                >
                  <Clock3 size={15} />
                  وصول الطوارئ الاستثنائي
                </button>
              )}
              {!hasPermission('patients.access_requests.create') && !hasPermission('patients.emergency_access') && (
                <p className="text-xs text-amber-900">
                  لا يسمح دورك بطلب الوصول أو تجاوزه. تواصل مع مسؤول المنشأة.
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
            setMessage('أُرسل الطلب للمراجعة، والوصول بانتظار الموافقة.')
          }}
        />
      )}
      {showEmergency && (
        <EmergencyAccessModal
          patientId={patientId}
          onClose={() => setShowEmergency(false)}
          onGranted={(access) => {
            setShowEmergency(false)
            setMessage(`الوصول الطارئ نشط حتى ${new Date(access.expires_at).toLocaleTimeString('ar')}.`)
            onEmergencyAccess?.(access)
          }}
        />
      )}
    </>
  )
}
