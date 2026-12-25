import { useState, useCallback, useEffect } from 'react'
import { Plus } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import {
  Modal,
  PrimaryButton,
  ErrorAlert,
  SuccessAlert,
  LoadingState,
  Panel,
  StatusBadge,
} from '../OperationalUI'
import { TableAction } from '../tables/TableAction'
import { RecordLifecycleActions } from '../tables/RecordLifecycleActions'
import { useAuth } from '../../context/AuthContext'
import { permissionLabels } from '../../utils/labels'
import { DataTable } from '../tables/DataTable'
import { SearchInput } from '../forms/SearchInput'

import { ModelAccessManager, type ModelUser } from './ModelAccessManager'

interface PermissionGroup {
  id: number
  name: string
  permissions: Record<string, boolean>
  organization?: number | null
  model_users?: number[]
  individual?: boolean
  organization_name: string | null
  is_system: boolean
  is_active: boolean
}

interface CatalogPermission {
  code: string
  requires: string[]
}
const categories: Record<string, string> = {
  users: 'الحسابات',
  memberships: 'العضويات',
  permissions: 'مجموعات الصلاحيات',
  patients: 'المرضى والخصوصية',
  clinical: 'الرعاية السريرية',
  lab: 'المختبر',
  pharmacy: 'الصيدلية',
  operations: 'التشغيل',
  workforce: 'الكوادر',
  supply: 'المخزون والمشتريات',
  organizations: 'المنشآت',
  facility_types: 'أنواع المنشآت',
  departments: 'الأقسام',
  licenses: 'التراخيص',
  sessions: 'الجلسات',
  audit: 'التدقيق',
  statistics: 'الإحصائيات الوطنية',
  specialties: 'الاختصاصات الطبية',
  ministry: 'الوزارة',
  ai_assistant: 'الذكاء الاصطناعي',
  ai_models: 'إدارة نماذج الذكاء الاصطناعي',
}

