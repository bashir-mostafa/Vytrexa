import { useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ErrorAlert, Modal, PrimaryButton, SecondaryButton } from '../../components/OperationalUI'

export function EditAccountDialog({
  account,
  reset,
  onClose,
  onSaved,
}: {
  account: { id: number; full_name: string; email: string; national_id?: string | null }
  reset: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(account.full_name)
  const [email, setEmail] = useState(account.email)
  const [nationalId, setNationalId] = useState(account.national_id ?? '')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [mustChange, setMustChange] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const input = 'mt-1 h-11 w-full rounded-xl border border-slate-300 px-3 text-sm'
  async function save(event: FormEvent) {
    event.preventDefault()
    if (reset && password !== confirm) {
      setError('تأكيد كلمة المرور غير مطابق.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (reset)
        await apiClient.post(`/api/auth/users/${account.id}/reset-password/`, {
          new_password: password,
          must_change_password: mustChange,
        })
      else
        await apiClient.patch(`/api/auth/users/${account.id}/status/`, {
          full_name: name,
          email,
          national_id: nationalId || null,
        })
      onSaved()
      onClose()
    } catch (e) {
      setError(getApiErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={reset ? 'إعادة تعيين كلمة المرور' : 'تعديل الحساب'}
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <form onSubmit={save} className="space-y-4" dir="rtl">
        <p className="text-sm font-semibold text-slate-600">{account.full_name}</p>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {reset ? (
          <>
            <label className="block text-sm">
              كلمة المرور الجديدة
              <input
                className={input}
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label className="block text-sm">
              تأكيد كلمة المرور
              <input
                className={input}
                type="password"
                autoComplete="new-password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} />
              طلب تغييرها عند الدخول التالي
            </label>
          </>
        ) : (
          <>
            <label className="block text-sm">
              الاسم الكامل
              <input className={input} required value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="block text-sm">
              البريد الإلكتروني
              <input
                className={input}
                dir="ltr"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="block text-sm">
              الرقم الوطني
              <input
                className={input}
                dir="ltr"
                value={nationalId}
                onChange={(e) => setNationalId(e.target.value)}
              />
            </label>
          </>
        )}
        <div className="flex gap-2">
          <PrimaryButton type="submit" disabled={busy}>
            حفظ
          </PrimaryButton>
          <SecondaryButton onClick={onClose} disabled={busy}>
            إلغاء
          </SecondaryButton>
        </div>
      </form>
    </Modal>
  )
}
