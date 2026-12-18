import { useState } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { ErrorAlert, Modal, PrimaryButton, SecondaryButton } from '../OperationalUI'
import { TableAction } from './TableAction'
import { showSuccessToast } from '../feedback/toastStore'

interface Facility { id: number; name: string; governorate?: string; status: string }

export function FacilityLifecycleActions({ facility, onChanged }: { facility: Facility; onChanged: () => void }) {
  const { hasGovernoratePermission } = useAuth()
  const canUpdate = hasGovernoratePermission('facilities.update', facility.governorate)
  const canDelete = hasGovernoratePermission('facilities.delete', facility.governorate)
  const [action, setAction] = useState<'activate' | 'deactivate' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function open(next: NonNullable<typeof action>) { setError(''); setAction(next) }
  async function confirm() {
    if (!action || busy) return
    setBusy(true); setError('')
    try {
      const url = `/api/ministry/facilities/${facility.id}/`
      if (action === 'delete') await apiClient.delete(url)
      else await apiClient.patch(url, { is_active: action === 'activate' })
      showSuccessToast(action === 'delete' ? 'تم حذف المنشأة من السجل.' : action === 'activate' ? 'تم تفعيل المنشأة.' : 'تم إلغاء تفعيل المنشأة.')
      setAction(null); onChanged()
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(false) }
  }
  return <>
    {canUpdate && <TableAction action={facility.status === 'active' ? 'deactivate' : 'activate'}
      label={`${facility.status === 'active' ? 'إلغاء تفعيل' : 'تفعيل'} ${facility.name}`}
      onClick={() => open(facility.status === 'active' ? 'deactivate' : 'activate')} />}
    {canDelete && <TableAction action="delete" label={`حذف ${facility.name}`} onClick={() => open('delete')} />}
    {action && <Modal title={action === 'delete' ? 'حذف المنشأة' : action === 'activate' ? 'تفعيل المنشأة' : 'إلغاء تفعيل المنشأة'}
      onClose={() => { if (!busy) setAction(null) }}>
      <div className="space-y-4">
        <p className="text-sm leading-6 text-slate-700">
          {action === 'delete' ? `سيُزال «${facility.name}» من سجل المنشآت مع الاحتفاظ بتاريخه. يجب نقل الفروع التابعة أو حذفها أولًا.`
            : action === 'activate' ? `هل تريد تفعيل «${facility.name}»؟` : `هل تريد إلغاء تفعيل «${facility.name}»؟ ستتوقف إمكانية العمل داخلها.`}
        </p>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div className="flex gap-2"><PrimaryButton disabled={busy} onClick={() => void confirm()}
          className={action === 'delete' ? 'bg-rose-700 hover:bg-rose-800' : ''}>تأكيد</PrimaryButton>
          <SecondaryButton disabled={busy} onClick={() => setAction(null)}>إلغاء</SecondaryButton></div>
      </div>
    </Modal>}
  </>
}
