import { useEffect, useState, type FormEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { Modal, ErrorAlert, PrimaryButton, SecondaryButton } from '../../components/OperationalUI'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { useFacilityTypeLabel } from '../../hooks/useFacilityTypeLabel'
import type { OrganizationInfo } from '../../types/auth'
import { useAuth } from '../../context/AuthContext'
import { apiClient, getApiErrorMessage } from '../../api/client'
import type { DepartmentOption, PermissionGroupOption } from './accountTypes'

interface CreateForm {
  ministry_account: boolean
  full_name: string
  username: string
  national_id: string
  email: string
  password: string
  organization_id: string
  department_id: string
  department_ids: string[]
  permission_group_ids: string[]
  license_number: string
  specialty: string
  license_expires_at: string
  issuing_authority: string
  is_primary: boolean
  must_change_password: boolean
  link_existing: boolean
}

interface Props {
  organizations: OrganizationInfo[]
  departments: DepartmentOption[]
  permissionGroups: PermissionGroupOption[]
  onClose: () => void
  onSaved: () => void
}

export function CreateAccountDialog({
  organizations,
  departments,
  permissionGroups,
  onClose,
  onSaved,
}: Props) {
  const { is_superuser } = useAuth()
  const getTypeLabel = useFacilityTypeLabel()
  const [createError, setCreateError] = useState('')
  const [creating, setCreating] = useState(false)
  const [specialties, setSpecialties] = useState<Array<{ id: number; name: string }>>([])
  useEffect(() => {
    const controller = new AbortController()
    apiClient.get<Array<{ id: number; name: string }>>('/api/ministry/medical-specialties/', {
      params: { active: 1 }, signal: controller.signal,
    }).then(({ data }) => setSpecialties(data))
      .catch(error => { if (!controller.signal.aborted) setCreateError(getApiErrorMessage(error)) })
    return () => controller.abort()
  }, [])
  const [form, setForm] = useState<CreateForm>({
    ministry_account: false,
    full_name: '',
    username: '',
    national_id: '',
    email: '',
    password: '',
    organization_id: '',
    department_id: '',
    department_ids: [],
    permission_group_ids: [],
    license_number: '',
    specialty: '',
    license_expires_at: '',
    issuing_authority: '',
    is_primary: true,
    must_change_password: true,
    link_existing: false,
  })

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setCreating(true)
    setCreateError('')
    try {
      const permissionGroupIds = form.permission_group_ids.map(Number)

      await apiClient.post('/api/auth/user-onboard/', {
        full_name: form.full_name.trim(),
        username: form.username.trim() || undefined,
        national_id: form.national_id.trim() || null,
        email: form.email.trim(),
        password: form.password || undefined,
        organization_id: form.organization_id ? Number(form.organization_id) : null,
        ministry_account: is_superuser && form.ministry_account,
        department_id: form.department_id ? Number(form.department_id) : null,
        department_ids: form.department_ids.map(Number),
        permission_group_ids: permissionGroupIds,
        professional_license: form.license_number
          ? {
              license_number: form.license_number,
              specialty: form.specialty,
              expires_at: form.license_expires_at,
              issuing_authority: form.issuing_authority,
              status: 'active',
            }
          : null,
        is_primary: form.is_primary,
        must_change_password: form.must_change_password,
        link_existing: form.link_existing,
      })

      onSaved()
    } catch (error) {
      setCreateError(getApiErrorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  const relevantGroups = permissionGroups.filter((group) => {
    if (!group.is_active) return false
    if (!form.organization_id) return false
    return group.organization === null || group.organization === Number(form.organization_id)
  })

  return (
    <Modal
      title="إنشاء حساب جديد"
      maxWidth="max-w-3xl"
      busy={creating}
      closeOnBackdrop={false}
      onClose={onClose}
    >
      <form onSubmit={handleCreate} dir="rtl" className="space-y-5">
        {createError && <ErrorAlert>{createError}</ErrorAlert>}
        <AccountSection title="البيانات الشخصية" description="معلومات تعريف الحساب وتسجيل الدخول">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="الاسم الكامل">
              <input
                required
                value={form.full_name}
                onChange={(event) => setForm((current) => ({ ...current, full_name: event.target.value }))}
                className="form-control"
              />
            </Field>
            <Field label="اسم المستخدم (اختياري)">
              <input
                dir="ltr"
                value={form.username}
                onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))}
                className="form-control"
              />
            </Field>
            <Field label="الرقم الوطني (اختياري)">
              <input
                value={form.national_id}
                onChange={(event) => setForm((current) => ({ ...current, national_id: event.target.value }))}
                className="form-control"
              />
            </Field>
            <Field label="البريد الإلكتروني">
              <input
                required
                type="email"
                dir="ltr"
                value={form.email}
                onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
                className="form-control"
              />
            </Field>
            <Field label="كلمة المرور (اختياري — ستُولّد مؤقتة عند تركها فارغة)">
              <input
                type="password"
                dir="ltr"
                value={form.password}
                onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))}
                className="form-control"
              />
            </Field>
          </div>
        </AccountSection>
        <AccountSection title="المنشأة والصلاحيات" description="حدد جهة العمل والأقسام ومجموعات الصلاحيات">
          {is_superuser && form.organization_id && <label className="mb-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.ministry_account} onChange={e => setForm(current => ({ ...current, ministry_account: e.target.checked }))} />
            حساب وزارة مع عضوية منشأة
          </label>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="المنشأة">
              <ModernSelect
                value={form.organization_id}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    organization_id: event.target.value,
                    department_id: '',
                    department_ids: [],
                    permission_group_ids: [],
                  }))
                }
                className="form-control"
              >
                <option value="">حساب وزارة بدون عضوية منشأة</option>
                {organizations.filter(org => org.org_type !== 'hq').map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} — {getTypeLabel(org.org_type)}
                  </option>
                ))}
              </ModernSelect>
            </Field>
            <Field label="القسم / العيادة الفرعي">
              <ModernSelect
                multiple
                value={form.department_ids}
                onChange={(event) => {
                  const values = Array.from(event.target.selectedOptions, (option) => option.value).filter(
                    Boolean,
                  )
                  setForm((current) => ({
                    ...current,
                    department_ids: values,
                    department_id: values[0] ?? '',
                  }))
                }}
                className="form-control"
              >
                <option value="">بدون قسم محدد</option>
                {departments
                  .filter(
                    (dept) => !form.organization_id || dept.organization_id === Number(form.organization_id),
                  )
                  .map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.name}
                    </option>
                  ))}
              </ModernSelect>
            </Field>
            {form.organization_id && <Field label="مجموعات صلاحيات المنشأة">
              <ModernSelect
                multiple
                value={form.permission_group_ids}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    permission_group_ids: Array.from(event.target.selectedOptions, (option) => option.value),
                  }))
                }
                className="form-control"
              >
                {relevantGroups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </ModernSelect>
              {relevantGroups.length > 0 && (
                <span className="mt-1 block text-xs text-slate-400">
                  المتاح لهذه المنشأة:{' '}
                  {relevantGroups.map((group) => `${group.id}: ${group.name}`).join(' · ')}
                </span>
              )}
            </Field>}
            {!form.organization_id && <p className="text-sm text-slate-500">تُمنح صلاحيات الوزارة من صفحة نطاقات صلاحيات المحافظات بعد إنشاء الحساب.</p>}
          </div>
        </AccountSection>
        <AccountSection title="الترخيص المهني" description="اختياري، أدخل رقم الترخيص لإظهار بقية الحقول">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="رقم الترخيص المهني (اختياري)">
              <input
                dir="ltr"
                value={form.license_number}
                onChange={(event) =>
                  setForm((current) => ({ ...current, license_number: event.target.value }))
                }
                className="form-control"
              />
            </Field>
            {form.license_number && (
              <>
                <Field label="الاختصاص">
                  <ModernSelect required value={form.specialty}
                    onChange={event => setForm(current => ({ ...current, specialty: event.target.value }))}>
                    <option value="">اختر الاختصاص</option>
                    {specialties.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
                  </ModernSelect>
                </Field>
                <Field label="تاريخ انتهاء الترخيص">
                  <input
                    required
                    type="date"
                    value={form.license_expires_at}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, license_expires_at: event.target.value }))
                    }
                    className="form-control"
                  />
                </Field>
                <Field label="جهة إصدار الترخيص">
                  <input
                    required
                    value={form.issuing_authority}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, issuing_authority: event.target.value }))
                    }
                    className="form-control"
                  />
                </Field>
              </>
            )}
          </div>
        </AccountSection>
        <AccountSection title="إعدادات الحساب">
          <div className="grid gap-3 text-sm text-slate-700 sm:grid-cols-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.is_primary}
                onChange={(event) => setForm((current) => ({ ...current, is_primary: event.target.checked }))}
              />{' '}
              عضوية رئيسية
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.must_change_password}
                onChange={(event) =>
                  setForm((current) => ({ ...current, must_change_password: event.target.checked }))
                }
              />{' '}
              إجبار تغيير كلمة المرور عند أول دخول
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.link_existing}
                onChange={(event) =>
                  setForm((current) => ({ ...current, link_existing: event.target.checked }))
                }
              />{' '}
              ربط مستخدم موجود بنفس البريد بدلاً من الإنشاء
            </label>
          </div>
        </AccountSection>
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
          <SecondaryButton disabled={creating} onClick={onClose}>
            إلغاء
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={creating}>
            {creating && <Loader2 size={14} className="animate-spin" />} إنشاء الحساب
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  )
}

function AccountSection({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-5">
      <div className="mb-4 border-b border-slate-200 pb-3">
        <h3 className="font-semibold text-slate-900">{title}</h3>
        {description && <p className="mt-1 text-xs text-slate-500">{description}</p>}
      </div>
      {children}
    </section>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-xs font-semibold text-slate-500">
      {label}
      <span className="mt-1 block">{children}</span>
    </label>
  )
}
