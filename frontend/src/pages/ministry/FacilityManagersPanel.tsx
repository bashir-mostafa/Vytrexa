import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ErrorAlert, Panel, SuccessAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'

interface Manager {
  membership_id: number
  name: string
  email: string
}

export function FacilityManagersPanel({ facilityId, governorate }: { facilityId: number; governorate?: string }) {
  const { hasGovernoratePermission } = useAuth()
  const canView = hasGovernoratePermission('managers.view', governorate)
  const canAssign = hasGovernoratePermission('managers.assign', governorate)
  const canRevoke = hasGovernoratePermission('managers.revoke', governorate)
  const [managers, setManagers] = useState<Manager[]>([])
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const url = `/api/ministry/facilities/${facilityId}/managers/`

  const load = useCallback(async () => {
    if (!canView) return
    try { setManagers((await apiClient.get<Manager[]>(url)).data) }
    catch (requestError) { setError(getApiErrorMessage(requestError)) }
  }, [canView, url])
  useEffect(() => { void load() }, [load])

  async function assign(event: FormEvent) {
    event.preventDefault()
    if (!canAssign || busy) return
    setBusy(true); setError(''); setSuccess('')
    try {
      await apiClient.post(url, { email: email.trim() })
      setEmail(''); setSuccess('تم تعيين مدير المنشأة.')
      await load()
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setBusy(false) }
  }
  async function revoke(manager: Manager) {
    if (!canRevoke || busy || !window.confirm(`سحب دور مدير المنشأة من ${manager.name}؟`)) return
    setBusy(true); setError(''); setSuccess('')
    try {
      await apiClient.delete(url, { data: { membership_id: manager.membership_id } })
      setSuccess('تم سحب دور مدير المنشأة.')
      await load()
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setBusy(false) }
  }
  if (!canView && !canAssign) return null
  return <Panel title="مديرو المنشأة" description="تُمنح صلاحيات الإدارة للمنشأة المحددة فقط.">
    <div className="space-y-4" dir="rtl">
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {canView && (managers.length ? managers.map((manager) => <div key={manager.membership_id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
        <div><p className="font-semibold">{manager.name}</p><p dir="ltr" className="text-sm text-slate-500">{manager.email}</p></div>
        {canRevoke && <button type="button" disabled={busy} onClick={() => void revoke(manager)} className="rounded-lg border border-rose-200 px-3 py-2 text-sm text-rose-700 disabled:opacity-50">سحب الدور</button>}
      </div>) : <p className="text-sm text-slate-500">لا يوجد مدير معيّن حاليًا.</p>)}
      {canAssign && <form onSubmit={(event) => void assign(event)} className="flex flex-wrap items-end gap-3">
        <label className="min-w-[220px] flex-1 text-sm font-semibold">بريد المستخدم المسجل
          <input required type="email" dir="ltr" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-2 h-10 w-full rounded-lg border px-3 font-normal" placeholder="user@example.com" />
        </label>
        <button type="submit" disabled={busy} className="h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white disabled:opacity-50">تعيين مدير</button>
      </form>}
    </div>
  </Panel>
}
