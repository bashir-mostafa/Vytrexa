import { useEffect, useState, type FormEvent } from 'react'
import { Link2, Search, UserRoundPlus } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/ModernSelect'
import { ErrorAlert, Modal, PageHeader, Panel, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'

interface Identity {
  id: number
  vytrexa_uid: string | null
  full_name: string
  date_of_birth: string
  gender: string
  phone: string
  has_portal_account: boolean
  can_update: boolean
  can_link: boolean
}
interface Result { count: number; next: string | null; previous: string | null; results: Identity[] }
interface OrganizationOption { id: number; name: string; governorate: string }
const empty = { full_name: '', vytrexa_uid: '', date_of_birth: '', gender: '', phone: '' }

export function MinistryRegistryPage() {
  const { is_superuser, hasPermission, hasGovernoratePermission } = useAuth()
  const canView = hasPermission('registry.view')
  const canCreate = hasPermission('registry.create') && (is_superuser || hasPermission('registry.link'))
  const canLink = hasPermission('registry.link')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Result | null>(null)
  const [organizations, setOrganizations] = useState<OrganizationOption[]>([])
  const [form, setForm] = useState(empty)
  const [editing, setEditing] = useState<number | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [linkPatient, setLinkPatient] = useState<Identity | null>(null)
  const [accountPatient, setAccountPatient] = useState<Identity | null>(null)
  const [accountMode, setAccountMode] = useState<'create' | 'link'>('create')
  const [organizationId, setOrganizationId] = useState('')
  const [localMrn, setLocalMrn] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    if (!canLink) return
    let active = true
    apiClient.get<OrganizationOption[]>('/api/patients/national-registry/organizations/')
      .then(({ data: options }) => { if (active) setOrganizations(options) })
      .catch((requestError) => { if (active) setError(getApiErrorMessage(requestError)) })
    return () => { active = false }
  }, [canLink])
  useEffect(() => {
    if (!canView) return
    let active = true
    const timer = window.setTimeout(() => {
      apiClient.get<Result>('/api/patients/national-registry/', { params: { search: query, page } })
        .then(({ data: result }) => { if (active) setData(result) })
        .catch((requestError) => { if (active) setError(getApiErrorMessage(requestError)) })
    }, 250)
    return () => { active = false; window.clearTimeout(timer) }
  }, [canView, query, page, refresh])

  function openForm(patient?: Identity) {
    setEditing(patient?.id ?? null)
    setForm(patient ? { full_name: patient.full_name, vytrexa_uid: patient.vytrexa_uid ?? '', date_of_birth: patient.date_of_birth, gender: patient.gender, phone: patient.phone } : empty)
    setOrganizationId(''); setLocalMrn(''); setError(''); setSuccess(''); setFormOpen(true)
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setSaving(true); setError('')
    try {
      if (editing) await apiClient.patch(`/api/patients/national-registry/${editing}/`, form)
      else await apiClient.post('/api/patients/national-registry/', {
        ...form, ...(organizationId ? { organization_id: Number(organizationId), local_mrn: localMrn } : {}),
      })
      setFormOpen(false); setSuccess('تم حفظ الهوية.'); setRefresh((n) => n + 1)
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setSaving(false) }
  }
  async function link(event: FormEvent) {
    event.preventDefault()
    if (!linkPatient || saving) return
    setSaving(true); setError('')
    try {
      await apiClient.post(`/api/patients/national-registry/${linkPatient.id}/link/`, { organization_id: Number(organizationId), local_mrn: localMrn })
      setLinkPatient(null); setSuccess('تم ربط الهوية بالمنشأة.'); setRefresh((n) => n + 1)
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setSaving(false) }
  }
  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!accountPatient || saving) return
    const formData = new FormData(event.currentTarget)
    setSaving(true); setError('')
    try {
      const email = String(formData.get('email') ?? '').trim()
      if (accountMode === 'link') {
        await apiClient.post(`/api/patients/national-registry/${accountPatient.id}/account/link/`, { email })
      } else {
        await apiClient.put(`/api/patients/national-registry/${accountPatient.id}/account/`, {
          email, password: String(formData.get('password') ?? ''),
        })
      }
      setAccountPatient(null); setSuccess('تم ربط حساب المريض بالهوية.'); setRefresh((n) => n + 1)
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setSaving(false) }
  }
  function organizationOptions(creating: boolean) {
    return organizations.filter((org) => !creating || hasGovernoratePermission('registry.create', org.governorate))
      .map((org) => <option key={org.id} value={org.id}>{org.name} · {org.governorate}</option>)
  }

  return <div dir="rtl" className="space-y-6">
    <PageHeader eyebrow="بوابة الوزارة" title="الهوية الصحية الوطنية"
      description="إدارة البيانات التعريفية وربطها بملفات المنشآت ضمن نطاق الصلاحيات."
      action={canCreate && <PrimaryButton onClick={() => openForm()}><UserRoundPlus size={16} />تسجيل هوية</PrimaryButton>} />
    {error && !formOpen && !linkPatient && !accountPatient && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    {canView && <Panel title="البحث في الهويات المصرّح بها">
      <div className="relative"><Search className="absolute right-3 top-3 text-slate-400" size={17} />
        <input aria-label="البحث في الهويات" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); setError('') }}
          placeholder="الاسم أو الرقم الوطني أو الهاتف" className="h-11 w-full rounded-xl border pe-10 ps-3" />
      </div>
      <div className="mt-4 overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-50 text-right text-xs text-slate-500">
        <tr><th className="p-3">الاسم</th><th className="p-3">الرقم الوطني</th><th className="p-3">تاريخ الميلاد</th><th className="p-3">الهاتف</th><th className="p-3">الإجراءات</th></tr>
      </thead><tbody>{data?.results.map((patient) => <tr key={patient.id} className="border-t">
        <td className="p-3 font-semibold">{patient.full_name}</td><td className="p-3">{patient.vytrexa_uid || '—'}</td>
        <td className="p-3">{patient.date_of_birth}</td><td className="p-3">{patient.phone || '—'}</td>
        <td className="p-3"><div className="flex flex-wrap gap-3">
          {patient.can_update && <button type="button" onClick={() => openForm(patient)} className="font-semibold text-teal-700">تعديل الهوية</button>}
          {patient.can_link && <button type="button" onClick={() => { setLinkPatient(patient); setOrganizationId(''); setLocalMrn(''); setError(''); setSuccess('') }}
            className="inline-flex items-center gap-1 font-semibold text-indigo-700"><Link2 size={14} />ربط بمنشأة</button>}
          {is_superuser && !patient.has_portal_account && <button type="button" onClick={() => {
            setAccountPatient(patient); setAccountMode('create'); setError(''); setSuccess('')
          }} className="font-semibold text-teal-700">حساب المريض</button>}
          {patient.has_portal_account && <span className="text-xs text-slate-500">حساب المريض مرتبط</span>}
        </div></td>
      </tr>)}</tbody></table></div>
      {data?.count === 0 && <p className="py-4 text-sm text-slate-500">لا توجد هويات مطابقة.</p>}
      <div className="mt-4 flex items-center justify-between text-sm"><span>{data?.count ?? 0} نتيجة · صفحة {page}</span>
        <div className="flex gap-2"><SecondaryButton disabled={!data?.previous} onClick={() => setPage(page - 1)}>السابق</SecondaryButton>
          <SecondaryButton disabled={!data?.next} onClick={() => setPage(page + 1)}>التالي</SecondaryButton></div>
      </div>
    </Panel>}
    {formOpen && <Modal title={editing ? 'تعديل الهوية الوطنية' : 'تسجيل هوية وطنية'} onClose={() => { if (!saving) setFormOpen(false) }}>
      <form onSubmit={(event) => void save(event)} className="space-y-4">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {editing && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">تعديل الهوية يحدّث بياناتها التعريفية في جميع المنشآت المرتبطة بها.</p>}
        {([['full_name', 'الاسم الكامل', 'text'], ['vytrexa_uid', 'الرقم الوطني', 'text'], ['date_of_birth', 'تاريخ الميلاد', 'date'], ['gender', 'الجنس', 'text'], ['phone', 'الهاتف', 'tel']] as const).map(([key, label, type]) =>
          <label key={key} className="block text-sm font-semibold">{label}
            <input required={key === 'full_name' || key === 'date_of_birth'} type={type} value={form[key]}
              onChange={(event) => setForm({ ...form, [key]: event.target.value })} className="mt-1 h-10 w-full rounded-lg border px-3 font-normal" />
          </label>)}
        {!editing && canLink && <>
          <label className="block text-sm font-semibold">المنشأة {is_superuser && '(اختياري)'}
            <ModernSelect required={!is_superuser} value={organizationId} onChange={(event) => setOrganizationId(event.target.value)}>
              <option value="">اختر المنشأة</option>{organizationOptions(true)}
            </ModernSelect>
          </label>
          {organizationId && <label className="block text-sm font-semibold">رقم الملف المحلي
            <input required maxLength={64} value={localMrn} onChange={(event) => setLocalMrn(event.target.value)} className="mt-1 h-10 w-full rounded-lg border px-3" />
          </label>}
        </>}
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={saving}>حفظ</PrimaryButton>
          <SecondaryButton disabled={saving} onClick={() => setFormOpen(false)}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
    {linkPatient && <Modal title={`ربط هوية ${linkPatient.full_name}`} onClose={() => { if (!saving) setLinkPatient(null) }}>
      <form onSubmit={(event) => void link(event)} className="space-y-4">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <label className="block text-sm font-semibold">المنشأة
          <ModernSelect required value={organizationId} onChange={(event) => setOrganizationId(event.target.value)}>
            <option value="">اختر المنشأة</option>{organizationOptions(false)}
          </ModernSelect>
        </label>
        <label className="block text-sm font-semibold">رقم الملف المحلي
          <input required maxLength={64} value={localMrn} onChange={(event) => setLocalMrn(event.target.value)} className="mt-1 h-10 w-full rounded-lg border px-3" />
        </label>
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={saving}>تأكيد الربط</PrimaryButton>
          <SecondaryButton disabled={saving} onClick={() => setLinkPatient(null)}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
    {accountPatient && <Modal title={`حساب المريض · ${accountPatient.full_name}`} onClose={() => { if (!saving) setAccountPatient(null) }}>
      <form onSubmit={(event) => void saveAccount(event)} className="space-y-4">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <p className="text-sm leading-6 text-slate-600">يمكن للمريض استخدام حسابه المهني الحالي إذا تطابق الرقم الوطني مع الهوية المسجلة.</p>
        <label className="block text-sm font-semibold">طريقة الربط
          <ModernSelect value={accountMode} onChange={(event) => setAccountMode(event.target.value as 'create' | 'link')}>
            <option value="create">إنشاء حساب جديد</option><option value="link">ربط حساب موجود</option>
          </ModernSelect>
        </label>
        <label className="block text-sm font-semibold">البريد الإلكتروني
          <input name="email" type="email" required autoComplete="email" className="mt-1 h-10 w-full rounded-lg border px-3" />
        </label>
        {accountMode === 'create' && <label className="block text-sm font-semibold">كلمة المرور الأولية
          <input name="password" type="password" required autoComplete="new-password" className="mt-1 h-10 w-full rounded-lg border px-3" />
        </label>}
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={saving}>حفظ الربط</PrimaryButton>
          <SecondaryButton disabled={saving} onClick={() => setAccountPatient(null)}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
  </div>
}
