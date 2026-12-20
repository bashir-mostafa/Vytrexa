import { LoadingState } from '../../components/OperationalUI'
import { useCallback, useEffect, useState } from 'react'
import { Bell, Check, CheckCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ErrorAlert, SecondaryButton } from '../../components/OperationalUI'
import { notifyPatientNotificationsChanged } from '../../hooks/usePatientNotifications'
import { formatDateTime } from '../../utils/format'

interface Notification {
  id: number
  organization: string
  created_at: string
  read_at: string | null
}

interface NotificationPage {
  count: number
  next: string | null
  previous: string | null
  unread_count: number
  results: Notification[]
}

export function PatientNotificationsPage() {
  const [page, setPage] = useState(1)
  const [data, setData] = useState<NotificationPage | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const { data: result } = await apiClient.get<NotificationPage>('/api/patients/portal/notifications/', { params: { page } })
      setData(result)
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setLoading(false) }
  }, [page])

  useEffect(() => { void load() }, [load])

  async function markRead(id?: number) {
    setBusy(true); setError('')
    try {
      await apiClient.post(`/api/patients/portal/notifications/${id ? `${id}/read/` : 'read-all/'}`, {})
      notifyPatientNotificationsChanged()
      await load()
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setBusy(false) }
  }

  return <main className="mx-auto max-w-5xl space-y-5 p-4 sm:p-7" dir="rtl">
    <Link to="/patient-portal" className="text-sm font-semibold text-teal-700">العودة إلى بوابة المريض</Link>
    <header className="rounded-2xl border border-teal-100 bg-teal-50 p-6">
      <Bell size={27} className="mb-3 text-teal-700" />
      <h1 className="text-2xl font-bold text-slate-900">تنبيهات الوصول</h1>
      <p className="mt-2 text-sm leading-7 text-slate-700">يصلك تنبيه عند أول وصول سريري مسجّل من كل منشأة إلى ملفك الصحي.</p>
      <Link to="/patient-portal/history" className="mt-3 inline-flex text-sm font-semibold text-teal-700">عرض سجل الوصول التفصيلي</Link>
    </header>
    {error && <ErrorAlert>{error}</ErrorAlert>}
    {loading && <LoadingState label="جارٍ تحميل التنبيهات…" />}
    {!loading && data && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-slate-700">{data.unread_count} تنبيه غير مقروء</p>
        <SecondaryButton disabled={busy || !data.unread_count} onClick={() => void markRead()}><CheckCheck size={16} /> قراءة الكل</SecondaryButton>
      </div>
      {!data.results.length && <p className="rounded-xl border bg-white p-5 text-sm text-slate-600">لا توجد تنبيهات وصول مسجلة.</p>}
      {data.results.map((item) => <article key={item.id} className={`space-y-2 rounded-2xl border p-5 ${item.read_at ? 'border-slate-200 bg-white' : 'border-teal-200 bg-teal-50'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-900">{item.organization}</h2>
          <span className="rounded-lg bg-white px-2 py-1 text-xs text-slate-600">{item.read_at ? 'مقروء' : 'جديد'}</span>
        </div>
        <p className="text-sm text-slate-700">تم تسجيل أول وصول سريري من هذه المنشأة إلى ملفك.</p>
        <time dateTime={item.created_at} className="block text-xs text-slate-500">{formatDateTime(item.created_at)}</time>
        {!item.read_at && <SecondaryButton disabled={busy} onClick={() => void markRead(item.id)}><Check size={15} /> تحديد كمقروء</SecondaryButton>}
      </article>)}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-slate-600">صفحة {page} · {data.count} تنبيه</span>
        <div className="flex gap-2">
          <SecondaryButton disabled={!data.previous || busy} onClick={() => setPage((value) => value - 1)}>السابق</SecondaryButton>
          <SecondaryButton disabled={!data.next || busy} onClick={() => setPage((value) => value + 1)}>التالي</SecondaryButton>
        </div>
      </div>
    </>}
  </main>
}
