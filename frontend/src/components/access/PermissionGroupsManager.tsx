import { useState, useCallback, useEffect } from 'react'
import { Plus } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { Modal, PrimaryButton, ErrorAlert, SuccessAlert, LoadingState, Panel, StatusBadge } from '../OperationalUI'
import { TableAction } from '../tables/TableAction'
import { RecordLifecycleActions } from '../tables/RecordLifecycleActions'
import { useAuth } from '../../context/AuthContext'
import { permissionLabels } from '../../utils/labels'

interface PermissionGroup {
  id: number
  name: string
  permissions: Record<string, boolean>
  organization_name: string | null
  is_system: boolean
  is_active: boolean
}

interface CatalogPermission { code: string; requires: string[] }
const categories: Record<string, string> = {
  users: 'الحسابات', memberships: 'العضويات', permissions: 'مجموعات الصلاحيات',
  patients: 'المرضى والخصوصية', clinical: 'الرعاية السريرية', lab: 'المختبر', pharmacy: 'الصيدلية',
  operations: 'التشغيل', workforce: 'الكوادر', supply: 'المخزون والمشتريات',
  organizations: 'المنشآت', facility_types: 'أنواع المنشآت', departments: 'الأقسام',
  licenses: 'التراخيص', sessions: 'الجلسات', audit: 'التدقيق', ministry: 'الوزارة', ai_assistant: 'الذكاء الاصطناعي',
}

export function PermissionGroupsManager({ mode: _mode }: { mode: 'ministry' | 'facility' }) {
  const { hasPermission } = useAuth()
  const canManage = hasPermission('permissions.manage')
  const [groups, setGroups] = useState<PermissionGroup[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [editingGroup, setEditingGroup] = useState<PermissionGroup | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [form, setForm] = useState({ name: '', permissions: {} as Record<string, boolean> })
  const [catalog, setCatalog] = useState<CatalogPermission[]>([])

  useEffect(() => {
    void apiClient.get<CatalogPermission[]>('/api/auth/permission-catalog/').then(({ data }) => setCatalog(data))
      .catch(() => setError('تعذر تحميل متطلبات الصلاحيات.'))
  }, [])

  function togglePermission(code: string, enabled: boolean) {
    const next = { ...form.permissions, [code]: enabled }
    function enableRequirements(key: string) {
      for (const required of catalog.find((item) => item.code === key)?.requires ?? []) {
        if (!next[required]) { next[required] = true; enableRequirements(required) }
      }
    }
    if (enabled) enableRequirements(code)
    else {
      let changed = true
      while (changed) {
        changed = false
        for (const item of catalog) if (next[item.code] && item.requires.some((required) => !next[required])) {
          next[item.code] = false; changed = true
        }
      }
    }
    setForm({ ...form, permissions: next })
  }

  const loadGroups = useCallback(async () => {
    setLoading(true)
    try {
      const response = await apiClient.get<PermissionGroup[]>('/api/auth/permission-groups/')
      setGroups(response.data)
    } catch (err) {
      setError(getApiErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadGroups()
  }, [loadGroups])

  const saveGroup = async () => {
    setError('')
    setSuccess('')
    try {
      if (editingGroup) {
        await apiClient.patch(`/api/auth/permission-groups/${editingGroup.id}/`, {
          name: form.name,
          permissions: form.permissions,
        })
        setSuccess('تم تحديث المجموعة بنجاح.')
      } else {
        await apiClient.post('/api/auth/permission-groups/', {
          name: form.name,
          permissions: form.permissions,
        })
        setSuccess('تم إنشاء المجموعة بنجاح.')
      }
      setIsModalOpen(false)
      loadGroups()
    } catch (err) {
      setError(getApiErrorMessage(err))
    }
  }

  return (
    <Panel title="إدارة مجموعات الصلاحيات" description="تحكم في الأدوار والصلاحيات المتاحة.">
      {canManage && <div className="mb-4">
        <PrimaryButton onClick={() => { setEditingGroup(null); setForm({ name: '', permissions: {} }); setIsModalOpen(true); }}><Plus size={16} className="ml-1" />إنشاء دور جديد</PrimaryButton>
      </div>}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {loading ? <LoadingState label="جارٍ التحميل..." /> : (
        <div className="space-y-2">
          {groups.map(group => (
            <div key={group.id} className="flex items-center justify-between p-3 border rounded-lg">
              <div>
                <p className="font-semibold">{group.name}</p>
                <p className="text-xs text-slate-500">{group.organization_name || 'عام (وزارة)'}</p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge value={group.is_active ? 'active' : 'inactive'} />
                {canManage && !group.is_system && <>
                  {group.is_active && <TableAction action="edit" label={`تعديل ${group.name}`} onClick={() => { setEditingGroup(group); setForm({ name: group.name, permissions: group.permissions }); setIsModalOpen(true) }} />}
                  <RecordLifecycleActions name={group.name} active={group.is_active} canToggle canDelete
                    onToggle={() => apiClient.patch(`/api/auth/permission-groups/${group.id}/`, { is_active: !group.is_active })}
                    onDelete={() => apiClient.delete(`/api/auth/permission-groups/${group.id}/`)} onChanged={() => void loadGroups()} />
                </>}
              </div>
            </div>
          ))}
        </div>
      )}
      
      {isModalOpen && (
        <Modal title={editingGroup ? 'تعديل دور' : 'إنشاء دور'} onClose={() => setIsModalOpen(false)}>
          <div className="p-4 space-y-4">
            <label className="block text-sm font-semibold">اسم الدور</label>
            <input className="w-full border p-2 rounded" value={form.name} onChange={e => setForm({...form, name: e.target.value})} />
            <label className="block text-sm font-semibold">الصلاحيات</label>
            <p className="text-xs text-slate-500">تُفعّل الصلاحيات المطلوبة تلقائيًا. إلغاء صلاحية أساسية يلغي ما يعتمد عليها.</p>
            {Object.entries(categories).map(([prefix, title]) => {
              const entries = catalog.filter((item) => item.code.split('.')[0] === prefix)
              return entries.length > 0 && <fieldset key={prefix} className="rounded-xl border border-slate-200 p-3">
                <legend className="px-2 text-sm font-bold">{title}</legend>
                <div className="grid gap-2 sm:grid-cols-2">{entries.map(({ code, requires }) => <label key={code} className="flex items-start gap-2 rounded-lg bg-slate-50 p-2 text-sm">
                  <input type="checkbox" checked={!!form.permissions[code]} onChange={(e) => togglePermission(code, e.target.checked)} />
                  <span>{permissionLabels[code] ?? code}{requires.length > 0 && <small className="block text-slate-500">يتطلب {requires.map((key) => permissionLabels[key] ?? key).join('، ')}</small>}</span>
                </label>)}</div>
              </fieldset>
            })}
            <PrimaryButton onClick={saveGroup}>حفظ</PrimaryButton>
          </div>
        </Modal>
      )}
    </Panel>
  )
}
