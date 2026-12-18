import { useState, useCallback, useEffect } from 'react'
import { Plus } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../api/client'
import { Modal, PrimaryButton, ErrorAlert, SuccessAlert, LoadingState, Panel, StatusBadge } from './OperationalUI'
import { TableAction } from './TableAction'
import { RecordLifecycleActions } from './RecordLifecycleActions'
import { useAuth } from '../context/AuthContext'
import { permissionLabels } from '../utils/labels'

interface PermissionGroup {
  id: number
  name: string
  permissions: Record<string, boolean>
  organization_name: string | null
  is_system: boolean
  is_active: boolean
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
            <div className="grid grid-cols-2 gap-2 text-sm">
                {Object.entries(permissionLabels).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2">
                        <input type="checkbox" checked={!!form.permissions[key]} onChange={e => setForm({...form, permissions: {...form.permissions, [key]: e.target.checked}})} />
                        {label}
                    </label>
                ))}
            </div>
            <PrimaryButton onClick={saveGroup}>حفظ</PrimaryButton>
          </div>
        </Modal>
      )}
    </Panel>
  )
}
