import { SearchInput } from '../../components/forms/SearchInput'
import { inputClass as input } from '../../components/forms/formStyles'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { RecordLifecycleActions } from '../../components/tables/RecordLifecycleActions'
import { DataTable } from '../../components/tables/DataTable'
import { ErrorAlert, PageHeader, Panel, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'

type Tab = 'emergency-visits' | 'surgery-bookings' | 'imaging-reports' | 'care-referrals'
interface Row { id: number; status: string; encounter?: number; room?: number; order?: number; target?: number; priority?: string; procedure?: string; report?: string; reason?: string; notes?: string }
interface Room { id: number; name: string; is_active: boolean }
interface Target { id: number; name: string }
const tabs: [Tab, string][] = [['emergency-visits', 'الطوارئ'], ['surgery-bookings', 'الجراحة'], ['imaging-reports', 'الأشعة'], ['care-referrals', 'الإحالات']]
const labels: Record<string, string> = { waiting: 'انتظار', in_care: 'قيد الرعاية', admitted: 'تنويم', closed: 'مغلق', scheduled: 'مجدول', in_progress: 'جارٍ', completed: 'مكتمل', cancelled: 'ملغى', draft: 'مسودة', final: 'معتمد', requested: 'مطلوبة', accepted: 'مقبولة', rejected: 'مرفوضة', immediate: 'فوري', urgent: 'عاجل', standard: 'اعتيادي' }
const base = '/api/operations/'

export function CareServicesPage() {
  const { hasPermission } = useAuth()
  const create = hasPermission('clinical.create')
  const update = hasPermission('clinical.update')
  const [tab, setTab] = useState<Tab>('emergency-visits')
  const [rows, setRows] = useState<Row[]>([])
  const [rooms, setRooms] = useState<Room[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [search, setSearch] = useState('')
  const [form, setForm] = useState({ encounter: '', order: '', room: '', department: '', name: '', starts_at: '', ends_at: '', procedure: '', team: '', text: '', priority: 'standard', target: '' })
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      const [list, roomList] = await Promise.all([
        apiClient.get<Row[]>(base + tab + '/'),
        tab === 'surgery-bookings' ? apiClient.get<Room[]>(base + 'surgery-rooms/') : Promise.resolve({ data: [] as Room[] }),
      ])
      setRows(list.data); setRooms(roomList.data)
    } catch (e) { setError(getApiErrorMessage(e)) }
  }, [tab])
  useEffect(() => { setRows([]); setError(''); setSuccess(''); void load() }, [load])
  useEffect(() => {
    if (tab !== 'care-referrals' || !create) return
    const timer = window.setTimeout(() => {
      void apiClient.get<Target[]>(base + 'care-referrals/targets/', { params: { search } })
        .then((r) => setTargets(r.data)).catch((e) => setError(getApiErrorMessage(e)))
    }, 250)
    return () => window.clearTimeout(timer)
  }, [tab, search, create])
  async function run(fn: () => Promise<unknown>, message: string) {
    setBusy(true); setError(''); setSuccess('')
    try { await fn(); setSuccess(message); await load() }
    catch (e) { setError(getApiErrorMessage(e)) }
    finally { setBusy(false) }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    const payload = tab === 'emergency-visits' ? { encounter: Number(form.encounter), priority: form.priority }
      : tab === 'imaging-reports' ? { order: Number(form.order), report: form.text }
      : tab === 'care-referrals' ? { encounter: Number(form.encounter), target: Number(form.target), reason: form.text }
      : { encounter: Number(form.encounter), room: Number(form.room), starts_at: new Date(form.starts_at).toISOString(),
          ends_at: new Date(form.ends_at).toISOString(), procedure: form.procedure,
          team: form.team.split(',').map((x) => Number(x.trim())).filter(Boolean) }
    void run(async () => { await apiClient.post(base + tab + '/', payload); setForm({ ...form, encounter: '', order: '', text: '', target: '' }) }, 'تم حفظ السجل.')
  }
  function transition(id: number, status: string) {
    const notes = tab === 'surgery-bookings' && status === 'completed' ? window.prompt('وثّق الإجراء المنجز') : ''
    if (notes === null) return
    void run(() => apiClient.post(`${base}${tab}/${id}/${tab === 'imaging-reports' ? 'finalize' : 'transition'}/`, { status, notes }), 'تم تحديث الحالة.')
  }
  function revise(id: number, kind: 'triage' | 'revise') {
    const value = window.prompt(kind === 'triage' ? 'الأولوية: standard أو urgent أو immediate' : 'أدخل نص مسودة التقرير')
    if (!value?.trim()) return
    void run(() => apiClient.post(`${base}${tab}/${id}/${kind}/`, kind === 'triage' ? { priority: value.trim() } : { report: value.trim() }), 'تم تحديث السجل.')
  }
  const actions = (r: Row): [string, string][] => tab === 'emergency-visits'
    ? ({ waiting: [['in_care', 'بدء الرعاية'], ['closed', 'إغلاق']], in_care: [['admitted', 'تسجيل التنويم'], ['closed', 'إغلاق']], admitted: [['closed', 'إغلاق']] }[r.status] ?? []) as [string, string][]
    : tab === 'surgery-bookings' ? ({ scheduled: [['in_progress', 'بدء'], ['cancelled', 'إلغاء']], in_progress: [['completed', 'إغلاق وتوثيق']] }[r.status] ?? []) as [string, string][]
    : tab === 'imaging-reports' && r.status === 'draft' ? [['final', 'اعتماد التقرير']]
    : tab === 'care-referrals' && r.status === 'requested' ? [['accepted', 'قبول'], ['rejected', 'رفض'], ['cancelled', 'إلغاء']] : []
  return <div className="space-y-5">
    <PageHeader eyebrow="الرعاية الصحية" title="خدمات الرعاية المتخصصة" description="الطوارئ والجراحة وتقارير الأشعة والإحالات بين المنشآت." />
    <div className="flex flex-wrap gap-2">{tabs.map(([key, title]) => <SecondaryButton key={key} className={tab === key ? 'bg-teal-50' : ''} onClick={() => setTab(key)}>{title}</SecondaryButton>)}</div>
    {error && <ErrorAlert>{error}</ErrorAlert>}{success && <SuccessAlert>{success}</SuccessAlert>}
    {tab === 'surgery-bookings' && update && <Panel title="تعريف غرفة عمليات">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => apiClient.post(base + 'surgery-rooms/', { name: form.name, department: Number(form.department) }), 'تمت إضافة الغرفة.') }}>
        <input className={input + ' max-w-48'} required placeholder="اسم الغرفة" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input className={input + ' max-w-40'} required type="number" min="1" placeholder="رقم القسم" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} />
        <PrimaryButton disabled={busy} type="submit">إضافة</PrimaryButton>
      </form>
      <div className="mt-4 overflow-x-auto"><DataTable className="w-full text-sm" sortableColumns={[0, 1]}>
        <thead><tr><th>الغرفة</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
        <tbody>{rooms.map((room) => <tr key={room.id}><td>{room.name}</td><td>{room.is_active ? 'نشطة' : 'غير نشطة'}</td>
          <td><div className="flex gap-2"><RecordLifecycleActions name={room.name} active={room.is_active} canToggle canDelete
            onToggle={() => apiClient.patch(`${base}surgery-rooms/${room.id}/`, { is_active: !room.is_active })}
            onDelete={() => apiClient.delete(`${base}surgery-rooms/${room.id}/`)} onChanged={() => void load()} /></div></td>
        </tr>)}</tbody>
      </DataTable></div>
    </Panel>}
    {create && <Panel title="إنشاء سجل">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
        {tab !== 'imaging-reports' ? <input className={input} required type="number" min="1" placeholder="رقم الزيارة" value={form.encounter} onChange={(e) => setForm({ ...form, encounter: e.target.value })} /> :
          <input className={input} required type="number" min="1" placeholder="رقم طلب الأشعة" value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} />}
        {tab === 'emergency-visits' && <ModernSelect className={input} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
          {['standard', 'urgent', 'immediate'].map((p) => <option key={p} value={p}>{labels[p]}</option>)}
        </ModernSelect>}
        {tab === 'surgery-bookings' && <>
          <ModernSelect className={input} required value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })}><option value="">الغرفة</option>{rooms.filter((r) => r.is_active).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</ModernSelect>
          {(['starts_at', 'ends_at'] as const).map((k) => <label key={k} className="text-sm">{k === 'starts_at' ? 'البداية' : 'النهاية'}<input className={input} required type="datetime-local" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>)}
          <input className={input} required placeholder="الإجراء" value={form.procedure} onChange={(e) => setForm({ ...form, procedure: e.target.value })} />
          <input className={input} placeholder="أرقام أعضاء الفريق مفصولة بفواصل" value={form.team} onChange={(e) => setForm({ ...form, team: e.target.value })} />
        </>}
        {tab === 'care-referrals' && <>
          <SearchInput placeholder="البحث عن منشأة" value={search} onChange={(e) => setSearch(e.target.value)} />
          <ModernSelect className={input} required value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })}><option value="">المنشأة المستقبلة</option>{targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</ModernSelect>
        </>}
        {['imaging-reports', 'care-referrals'].includes(tab) && <textarea className={input + ' min-h-20'} required placeholder={tab === 'imaging-reports' ? 'نص التقرير' : 'سبب الإحالة'} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} />}
        <PrimaryButton type="submit" disabled={busy}>حفظ</PrimaryButton>
      </form>
    </Panel>}
    <Panel title="السجلات">
      {rows.map((r) => <article key={r.id} className="mb-2 rounded-xl border p-3">
        <p className="font-semibold">#{r.id} · {labels[r.status] ?? r.status} {r.encounter && ` · زيارة #${r.encounter}`} {r.priority && ` · ${labels[r.priority]}`}</p>
        {(r.procedure || r.report || r.reason || r.notes) && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{[r.procedure, r.report, r.reason, r.notes].filter(Boolean).join(' · ')}</p>}
        <div className="mt-2 flex flex-wrap gap-2">{update && actions(r).map(([status, title]) => <SecondaryButton key={status} disabled={busy} onClick={() => transition(r.id, status)}>{title}</SecondaryButton>)}
          {update && tab === 'emergency-visits' && r.status !== 'closed' && <SecondaryButton onClick={() => revise(r.id, 'triage')}>تحديث الفرز</SecondaryButton>}
          {update && tab === 'imaging-reports' && r.status === 'draft' && <SecondaryButton onClick={() => revise(r.id, 'revise')}>تعديل المسودة</SecondaryButton>}
        </div>
      </article>)}
    </Panel>
  </div>
}
