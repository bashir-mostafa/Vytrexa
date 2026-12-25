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
  const [specialties, setSpecialties] = useState<Array<{ id: number; name: string }>>([])
  const [userSearch, setUserSearch] = useState('')
  const [candidates, setCandidates] = useState<Array<{ id: number; email: string; full_name: string }>>([])
  const [searching, setSearching] = useState(false)
  const [form, setForm] = useState({
    user_email: '', organization_id: '', license_number: '',
    specialty: license?.specialty ?? '', expires_at: license?.expires_at ?? '',
    issuing_authority: license?.issuing_authority ?? '',
  })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    apiClient.get<Array<{ id: number; name: string }>>('/api/ministry/medical-specialties/', { params: { active: 1 } })
      .then(({ data }) => setSpecialties(data))
      .catch((reason) => setError(getApiErrorMessage(reason)))
  }, [])
  useEffect(() => {
    setCandidates([])
    if (license || userSearch.trim().length < 2) { setSearching(false); return }
    const controller = new AbortController()
    setSearching(true)
    const timer = setTimeout(() => {
      apiClient.get<Array<{ id: number; email: string; full_name: string }>>('/api/ministry/licenses/candidates/', {
        params: { search: userSearch.trim() }, signal: controller.signal,
      }).then(({ data }) => { if (!controller.signal.aborted) setCandidates(data) })
        .catch((reason) => { if (!controller.signal.aborted) setError(getApiErrorMessage(reason)) })
        .finally(() => { if (!controller.signal.aborted) setSearching(false) })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [userSearch, license])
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
        <div className="space-y-2 text-sm">
          <label className="block font-semibold">البحث عن مستخدم مسجل
            <input value={userSearch} placeholder="ابحث بالاسم أو البريد" onChange={(event) => {
              setUserSearch(event.target.value); setForm(current => ({ ...current, user_email: '' }))
            }} className="mt-2 h-11 w-full rounded-xl border px-3" />
          </label>
          {searching && <p>جارٍ البحث…</p>}
          {!form.user_email && candidates.length > 0 && <div className="max-h-40 overflow-auto rounded-xl border">
            {candidates.map(user => <button type="button" key={user.id} className="block w-full border-b p-2 text-start hover:bg-teal-50" onClick={() => {
              setForm(current => ({ ...current, user_email: user.email })); setUserSearch(user.full_name)
            }}>{user.full_name} · <bdi>{user.email}</bdi></button>)}
          </div>}
          {form.user_email && <p className="rounded-lg bg-teal-50 p-2 text-teal-800">المستخدم المحدد · <bdi>{form.user_email}</bdi></p>}
          {userSearch.trim().length >= 2 && !searching && !candidates.length && !form.user_email && <p>لا توجد نتائج مطابقة.</p>}
        </div>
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
        <ModernSelect required value={form.specialty} onChange={(event) => setForm({ ...form, specialty: event.target.value })}>
          <option value="">اختر الاختصاص</option>
          {form.specialty && !specialties.some(s => s.name === form.specialty) && <option value={form.specialty}>{form.specialty}</option>}
          {specialties.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
        </ModernSelect>
      </label>
      <label className="block text-sm font-semibold">تاريخ الانتهاء
        <input required type="date" value={form.expires_at} onChange={(event) => setForm({ ...form, expires_at: event.target.value })} className="mt-2 h-11 w-full rounded-xl border px-3" />
      </label>
      <label className="block text-sm font-semibold">جهة الإصدار
        <input required maxLength={255} value={form.issuing_authority} onChange={(event) => setForm({ ...form, issuing_authority: event.target.value })} className="mt-2 h-11 w-full rounded-xl border px-3" />
      </label>
      {!license && <p className="text-xs text-slate-500">يُنشأ الترخيص معلّقًا إلى حين التحقق منه.</p>}
      <div className="flex gap-2"><PrimaryButton type="submit" disabled={saving || (!license && !form.user_email)}>حفظ</PrimaryButton><SecondaryButton onClick={onClose} disabled={saving}>إلغاء</SecondaryButton></div>
    </form>
  </Modal>
}
