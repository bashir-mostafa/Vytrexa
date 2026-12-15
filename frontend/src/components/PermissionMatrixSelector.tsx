import { useState, useCallback } from 'react'
import { Modal, PrimaryButton, SecondaryButton, ErrorAlert, SuccessAlert, LoadingState } from './OperationalUI'
import { apiClient, getApiErrorMessage } from '../api/client'
import type { UserProfile } from '../types/auth'
import { permissionLabels } from '../utils/labels'

interface UserWithPermissions extends UserProfile {
  permission_group_ids?: number[]
  extra_permissions?: Record<string, boolean>
}

interface PermissionGroupOption {
  value: number
  label: string
  is_system: boolean
  permissions: string[]
}

interface PermissionMatrixForm {
  user: string
  membership_id: string
  user_name: string
  email: string
  selected_permission_group_ids: number[]
  selected_extra_permissions: Record<string, boolean>
}

export function PermissionMatrixSelector({
  isOpen,
  onClose,
}: {
  isOpen: boolean
  onClose: () => void
}) {
  const [form, setForm] = useState<PermissionMatrixForm>({
    user: '',
    membership_id: '',
    user_name: '',
    email: '',
    selected_permission_group_ids: [],
    selected_extra_permissions: {},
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

  // Load permission catalog
  const loadPermissionGroups = useCallback(async () => {
    setLoadingGroups(true)
    try {
      const response = await apiClient.get<{ id: number; name: string; is_system: boolean; permissions: Record<string, boolean> }[]>('/api/auth/permission-groups/')
      setPermissionGroups(response.data.map((group) => ({ value: group.id, label: group.name, is_system: group.is_system, permissions: Object.keys(group.permissions ?? {}) })))
    } catch (error) {
      setError(getApiErrorMessage(error))
    } finally {
      setLoadingGroups(false)
    }
  }, [filter])

  // Handle user selection change
  const handleUserChange = useCallback(async (userId: string) => {
    try {
      const response = await apiClient.get<UserWithPermissions[]>(`/api/auth/users/lookup/?query=${userId}`)
      if (response.data.length > 0) {
        const user = response.data[0]
        const memberships = await apiClient.get<{ id: number; permission_groups: { permission_group: number }[]; extra_permissions: Record<string, boolean> }[]>(`/api/auth/memberships/?user_id=${user.id}`)
        const membership = memberships.data[0]
        setForm({
          user: user.id.toString(),
          membership_id: membership?.id.toString() ?? '',
          user_name: user.full_name,
          email: user.email,
          selected_permission_group_ids: membership?.permission_groups.map((group) => group.permission_group) ?? [],
          selected_extra_permissions: membership?.extra_permissions ?? {},
        })
      } else {
        setForm({
          user: '',
          membership_id: '',
          user_name: '',
          email: '',
          selected_permission_group_ids: [],
          selected_extra_permissions: {},
        })
      }
    } catch (error) {
      setError(getApiErrorMessage(error))
    }
  }, [])

  // Handle form submission - update user permissions
  const handleSubmit = useCallback(async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    setSuccess('')
    setLoading(true)

    try {
      if (!form.membership_id) throw new Error('No active membership was found for this user.')
      await apiClient.patch(`/api/auth/memberships/${form.membership_id}/`, {
        permission_group_ids: form.selected_permission_group_ids,
        extra_permissions: form.selected_extra_permissions,
      })

      setSuccess('تم تحديث صلاحيات المستخدم بنجاح.')
      onClose()
    } catch (error: any) {
      setError(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [form, onClose])

  if (!isOpen) return null
  return (
    <Modal title="محدد أذونات المستخدم" onClose={onClose} maxWidth="max-w-3xl">
      {loading && <LoadingState label="جاري تحديث الأذونات…" />}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}

      <form className="space-y-6 p-6" onSubmit={handleSubmit}>
        {/* User Lookup */}
        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1.5">
            البحث عن مستخدم
          </label>
          <div className="relative">
            <input
              type="text"
              value={form.user_name}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, user_name: e.target.value }))
              }
              placeholder="اكتب الاسم أو البريد الإلكتروني..."
              className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm pr-8"
            />
            <PrimaryButton
              onClick={() => handleUserChange(form.user_name)}
              disabled={!form.user_name.trim() || loading}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white"
            >
              {loading ? 'جارٍ…' : 'بحث'}
            </PrimaryButton>
          </div>

          {form.user && form.user_name && (
            <div className="mt-3 p-3 rounded-xl border border-teal-200 bg-teal-50">
              <p className="font-semibold text-slate-900">{form.user_name}</p>
              <p className="text-sm text-slate-500">{form.email}</p>
            </div>
          )}

          {error && <ErrorAlert>{error}</ErrorAlert>}
        </div>

        {/* Permission Groups */}
        {!form.user && (
          <div className="mt-4">
            <p className="text-xs text-slate-500">
              أدخل اسم المستخدم أو البريد الإلكتروني للبحث واختيار صلاحياته.
            </p>
          </div>
        )}

        {form.user && (
          <>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                مجموعات الصلاحيات
              </label>

            <div className="flex items-center gap-2 mb-2">
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="بحث عن مجموعة..."
                className="flex-1 rounded-xl border border-slate-200 px-3 py-1.5 text-sm"
              />
              <PrimaryButton
                onClick={loadPermissionGroups}
                disabled={loadingGroups || !form.user}
                className="px-3 py-1.5 text-xs font-semibold"
              >
                {loadingGroups ? 'جارٍ التحميل…' : 'تحميل'}
              </PrimaryButton>
            </div>

            <div className="space-y-2 max-h-80 overflow-y-auto">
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
                لا توجد مجموعات صلاحيات متوفرة.
              </p>
            )}
          </div>

          {/* Extra Permissions */}
          <div className="mt-4">
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              الصلاحيات الإضافية
            </label>
            <p className="text-xs text-slate-500 mb-2">
              اختر الصلاحيات الإضافية للمستخدم مباشرة:
            </p>
            <div className="space-y-1.5">
              {['encounters', 'diagnoses', 'prescriptions', 'clinical_orders', 'lab_results'].map(
                (code) => (
                  <label key={code} className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={form.selected_extra_permissions[code] === true}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          selected_extra_permissions:
                            e.target.checked
                              ? { ...prev.selected_extra_permissions, [code]: true }
                              : { ...prev.selected_extra_permissions, [code]: false },
                        }))
                      }
                      className="mt-0.5 rounded border border-slate-300 w-4 h-4 focus:ring-teal-500"
                    />
                    <span className="min-w-0">{permissionLabels[code] ?? code}</span>
                  </label>
                ),
              )}
            </div>
          </div>

          {/* Form actions */}
          <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t border-slate-200">
            <SecondaryButton type="button" onClick={onClose}>
              إلغاء
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={loading}>
              {loading ? 'جارٍ التحديث…' : 'تحديث الأذونات'}
            </PrimaryButton>
          </div>
        </>
      )}

        {(!form.user || !form.user_name) && (
          <p className="mt-4 text-xs text-slate-500">
            أدخل اسم المستخدم أو البريد الإلكتروني للمتابعة.
          </p>
        )}
      </form>
    </Modal>
  )
}
