import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ErrorAlert, PrimaryButton, SecondaryButton } from '../../components/OperationalUI'

interface Claim {
  id: number
  insurer_name: string
  policy_number: string
  requested_amount: string
  approved_amount: string | null
  status: string
}
const labels: Record<string, string> = {
  draft: 'مسودة', submitted: 'مرسلة', approved: 'معتمدة', rejected: 'مرفوضة', settled: 'تمت التسوية',
}

export function InsuranceClaimPanel({ invoice, canManage, onChanged }: {
  invoice: number
  canManage: boolean
  onChanged: () => Promise<void>
}) {
  const [claim, setClaim] = useState<Claim | null>(null)
  const [insurer, setInsurer] = useState('')
  const [policy, setPolicy] = useState('')
  const [requested, setRequested] = useState('')
  const [approved, setApproved] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      const { data } = await apiClient.get<Claim[]>('/api/operations/insurance-claims/', { params: { invoice } })
      setClaim(data[0] ?? null)
    } catch (e) { setError(getApiErrorMessage(e)) }
  }, [invoice])
  useEffect(() => { void load() }, [load])

  async function run(operation: () => Promise<unknown>) {
    setBusy(true); setError('')
    try { await operation(); await load(); await onChanged() }
    catch (e) { setError(getApiErrorMessage(e)) }
    finally { setBusy(false) }
  }
  function create(event: FormEvent) {
    event.preventDefault()
    void run(() => apiClient.post('/api/operations/insurance-claims/', {
      invoice, insurer_name: insurer, policy_number: policy, requested_amount: requested,
    }))
  }
  function transition(status: string) {
    if (!claim) return
    void run(() => apiClient.post(`/api/operations/insurance-claims/${claim.id}/transition/`, {
      status, ...(status === 'approved' ? { approved_amount: approved } : {}),
    }))
  }
  function saveDraft(event: FormEvent) {
    event.preventDefault()
    if (!claim) return
    void run(async () => {
      await apiClient.patch(`/api/operations/insurance-claims/${claim.id}/`, {
        insurer_name: insurer, policy_number: policy, requested_amount: requested,
      })
      setEditing(false)
    })
  }
  const input = 'h-10 rounded-xl border border-slate-200 px-3 text-sm'
  return <section className="mt-5 space-y-3 rounded-xl border border-slate-200 p-4">
    <h3 className="font-semibold">مطالبة التأمين</h3>
    {error && <ErrorAlert>{error}</ErrorAlert>}
    {!claim && canManage && <form className="flex flex-wrap gap-2" onSubmit={create}>
      <input className={input} required placeholder="شركة التأمين" value={insurer} onChange={(e) => setInsurer(e.target.value)} />
      <input className={input} required placeholder="رقم الوثيقة" value={policy} onChange={(e) => setPolicy(e.target.value)} />
      <input className={input} required type="number" min="0.01" step="0.01" placeholder="المبلغ المطلوب" value={requested} onChange={(e) => setRequested(e.target.value)} />
      <PrimaryButton type="submit" disabled={busy}>إنشاء مسودة</PrimaryButton>
    </form>}
    {claim && <>
      <p className="text-sm">{claim.insurer_name} · {labels[claim.status]} · المطلوب {claim.requested_amount}{claim.approved_amount ? ` · المعتمد ${claim.approved_amount}` : ''}</p>
      {canManage && claim.status === 'draft' && (editing ? <form className="flex flex-wrap gap-2" onSubmit={saveDraft}>
        <input className={input} required value={insurer} onChange={(e) => setInsurer(e.target.value)} />
        <input className={input} required value={policy} onChange={(e) => setPolicy(e.target.value)} />
        <input className={input} required type="number" min="0.01" step="0.01" value={requested} onChange={(e) => setRequested(e.target.value)} />
        <PrimaryButton disabled={busy} type="submit">حفظ</PrimaryButton>
        <SecondaryButton onClick={() => setEditing(false)}>إلغاء</SecondaryButton>
      </form> : <div className="flex gap-2">
        <SecondaryButton disabled={busy} onClick={() => { setInsurer(claim.insurer_name); setPolicy(claim.policy_number); setRequested(claim.requested_amount); setEditing(true) }}>تعديل المسودة</SecondaryButton>
        <SecondaryButton disabled={busy} onClick={() => transition('submitted')}>تسجيل الإرسال</SecondaryButton>
      </div>)}
      {canManage && claim.status === 'rejected' && <SecondaryButton disabled={busy} onClick={() => transition('draft')}>إعادة للمسودة</SecondaryButton>}
      {canManage && claim.status === 'submitted' && <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); transition('approved') }}>
        <input className={input} required type="number" min="0.01" step="0.01" max={claim.requested_amount} placeholder="المبلغ المعتمد" value={approved} onChange={(e) => setApproved(e.target.value)} />
        <PrimaryButton disabled={busy} type="submit">تسجيل الموافقة</PrimaryButton>
        <SecondaryButton disabled={busy} onClick={() => transition('rejected')}>تسجيل الرفض</SecondaryButton>
      </form>}
      {canManage && claim.status === 'approved' && <SecondaryButton disabled={busy} onClick={() => transition('settled')}>تسجيل تحصيل التأمين</SecondaryButton>}
    </>}
    <p className="text-xs text-slate-500">تُسجّل حالات المطالبة يدوياً وفق رد شركة التأمين.</p>
  </section>
}
