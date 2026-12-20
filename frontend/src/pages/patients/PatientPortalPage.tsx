import { LoadingState } from '../../components/OperationalUI'
import { useCallback, useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ConfirmationDialog, ErrorAlert, Modal, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
import { accessScopes } from '../../config/accessScopes'
import { formatDateTime } from '../../utils/format'

interface PortalRequest {
  id: number
  organization: string
  reason: string
  scope: Record<string, boolean>
  access_expires_at: string | null
  expires_at: string | null
  status: string
  created_at: string
}

interface PortalConsent {
  id: number
  organization: string
  scope: Record<string, boolean>
  status: string
  expires_at: string | null
  granted_at: string
}

interface PortalData {
  requests: PortalRequest[]
  consents: PortalConsent[]
  requests_have_next: boolean
  consents_have_next: boolean
}

const statusLabels: Record<string, string> = {
  pending: 'بانتظار قرارك', approved: 'تمت الموافقة', rejected: 'مرفوض',
  expired: 'منتهٍ', active: 'نشط', revoked: 'ملغى',
}

function scopeLabel(scope: string) {
  return accessScopes.find(([key]) => key === scope)?.[1] ?? scope
}

export function PatientPortalPage() {
  const [data, setData] = useState<PortalData | null>(null)
  const [requestPage, setRequestPage] = useState(1)
  const [consentPage, setConsentPage] = useState(1)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [review, setReview] = useState<PortalRequest | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [confirmation, setConfirmation] = useState<{ kind: 'reject' | 'revoke'; id: number; name: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await apiClient.get<PortalData>('/api/patients/portal/', {
        params: { request_page: requestPage, consent_page: consentPage },
      })
      setData(response.data)
      setError('')
    } catch (loadError) {
      setError(getApiErrorMessage(loadError))
    }
  }, [requestPage, consentPage])

  useEffect(() => { void load() }, [load])

  async function approve() {
    if (!review || !selected.length) return
    setBusy(true); setError(''); setSuccess('')
    try {
      await apiClient.post(`/api/patients/portal/requests/${review.id}/decision/`, {
        decision: 'approve', scope: Object.fromEntries(selected.map((key) => [key, true])),
      })
      setReview(null)
      setSuccess('تم تسجيل موافقتك على السجلات المحددة.')
      await load()
    } catch (actionError) { setError(getApiErrorMessage(actionError)) }
    finally { setBusy(false) }
  }

  async function confirmAction() {
    if (!confirmation) return
    setBusy(true); setError(''); setSuccess('')
    try {
      if (confirmation.kind === 'reject') {
        await apiClient.post(`/api/patients/portal/requests/${confirmation.id}/decision/`, { decision: 'reject' })
      } else {
        await apiClient.post(`/api/patients/portal/consents/${confirmation.id}/revoke/`, {})
      }
      setConfirmation(null)
      setSuccess('تم تسجيل قرارك.')
      await load()
    } catch (actionError) { setError(getApiErrorMessage(actionError)) }
    finally { setBusy(false) }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-7" dir="rtl">
      <header className="rounded-2xl border border-teal-100 bg-teal-50 p-6">
        <ShieldCheck className="mb-3 text-teal-700" size={28} />
        <h1 className="text-2xl font-bold text-slate-900">بوابة المريض والموافقات</h1>
        <p className="mt-2 text-sm leading-7 text-slate-700">راجع طلبات المنشآت للاطلاع على سجلاتك، وحدد ما تسمح بمشاركته. يمكنك سحب الموافقة النشطة في أي وقت.</p>
        <Link to="/patient-portal/history" className="mt-3 inline-flex rounded-xl bg-white px-3 py-2 text-sm font-semibold text-teal-800">عرض سجل الوصول إلى ملفي</Link>
        <Link to="/patient-portal/notifications" className="ms-2 mt-3 inline-flex rounded-xl bg-white px-3 py-2 text-sm font-semibold text-teal-800">تنبيهات الوصول</Link>
      </header>
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {!data && !error && <LoadingState label="جارٍ تحميل الطلبات…" />}
      {data && <>
        <section className="space-y-3">
          <h2 className="text-xl font-bold text-slate-900">طلبات الوصول</h2>
          {!data.requests.length && <p className="rounded-xl bg-white p-4 text-slate-600">لا توجد طلبات وصول.</p>}
          {data.requests.map((item) => <article key={item.id} className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-slate-900">{item.organization}</h3>
              <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700">{statusLabels[item.status] ?? item.status}</span>
            </div>
            <p className="text-sm text-slate-700">{item.reason}</p>
            <p className="text-sm text-slate-600">السجلات المطلوبة: {Object.keys(item.scope).filter((key) => item.scope[key]).map(scopeLabel).join('، ') || 'لم يحدد نطاق'}</p>
            {item.status === 'pending' && !Object.values(item.scope).some(Boolean) && <p className="text-xs text-amber-700">هذا الطلب قديم ولم يحدد السجلات. اطلب من المنشأة إرسال طلب جديد محدد النطاق.</p>}
            <p className="text-xs text-slate-500">تاريخ الطلب {formatDateTime(item.created_at)} · انتهاء الوصول {item.access_expires_at ? formatDateTime(item.access_expires_at) : 'دون تاريخ محدد'}</p>
            {item.status === 'pending' && <div className="flex gap-2 pt-2">
              <PrimaryButton disabled={!Object.values(item.scope).some(Boolean)} onClick={() => {
                setSelected(Object.keys(item.scope).filter((key) => item.scope[key])); setReview(item); setError('')
              }}>مراجعة الموافقة</PrimaryButton>
              <SecondaryButton onClick={() => setConfirmation({ kind: 'reject', id: item.id, name: item.organization })}>رفض</SecondaryButton>
            </div>}
          </article>)}
          <div className="flex items-center gap-3">
            <SecondaryButton disabled={requestPage === 1} onClick={() => setRequestPage((page) => page - 1)}>السابق</SecondaryButton>
            <span className="text-sm">صفحة {requestPage}</span>
            <SecondaryButton disabled={!data.requests_have_next} onClick={() => setRequestPage((page) => page + 1)}>التالي</SecondaryButton>
          </div>
        </section>
        <section className="space-y-3">
          <h2 className="text-xl font-bold text-slate-900">الموافقات المسجلة</h2>
          {!data.consents.length && <p className="rounded-xl bg-white p-4 text-slate-600">لا توجد موافقات مسجلة.</p>}
          {data.consents.map((item) => <article key={item.id} className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-slate-900">{item.organization}</h3>
              <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700">{statusLabels[item.status] ?? item.status}</span>
            </div>
            <p className="text-sm text-slate-600">{Object.keys(item.scope).filter((key) => item.scope[key]).map(scopeLabel).join('، ')}</p>
            <p className="text-xs text-slate-500">تاريخ الموافقة {formatDateTime(item.granted_at)} · الانتهاء {item.expires_at ? formatDateTime(item.expires_at) : 'دون تاريخ محدد'}</p>
            {item.status === 'active' && <SecondaryButton onClick={() => setConfirmation({ kind: 'revoke', id: item.id, name: item.organization })}>سحب الموافقة</SecondaryButton>}
          </article>)}
          <div className="flex items-center gap-3">
            <SecondaryButton disabled={consentPage === 1} onClick={() => setConsentPage((page) => page - 1)}>السابق</SecondaryButton>
            <span className="text-sm">صفحة {consentPage}</span>
            <SecondaryButton disabled={!data.consents_have_next} onClick={() => setConsentPage((page) => page + 1)}>التالي</SecondaryButton>
          </div>
        </section>
      </>}
      {review && <Modal title={`مشاركة السجلات مع ${review.organization}`} onClose={() => setReview(null)}>
        <div className="space-y-4">
          <p className="text-sm text-slate-600">اختر السجلات التي توافق على مشاركتها. انتهاء الوصول {review.access_expires_at ? formatDateTime(review.access_expires_at) : 'دون تاريخ محدد'}.</p>
          <div className="flex flex-wrap gap-2">
            {Object.keys(review.scope).filter((key) => review.scope[key]).map((key) => <button key={key} type="button" aria-pressed={selected.includes(key)}
              className={`rounded-xl border px-3 py-2 text-sm ${selected.includes(key) ? 'border-teal-600 bg-teal-50 text-teal-800' : 'border-slate-200 text-slate-600'}`}
              onClick={() => setSelected((previous) => previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key])}>{scopeLabel(key)}</button>)}
          </div>
          {error && <ErrorAlert>{error}</ErrorAlert>}
          <div className="flex justify-end gap-2">
            <SecondaryButton onClick={() => setReview(null)}>إلغاء</SecondaryButton>
            <PrimaryButton disabled={busy || !selected.length} onClick={() => void approve()}>تأكيد الموافقة</PrimaryButton>
          </div>
        </div>
      </Modal>}
      {confirmation && <ConfirmationDialog
        message={confirmation.kind === 'reject' ? `هل ترفض طلب ${confirmation.name}؟` : `هل تسحب موافقة الوصول الممنوحة لـ ${confirmation.name}؟`}
        confirmLabel="تأكيد" disabled={busy} error={error} onClose={() => setConfirmation(null)} onConfirm={() => void confirmAction()}
      />}
    </main>
  )
}
