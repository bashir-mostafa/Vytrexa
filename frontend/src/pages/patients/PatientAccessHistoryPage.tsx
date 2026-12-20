import { LoadingState } from '../../components/OperationalUI'
import { SearchInput } from '../../components/forms/SearchInput'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, History, Search } from 'lucide-react'
import { Link } from 'react-router-dom'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ErrorAlert, SecondaryButton } from '../../components/OperationalUI'
import { formatDateTime } from '../../utils/format'

interface AccessEvent {
  id: number
  organization: string
  resource: string
  operation: string
  basis: string
  reason: string
  occurred_at: string
}

interface HistoryPage {
  count: number
  next: string | null
  previous: string | null
  results: AccessEvent[]
}

const resources: Record<string, string> = {
  encounter: 'زيارة سريرية', diagnosis: 'تشخيص', prescription: 'وصفة طبية',
  clinical_order: 'طلب سريري', lab_result: 'نتيجة مخبرية',
  medication_dispense: 'صرف دواء', patient_identity: 'بيانات المريض',
  ai_summary: 'تلخيص بمساعدة الذكاء الاصطناعي', appointment: 'موعد',
  invoice: 'فاتورة', bed_admission: 'إقامة في المنشأة',
}
const bases: Record<string, string> = {
  local: 'رعاية داخل المنشأة المرتبطة', consent: 'موافقة مشاركة',
  emergency: 'وصول طارئ', identity: 'عرض بيانات المريض', unknown: 'غير محدد',
  facility_record: 'سجل تابع للمنشأة',
}

export function PatientAccessHistoryPage() {
  const [data, setData] = useState<HistoryPage | null>(null)
  const [page, setPage] = useState(1)
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    setLoading(true); setError('')
    apiClient.get<HistoryPage>('/api/patients/portal/access-history/', { params: { page, search } })
      .then(({ data: result }) => { if (active) setData(result) })
      .catch((requestError) => { if (active) setError(getApiErrorMessage(requestError)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [page, search])

  function submit(event: FormEvent) {
    event.preventDefault()
    setPage(1); setSearch(input.trim())
  }

  return <main className="mx-auto max-w-5xl space-y-5 p-4 sm:p-7" dir="rtl">
    <Link to="/patient-portal" className="inline-flex items-center gap-2 text-sm font-semibold text-teal-700">
      <ArrowRight size={16} /> العودة إلى بوابة المريض
    </Link>
    <header className="rounded-2xl border border-teal-100 bg-teal-50 p-6">
      <History size={27} className="mb-3 text-teal-700" />
      <h1 className="text-2xl font-bold text-slate-900">سجل الوصول إلى ملفي الصحي</h1>
      <p className="mt-2 text-sm leading-7 text-slate-700">تعرف على المنشآت التي عرضت سجلاتك، ووقت العرض وأساسه. يظهر سبب طلب الإذن أو الوصول الطارئ عندما يكون مسجلًا.</p>
    </header>
    <form onSubmit={submit} className="flex gap-2">
      <SearchInput value={input} onChange={(event) => setInput(event.target.value)} placeholder="ابحث باسم المنشأة" aria-label="البحث باسم المنشأة"
        className="flex-1" />
      <button type="submit" className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white"><Search size={16} /> بحث</button>
    </form>
    {error && <ErrorAlert>{error}</ErrorAlert>}
    {loading && <LoadingState label="جارٍ تحميل السجل…" />}
    {!loading && !error && data && <>
      {!data.results.length && <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">لا توجد أحداث وصول مسجلة ضمن النتائج.</p>}
      {data.results.map((event) => <article key={event.id} className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-900">{event.organization}</h2>
          <time dateTime={event.occurred_at} className="text-xs text-slate-500">{formatDateTime(event.occurred_at)}</time>
        </div>
        <p className="text-sm text-slate-700">{resources[event.resource] ?? 'سجل صحي'} · {bases[event.basis] ?? 'غير محدد'}</p>
        <p className="text-sm text-slate-500">{event.reason ? `${event.basis === 'emergency' ? 'مبرر الطوارئ' : 'سبب طلب الإذن'} · ${event.reason}` : 'لم يُسجَّل سبب تفصيلي.'}</p>
      </article>)}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-slate-600">صفحة {page} · {data.count} حدث</span>
        <div className="flex gap-2">
          <SecondaryButton disabled={!data.previous} onClick={() => setPage((value) => value - 1)}>السابق</SecondaryButton>
          <SecondaryButton disabled={!data.next} onClick={() => setPage((value) => value + 1)}>التالي</SecondaryButton>
        </div>
      </div>
    </>}
    <p className="text-xs leading-6 text-slate-500">يبدأ السجل من وقت تفعيل هذه الميزة. تُجمع قراءة القائمة الواحدة في حدث واحد لكل مريض.</p>
  </main>
}
