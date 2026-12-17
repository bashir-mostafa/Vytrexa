import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/ModernSelect'
import { ErrorAlert, Modal, PageHeader, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
import { accessScopes } from '../../config/accessScopes'
import { formatDateTime } from '../../utils/format'

type Section = 'requests' | 'consents' | 'emergency' | 'access'
interface PrivacyRow {
  id: number
  patient_id: number
  patient_name: string
  status?: string
  organization?: string
  created_at: string
  expires_at?: string | null
  scope?: Record<string, boolean>
  reason?: string
  resource?: string
  basis?: string
  can_review_here?: boolean
  can_revoke?: boolean
}
interface PrivacyPage {
  count: number
  next: string | null
  previous: string | null
  results: PrivacyRow[]
}

const sectionLabels: Record<Section, string> = {
  requests: 'طلبات الوصول', consents: 'الموافقات', emergency: 'الوصول الطارئ', access: 'سجل الوصول',
}
const statusLabels: Record<string, string> = {
  pending: 'بانتظار القرار', approved: 'مقبول', rejected: 'مرفوض',
  active: 'نشط', revoked: 'ملغى', expired: 'منتهٍ',
}
const basisLabels: Record<string, string> = {
  local: 'رعاية محلية', consent: 'موافقة', emergency: 'طوارئ', identity: 'عرض الهوية',
  facility_record: 'سجل المنشأة', unknown: 'غير محدد',
}
const resourceLabels: Record<string, string> = {
  encounter: 'زيارة سريرية', diagnosis: 'تشخيص', prescription: 'وصفة',
  clinical_order: 'طلب سريري', lab_result: 'نتيجة مخبرية', medication_dispense: 'صرف دواء',
  patient_identity: 'بيانات المريض', ai_summary: 'تلخيص ذكي', appointment: 'موعد',
  invoice: 'فاتورة', bed_admission: 'إقامة',
}
const filters: Record<Section, string[]> = {
  requests: ['pending', 'approved', 'rejected', 'expired'],
  consents: ['active', 'revoked', 'expired'],
  emergency: ['active', 'revoked', 'expired'], access: [],
}

export function FacilityPrivacyPage() {
  const [sections, setSections] = useState<Section[]>([])
  const [section, setSection] = useState<Section>('requests')
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('')
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [data, setData] = useState<PrivacyPage | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(true)
  const [revoking, setRevoking] = useState<{ section: 'consents' | 'emergency'; row: PrivacyRow } | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const loadSequence = useRef(0)

  useEffect(() => {
    let active = true
    apiClient.get<{ sections: Section[] }>('/api/patients/facility-privacy/')
      .then(({ data: result }) => {
        if (active) { setSections(result.sections); setSection(result.sections[0]) }
      })
      .catch((requestError) => { if (active) { setError(getApiErrorMessage(requestError)); setLoading(false) } })
    return () => { active = false }
  }, [])

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current
    setLoading(true); setError('')
    try {
      const { data: result } = await apiClient.get<PrivacyPage>('/api/patients/facility-privacy/', {
        params: { section, page, status: status || undefined, search: search || undefined },
      })
      if (sequence === loadSequence.current) setData(result)
    } catch (requestError) {
      if (sequence === loadSequence.current) { setError(getApiErrorMessage(requestError)); setData(null) }
    } finally { if (sequence === loadSequence.current) setLoading(false) }
  }, [section, page, status, search])

  useEffect(() => { if (sections.length) void load() }, [sections, load])

  function changeSection(value: Section) {
    setSection(value); setPage(1); setStatus(''); setSearch(''); setInput(''); setData(null); setSuccess('')
  }
  function submitSearch(event: FormEvent) {
    event.preventDefault()
    setPage(1); setSearch(input.trim())
  }
  async function revoke(event: FormEvent) {
    event.preventDefault()
    if (!revoking || !reason.trim()) return
    setBusy(true); setError(''); setSuccess('')
    try {
      const resource = revoking.section === 'consents' ? 'consents' : 'emergency-access'
      await apiClient.post(`/api/patients/${resource}/${revoking.row.id}/revoke/`, { reason: reason.trim() })
      setRevoking(null); setReason(''); setSuccess('تم الإلغاء وتسجيل السبب في سجل التدقيق.')
      await load()
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setBusy(false) }
  }

  return <main className="space-y-5" dir="rtl">
    <PageHeader eyebrow="إدارة المنشأة" title="خصوصية المنشأة والموافقات"
      description="متابعة طلبات الوصول والموافقات والوصول الطارئ ضمن المنشأة الحالية حسب صلاحياتك." />
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="أقسام الخصوصية">
      {sections.map((key) => <button key={key} type="button" role="tab" aria-selected={section === key}
        onClick={() => changeSection(key)}
        className={`rounded-xl border px-4 py-2 text-sm font-semibold ${section === key ? 'border-teal-700 bg-teal-50 text-teal-800' : 'border-slate-200 bg-white text-slate-600'}`}>
        {sectionLabels[key]}</button>)}
    </div>
    {error && !revoking && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    {sections.length > 0 && <>
      <form onSubmit={submitSearch} className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <label className="min-w-48 flex-1 text-sm font-semibold">البحث عن مريض
          <input value={input} onChange={(event) => setInput(event.target.value)} placeholder="الاسم أو الرقم الوطني"
            className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3 font-normal" />
        </label>
        {filters[section].length > 0 && <label className="min-w-40 text-sm font-semibold">الحالة
          <ModernSelect value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}>
            <option value="">كل الحالات</option>
            {filters[section].map((key) => <option key={key} value={key}>{statusLabels[key]}</option>)}
          </ModernSelect>
        </label>}
        <PrimaryButton type="submit">بحث</PrimaryButton>
      </form>
      {loading && <p className="text-sm text-slate-500">جارٍ تحميل السجلات…</p>}
      {!loading && data && <>
        <p className="text-sm text-slate-500">{data.count} سجل</p>
        {!data.results.length && <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">لا توجد سجلات مطابقة.</p>}
        {data.results.map((row) => <article key={row.id} className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-slate-900">{row.patient_name}</h2>
            {row.status && <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700">{statusLabels[row.status] ?? row.status}</span>}
          </div>
          {row.organization && <p className="text-sm text-slate-600">المنشأة المعنية · {row.organization}</p>}
          {row.resource && <p className="text-sm text-slate-600">{resourceLabels[row.resource] ?? 'سجل صحي'} · {basisLabels[row.basis ?? ''] ?? 'غير محدد'}</p>}
          {row.reason && <p className="text-sm leading-6 text-slate-600">{row.reason}</p>}
          {row.scope && <div className="flex flex-wrap gap-1">
            {Object.entries(row.scope).filter(([, value]) => value).map(([key]) => <span key={key} className="rounded-lg bg-teal-50 px-2 py-1 text-xs text-teal-800">
              {accessScopes.find(([scope]) => scope === key)?.[1] ?? (key === 'all' ? 'كل السجلات' : 'نطاق سابق')}
            </span>)}
          </div>}
          <p className="text-xs text-slate-500">{formatDateTime(row.created_at)}{row.expires_at ? ` · الانتهاء ${formatDateTime(row.expires_at)}` : ''}</p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link to={`/patients/${row.patient_id}`} className="text-sm font-semibold text-teal-700">
              {row.can_review_here ? 'مراجعة الطلب في ملف المريض' : 'فتح ملف المريض'}
            </Link>
            {row.can_revoke && (section === 'consents' || section === 'emergency') && <button type="button"
              onClick={() => { setRevoking({ section, row }); setReason(''); setError('') }}
              className="text-sm font-semibold text-rose-700">إلغاء الإذن</button>}
          </div>
        </article>)}
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-slate-500">صفحة {page}</span>
          <div className="flex gap-2">
            <SecondaryButton disabled={!data.previous} onClick={() => setPage((value) => value - 1)}>السابق</SecondaryButton>
            <SecondaryButton disabled={!data.next} onClick={() => setPage((value) => value + 1)}>التالي</SecondaryButton>
          </div>
        </div>
      </>}
    </>}
    {revoking && <Modal title="تأكيد إلغاء الإذن" onClose={() => { if (!busy) { setRevoking(null); setError('') } }}>
      <form onSubmit={(event) => void revoke(event)} className="space-y-4">
        <p className="text-sm text-slate-600">سيُلغى الإذن المحدد للمريض {revoking.row.patient_name} ويُسجّل السبب في التدقيق.</p>
        <label className="block text-sm font-semibold">سبب الإلغاء
          <textarea required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 p-3 font-normal" />
        </label>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div className="flex gap-2">
          <PrimaryButton type="submit" disabled={busy || !reason.trim()}><ShieldCheck size={16} /> تأكيد الإلغاء</PrimaryButton>
          <SecondaryButton disabled={busy} onClick={() => setRevoking(null)}>تراجع</SecondaryButton>
        </div>
      </form>
    </Modal>}
  </main>
}
