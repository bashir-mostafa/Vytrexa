import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { KeyRound, Plus, UsersRound } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import {
  EmptyState,
  ErrorAlert,
  PageHeader,
  Panel,
  PrimaryButton,
  SecondaryButton,
  SuccessAlert,
  StatusBadge,
} from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import type { UserProfile } from '../../types/auth'

interface PermissionGroup {
  id: number
  organization: number | null
  organization_name: string | null
  name: string
  permissions: Record<string, boolean>
  is_system: boolean
  deleted_at: string | null
}

interface MembershipGroup {
  permission_group: number
  permission_group_name: string
  permission_group_permissions: Record<string, boolean>
}

interface Membership {
  id: number
  user: number
  user_email: string
  user_name: string
  organization: number
  organization_name: string
  extra_permissions: Record<string, boolean>
  is_active: boolean
  is_primary: boolean
  permission_groups: MembershipGroup[]
  effective_permissions: Record<string, boolean>
  deleted_at: string | null
}

export function StaffPage() {
  const auth = useAuth()
  const canViewUsers = auth.hasPermission('users.view')
  const canManageMemberships = auth.hasPermission('memberships.manage')
  const canManagePermissions = auth.hasPermission('permissions.manage')
  const [users, setUsers] = useState<UserProfile[]>([])
  const [memberships, setMemberships] = useState<Membership[]>([])
  const [groups, setGroups] = useState<PermissionGroup[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)
  const [membershipForm, setMembershipForm] = useState({ user: '', permission_group_ids: [] as string[] })
  const [groupForm, setGroupForm] = useState({ name: '', permissions: '{\n  "patients.view": true\n}' })
  const [editingGroup, setEditingGroup] = useState<PermissionGroup | null>(null)
  const [extraPermissions, setExtraPermissions] = useState<Record<number, string>>({})

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    const errors: string[] = []
    if (canViewUsers) {
      try {
        const response = await apiClient.get<UserProfile[]>('/api/auth/users/')
        setUsers(response.data)
      } catch (error) {
        errors.push(getApiErrorMessage(error))
      }
    } else {
      setUsers([])
    }
    if (canManageMemberships) {
      try {
        const response = await apiClient.get<Membership[]>('/api/auth/memberships/')
        const activeMemberships = response.data.filter((item) => item.deleted_at === null)
        setMemberships(activeMemberships)
        setExtraPermissions(Object.fromEntries(activeMemberships.map((item) => [item.id, JSON.stringify(item.extra_permissions, null, 2)])))
      } catch (error) {
        errors.push(getApiErrorMessage(error))
      }
    } else {
      setMemberships([])
    }
    if (canManagePermissions) {
      try {
        const response = await apiClient.get<PermissionGroup[]>('/api/auth/permission-groups/')
        setGroups(response.data.filter((item) => item.deleted_at === null))
      } catch (error) {
        errors.push(getApiErrorMessage(error))
      }
    } else {
      setGroups([])
    }
    setLoadError(errors.join(' '))
    setLoading(false)
  }, [canManageMemberships, canManagePermissions, canViewUsers])

  useEffect(() => {
    void loadData()
  }, [loadData])

  async function createMembership(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!auth.active_organization_id) {
      setActionError('Switch to an organization before adding a membership.')
      return
    }
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.post('/api/auth/memberships/', {
        user: Number(membershipForm.user),
        organization: auth.active_organization_id,
        permission_group_ids: membershipForm.permission_group_ids.map(Number),
        extra_permissions: {},
        is_active: true,
        is_primary: false,
      })
      setMembershipForm({ user: '', permission_group_ids: [] })
      setSuccess('User membership created.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function saveMembership(membership: Membership) {
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      const permissions: unknown = JSON.parse(extraPermissions[membership.id] ?? '{}')
      if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
        throw new Error('Extra permissions must be a JSON object.')
      }
      await apiClient.patch(`/api/auth/memberships/${membership.id}/`, {
        extra_permissions: permissions,
        is_active: membership.is_active,
      })
      setSuccess(`Membership for ${membership.user_name} updated.`)
      await loadData()
    } catch (error) {
      setActionError(error instanceof SyntaxError ? 'Extra permissions must be valid JSON.' : getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function saveGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!auth.active_organization_id) {
      setActionError('Switch to an organization before managing permission groups.')
      return
    }
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      const permissions: unknown = JSON.parse(groupForm.permissions)
      if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
        throw new Error('Permissions must be a JSON object.')
      }
      const payload = {
        organization: auth.active_organization_id,
        name: groupForm.name.trim(),
        permissions,
      }
      if (editingGroup) {
        await apiClient.patch(`/api/auth/permission-groups/${editingGroup.id}/`, payload)
      } else {
        await apiClient.post('/api/auth/permission-groups/', payload)
      }
      setGroupForm({ name: '', permissions: '{\n  "patients.view": true\n}' })
      setEditingGroup(null)
      setSuccess(editingGroup ? 'Permission group updated.' : 'Permission group created.')
      await loadData()
    } catch (error) {
      setActionError(error instanceof SyntaxError ? 'Permissions must be valid JSON.' : getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  function editGroup(group: PermissionGroup) {
    setEditingGroup(group)
    setGroupForm({ name: group.name, permissions: JSON.stringify(group.permissions, null, 2) })
  }

  const currentMemberships = memberships.filter((item) => item.organization === auth.active_organization_id)
  const currentUsers = users.filter((user) => user.is_active)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Organization administration"
        title="Staff & permissions"
        description="Review facility users, manage memberships, and configure permission groups for the active organization."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><UsersRound size={15} /> Staff access</span>}
      />
      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {!auth.active_organization_id && <ErrorAlert>Select an organization to manage facility memberships and permissions.</ErrorAlert>}

      {canManageMemberships && (
        <Panel title="Add an existing user to this facility" description="User accounts are read-only through the current API; memberships connect existing accounts to an organization.">
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(event) => void createMembership(event)}>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">User</span>
              <select required value={membershipForm.user} onChange={(event) => setMembershipForm({ ...membershipForm, user: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                <option value="">Select an active user</option>
                {currentUsers.map((user) => <option key={user.id} value={user.id}>{user.full_name} · {user.email}</option>)}
              </select>
            </label>
            <fieldset className="sm:col-span-2">
              <legend className="mb-2 text-sm font-semibold text-slate-700">Permission groups</legend>
              {groups.length === 0 ? <p className="text-sm text-slate-500">Create a permission group below or add a membership without one.</p> : (
                <div className="flex flex-wrap gap-3">
                  {groups.map((group) => (
                    <label key={group.id} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">
                      <input type="checkbox" checked={membershipForm.permission_group_ids.includes(String(group.id))} onChange={(event) => setMembershipForm({
                        ...membershipForm,
                        permission_group_ids: event.target.checked
                          ? [...membershipForm.permission_group_ids, String(group.id)]
                          : membershipForm.permission_group_ids.filter((id) => id !== String(group.id)),
                      })} />
                      {group.name}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
            <div className="sm:col-span-2 lg:col-span-3"><PrimaryButton type="submit" disabled={saving || !auth.active_organization_id || currentUsers.length === 0}><Plus size={15} />Add membership</PrimaryButton></div>
          </form>
        </Panel>
      )}

      <Panel title="Facility memberships">
        {!canManageMemberships && !canViewUsers ? (
          <ErrorAlert>Viewing staff requires <code>users.view</code>; editing memberships requires <code>memberships.manage</code>.</ErrorAlert>
        ) : loading ? (
          <p className="py-6 text-center text-sm text-slate-500">Loading staff access…</p>
        ) : currentMemberships.length === 0 ? (
          <EmptyState title="No facility memberships" description="Memberships for the active organization will appear here." />
        ) : (
          <div className="space-y-4">
            {currentMemberships.map((membership) => (
              <article key={membership.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><p className="font-semibold text-slate-900">{membership.user_name}</p><p className="mt-1 text-xs text-slate-500">{membership.user_email} · Membership #{membership.id}</p></div>
                  <div className="flex items-center gap-2"><StatusBadge value={membership.is_active ? 'active' : 'cancelled'} />{membership.is_primary && <span className="text-xs font-semibold text-teal-800">Primary</span>}</div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {membership.permission_groups.map((group) => <span key={group.permission_group} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700">{group.permission_group_name}</span>)}
                  {membership.permission_groups.length === 0 && <span className="text-xs text-slate-500">No permission groups assigned.</span>}
                </div>
                {canManageMemberships ? (
                  <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-semibold text-slate-600">Extra permissions (JSON object)</span>
                      <textarea rows={4} value={extraPermissions[membership.id] ?? '{}'} onChange={(event) => setExtraPermissions({ ...extraPermissions, [membership.id]: event.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs" />
                    </label>
                    <div className="flex flex-col items-start justify-between gap-3">
                      <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                        <input type="checkbox" checked={membership.is_active} onChange={(event) => setMemberships(memberships.map((item) => item.id === membership.id ? { ...item, is_active: event.target.checked } : item))} />
                        Active
                      </label>
                      <PrimaryButton disabled={saving} onClick={() => void saveMembership(membership)}>Save membership</PrimaryButton>
                    </div>
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-slate-500">{Object.values(membership.effective_permissions).filter(Boolean).length} effective permissions.</p>
                )}
              </article>
            ))}
          </div>
        )}
      </Panel>

      {canManagePermissions && (
        <Panel title="Permission groups" description="Permission keys are stored as a JSON object and combined with membership extra permissions.">
          <form className="grid gap-4 lg:grid-cols-3" onSubmit={(event) => void saveGroup(event)}>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Group name</span>
              <input required value={groupForm.name} onChange={(event) => setGroupForm({ ...groupForm, name: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            <label className="block lg:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Permissions JSON</span>
              <textarea required rows={5} value={groupForm.permissions} onChange={(event) => setGroupForm({ ...groupForm, permissions: event.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs" />
            </label>
            <div className="flex flex-wrap gap-2 lg:col-span-3">
              <PrimaryButton type="submit" disabled={saving || !auth.active_organization_id}><KeyRound size={15} />{editingGroup ? 'Update group' : 'Create group'}</PrimaryButton>
              {editingGroup && <SecondaryButton onClick={() => { setEditingGroup(null); setGroupForm({ name: '', permissions: '{\n  "patients.view": true\n}' }) }}>Cancel edit</SecondaryButton>}
            </div>
          </form>
          <div className="mt-5 space-y-2">
            {groups.length === 0 ? <EmptyState title="No permission groups" description="Create a facility permission group to assign roles to memberships." /> : groups.map((group) => (
              <div key={group.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                <div><p className="font-semibold text-slate-800">{group.name}{group.is_system ? ' · System' : ''}</p><p className="mt-1 text-xs text-slate-500">{Object.keys(group.permissions).length} permission key(s)</p></div>
                {!group.is_system && <SecondaryButton onClick={() => editGroup(group)}>Edit</SecondaryButton>}
              </div>
            ))}
          </div>
        </Panel>
      )}

      {canViewUsers && (
        <Panel title="User directory" description="The accounts API currently exposes users as a read-only directory.">
          {loading ? <p className="py-5 text-center text-sm text-slate-500">Loading users…</p> : users.length === 0 ? <EmptyState title="No users available" description="Users in the current API scope will appear here." /> : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {users.map((user) => (
                <article key={user.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between gap-3"><p className="font-semibold text-slate-800">{user.full_name}</p><StatusBadge value={user.is_active ? 'active' : 'cancelled'} /></div>
                  <p className="mt-1 text-sm text-slate-500">{user.email}</p>
                  <p className="mt-2 text-xs text-slate-400">{user.organization_name ?? 'No default organization'}{user.is_ministry_staff ? ' · Ministry staff' : ''}</p>
                </article>
              ))}
            </div>
          )}
        </Panel>
      )}
    </div>
  )
}
