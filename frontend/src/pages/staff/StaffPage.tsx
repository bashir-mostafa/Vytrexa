import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Building2, KeyRound, Pencil, Plus, UsersRound } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import {
  ConfirmationDialog,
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
import type { OrganizationInfo, UserProfile } from '../../types/auth'
import { facilityTypeLabels, moduleLabels, permissionLabels, roleLabel, systemPermissionCodes } from '../../utils/labels'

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
  permission_group_organization_id: number | null
  permission_group_organization_name: string | null
  permission_group_is_system: boolean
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

interface Department {
  id: number
  name: string
  code: string
  organization_id: number
  organization_name: string
  is_active: boolean
}

type FacilityType = 'hq' | 'hospital' | 'clinic' | 'lab' | 'pharmacy'

interface OrganizationForm {
  name: string
  org_type: FacilityType
  parent_id: string
  enabled_modules: Record<string, boolean>
  is_active: boolean
}

interface DepartmentForm {
  organization_id: string
  name: string
  code: string
  is_active: boolean
}

const facilityTypes: { value: FacilityType; label: string }[] = [
  { value: 'hq', label: 'إدارة عامة' },
  { value: 'hospital', label: 'مستشفى' },
  { value: 'clinic', label: 'عيادة' },
  { value: 'lab', label: 'مختبر' },
  { value: 'pharmacy', label: 'صيدلية' },
]

const facilityModules = [
  'patients',
  'clinical',
  'diagnostics',
  'pharmacy',
  'operations',
  'ministry',
  'ai_assistant',
]

interface ProfessionalLicense {
  id: number
  user: number
  user_name: string
  license_number: string
  specialty: string
  status: string
  expires_at: string
  issuing_authority: string
}

function parsePermissionMap(value: string): Record<string, boolean> | null {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const permissionMap: Record<string, boolean> = {}
    for (const [code, enabled] of Object.entries(parsed)) {
      if (typeof enabled !== 'boolean') return null
      permissionMap[code] = enabled
    }
    return permissionMap
  } catch {
    return null
  }
}

