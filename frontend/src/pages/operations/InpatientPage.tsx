import { SearchInput } from '../../components/forms/SearchInput'
import { inputClass as input } from '../../components/forms/formStyles'
import { TablePagination, useTablePageSize } from '../../components/tables/TablePagination'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { EmptyState, ErrorAlert, PageHeader, Panel, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import { formatDateTime } from '../../utils/format'

interface Bed { id: number; ward: number; bed_number: string; status: string }
interface Ward { id: number; name: string }
interface Admission { id: number; bed: number; patient: number; encounter: number; admitted_at: string; discharged_at: string | null; discharge_summary?: string }
interface Note { id: number; note_type: string; text: string; measurements: Record<string, unknown>; created_at: string }
interface Movement { id: number; from_bed: number; to_bed: number; reason: string; created_at: string }
interface Page { count: number; results: Admission[] }
interface Stats { beds: Record<string, number>; active_admissions: number; average_stay_hours: number | null }
const labels: Record<string, string> = { available: 'متاح', occupied: 'مشغول', maintenance: 'صيانة', reserved: 'محجوز', cleaning: 'تنظيف', nursing: 'تمريض', physician: 'طبيب' }

export function InpatientPage() {
  const { hasPermission } = useAuth()
  const manage = hasPermission('operations.beds.manage')
  const clinicalRead = hasPermission('clinical.view')
  const clinicalWrite = hasPermission('clinical.create')
  const [rows, setRows] = useState<Admission[]>([])
  const [beds, setBeds] = useState<Bed[]>([])
  const [wards, setWards] = useState<Ward[]>([])
  const [stats, setStats] = useState<Stats | null>(null)
  const [page, setPage] = useState(1)
  const { pageSize, changePageSize } = useTablePageSize(() => setPage(1))
  const [count, setCount] = useState(0)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<Admission | null>(null)
  const [notes, setNotes] = useState<Note[]>([])
  const [movements, setMovements] = useState<Movement[]>([])
  const [bed, setBed] = useState('')
  const [patient, setPatient] = useState('')
  const [encounter, setEncounter] = useState('')
  const [target, setTarget] = useState('')
  const [reason, setReason] = useState('')
  const [summary, setSummary] = useState('')
  const [note, setNote] = useState('')
  const [noteType, setNoteType] = useState('nursing')
  const [measurements, setMeasurements] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const bedName = (id: number) => {
    const b = beds.find((row) => row.id === id)
    return b ? `${wards.find((w) => w.id === b.ward)?.name ?? b.ward} · ${b.bed_number}` : `سرير #${id}`
  }
  const load = useCallback(async () => {
    try {
      const [list, bedList, wardList, metrics] = await Promise.all([
        apiClient.get<Page>('/api/operations/bed-admissions/worklist/', { params: { page, page_size: pageSize, patient: filter } }),
        apiClient.get<Bed[]>('/api/operations/beds/'), apiClient.get<Ward[]>('/api/operations/wards/'),
        apiClient.get<Stats>('/api/operations/bed-admissions/statistics/'),
      ])
      setRows(list.data.results); setCount(list.data.count); setBeds(bedList.data); setWards(wardList.data); setStats(metrics.data)
    } catch (e) { setError(getApiErrorMessage(e)) }
  }, [page, pageSize, filter])
  const selectedId = selected?.id
  const details = useCallback(async () => {
    if (!selectedId) return
    try {
      const [moves, clinical] = await Promise.all([
        apiClient.get<Movement[]>(`/api/operations/bed-admissions/${selectedId}/movements/`),
        clinicalRead ? apiClient.get<Note[]>(`/api/operations/bed-admissions/${selectedId}/notes/`) : Promise.resolve({ data: [] as Note[] }),
      ])
      setMovements(moves.data); setNotes(clinical.data)
    } catch (e) { setError(getApiErrorMessage(e)) }
  }, [selectedId, clinicalRead])
  useEffect(() => { void load() }, [load])
  useEffect(() => { void details() }, [details])
  async function run(action: () => Promise<unknown>, message: string, close = false) {
    setBusy(true); setError(''); setSuccess('')
    try {
      await action(); setSuccess(message); setReason(''); setSummary(''); setNote(''); setMeasurements(''); setTarget('')
      if (close) setSelected(null)
      await load(); if (!close) await details()
    } catch (e) { setError(getApiErrorMessage(e)) }
    finally { setBusy(false) }
  }
  function admit(e: FormEvent) {
    e.preventDefault()
    void run(async () => {
      await apiClient.post('/api/operations/bed-admissions/', { bed: Number(bed), patient: Number(patient), encounter: Number(encounter) })
      setBed(''); setPatient(''); setEncounter('')
    }, 'تم تسجيل التنويم.')
  }
  function addNote(e: FormEvent) {
    e.preventDefault()
    void run(async () => {
      const parsed: unknown = measurements.trim() ? JSON.parse(measurements) : {}
      await apiClient.post(`/api/operations/bed-admissions/${selectedId}/notes/`, { note_type: noteType, text: note, measurements: parsed })
    }, 'تم حفظ الملاحظة.')
  }
  return <div className="space-y-5">
    <PageHeader eyebrow="التشغيل" title="إدارة التنويم" description="القبول ونقل الأسرة ومتابعة الإقامة والخروج." />
    {error && <ErrorAlert>{error}</ErrorAlert>}{success && <SuccessAlert>{success}</SuccessAlert>}
    {stats && <div className="grid gap-3 sm:grid-cols-3">
      {([['الإقامات النشطة', stats.active_admissions], ['الأسرة المتاحة', stats.beds.available ?? 0], ['متوسط الإقامة بالساعات', stats.average_stay_hours ?? '—']] as const).map(([label, value]) =>
        <div key={label} className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-600">{label}</p><p className="text-xl font-bold">{value}</p></div>)}
    </div>}
    {manage && <Panel title="قبول مريض">
      <form className="grid gap-3 sm:grid-cols-3" onSubmit={admit}>
        <label className="text-sm">رقم المريض<input className={input} required type="number" min="1" value={patient} onChange={(e) => setPatient(e.target.value)} /></label>
        <label className="text-sm">رقم الزيارة<input className={input} required type="number" min="1" value={encounter} onChange={(e) => setEncounter(e.target.value)} /></label>
        <label className="text-sm">السرير<ModernSelect className={input} required value={bed} onChange={(e) => setBed(e.target.value)}><option value="">اختر سريراً</option>{beds.filter((b) => b.status === 'available').map((b) => <option key={b.id} value={b.id}>{bedName(b.id)}</option>)}</ModernSelect></label>
        <PrimaryButton disabled={busy} type="submit">تسجيل القبول</PrimaryButton>
      </form>
    </Panel>}
    <Panel title="الإقامات النشطة">
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); setPage(1); setFilter(String(f.get('patient') ?? '')) }}>
        <SearchInput name="patient" className="max-w-48 w-full" placeholder="رقم المريض" defaultValue={search} onChange={(e) => setSearch(e.target.value)} />
        <SecondaryButton type="submit">بحث</SecondaryButton>
      </form>
      {rows.length === 0 ? <EmptyState title="لا توجد إقامات نشطة" description="ستظهر الإقامات هنا بعد القبول." /> : rows.map((r) =>
        <article key={r.id} className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
          <div><p className="font-semibold">مريض #{r.patient} · {bedName(r.bed)}</p><p className="text-xs text-slate-500">زيارة #{r.encounter} · {formatDateTime(r.admitted_at)}</p></div>
          <SecondaryButton onClick={() => { setSelected(r); setNotes([]); setMovements([]); setError('') }}>تفاصيل الإقامة</SecondaryButton>
        </article>)}
      <TablePagination page={page} total={count} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={changePageSize} />
    </Panel>
    {selected && <Panel title={`إقامة المريض #${selected.patient}`}>
      {movements.map((m) => <p key={m.id} className="text-sm">نقل من {bedName(m.from_bed)} إلى {bedName(m.to_bed)} · {m.reason} · {formatDateTime(m.created_at)}</p>)}
      {manage && <form className="my-4 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void run(() => apiClient.post(`/api/operations/bed-admissions/${selected.id}/transfer/`, { bed: Number(target), reason }), 'تم نقل المريض.', true) }}>
        <ModernSelect className={input} required value={target} onChange={(e) => setTarget(e.target.value)}><option value="">سرير النقل</option>{beds.filter((b) => b.status === 'available').map((b) => <option key={b.id} value={b.id}>{bedName(b.id)}</option>)}</ModernSelect>
        <input className={input} required maxLength={500} placeholder="سبب النقل" value={reason} onChange={(e) => setReason(e.target.value)} />
        <SecondaryButton type="submit" disabled={busy}>نقل المريض</SecondaryButton>
      </form>}
      {clinicalRead && notes.map((n) => <article key={n.id} className="my-2 rounded-xl border p-3"><p className="text-xs text-slate-500">{labels[n.note_type]} · {formatDateTime(n.created_at)}</p><p className="whitespace-pre-wrap">{n.text}</p>{Object.keys(n.measurements).length > 0 && <pre className="overflow-auto text-xs">{JSON.stringify(n.measurements, null, 2)}</pre>}</article>)}
      {clinicalWrite && <form className="my-4 space-y-2" onSubmit={addNote}>
        <ModernSelect className={input} value={noteType} onChange={(e) => setNoteType(e.target.value)}><option value="nursing">تمريض</option><option value="physician">طبيب</option></ModernSelect>
        <textarea className={input + ' min-h-20'} required placeholder="الملاحظة السريرية" value={note} onChange={(e) => setNote(e.target.value)} />
        <input className={input} placeholder="القياسات بصيغة JSON (اختياري)" value={measurements} onChange={(e) => setMeasurements(e.target.value)} />
        <PrimaryButton disabled={busy} type="submit">حفظ الملاحظة</PrimaryButton>
      </form>}
      {manage && clinicalWrite && <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void run(() => apiClient.post(`/api/operations/bed-admissions/${selected.id}/discharge/`, { summary }), 'تم الخروج ووضع السرير للتنظيف.', true) }}>
        <textarea className={input + ' min-h-20'} required placeholder="ملخص الخروج" value={summary} onChange={(e) => setSummary(e.target.value)} />
        <PrimaryButton disabled={busy} type="submit">تسجيل الخروج</PrimaryButton>
      </form>}
    </Panel>}
    {manage && <Panel title="حالة الأسرة">
      {beds.map((b) => <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm"><span>{bedName(b.id)} · {labels[b.status] ?? b.status}</span>
        {b.status === 'cleaning' && <SecondaryButton disabled={busy} onClick={() => void run(() => apiClient.patch(`/api/operations/beds/${b.id}/`, { status: 'available' }), 'السرير متاح الآن.')}>اكتمل التنظيف</SecondaryButton>}
      </div>)}
    </Panel>}
  </div>
}
