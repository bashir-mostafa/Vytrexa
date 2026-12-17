import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { CalendarDays, Clock3, Plus, RefreshCw, Search } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/ModernSelect'
import { PatientLookup } from '../../components/PatientLookup'
import { ErrorAlert, Modal, PageHeader, PrimaryButton, SecondaryButton, StatusBadge, SuccessAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import type { MasterPatient } from '../../types/patients'
import type { Encounter, EncounterType } from '../../types/clinical'
import { zonedInput, zonedInputToIso } from '../../utils/zonedDateTime'

type Status = 'scheduled' | 'checked_in' | 'in_progress' | 'completed' | 'cancelled' | 'no_show'
interface Option { id: number; name: string }
interface QueueItem {
  id: number
  patient: number
  patient_name: string
  department: number
  department_name: string
  provider_name: string
  appointment_date: string
  queue_number: number
  status: Status
  checked_in_at: string | null
  started_at: string | null
  completed_at: string | null
  next_statuses: Status[]
  encounter_id: number | null
  can_start_encounter: boolean
}
interface QueueData {
  count: number
  next: string | null
  previous: string | null
  results: QueueItem[]
  date: string
  timezone: string
  counts: Partial<Record<Status, number>>
  departments: Option[]
}
interface AppointmentDetail {
  id: number
  department: number
  provider: number | null
  appointment_date: string
  reason: string
}
const labels: Record<Status, string> = {
  scheduled: 'محجوز', checked_in: 'بانتظار الخدمة', in_progress: 'قيد الخدمة',
  completed: 'مكتمل', cancelled: 'ملغى', no_show: 'لم يحضر',
}
const actions: Record<Status, string> = {
  scheduled: 'حجز', checked_in: 'تسجيل الوصول', in_progress: 'بدء الخدمة',
  completed: 'إكمال الخدمة', cancelled: 'إلغاء الموعد', no_show: 'تسجيل عدم الحضور',
}

export function ReceptionPage() {
  const navigate = useNavigate()
  const { hasPermission } = useAuth()
  const canManage = hasPermission('operations.appointments.manage')
  const [day, setDay] = useState('')
  const [department, setDepartment] = useState('')
  const [status, setStatus] = useState('')
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<QueueData | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [booking, setBooking] = useState(false)
  const [bookingReady, setBookingReady] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [patient, setPatient] = useState<MasterPatient | null>(null)
  const [providers, setProviders] = useState<Option[]>([])
  const [form, setForm] = useState({ department: '', provider: '', date: '', reason: '' })
  const [modalError, setModalError] = useState('')
  const [transition, setTransition] = useState<{ item: QueueItem; target: Status } | null>(null)
  const [transitionReason, setTransitionReason] = useState('')
  const [starting, setStarting] = useState<QueueItem | null>(null)
  const [encounterType, setEncounterType] = useState<EncounterType>('outpatient')
  const sequence = useRef(0)

  const load = useCallback(async (quiet = false) => {
    const current = ++sequence.current
    if (!quiet) setLoading(true)
    try {
      const { data: result } = await apiClient.get<QueueData>('/api/operations/appointments/queue/', {
        params: { date: day || undefined, department: department || undefined, status: status || undefined, search: search || undefined, page },
      })
      if (current === sequence.current) { setData(result); setError('') }
    } catch (requestError) {
      if (current === sequence.current) setError(getApiErrorMessage(requestError))
    } finally { if (current === sequence.current) setLoading(false) }
  }, [day, department, status, search, page])

  useEffect(() => {
    void load()
    const refresh = () => { if (document.visibilityState === 'visible') void load(true) }
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    return () => { ++sequence.current; window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [load])

  function filterSearch(event: FormEvent) {
    event.preventDefault()
    setPage(1); setSearch(input.trim())
  }

  async function openBooking(item?: QueueItem) {
    if (!data) return
    setModalError(''); setPatient(null); setProviders([]); setBookingReady(false)
    setEditing(item?.id ?? null)
    setForm({ department: department || String(data.departments[0]?.id ?? ''), provider: '', date: `${day || data.date}T09:00`, reason: '' })
    setBooking(true); setBusy(true)
    try {
      const options = await apiClient.get<{ providers: Option[] }>('/api/operations/appointments/booking_options/')
      setProviders(options.data.providers)
      if (item) {
        const { data: detail } = await apiClient.get<AppointmentDetail>(`/api/operations/appointments/${item.id}/`)
        setForm({
          department: String(detail.department), provider: detail.provider ? String(detail.provider) : '',
          date: zonedInput(detail.appointment_date, data.timezone), reason: detail.reason,
        })
      }
      setBookingReady(true)
    } catch (requestError) { setModalError(getApiErrorMessage(requestError)) }
    finally { setBusy(false) }
  }

  async function saveBooking(event: FormEvent) {
    event.preventDefault()
    if (!data || !bookingReady || (!editing && !patient)) return
    setBusy(true); setModalError('')
    try {
      const payload = {
        department: Number(form.department), provider: form.provider ? Number(form.provider) : null,
        appointment_date: zonedInputToIso(form.date, data.timezone), reason: form.reason.trim(),
        ...(!editing ? { patient: patient!.id } : {}),
      }
      if (editing) await apiClient.patch(`/api/operations/appointments/${editing}/`, payload)
      else await apiClient.post('/api/operations/appointments/', payload)
      setBooking(false); setSuccess(editing ? 'تم تحديث الموعد.' : 'تم حجز الموعد.')
      const selectedDay = form.date.slice(0, 10)
      const sameFilters = (day || data.date) === selectedDay && !status && !search && (!department || department === form.department) && page === 1
      setDay(selectedDay); setPage(1); setStatus(''); setSearch(''); setInput(''); setDepartment(form.department)
      if (sameFilters && day === selectedDay && department === form.department) await load()
    } catch (requestError) {
      setModalError(requestError instanceof Error && !('response' in requestError) ? requestError.message : getApiErrorMessage(requestError))
    } finally { setBusy(false) }
  }

  async function applyTransition(event: FormEvent) {
    event.preventDefault()
    if (!transition) return
    setBusy(true); setModalError('')
    try {
      await apiClient.post(`/api/operations/appointments/${transition.item.id}/transition/`, {
        status: transition.target, reason: transitionReason.trim(),
      })
      setTransition(null); setSuccess('تم تحديث حالة الموعد وتسجيل الوقت.')
      await load()
    } catch (requestError) { setModalError(getApiErrorMessage(requestError)) }
    finally { setBusy(false) }
  }

  async function startEncounter(event: FormEvent) {
    event.preventDefault()
    if (!starting) return
    setBusy(true); setModalError('')
    try {
      const { data: encounter } = await apiClient.post<Encounter>('/api/clinical/encounters/from-appointment/', {
        appointment: starting.id, encounter_type: encounterType,
      })
      setStarting(null)
      navigate(`/clinical/${encounter.id}`)
    } catch (requestError) { setModalError(getApiErrorMessage(requestError)) }
    finally { setBusy(false) }
  }

  function formatTime(value: string) {
    return new Intl.DateTimeFormat('ar', { timeZone: data?.timezone ?? 'UTC', hour: 'numeric', minute: '2-digit' }).format(new Date(value))
  }

  return <main className="space-y-5" dir="rtl">
    <PageHeader eyebrow="تشغيل المنشأة" title="الاستقبال وقائمة الانتظار" description="تابع المواعيد وتسجيل وصول المرضى وبدء الخدمة في القسم الحالي."
      action={canManage && <PrimaryButton disabled={!data || busy} onClick={() => void openBooking()}><Plus size={17} /> حجز موعد</PrimaryButton>} />
    {error && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    <form onSubmit={filterSearch} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="text-sm font-semibold">التاريخ
        <input type="date" value={day || data?.date || ''} onChange={(event) => { setDay(event.target.value); setPage(1) }} className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3" />
      </label>
      <label className="text-sm font-semibold">القسم
        <ModernSelect value={department} onChange={(event) => { setDepartment(event.target.value); setPage(1) }}>
          <option value="">كل الأقسام</option>
          {data?.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </ModernSelect>
      </label>
      <label className="text-sm font-semibold">الحالة
        <ModernSelect value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}>
          <option value="">كل الحالات</option>
          {(Object.keys(labels) as Status[]).map((key) => <option key={key} value={key}>{labels[key]}</option>)}
        </ModernSelect>
      </label>
      <label className="text-sm font-semibold">بحث
        <span className="mt-1 flex gap-2">
          <input value={input} onChange={(event) => setInput(event.target.value)} placeholder="المريض أو رقم الانتظار" className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 px-3 font-normal" />
          <button type="submit" className="rounded-xl bg-teal-700 px-3 text-white" aria-label="بحث"><Search size={17} /></button>
        </span>
      </label>
    </form>
    {data && <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {(Object.keys(labels) as Status[]).map((key) => <button key={key} type="button" onClick={() => { setStatus(status === key ? '' : key); setPage(1) }}
          className={`rounded-2xl border p-4 text-start ${status === key ? 'border-teal-700 bg-teal-50' : 'border-slate-200 bg-white'}`}>
          <span className="block text-xs text-slate-600">{labels[key]}</span>
          <span className="mt-1 block text-2xl font-bold text-slate-900">{data.counts[key] ?? 0}</span>
        </button>)}
      </div>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm text-slate-500"><CalendarDays size={16} /> {data.date} · {data.timezone}</p>
          <SecondaryButton onClick={() => void load()}><RefreshCw size={15} /> تحديث</SecondaryButton>
        </div>
        {!loading && !data.results.length && <p className="rounded-xl border bg-white p-5 text-sm text-slate-600">لا توجد مواعيد مطابقة.</p>}
        {data.results.map((item) => <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="rounded-xl bg-teal-50 px-3 py-2 font-bold text-teal-800">#{item.queue_number}</span>
              <div><h2 className="font-bold text-slate-900">{item.patient_name}</h2><p className="text-sm text-slate-500">{item.department_name}{item.provider_name ? ` · ${item.provider_name}` : ''}</p></div>
            </div>
            <StatusBadge value={item.status} />
          </div>
          <p className="mt-3 flex items-center gap-2 text-xs text-slate-500"><Clock3 size={14} /> الموعد {formatTime(item.appointment_date)}
            {item.checked_in_at ? ` · الوصول ${formatTime(item.checked_in_at)}` : ''}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {item.encounter_id && <Link to={`/clinical/${item.encounter_id}`} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">فتح الزيارة السريرية</Link>}
            {!item.encounter_id && item.can_start_encounter && (item.status === 'checked_in' || item.status === 'in_progress') &&
              <PrimaryButton onClick={() => { setStarting(item); setEncounterType('outpatient'); setModalError('') }}>
                {item.status === 'checked_in' ? 'بدء الخدمة وفتح الزيارة' : 'فتح زيارة سريرية'}
              </PrimaryButton>}
            {canManage && item.next_statuses.filter((target) =>
              !(target === 'in_progress' && item.can_start_encounter) &&
              !(item.encounter_id && item.status === 'in_progress' && (target === 'completed' || target === 'cancelled')) &&
              (target !== 'no_show' || new Date(item.appointment_date).getTime() <= Date.now())
            ).map((target) => <SecondaryButton key={target} onClick={() => {
              setTransition({ item, target }); setTransitionReason(''); setModalError('')
            }}>{actions[target]}</SecondaryButton>)}
            {canManage && item.status === 'scheduled' && <SecondaryButton onClick={() => void openBooking(item)}>تعديل الموعد</SecondaryButton>}
          </div>
        </article>)}
        <div className="flex items-center justify-between">
          <span className="text-sm text-slate-500">صفحة {page} · {data.count} موعد</span>
          <div className="flex gap-2"><SecondaryButton disabled={!data.previous || loading} onClick={() => setPage((value) => value - 1)}>السابق</SecondaryButton>
            <SecondaryButton disabled={!data.next || loading} onClick={() => setPage((value) => value + 1)}>التالي</SecondaryButton></div>
        </div>
      </section>
    </>}
    {loading && <p className="text-sm text-slate-500">جارٍ تحميل القائمة…</p>}
    {booking && data && <Modal title={editing ? 'تعديل الموعد' : 'حجز موعد'} onClose={() => { if (!busy) setBooking(false) }}>
      <form className="space-y-4" onSubmit={(event) => void saveBooking(event)}>
        {!editing && <PatientLookup selected={patient} onSelect={setPatient} />}
        <label className="block text-sm font-semibold">القسم
          <ModernSelect required value={form.department} onChange={(event) => setForm({ ...form, department: event.target.value })}>
            <option value="">اختر القسم</option>{data.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </ModernSelect>
        </label>
        <label className="block text-sm font-semibold">مقدم الرعاية
          <ModernSelect value={form.provider} onChange={(event) => setForm({ ...form, provider: event.target.value })}>
            <option value="">غير محدد</option>{providers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </ModernSelect>
        </label>
        <label className="block text-sm font-semibold">تاريخ ووقت الموعد · {data.timezone}
          <input type="datetime-local" required value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })}
            className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3" />
        </label>
        <label className="block text-sm font-semibold">سبب الموعد
          <textarea maxLength={500} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })}
            className="mt-1 w-full rounded-xl border border-slate-200 p-3" />
        </label>
        {modalError && <ErrorAlert>{modalError}</ErrorAlert>}
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={busy || !bookingReady || (!editing && !patient) || !form.department}>حفظ الموعد</PrimaryButton>
          <SecondaryButton disabled={busy} onClick={() => setBooking(false)}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
    {starting && <Modal title="فتح زيارة سريرية" onClose={() => { if (!busy) setStarting(null) }}>
      <form className="space-y-4" onSubmit={(event) => void startEncounter(event)}>
        <p className="text-sm text-slate-600">المريض {starting.patient_name} · {starting.department_name}</p>
        <label className="block text-sm font-semibold">نوع الزيارة
          <ModernSelect value={encounterType} onChange={(event) => setEncounterType(event.target.value as EncounterType)}>
            <option value="outpatient">عيادات خارجية</option>
            <option value="emergency">طوارئ</option>
            <option value="inpatient">تنويم</option>
            <option value="telehealth">رعاية عن بعد</option>
          </ModernSelect>
        </label>
        {modalError && <ErrorAlert>{modalError}</ErrorAlert>}
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={busy}>فتح الزيارة</PrimaryButton>
          <SecondaryButton disabled={busy} onClick={() => setStarting(null)}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
    {transition && <Modal title={actions[transition.target]} onClose={() => { if (!busy) setTransition(null) }}>
      <form className="space-y-4" onSubmit={(event) => void applyTransition(event)}>
        <p className="text-sm text-slate-600">تأكيد تحديث موعد {transition.item.patient_name} إلى {labels[transition.target]}.</p>
        {(transition.target === 'cancelled' || transition.target === 'no_show') && <label className="block text-sm font-semibold">السبب (اختياري)
          <textarea maxLength={500} value={transitionReason} onChange={(event) => setTransitionReason(event.target.value)} className="mt-1 w-full rounded-xl border p-3" />
        </label>}
        {modalError && <ErrorAlert>{modalError}</ErrorAlert>}
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={busy}>تأكيد</PrimaryButton>
          <SecondaryButton disabled={busy} onClick={() => setTransition(null)}>تراجع</SecondaryButton></div>
      </form>
    </Modal>}
  </main>
}
