import { useState, useCallback } from 'react'
import { Modal, PrimaryButton, SecondaryButton, ErrorAlert, SuccessAlert, LoadingState } from './OperationalUI'
import { apiClient, getApiErrorMessage } from '../api/client'
import type { OrganizationInfo } from '../types/auth'

interface PermissionGroupOption {
  value: number
  label: string
  is_system: boolean
  permissions: string[]
}

interface OnboardingFormData {
  full_name: string
  email: string
  password?: string
  organization_id?: number
  department_id?: number
  is_primary: boolean
  must_change_password: boolean
  link_existing: boolean
  selected_permission_group_ids: number[]
}

export function UserOnboardingModal({
  isOpen,
  onClose,
  activeOrganization,
  defaultOrganizationId,
}: {
  isOpen: boolean
  onClose: () => void
  activeOrganization?: OrganizationInfo
  defaultOrganizationId?: number | null
}) {
  if (!isOpen) return null

  const [form, setForm] = useState<OnboardingFormData>({
    full_name: '',
    email: '',
    password: undefined,
    organization_id: defaultOrganizationId ?? activeOrganization?.id,
    department_id: undefined,
    is_primary: true,
    must_change_password: true,
    link_existing: false,
    selected_permission_group_ids: [],
  })

  const [error, setError] = useState<string>('')
  const [success, setSuccess] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [loadingGroups, setLoadingGroups] = useState(false)
  const [permissionGroups, setPermissionGroups] = useState<PermissionGroupOption[]>([])
  const [filter, setFilter] = useState<string>('')

  // Filter permission groups
  const filteredGroups = permissionGroups.filter((g) =>
    g.label.toLowerCase().includes(filter.toLowerCase())
  )

  // Load permission groups from API
  const loadPermissionGroups = useCallback(async () => {
    const orgId = defaultOrganizationId ?? activeOrganization?.id
    if (!orgId) return
    setLoadingGroups(true)
    try {
      const response = await apiClient.get<PermissionGroupOption[]>(
        `/api/auth/permission-catalog/?filter=${filter}`
      )
      setPermissionGroups(response.data)
    } catch (error) {
      setError(getApiErrorMessage(error))
    } finally {
      setLoadingGroups(false)
    }
  }, [activeOrganization, defaultOrganizationId, filter])

  // Handle form submission
  const handleSubmit = useCallback(async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    setSuccess('')
    setLoading(true)

    try {
      await apiClient.post('/api/auth/users/onboard/', {
        full_name: form.full_name,
        email: form.email,
        password: form.password,
        organization_id: form.organization_id,
        permission_group_ids: form.selected_permission_group_ids,
        department_id: form.department_id,
        is_primary: form.is_primary,
        must_change_password: form.must_change_password,
        link_existing: form.link_existing,
      })

      setSuccess('تم إنشاء المستخدم والمنشأة بنجاح.')
      setForm({
        full_name: '',
        email: '',
        password: undefined,
        organization_id: activeOrganization?.id,
        department_id: undefined,
        is_primary: true,
        must_change_password: true,
        link_existing: false,
        selected_permission_group_ids: [],
      })
      onClose()
    } catch (error: any) {
      setError(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [form, activeOrganization, onClose])

  // Handle cancel
  const handleCancel = useCallback(() => {
    setError('')
    setSuccess('')
    onClose()
  }, [onClose])

  // Handle organization change
  const handleOrgChange = useCallback(async (orgId: number | undefined) => {
    setForm((prev) => ({
      ...prev,
      organization_id: orgId,
      selected_permission_group_ids: [],
    }))
    await loadPermissionGroups()
  }, [loadPermissionGroups])

  return (
    <Modal title="إنشاء مستخدم جديد" onClose={handleCancel} maxWidth="max-w-3xl">
      {loading && <LoadingState label="جاري إنشاء المستخدم…" />}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}

      <form
        className="space-y-6 p-6"
        onSubmit={handleSubmit}
      >
        {/* Full Name */}
        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1.5">
            الاسم الكامل
          </label>
          <input
            required
            type="text"
            value={form.full_name}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, full_name: e.target.value }))
            }
            className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm"
            placeholder="مثال: أحمد سالم"
          />
        </div>

        {/* Email */}
        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1.5">
            البريد الإلكتروني
          </label>
          <input
            required
            type="email"
            value={form.email}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, email: e.target.value }))
            }
            className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm"
            placeholder="example@vytrexa.com"
          />
        </div>

        {/* Password */}
        {activeOrganization?.id ? (
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              كلمة المرور
            </label>
            <input
              type="password"
              value={form.password ?? ''}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, password: e.target.value }))
              }
              className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm"
              placeholder="اسمح بترك empty لتوليد كلمة مرور مؤقتة"
            />
            <p className="mt-1 text-xs text-slate-500">
              {'اسمح للمجال بتوليد كلمة مرور مؤقتة'}
            </p>
          </div>
        ) : (
          <p className="mt-1 text-xs text-slate-500">
            لا يمكن إنشاء مستخدم بدون منشأة. اختر منشأة أولاً.
          </p>
        )}

        {/* Organization */}
        {!activeOrganization && (
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              المنشأة
            </label>
            <select
              value={form.organization_id ?? ''}
              onChange={(e) => handleOrgChange(Number(e.target.value) || undefined)}
              className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm"
            >
              <option value="">اختر منشأة</option>
              {/* Organizations will be populated from context */}
            </select>
          </div>
        )}

        {/* Department */}
        {form.organization_id && (
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              القسم
            </label>
            <select
              value={form.department_id ?? ''}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, department_id: Number(e.target.value) || undefined }))
              }
              className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm"
            >
              <option value="">لا asign القسم</option>
            </select>
          </div>
        )}

        {/* Permission Groups */}
        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1.5">
            مجموعات الصلاحيات
          </label>

          <div className="flex items-center gap-2 mb-2">
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="بحث عن مجموعة صلاحيات..."
              className="flex-1 rounded-xl border border-slate-200 px-3 py-1.5 text-sm"
            />
            <PrimaryButton
              onClick={loadPermissionGroups}
              disabled={loadingGroups || !activeOrganization}
              className="px-3 py-1.5 text-xs font-semibold"
            >
              {loadingGroups ? 'جارٍ التحميل…' : 'تحميل'}
            </PrimaryButton>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto">
            {filteredGroups.length === 0 && loadingGroups ? (
              <p className="text-sm text-slate-500">لا توجد مجموعات مطابقة</p>
            ) : filteredGroups.map((group) => (
              <label
                key={group.value}
                className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700"
              >
                <input
                  type="checkbox"
                  checked={form.selected_permission_group_ids.includes(group.value)}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      selected_permission_group_ids:
                        e.target.checked
                          ? [...prev.selected_permission_group_ids, group.value]
                          : prev.selected_permission_group_ids.filter(
                              (id) => id !== group.value
                            ),
                    }))
                  }
                  className="mt-0.5"
                />
                <span className="min-w-0">{group.label}</span>
                {group.is_system && (
                  <span
                    className="text-[10px] text-teal-800 ml-auto"
                  >
                    قالب جاهز
                  </span>
                )}
              </label>
            ))}
          </div>

          {permissionGroups.length === 0 && !loadingGroups && (
            <p className="mt-2 text-xs text-slate-500">
              لا توجد مجموعات صلاحيات. يمكنك إنشاء مجموعة جديدة من قسم الصلاحيات.
            </p>
          )}
        </div>

        {/* Form actions */}
        <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t border-slate-200">
          <SecondaryButton type="button" onClick={handleCancel}>
            إلغاء
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={loading}>
            {loading ? 'جارٍ الحفظ…' : 'إنشاء مستخدم'}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  )
}