export function PermissionGroupsManager({ mode }: { mode: 'ministry' | 'facility' }) {
  const { hasPermission, is_superuser } = useAuth()
  const canManage = is_superuser || (mode === 'facility' && hasPermission('permissions.manage'))
  const [search, setSearch] = useState('')
  const [users, setUsers] = useState<ModelUser[]>([])
  const [recipients, setRecipients] = useState<number[]>([])
  const [saving, setSaving] = useState(false)
  const [groups, setGroups] = useState<PermissionGroup[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [editingGroup, setEditingGroup] = useState<PermissionGroup | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [form, setForm] = useState({ name: '', permissions: {} as Record<string, boolean> })
  const [catalog, setCatalog] = useState<CatalogPermission[]>([])

  useEffect(() => {
    void apiClient
      .get<CatalogPermission[]>('/api/auth/permission-catalog/')
      .then(({ data }) => setCatalog(data))
      .catch(() => setError('تعذر تحميل متطلبات الصلاحيات.'))
  }, [])

  function togglePermission(code: string, enabled: boolean) {
    const next = { ...form.permissions, [code]: enabled }
    function enableRequirements(key: string) {
      for (const required of catalog.find((item) => item.code === key)?.requires ?? []) {
        if (!next[required]) {
          next[required] = true
          enableRequirements(required)
        }
      }
    }
    if (enabled) enableRequirements(code)
    else {
      let changed = true
      while (changed) {
        changed = false
        for (const item of catalog)
          if (next[item.code] && item.requires.some((required) => !next[required])) {
            next[item.code] = false
            changed = true
          }
      }
    }
    setForm({ ...form, permissions: next })
  }

  const loadGroups = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await apiClient.get<PermissionGroup[]>('/api/auth/permission-groups/')
      setGroups(response.data)
    } catch (err) {
      setError(getApiErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [is_superuser])

  const loadModelUsers = useCallback(async () => {
    if (!is_superuser) return
    try {
      const access = await apiClient.get<{ users: ModelUser[] }>('/api/ai/models/access/')
      setUsers(access.data.users)
    } catch (err) {
      setError(getApiErrorMessage(err))
    }
  }, [is_superuser])

  useEffect(() => {
    void loadGroups()
    void loadModelUsers()
  }, [loadGroups, loadModelUsers])

  const rows: PermissionGroup[] = [
    ...groups,
    ...users
      .filter((user) => Object.values(user.permissions).some(Boolean))
      .map((user) => ({
        id: user.id,
        name: user.name,
        organization_name: user.email,
        individual: true,
        permissions: user.permissions,
        is_system: false,
        is_active: true,
      })),
  ]
  const filtered = rows.filter((row) =>
    [row.name, row.organization_name].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
  )
  const canAssignModels = is_superuser

  function openEditor(group: PermissionGroup | null) {
    setError('')
    setEditingGroup(group)
    setRecipients(group?.model_users ?? [])
    const permissions = { ...group?.permissions }
    const pending = Object.keys(permissions).filter((code) => permissions[code])
    while (pending.length) {
      const code = pending.pop()
      for (const key of catalog.find((item) => item.code === code)?.requires ?? []) {
        if (!permissions[key]) {
          permissions[key] = true
          pending.push(key)
        }
      }
    }
    setForm({ name: group?.name ?? '', permissions })
    setIsModalOpen(true)
  }

  async function saveGroup() {
    setSaving(true)
    setError('')
    setSuccess('')
    const permissions = Object.fromEntries(Object.entries(form.permissions).filter(([, enabled]) => enabled))
    const payload = {
      ...(!editingGroup?.is_system && { name: form.name.trim() }),
      permissions,
      ...(canAssignModels && { model_users: permissions['ai_models.view'] ? recipients : [] }),
    }
    try {
      if (editingGroup?.individual) {
        await apiClient.patch('/api/ai/models/access/', { user_id: editingGroup.id, permissions })
      } else if (editingGroup) {
        await apiClient.patch(`/api/auth/permission-groups/${editingGroup.id}/`, payload)
      } else {
        await apiClient.post('/api/auth/permission-groups/', payload)
      }
      setSuccess('تم حفظ الصلاحيات.')
      setIsModalOpen(false)
      await loadGroups()
      void loadModelUsers()
    } catch (err) {
      setError(getApiErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Panel
      title="إدارة مجموعات الصلاحيات"
      description="تسري تغييرات المجموعة على جميع الأعضاء المرتبطين بها."
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput
          className="min-w-0 flex-1"
          placeholder="البحث باسم المجموعة أو الجهة"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {canManage && (
          <PrimaryButton disabled={!catalog.length} onClick={() => openEditor(null)}>
            <Plus size={16} className="ml-1" />
            إنشاء مجموعة
          </PrimaryButton>
        )}
      </div>
      {error && !isModalOpen && <ErrorAlert>{error}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {loading ? (
        <LoadingState label="جارٍ التحميل…" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <DataTable sortableColumns={[0, 1, 2, 3, 4]} className="min-w-[700px] text-sm">
            <thead>
              <tr>
                <th>المجموعة أو الحساب</th>
                <th>الجهة</th>
                <th>النوع</th>
                <th>عدد الصلاحيات</th>
                <th>الحالة</th>
                <th>الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((group) => {
                const editable = canManage && (is_superuser || (!group.is_system && !!group.organization))
                return (
                  <tr key={group.individual ? 'user-' + group.id : group.id}>
                    <td className="font-semibold">
                      {group.name}
                      {group.individual && (
                        <p dir="ltr" className="text-xs text-slate-500">
                          {group.organization_name}
                        </p>
                      )}
                    </td>
                    <td>{group.individual ? 'وزارة الصحة' : group.organization_name || 'عامة'}</td>
                    <td>{group.individual ? 'منح فردي سابق للنماذج' : group.is_system ? 'نظام' : 'مخصصة'}</td>
                    <td>{Object.values(group.permissions).filter(Boolean).length}</td>
                    <td>
                      <StatusBadge value={group.is_active ? 'active' : 'inactive'} />
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        {editable && catalog.length > 0 && (
                          <TableAction
                            action="edit"
                            label={`تعديل ${group.name}`}
                            onClick={() => openEditor(group)}
                          />
                        )}
                        {editable && !group.is_system && !group.individual && (
                          <RecordLifecycleActions
                            name={group.name}
                            active={group.is_active}
                            canToggle
                            canDelete
                            onToggle={() =>
                              apiClient.patch(`/api/auth/permission-groups/${group.id}/`, {
                                is_active: !group.is_active,
                              })
                            }
                            onDelete={() => apiClient.delete(`/api/auth/permission-groups/${group.id}/`)}
                            onChanged={() => void loadGroups()}
                          />
                        )}
                        {!editable && 'للقراءة فقط'}
                      </div>
                    </td>
                  </tr>
                )
              })}
              {!filtered.length && (
                <tr>
                  <td colSpan={6}>لا توجد نتائج مطابقة.</td>
                </tr>
              )}
            </tbody>
          </DataTable>
        </div>
      )}
      {isModalOpen && (
        <Modal
          title={editingGroup ? 'تعديل الصلاحيات' : 'إنشاء مجموعة'}
          onClose={() => setIsModalOpen(false)}
        >
          <div className="p-4 space-y-4">
            <label className="block text-sm font-semibold">
              {editingGroup?.individual ? 'الحساب' : 'اسم المجموعة'}
            </label>
            {error && <ErrorAlert>{error}</ErrorAlert>}
            <input
              disabled={editingGroup?.is_system || editingGroup?.individual}
              className="w-full border p-2 rounded"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <label className="block text-sm font-semibold">الصلاحيات</label>
            <p className="text-xs text-slate-500">
              تُفعّل الصلاحيات المطلوبة تلقائيًا. إلغاء صلاحية أساسية يلغي ما يعتمد عليها.
            </p>
            {Object.entries(categories).map(([prefix, title]) => {
              if (editingGroup?.individual && prefix !== 'ai_models') return null
              if (prefix === 'ai_models' && !canAssignModels) return null
              const entries = catalog.filter((item) => item.code.split('.')[0] === prefix)
              return (
                entries.length > 0 && (
                  <fieldset key={prefix} className="rounded-xl border border-slate-200 p-3">
                    <legend className="px-2 text-sm font-bold">{title}</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {entries.map(({ code, requires }) => (
                        <label
                          key={code}
                          className="flex items-start gap-2 rounded-lg bg-slate-50 p-2 text-sm"
                        >
                          <input
                            type="checkbox"
                            checked={!!form.permissions[code]}
                            onChange={(e) => togglePermission(code, e.target.checked)}
                          />
                          <span>
                            {permissionLabels[code] ?? code}
                            {requires.length > 0 && (
                              <small className="block text-slate-500">
                                يتطلب {requires.map((key) => permissionLabels[key] ?? key).join('، ')}
                              </small>
                            )}
                          </span>
                        </label>
                      ))}
                    </div>
                    {prefix === 'ai_models' &&
                      !editingGroup?.individual &&
                      form.permissions['ai_models.view'] && (
                        <ModelAccessManager users={users} recipients={recipients} onChange={setRecipients} />
                      )}
                  </fieldset>
                )
              )
            })}
            <PrimaryButton disabled={saving || !form.name.trim()} onClick={saveGroup}>
              حفظ
            </PrimaryButton>
          </div>
        </Modal>
      )}
    </Panel>
  )
}