export function StaffPage() {
  const auth = useAuth()
  const canViewUsers = auth.hasPermission('users.view')
  const canManageMemberships = auth.hasPermission('memberships.manage')
  const canManagePermissions = auth.hasPermission('permissions.manage')
  const canManageOrganizations = auth.hasPermission('organizations.manage')
  const canManageDepartments = auth.hasPermission('departments.manage')
  const canViewLicenses = auth.hasPermission('licenses.manage')
    && auth.activeOrganization?.enabled_modules.professional_licenses === true
  const [users, setUsers] = useState<UserProfile[]>([])
  const [memberships, setMemberships] = useState<Membership[]>([])
  const [groups, setGroups] = useState<PermissionGroup[]>([])
  const [departments, setDepartments] = useState<Department[]>([])
  const [licenses, setLicenses] = useState<ProfessionalLicense[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)
  const [membershipForm, setMembershipForm] = useState({ user: '', permission_group_ids: [] as string[] })
  const [groupForm, setGroupForm] = useState({ name: '', permissions: '{\n  "patients.view": true\n}' })
  const [editingGroup, setEditingGroup] = useState<PermissionGroup | null>(null)
  const [extraPermissions, setExtraPermissions] = useState<Record<number, string>>({})
  const [membershipGroups, setMembershipGroups] = useState<Record<number, string[]>>({})
  const [pendingDeactivation, setPendingDeactivation] = useState<Membership | null>(null)
  const [organizationFormMode, setOrganizationFormMode] = useState<'create' | 'edit' | null>(null)
  const [organizationForm, setOrganizationForm] = useState<OrganizationForm>({
    name: '',
    org_type: 'clinic',
    parent_id: '',
    enabled_modules: Object.fromEntries(facilityModules.map((module) => [module, false])),
    is_active: true,
  })
  const [departmentFormOpen, setDepartmentFormOpen] = useState(false)
  const [editingDepartment, setEditingDepartment] = useState<Department | null>(null)
  const [departmentForm, setDepartmentForm] = useState<DepartmentForm>({
    organization_id: '',
    name: '',
    code: '',
    is_active: true,
  })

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
        setMembershipGroups(Object.fromEntries(activeMemberships.map((item) => [item.id, item.permission_groups.map((group) => String(group.permission_group))])))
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
    if (auth.active_organization_id || auth.is_ministry_staff) {
      try {
        const query = canManageDepartments ? '?include_inactive=true' : ''
        const response = await apiClient.get<Department[]>(`/api/core/departments/${query}`)
        setDepartments(response.data)
      } catch (error) {
        errors.push(getApiErrorMessage(error))
      }
    } else {
      setDepartments([])
    }
    if (canViewLicenses) {
      try {
        const response = await apiClient.get<ProfessionalLicense[]>('/api/auth/licenses/')
        setLicenses(response.data)
      } catch (error) {
        errors.push(getApiErrorMessage(error))
      }
    } else {
      setLicenses([])
    }
    setLoadError(errors.join(' '))
    setLoading(false)
  }, [
    auth.active_organization_id,
    canManageMemberships,
    canManageDepartments,
    canManagePermissions,
    canViewLicenses,
    canViewUsers,
    auth.is_ministry_staff,
  ])

  useEffect(() => {
    void loadData()
  }, [loadData])

  async function createMembership(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!auth.active_organization_id) {
      setActionError('انتقل إلى منشأة قبل إضافة عضوية.')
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
      setSuccess('تم إنشاء عضوية المستخدم.')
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
        throw new Error('يجب أن تكون الصلاحيات الإضافية كائن JSON.')
      }
      await apiClient.patch(`/api/auth/memberships/${membership.id}/`, {
        extra_permissions: permissions,
        ...(canManagePermissions
          ? { permission_group_ids: membershipGroups[membership.id]?.map(Number) ?? [] }
          : {}),
      })
      setSuccess(`تم تحديث عضوية ${membership.user_name}.`)
      await loadData()
    } catch (error) {
      setActionError(error instanceof SyntaxError ? 'يجب أن تكون الصلاحيات الإضافية بصيغة JSON صحيحة.' : getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  function toggleExtraPermission(membershipId: number, code: string, enabled: boolean) {
    const current = parsePermissionMap(extraPermissions[membershipId] ?? '{}')
    if (current === null) {
      setActionError('صحح كائن JSON للصلاحيات الإضافية قبل استخدام مفاتيح الصلاحيات.')
      return
    }
    const next = { ...current }
    if (enabled) next[code] = true
    else delete next[code]
    setExtraPermissions({ ...extraPermissions, [membershipId]: JSON.stringify(next, null, 2) })
  }

  async function changeMembershipActive(membership: Membership, isActive: boolean) {
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.patch(`/api/auth/memberships/${membership.id}/`, { is_active: isActive })
      setPendingDeactivation(null)
      setSuccess(isActive ? 'تم تفعيل العضوية.' : 'تم تعطيل العضوية.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function saveGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!auth.active_organization_id) {
      setActionError('انتقل إلى منشأة قبل إدارة مجموعات الصلاحيات.')
      return
    }
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      const permissions: unknown = JSON.parse(groupForm.permissions)
      if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
        throw new Error('يجب أن تكون الصلاحيات كائن JSON.')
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
      setSuccess(editingGroup ? 'تم تحديث مجموعة الصلاحيات.' : 'تم إنشاء مجموعة الصلاحيات.')
      await loadData()
    } catch (error) {
      setActionError(error instanceof SyntaxError ? 'يجب أن تكون الصلاحيات بصيغة JSON صحيحة.' : getApiErrorMessage(error))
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
  const activeOrganization = auth.activeOrganization
  const visibleChildOrganizations = auth.organizations.filter(
    (organization) => organization.parent_id === activeOrganization?.id,
  )
  const enabledModules = Object.entries(activeOrganization?.enabled_modules ?? {})
    .filter(([, enabled]) => enabled)
    .map(([module]) => module)
  const activeDepartments = departments.filter(
    (department) => department.organization_id === activeOrganization?.id && department.is_active,
  )

  function startOrganizationEdit(organization: OrganizationInfo) {
    setOrganizationFormMode('edit')
    setOrganizationForm({
      name: organization.name,
      org_type: organization.org_type as FacilityType,
      parent_id: organization.parent_id ? String(organization.parent_id) : '',
      enabled_modules: Object.fromEntries(
        facilityModules.map((module) => [module, organization.enabled_modules?.[module] === true]),
      ),
      is_active: organization.organization_is_active,
    })
    setActionError('')
  }

  function startOrganizationCreate() {
    setOrganizationFormMode('create')
    setOrganizationForm({
      name: '',
      org_type: 'clinic',
      parent_id: auth.activeOrganization ? String(auth.activeOrganization.id) : '',
      enabled_modules: Object.fromEntries(
        facilityModules.map((module) => [module, auth.activeOrganization?.enabled_modules?.[module] === true]),
      ),
      is_active: true,
    })
    setActionError('')
  }

  async function saveOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!activeOrganization) return
    setSaving(true)
    setActionError('')
    setSuccess('')
    const payload = {
      name: organizationForm.name.trim(),
      org_type: organizationForm.org_type,
      ...(organizationFormMode === 'create' || auth.is_ministry_staff
        ? { parent_id: organizationForm.parent_id ? Number(organizationForm.parent_id) : null }
        : {}),
      enabled_modules: organizationForm.enabled_modules,
      is_active: organizationForm.is_active,
    }
    try {
      if (organizationFormMode === 'edit') {
        await apiClient.patch(`/api/core/organizations/${activeOrganization.id}/`, payload)
      } else {
        await apiClient.post('/api/core/organizations/', payload)
      }
      setOrganizationFormMode(null)
      setSuccess(organizationFormMode === 'edit' ? 'تم تحديث بيانات المنشأة.' : 'تم إنشاء المنشأة الفرعية.')
      await auth.refresh()
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  function startDepartmentCreate() {
    setEditingDepartment(null)
    setDepartmentForm({
      organization_id: activeOrganization ? String(activeOrganization.id) : '',
      name: '',
      code: '',
      is_active: true,
    })
    setDepartmentFormOpen(true)
    setActionError('')
  }

  function startDepartmentEdit(department: Department) {
    setEditingDepartment(department)
    setDepartmentForm({
      organization_id: String(department.organization_id),
      name: department.name,
      code: department.code,
      is_active: department.is_active,
    })
    setDepartmentFormOpen(true)
    setActionError('')
  }

  async function saveDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!departmentForm.organization_id) {
      setActionError('اختر المنشأة التي يتبع لها القسم.')
      return
    }
    setSaving(true)
    setActionError('')
    setSuccess('')
    const payload = {
      organization_id: Number(departmentForm.organization_id),
      name: departmentForm.name.trim(),
      code: departmentForm.code.trim(),
      is_active: departmentForm.is_active,
    }
    try {
      if (editingDepartment) {
        await apiClient.patch(`/api/core/departments/${editingDepartment.id}/`, payload)
      } else {
        await apiClient.post('/api/core/departments/', payload)
      }
      setDepartmentFormOpen(false)
      setEditingDepartment(null)
      setSuccess(editingDepartment ? 'تم تحديث بيانات القسم.' : 'تم إنشاء القسم.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="إدارة المنشأة"
        title="الموظفون والصلاحيات"
        description="راجع مستخدمي المنشأة، وأدر العضويات، واضبط مجموعات الصلاحيات للمنشأة النشطة."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><UsersRound size={15} /> وصول الموظفين</span>}
      />
      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {!auth.active_organization_id && <ErrorAlert>اختر منشأة لإدارة العضويات والصلاحيات.</ErrorAlert>}

      {activeOrganization && (
        <Panel
          title="المنشأة والأقسام والتبعية"
          description="يعرض هذا الملخص المنشأة النشطة وعلاقاتها المتاحة ضمن عضويات حسابك."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center gap-2">
                <Building2 size={17} className="text-teal-800" />
                <h3 className="font-semibold text-slate-900">{activeOrganization.name}</h3>
              </div>
              <p className="mt-2 text-sm text-slate-600">
                {facilityTypeLabels[activeOrganization.org_type] ?? activeOrganization.org_type}
                {' · '}منشأة رقم {activeOrganization.id}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {activeOrganization.parent_id
                  ? `تتبع ${activeOrganization.parent_name ?? `المنشأة رقم ${activeOrganization.parent_id}`}${activeOrganization.parent_type ? ` (${facilityTypeLabels[activeOrganization.parent_type] ?? activeOrganization.parent_type})` : ''}`
                  : 'منشأة رئيسية'}
              </p>
              <p className="mt-3 text-xs font-semibold text-slate-600">الوحدات المفعّلة</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {enabledModules.length
                  ? enabledModules.map((module) => (
                    <span key={module} className="rounded-full bg-teal-50 px-2.5 py-1 text-xs text-teal-900">
                      {moduleLabels[module] ?? module}
                    </span>
                  ))
                  : <span className="text-xs text-slate-500">لا توجد وحدات مفعّلة.</span>}
              </div>
            </section>
            <section className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <h3 className="font-semibold text-slate-800">
                الأقسام النشطة ({activeDepartments.length})
              </h3>
              {activeDepartments.length ? (
                <ul className="mt-2 space-y-1">
                  {activeDepartments.map((department) => (
                    <li key={department.id} className="text-sm text-slate-600">
                      {department.name} <span className="text-xs text-slate-400">· {department.code}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-2 text-sm text-slate-500">لا توجد أقسام نشطة مسجلة.</p>}
              <h3 className="mt-4 font-semibold text-slate-800">
                منشآت فرعية ضمن عضويات الحساب ({visibleChildOrganizations.length})
              </h3>
              {visibleChildOrganizations.length ? (
                <ul className="mt-2 space-y-1">
                  {visibleChildOrganizations.map((organization) => (
                    <li key={organization.id} className="text-sm text-slate-600">
                      {organization.name} · {facilityTypeLabels[organization.org_type] ?? organization.org_type}
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-2 text-xs text-slate-500">لا توجد منشآت فرعية ظاهرة ضمن عضويات الحساب.</p>}
            </section>
          </div>
        </Panel>
      )}

      {canManageOrganizations && activeOrganization && (
        <Panel
          title="إدارة المنشآت"
          description="عدّل بيانات المنشأة الحالية أو أنشئ منشأة فرعية تتبعها. تُسجّل جميع التغييرات في سجل التدقيق."
        >
          <div className="flex flex-wrap gap-2">
            <SecondaryButton onClick={() => startOrganizationEdit(activeOrganization)}>
              <Pencil size={15} />تعديل المنشأة الحالية
            </SecondaryButton>
            <PrimaryButton onClick={startOrganizationCreate}>
              <Plus size={15} />إنشاء منشأة فرعية
            </PrimaryButton>
          </div>
          {organizationFormMode && (
            <form className="mt-5 space-y-5 rounded-xl border border-slate-200 p-4" onSubmit={(event) => void saveOrganization(event)}>
              <h3 className="font-semibold text-slate-900">
                {organizationFormMode === 'edit' ? 'تعديل بيانات المنشأة' : 'إنشاء منشأة جديدة'}
              </h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">اسم المنشأة</span>
                  <input required maxLength={255} value={organizationForm.name} onChange={(event) => setOrganizationForm({ ...organizationForm, name: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">نوع المنشأة</span>
                  <select value={organizationForm.org_type} onChange={(event) => setOrganizationForm({ ...organizationForm, org_type: event.target.value as FacilityType })} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                    {facilityTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                  </select>
                </label>
                {(auth.is_ministry_staff || organizationFormMode === 'create') && (
                  <label className="block sm:col-span-2">
                    <span className="mb-1.5 block text-sm font-semibold text-slate-700">المنشأة الأم</span>
                    <select
                      required={!auth.is_ministry_staff}
                      value={organizationForm.parent_id}
                      onChange={(event) => setOrganizationForm({ ...organizationForm, parent_id: event.target.value })}
                      className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                    >
                      {auth.is_ministry_staff && <option value="">منشأة رئيسية بلا منشأة أم</option>}
                      {auth.organizations.map((organization) => (
                        <option key={organization.id} value={organization.id}>{organization.name} · {facilityTypeLabels[organization.org_type] ?? organization.org_type}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-slate-700">الوحدات المفعّلة</legend>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {facilityModules.map((module) => (
                    <label key={module} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">
                      <input type="checkbox" checked={organizationForm.enabled_modules[module] === true} onChange={(event) => setOrganizationForm({
                        ...organizationForm,
                        enabled_modules: { ...organizationForm.enabled_modules, [module]: event.target.checked },
                      })} />
                      {moduleLabels[module] ?? module}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700">
                <input type="checkbox" checked={organizationForm.is_active} onChange={(event) => setOrganizationForm({ ...organizationForm, is_active: event.target.checked })} />
                المنشأة نشطة
              </label>
              <div className="flex flex-wrap gap-2">
                <PrimaryButton type="submit" disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ'}</PrimaryButton>
                <SecondaryButton onClick={() => setOrganizationFormMode(null)}>إلغاء</SecondaryButton>
              </div>
            </form>
          )}
        </Panel>
      )}

      {canManageDepartments && (
        <Panel
          title="إدارة الأقسام والعيادات"
          description="أنشئ أقسام المنشأة أو حدّث اسمها ورمزها وحالتها. للوزارة صلاحية اختيار أي منشأة؛ ويقتصر مدير المنشأة على منشأته النشطة."
        >
          {!departmentFormOpen && (
            <div className="mb-4">
              <PrimaryButton onClick={startDepartmentCreate}><Plus size={15} />إضافة قسم أو عيادة</PrimaryButton>
            </div>
          )}
          {departmentFormOpen && (
            <form className="mb-5 grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2" onSubmit={(event) => void saveDepartment(event)}>
              <h3 className="font-semibold text-slate-900 sm:col-span-2">
                {editingDepartment ? 'تعديل القسم' : 'إضافة قسم أو عيادة'}
              </h3>
              <label className="block sm:col-span-2">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">المنشأة</span>
                <select required value={departmentForm.organization_id} onChange={(event) => setDepartmentForm({ ...departmentForm, organization_id: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                  {(auth.is_ministry_staff ? auth.organizations : activeOrganization ? [activeOrganization] : []).map((organization) => (
                    <option key={organization.id} value={organization.id}>{organization.name} · {facilityTypeLabels[organization.org_type] ?? organization.org_type}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">اسم القسم أو العيادة</span>
                <input required maxLength={255} placeholder="مثال: العيادة الباطنية" value={departmentForm.name} onChange={(event) => setDepartmentForm({ ...departmentForm, name: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">الرمز</span>
                <input required maxLength={50} dir="ltr" placeholder="IM أو PED" value={departmentForm.code} onChange={(event) => setDepartmentForm({ ...departmentForm, code: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
              </label>
              <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700 sm:col-span-2">
                <input type="checkbox" checked={departmentForm.is_active} onChange={(event) => setDepartmentForm({ ...departmentForm, is_active: event.target.checked })} />
                القسم نشط
              </label>
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <PrimaryButton type="submit" disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ القسم'}</PrimaryButton>
                <SecondaryButton onClick={() => { setDepartmentFormOpen(false); setEditingDepartment(null) }}>إلغاء</SecondaryButton>
              </div>
            </form>
          )}
          {departments.length === 0 ? (
            <EmptyState title="لا توجد أقسام" description="أضف قسماً أو عيادة لبدء تنظيم الموارد." />
          ) : (
            <div className="space-y-2">
              {departments.map((department) => (
                <article key={department.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                  <div>
                    <p className="font-semibold text-slate-800">{department.name} <span dir="ltr" className="text-xs font-normal text-slate-500">· {department.code}</span></p>
                    <p className="mt-1 text-xs text-slate-500">{department.organization_name}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge value={department.is_active ? 'active' : 'inactive'} />
                    <button type="button" onClick={() => startDepartmentEdit(department)} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Pencil size={13} />تعديل</button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </Panel>
      )}

      {canManageMemberships && (
        <Panel title="إضافة مستخدم موجود إلى هذه المنشأة" description="حسابات المستخدمين للقراءة فقط عبر الواجهة الحالية؛ تربط العضويات الحسابات الموجودة بالمنشآت.">
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(event) => void createMembership(event)}>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">المستخدم</span>
              <select required value={membershipForm.user} onChange={(event) => setMembershipForm({ ...membershipForm, user: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                <option value="">اختر مستخدمًا نشطًا</option>
                {currentUsers.map((user) => <option key={user.id} value={user.id}>{user.full_name} · {user.email}</option>)}
              </select>
            </label>
            <fieldset className="sm:col-span-2">
              <legend className="mb-2 text-sm font-semibold text-slate-700">مجموعات الصلاحيات</legend>
              {groups.length === 0 ? <p className="text-sm text-slate-500">أنشئ مجموعة صلاحيات أدناه أو أضف العضوية من دون مجموعة.</p> : (
                <div className="flex flex-wrap gap-3">
                  {groups.map((group) => (
                    <label key={group.id} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">
                      <input type="checkbox" checked={membershipForm.permission_group_ids.includes(String(group.id))} onChange={(event) => setMembershipForm({
                        ...membershipForm,
                        permission_group_ids: event.target.checked
                          ? [...membershipForm.permission_group_ids, String(group.id)]
                          : membershipForm.permission_group_ids.filter((id) => id !== String(group.id)),
                      })} />
                      {roleLabel(group.name)}
                      {group.is_system && <span className="text-[10px] text-teal-800">قالب جاهز</span>}
                    </label>
                  ))}
                </div>
              )}
              <p className="mt-2 text-xs text-slate-500">
                مجموعات الصلاحيات لا تمنح صفة موظف الوزارة؛ الوصول إلى بوابة الوزارة يظل مشروطًا بتفعيل is_ministry_staff على حساب المستخدم.
              </p>
            </fieldset>
            <div className="sm:col-span-2 lg:col-span-3"><PrimaryButton type="submit" disabled={saving || !auth.active_organization_id || currentUsers.length === 0}><Plus size={15} />إضافة عضوية</PrimaryButton></div>
          </form>
        </Panel>
      )}

      <Panel title="عضويات المنشأة">
        {!canManageMemberships && !canViewUsers ? (
          <ErrorAlert>يتطلب عرض الموظفين صلاحية <code>users.view</code>، ويتطلب تعديل العضويات صلاحية <code>memberships.manage</code>.</ErrorAlert>
        ) : loading ? (
          <p className="py-6 text-center text-sm text-slate-500">جارٍ تحميل صلاحيات الموظفين…</p>
        ) : currentMemberships.length === 0 ? (
          <EmptyState title="لا توجد عضويات للمنشأة" description="ستظهر هنا عضويات المنشأة النشطة." />
        ) : (
          <div className="space-y-4">
            {currentMemberships.map((membership) => (
              <article key={membership.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><p className="font-semibold text-slate-900">{membership.user_name}</p><p className="mt-1 text-xs text-slate-500">{membership.user_email} · العضوية رقم {membership.id}</p></div>
                  <div className="flex items-center gap-2"><StatusBadge value={membership.is_active ? 'active' : 'cancelled'} />{membership.is_primary && <span className="text-xs font-semibold text-teal-800">أساسي</span>}</div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {membership.permission_groups.map((group) => <span key={group.permission_group} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700">{roleLabel(group.permission_group_name)}</span>)}
                  {membership.permission_groups.length === 0 && <span className="text-xs text-slate-500">لم تُعيّن مجموعات صلاحيات.</span>}
                </div>
                <div className="mt-3">
                  <p className="text-xs font-semibold text-slate-600">التراخيص المهنية</p>
                  {canViewLicenses ? (
                    licenses.filter((license) => license.user === membership.user).length ? (
                      <div className="mt-1 flex flex-wrap gap-2">
                        {licenses.filter((license) => license.user === membership.user).map((license) => (
                          <span key={license.id} className="rounded-lg bg-indigo-50 px-2.5 py-1 text-xs text-indigo-900">
                            {license.specialty} · {license.license_number} · {license.status}
                          </span>
                        ))}
                      </div>
                    ) : <p className="mt-1 text-xs text-slate-500">لا توجد تراخيص مسجلة لهذا المستخدم.</p>
                  ) : <p className="mt-1 text-xs text-slate-500">تتطلب معاينة التراخيص صلاحية إدارتها وتفعيل وحدتها.</p>}
                </div>
                {canManageMemberships && canManagePermissions && groups.length > 0 && (
                  <fieldset className="mt-4">
                    <legend className="mb-2 text-xs font-semibold text-slate-600">مجموعات الصلاحيات المسندة</legend>
                    <div className="flex flex-wrap gap-2">
                      {groups.map((group) => (
                        <label key={group.id} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={(membershipGroups[membership.id] ?? []).includes(String(group.id))}
                            onChange={(event) => setMembershipGroups({
                              ...membershipGroups,
                              [membership.id]: event.target.checked
                                ? [...(membershipGroups[membership.id] ?? []), String(group.id)]
                                : (membershipGroups[membership.id] ?? []).filter((id) => id !== String(group.id)),
                            })}
                          />
                          {roleLabel(group.name)}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                {canManageMemberships ? (
                  <div className="mt-4 grid gap-3">
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-semibold text-slate-600">صلاحيات إضافية (كائن JSON)</span>
                      <textarea rows={4} value={extraPermissions[membership.id] ?? '{}'} onChange={(event) => setExtraPermissions({ ...extraPermissions, [membership.id]: event.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs" />
                    </label>
                    <details className="rounded-xl border border-slate-200 p-3">
                      <summary className="cursor-pointer text-sm font-semibold text-slate-700">اختيار الصلاحيات الإضافية بالاسم</summary>
                      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {systemPermissionCodes.map((code) => {
                          const extra = parsePermissionMap(extraPermissions[membership.id] ?? '{}')
                          return (
                            <label key={code} className="flex min-w-0 items-start gap-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-700">
                              <input
                                type="checkbox"
                                className="mt-0.5"
                                checked={extra?.[code] === true}
                                disabled={extra === null}
                                onChange={(event) => toggleExtraPermission(membership.id, code, event.target.checked)}
                              />
                              <span className="min-w-0">
                                <span className="block">{permissionLabels[code] ?? code}</span>
                                <code dir="ltr" className="mt-0.5 block break-all text-[10px] text-slate-400">{code}</code>
                              </span>
                            </label>
                          )
                        })}
                      </div>
                    </details>
                    <div className="flex flex-wrap items-start gap-2">
                      <PrimaryButton disabled={saving} onClick={() => void saveMembership(membership)}>حفظ العضوية</PrimaryButton>
                      {membership.is_active
                        ? <button type="button" disabled={saving} onClick={() => setPendingDeactivation(membership)} className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">تعطيل العضوية</button>
                        : <SecondaryButton disabled={saving} onClick={() => void changeMembershipActive(membership, true)}>تفعيل العضوية</SecondaryButton>}
                    </div>
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-slate-500">{Object.values(membership.effective_permissions).filter(Boolean).length} صلاحية فعّالة.</p>
                )}
              </article>
            ))}
          </div>
        )}
      </Panel>

      {canManagePermissions && (
        <Panel title="مجموعات الصلاحيات" description="تُخزن مفاتيح الصلاحيات ككائن JSON وتُدمج مع الصلاحيات الإضافية للعضوية.">
          <form className="grid gap-4 lg:grid-cols-3" onSubmit={(event) => void saveGroup(event)}>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">اسم المجموعة</span>
              <input required value={groupForm.name} onChange={(event) => setGroupForm({ ...groupForm, name: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            <label className="block lg:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">الصلاحيات بصيغة JSON</span>
              <textarea required rows={5} value={groupForm.permissions} onChange={(event) => setGroupForm({ ...groupForm, permissions: event.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs" />
            </label>
            <div className="flex flex-wrap gap-2 lg:col-span-3">
              <PrimaryButton type="submit" disabled={saving || !auth.active_organization_id}><KeyRound size={15} />{editingGroup ? 'تحديث المجموعة' : 'إنشاء مجموعة'}</PrimaryButton>
              {editingGroup && <SecondaryButton onClick={() => { setEditingGroup(null); setGroupForm({ name: '', permissions: '{\n  "patients.view": true\n}' }) }}>إلغاء التعديل</SecondaryButton>}
            </div>
          </form>
          <div className="mt-5 space-y-2">
            {groups.length === 0 ? <EmptyState title="لا توجد مجموعات صلاحيات" description="أنشئ مجموعة صلاحيات للمنشأة لإسناد الأدوار إلى العضويات." /> : groups.map((group) => (
              <div key={group.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                <div>
                  <p className="font-semibold text-slate-800">{roleLabel(group.name)}{group.is_system ? ' · قالب جاهز' : ''}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {group.organization_name ?? 'مجموعة عامة'} · {Object.keys(group.permissions).filter((code) => group.permissions[code]).length} صلاحية مفعّلة
                  </p>
                  <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-500">
                    {Object.entries(group.permissions)
                      .filter(([, enabled]) => enabled)
                      .map(([code]) => permissionLabels[code] ?? code)
                      .join('، ')}
                  </p>
                </div>
                {!group.is_system && <SecondaryButton onClick={() => editGroup(group)}>تعديل</SecondaryButton>}
              </div>
            ))}
          </div>
        </Panel>
      )}

      {canViewUsers && (
        <Panel title="دليل المستخدمين" description="تتيح واجهة الحسابات حاليًا عرض المستخدمين دون تعديلهم.">
          {loading ? <p className="py-5 text-center text-sm text-slate-500">جارٍ تحميل المستخدمين…</p> : users.length === 0 ? <EmptyState title="لا يوجد مستخدمون متاحون" description="سيظهر هنا المستخدمون ضمن نطاق الواجهة الحالية." /> : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {users.map((user) => (
                <article key={user.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between gap-3"><p className="font-semibold text-slate-800">{user.full_name}</p><StatusBadge value={user.is_active ? 'active' : 'cancelled'} /></div>
                  <p className="mt-1 text-sm text-slate-500">{user.email}</p>
                  <p className="mt-2 text-xs text-slate-400">{user.organization_name ?? 'لا توجد منشأة افتراضية'}{user.is_ministry_staff ? ' · موظف وزارة' : ''}</p>
                </article>
              ))}
            </div>
          )}
        </Panel>
      )}
      {pendingDeactivation && (
        <ConfirmationDialog
          message={`سيُمنع ${pendingDeactivation.user_name} من استخدام صلاحيات هذه المنشأة. تبقى العضوية وسجلها محفوظين ويمكن تفعيلها لاحقًا.`}
          confirmLabel={saving ? 'جارٍ التعطيل…' : 'تعطيل العضوية'}
          disabled={saving}
          error={actionError}
          onClose={() => setPendingDeactivation(null)}
          onConfirm={() => void changeMembershipActive(pendingDeactivation, false)}
        />
      )}
    </div>
  )
}
