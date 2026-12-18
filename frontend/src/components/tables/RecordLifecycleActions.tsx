import { useState } from 'react'
import { getApiErrorMessage } from '../../api/client'
import { ErrorAlert, Modal, PrimaryButton, SecondaryButton } from '../OperationalUI'
import { TableAction } from './TableAction'
import { showSuccessToast } from '../feedback/toastStore'

export function RecordLifecycleActions({ name, active, canToggle, canDelete, onToggle, onDelete, onChanged }: {
  name: string; active: boolean; canToggle: boolean; canDelete: boolean
  onToggle: () => Promise<unknown>; onDelete: () => Promise<unknown>; onChanged: () => void
}) {
  const [action, setAction] = useState<'toggle' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function confirm() {
    if (!action || busy) return
    setBusy(true); setError('')
    try {
      await (action === 'delete' ? onDelete() : onToggle())
      showSuccessToast(action === 'delete' ? 'تم حذف السجل.' : active ? 'تم إلغاء التفعيل.' : 'تم التفعيل.')
      setAction(null); onChanged()
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(false) }
  }
  return <>
    {canToggle && <TableAction action={active ? 'deactivate' : 'activate'} label={`${active ? 'إلغاء تفعيل' : 'تفعيل'} ${name}`}
      onClick={() => { setError(''); setAction('toggle') }} />}
    {canDelete && <TableAction action="delete" label={`حذف ${name}`} onClick={() => { setError(''); setAction('delete') }} />}
    {action && <Modal title={action === 'delete' ? 'حذف السجل' : active ? 'إلغاء التفعيل' : 'التفعيل'}
      onClose={() => { if (!busy) setAction(null) }}>
      <div className="space-y-4">
        <p className="text-sm leading-6 text-slate-700">هل تريد {action === 'delete' ? 'حذف' : active ? 'إلغاء تفعيل' : 'تفعيل'} «{name}»؟</p>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div className="flex gap-2"><PrimaryButton disabled={busy} onClick={() => void confirm()}>تأكيد</PrimaryButton>
          <SecondaryButton disabled={busy} onClick={() => setAction(null)}>إلغاء</SecondaryButton></div>
      </div>
    </Modal>}
  </>
}
