import { useEffect, useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { ErrorAlert, Modal, PrimaryButton, SecondaryButton } from '../../components/OperationalUI'

interface OrganizationOption { id: number; name: string; governorate: string }
export interface EditableLicense { id: number; specialty: string; expires_at: string; issuing_authority: string }

export function LicenseFormModal({ license, onClose, onSaved }: {
  license?: EditableLicense
  onClose: () => void
  onSaved: () => void
}) {
  const [organizations, setOrganizations] = useState<OrganizationOption[]>([])
  const [form, setForm] = useState({
    user_email: '', organization_id: '', license_number: '',
    specialty: license?.specialty ?? '', expires_at: license?.expires_at ?? '',
    issuing_authority: license?.issuing_authority ?? '',
  })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!license) apiClient.get<OrganizationOption[]>('/api/ministry/licenses/options/')
      .then(({ data }) => setOrganizations(data))
      .catch((requestError) => setError(getApiErrorMessage(requestError)))
  }, [license])
  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setSaving(true); setError('')
    try {
      if (license) {
        await apiClient.patch(`/api/ministry/licenses/${license.id}/`, {
          specialty: form.specialty, expires_at: form.expires_at, issuing_authority: form.issuing_authority,
        })
      } else {
        await apiClient.post('/api/ministry/licenses/', { ...form, organization_id: Number(form.organization_id) })
      }
      onSaved()
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setSaving(false) }
  }
  return <Modal title={license ? 'تعديل بيانات الترخيص' : 'إضافة ترخيص مهني'} onClose={() => { if (!saving) onClose() }}>
    <form dir="rtl" onSubmit={(event) => void save(event)} className="space-y-4">
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {!license && <>
        <label className="block text-sm font-semibold">بريد المستخدم المسجل
          <input required type="email" dir="ltr" value={form.user_email} onChange={(event) => setForm({ ...form, user_email: event.target.value })} className="mt-2 h-11 w-full rounded-xl border px-3" />
        </label>
        <label className="block text-sm font-semibold">المنشأة
          <ModernSelect required value={form.organization_id} onChange={(event) => setForm({ ...form, organization_id: event.target.value })}>
            <option value="">اختر المنشأة</option>
            {organizations.map((org) => <option key={org.id} value={org.id}>{org.name} · {org.governorate}</option>)}
          </ModernSelect>
        </label>
        <label className="block text-sm font-semibold">رقم الترخيص
          <input required maxLength={100} value={form.license_number} onChange={(event) => setForm({ ...form, license_number: event.target.value })} className="mt-2 h-11 w-full rounded-xl border px-3" />
        </label>
      </>}
      <label className="block text-sm font-semibold">الاختصاص
        <input required maxLength={255} value={form.specialty} onChange={(event) => setForm({ ...form, specialty: event.target.value })} className="mt-2 h-11 w-full rounded-xl border px-3" />
      </label>
      <label className="block text-sm font-semibold">تاريخ الانتهاء
        <input required type="date" value={form.expires_at} onChange={(event) => setForm({ ...form, expires_at: event.target.value })} className="mt-2 h-11 w-full rounded-xl border px-3" />
      </label>
      <label className="block text-sm font-semibold">جهة الإصدار
        <input required maxLength={255} value={form.issuing_authority} onChange={(event) => setForm({ ...form, issuing_authority: event.target.value })} className="mt-2 h-11 w-full rounded-xl border px-3" />
      </label>
      {!license && <p className="text-xs text-slate-500">يُنشأ الترخيص معلّقًا إلى حين التحقق منه.</p>}
      <div className="flex gap-2"><PrimaryButton type="submit" disabled={saving}>حفظ</PrimaryButton><SecondaryButton onClick={onClose} disabled={saving}>إلغاء</SecondaryButton></div>
    </form>
  </Modal>
}
