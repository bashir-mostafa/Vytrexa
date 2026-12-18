import { useEffect, useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ErrorAlert, Panel, PrimaryButton } from '../OperationalUI'

interface IdentityRequest {
  id: number
  full_name: string
  national_id: string | null
  local_mrn: string | null
  date_of_birth: string
}

export function FacilityIdentityRequests({ organizationId, onLinked }: { organizationId: number | null; onLinked: () => void }) {
  const [requests, setRequests] = useState<IdentityRequest[]>([])
  const [numbers, setNumbers] = useState<Record<number, string>>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState<number | null>(null)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let active = true
    setRequests([]); setNumbers({}); setError('')
    if (organizationId) {
      apiClient.get<IdentityRequest[]>('/api/patients/facility-identity-requests/')
        .then(({ data }) => { if (active) setRequests(data) })
        .catch((failure) => { if (active) setError(getApiErrorMessage(failure)) })
    }
    return () => { active = false }
  }, [organizationId, refresh])

  async function confirm(event: FormEvent, id: number) {
    event.preventDefault()
    if (saving !== null) return
    setSaving(id); setError('')
    try {
      const item = requests.find((row) => row.id === id)
      await apiClient.post(`/api/patients/facility-identity-requests/${id}/`, item?.local_mrn ? {} : { local_mrn: numbers[id]?.trim() })
      setRequests((previous) => previous.filter((item) => item.id !== id))
      onLinked()
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setSaving(null) }
  }

  if (!organizationId) return null
  const refreshButton = <button type="button" onClick={() => setRefresh((value) => value + 1)}
    className="text-sm font-semibold text-teal-700">تحديث طلبات ربط الهوية</button>
  if (!requests.length && !error) return <div>{refreshButton}</div>
  return <Panel title="طلبات ربط الهوية الوطنية" description="تحقق من هوية المريض ورقم ملفه في سجل المنشأة قبل التأكيد.">
    <div className="mb-3">{refreshButton}</div>
    {error && <ErrorAlert>{error}</ErrorAlert>}
    <div className="space-y-3">{requests.map((item) => <form key={item.id} onSubmit={(event) => void confirm(event, item.id)}
      className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 p-3">
      <div className="flex-1">
        <p className="font-semibold">{item.full_name}</p>
        <p className="text-xs text-slate-500">الرقم الوطني {item.national_id || '—'} · الميلاد {item.date_of_birth}</p>
      </div>
      {item.local_mrn ? <p className="text-sm text-teal-800">رقم الملف المسجل · {item.local_mrn}</p> : <label className="text-sm font-semibold">رقم الملف من سجل المنشأة
        <input required maxLength={64} value={numbers[item.id] ?? ''} onChange={(event) => setNumbers({ ...numbers, [item.id]: event.target.value })}
          className="mt-1 h-10 w-full rounded-lg border px-3 font-normal" />
      </label>}
      <PrimaryButton type="submit" disabled={saving !== null || (!item.local_mrn && !numbers[item.id]?.trim())}>تأكيد الرقم والربط</PrimaryButton>
    </form>)}</div>
  </Panel>
}
