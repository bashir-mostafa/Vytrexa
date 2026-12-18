import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/ModernSelect'
import { ErrorAlert, PageHeader, Panel, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import { formatDateTime } from '../../utils/format'

interface Shift { id: number; user: number; department: number; starts_at: string; ends_at: string; status: string; checked_in_at: string | null; checked_out_at: string | null }
interface Leave { id: number; user: number; starts_at: string; ends_at: string; reason: string; status: string }
interface Handover { id: number; from_shift: number; to_shift: number; summary: string; acknowledged_at: string | null }
interface Staff { user_id: number; user__full_name: string }
interface Department { id: number; name: string }
const input = 'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm'
const labels: Record<string, string> = { scheduled: 'مجدولة', cancelled: 'ملغاة', pending: 'قيد المراجعة', approved: 'معتمدة', rejected: 'مرفوضة' }

export function WorkforcePage() {
  const { hasPermission, user } = useAuth()
  const manage = hasPermission('workforce.manage')
  const approve = hasPermission('workforce.approve')
  const attend = hasPermission('workforce.attend')
  const [shifts, setShifts] = useState<Shift[]>([])
  const [handoverOptions, setHandoverOptions] = useState<Shift[]>([])
  const [leaves, setLeaves] = useState<Leave[]>([])
  const [handovers, setHandovers] = useState<Handover[]>([])
  const [staff, setStaff] = useState<Staff[]>([])
  const [departments, setDepartments] = useState<Department[]>([])
  const [shift, setShift] = useState({ user: '', department: '', starts_at: '', ends_at: '' })
  const [leave, setLeave] = useState({ starts_at: '', ends_at: '', reason: '' })
  const [handover, setHandover] = useState({ from_shift: '', to_shift: '', summary: '' })
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      const [s, l, h, people, units, options] = await Promise.all([
        apiClient.get<Shift[]>('/api/operations/staff-shifts/'),
        apiClient.get<Leave[]>('/api/operations/staff-leaves/'),
        apiClient.get<Handover[]>('/api/operations/shift-handovers/'),
        manage ? apiClient.get<Staff[]>('/api/operations/staff-shifts/staff/') : Promise.resolve({ data: [] as Staff[] }),
        manage ? apiClient.get<Department[]>('/api/operations/staff-shifts/departments/') : Promise.resolve({ data: [] as Department[] }),
        attend ? apiClient.get<Shift[]>('/api/operations/staff-shifts/handover-options/') : Promise.resolve({ data: [] as Shift[] }),
      ])
      setShifts(s.data); setLeaves(l.data); setHandovers(h.data); setStaff(people.data); setDepartments(units.data)
      setHandoverOptions(options.data)
    } catch (e) { setError(getApiErrorMessage(e)) }
  }, [manage, attend])
  useEffect(() => { void load() }, [load])
  async function run(operation: () => Promise<unknown>, message: string) {
    setBusy(true); setError(''); setSuccess('')
    try { await operation(); setSuccess(message); await load() }
    catch (e) { setError(getApiErrorMessage(e)) }
    finally { setBusy(false) }
  }
  const date = (value: string) => new Date(value).toISOString()
  function createShift(e: FormEvent) {
    e.preventDefault()
    void run(async () => {
      await apiClient.post('/api/operations/staff-shifts/', { user: Number(shift.user), department: Number(shift.department), starts_at: date(shift.starts_at), ends_at: date(shift.ends_at) })
      setShift({ user: '', department: '', starts_at: '', ends_at: '' })
    }, 'تمت جدولة المناوبة.')
  }
  function requestLeave(e: FormEvent) {
    e.preventDefault()
    void run(async () => {
      await apiClient.post('/api/operations/staff-leaves/', { ...leave, starts_at: date(leave.starts_at), ends_at: date(leave.ends_at) })
      setLeave({ starts_at: '', ends_at: '', reason: '' })
    }, 'تم تقديم طلب الإجازة.')
  }
  function sendHandover(e: FormEvent) {
    e.preventDefault()
    void run(async () => {
      await apiClient.post('/api/operations/shift-handovers/', { from_shift: Number(handover.from_shift), to_shift: Number(handover.to_shift), summary: handover.summary })
      setHandover({ from_shift: '', to_shift: '', summary: '' })
    }, 'تم تسجيل تسليم المناوبة.')
  }
  const shiftLabel = (s: Shift) => `#${s.id} · موظف #${s.user} · ${formatDateTime(s.starts_at)}`
  return <div className="space-y-5">
    <PageHeader eyebrow="إدارة المنشأة" title="الموارد البشرية والمناوبات" description="جدولة الدوام والإجازات وتسليم المناوبات." />
    {error && <ErrorAlert>{error}</ErrorAlert>}{success && <SuccessAlert>{success}</SuccessAlert>}
    {manage && <Panel title="جدولة مناوبة">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={createShift}>
        <ModernSelect className={input} required value={shift.user} onChange={(e) => setShift({ ...shift, user: e.target.value })}><option value="">الموظف</option>{staff.map((s) => <option key={s.user_id} value={s.user_id}>{s.user__full_name}</option>)}</ModernSelect>
        <ModernSelect className={input} required value={shift.department} onChange={(e) => setShift({ ...shift, department: e.target.value })}><option value="">القسم</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</ModernSelect>
        <label className="text-sm">البداية<input className={input} type="datetime-local" required value={shift.starts_at} onChange={(e) => setShift({ ...shift, starts_at: e.target.value })} /></label>
        <label className="text-sm">النهاية<input className={input} type="datetime-local" required value={shift.ends_at} onChange={(e) => setShift({ ...shift, ends_at: e.target.value })} /></label>
        <PrimaryButton disabled={busy} type="submit">حفظ المناوبة</PrimaryButton>
      </form>
    </Panel>}
    <Panel title="المناوبات">
      {shifts.map((s) => <article key={s.id} className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
        <div><p className="font-semibold">{shiftLabel(s)} · {labels[s.status]}</p><p className="text-xs text-slate-500">حتى {formatDateTime(s.ends_at)} · قسم #{s.department}</p></div>
        <div className="flex flex-wrap gap-2">
          {s.user === user?.id && s.status === 'scheduled' && !s.checked_out_at && <SecondaryButton disabled={busy} onClick={() => void run(() => apiClient.post(`/api/operations/staff-shifts/${s.id}/attendance/`, { operation: s.checked_in_at ? 'check_out' : 'check_in' }), 'تم تسجيل الدوام.')}>{s.checked_in_at ? 'تسجيل الانصراف' : 'تسجيل الحضور'}</SecondaryButton>}
          {manage && s.status === 'scheduled' && !s.checked_in_at && <SecondaryButton disabled={busy} onClick={() => void run(() => apiClient.post(`/api/operations/staff-shifts/${s.id}/cancel/`), 'ألغيت المناوبة.')}>إلغاء المناوبة</SecondaryButton>}
        </div>
      </article>)}
    </Panel>
    <Panel title="الإجازات">
      {attend && <form className="mb-4 grid gap-2 sm:grid-cols-2" onSubmit={requestLeave}>
        <label className="text-sm">البداية<input className={input} required type="datetime-local" value={leave.starts_at} onChange={(e) => setLeave({ ...leave, starts_at: e.target.value })} /></label>
        <label className="text-sm">النهاية<input className={input} required type="datetime-local" value={leave.ends_at} onChange={(e) => setLeave({ ...leave, ends_at: e.target.value })} /></label>
        <input className={input} required placeholder="سبب الإجازة" value={leave.reason} onChange={(e) => setLeave({ ...leave, reason: e.target.value })} />
        <PrimaryButton type="submit" disabled={busy}>طلب إجازة</PrimaryButton>
      </form>}
      {leaves.map((l) => <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm">
        <span>موظف #{l.user} · {labels[l.status]} · {formatDateTime(l.starts_at)}</span>
        {approve && l.status === 'pending' && l.user !== user?.id && <div className="flex gap-2">{(['approved', 'rejected'] as const).map((status) =>
          <SecondaryButton key={status} disabled={busy} onClick={() => void run(() => apiClient.post(`/api/operations/staff-leaves/${l.id}/review/`, { status }), 'تمت مراجعة الطلب.')}>{labels[status]}</SecondaryButton>)}</div>}
      </div>)}
    </Panel>
    <Panel title="تسليم المناوبات" description="سجّل ملاحظات التشغيل العامة دون بيانات المرضى.">
      {attend && <form className="mb-4 grid gap-2 sm:grid-cols-2" onSubmit={sendHandover}>
        {(['from_shift', 'to_shift'] as const).map((key) => <ModernSelect key={key} className={input} required value={handover[key]} onChange={(e) => setHandover({ ...handover, [key]: e.target.value })}>
          <option value="">{key === 'from_shift' ? 'المناوبة المسلّمة' : 'المناوبة المستلمة'}</option>
          {(key === 'from_shift' ? shifts : handoverOptions).filter((s) => s.status === 'scheduled' && (key !== 'from_shift' || s.user === user?.id)).map((s) => <option key={s.id} value={s.id}>{shiftLabel(s)}</option>)}
        </ModernSelect>)}
        <textarea className={input + ' min-h-20'} required placeholder="ملخص التسليم" value={handover.summary} onChange={(e) => setHandover({ ...handover, summary: e.target.value })} />
        <PrimaryButton type="submit" disabled={busy}>تسجيل التسليم</PrimaryButton>
      </form>}
      {handovers.map((h) => <article key={h.id} className="mb-2 rounded-xl border p-3 text-sm"><p>من #{h.from_shift} إلى #{h.to_shift} · {h.acknowledged_at ? 'مؤكد' : 'بانتظار التأكيد'}</p><p>{h.summary}</p>
        {!h.acknowledged_at && <SecondaryButton disabled={busy} onClick={() => void run(() => apiClient.post(`/api/operations/shift-handovers/${h.id}/acknowledge/`), 'تم تأكيد الاستلام.')}>تأكيد الاستلام</SecondaryButton>}
      </article>)}
    </Panel>
  </div>
}
