import { ModernSelect } from '../../components/ModernSelect'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useFacilityTypeLabel } from '../../hooks/useFacilityTypeLabel'
import type { FormEvent } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, KeyRound, Loader2, Plus, Search, Users } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import type { OrganizationInfo } from '../../types/auth'
import { AccountMembershipEditor } from './AccountMembershipEditor'
import { TableAction } from '../../components/TableAction'
import { TablePagination, useTablePageSize } from '../../components/TablePagination'
import { PermissionGroupsManager } from '../../components/PermissionGroupsManager'
import { EditAccountDialog } from './EditAccountDialog'

interface UserAccount {
  id: number
  username: string
  email: string
  full_name: string
  national_id?: string | null
  is_active: boolean
  is_ministry_staff: boolean
  is_superuser?: boolean
  organization_name?: string | null
  organization_governorate?: string | null
  default_department_name?: string | null
  default_department?: number | null
  created_at: string
  deleted_at?: string | null
  memberships?: { id: number; organization: number; organization_name: string; organization_governorate: string; department_names: string[]; is_primary: boolean }[]
  governorate_scopes?: string[]
}

type RoleFilter = 'all' | 'superadmin' | 'ministry' | 'facility' | 'none'
type StatusFilter = 'all' | 'active' | 'inactive' | 'deleted'

interface CreateForm {
  full_name: string
  username: string
  national_id: string
  email: string
  password: string
  organization_id: string
  department_id: string
  department_ids: string[]
  permission_group_ids: string[]
  extra_permissions: string
  license_number: string
  specialty: string
  license_expires_at: string
  issuing_authority: string
  is_primary: boolean
  must_change_password: boolean
  link_existing: boolean
}

interface DepartmentOption {
  id: number
  name: string
  organization_id: number
}

interface PermissionGroupOption {
  id: number
  name: string
  organization: number | null
  is_active: boolean
}

interface OnboardResponse {
  user: UserAccount
}

interface PaginatedUsers {
  count: number
  next: string | null
  previous: string | null
  results: UserAccount[]
}

type AccountAction = 'deactivate' | 'activate' | 'soft-delete'

interface PendingAction {
  userId: number
  username: string
  kind: AccountAction
}

export function AccountsManagementPage() {
  const getTypeLabel = useFacilityTypeLabel()
  const { is_superuser, is_ministry_staff, hasPermission, hasGovernoratePermission, user, refresh } = useAuth()
  const canManageAccounts = is_superuser || hasPermission('users.manage')
  const canResetPassword = is_superuser || hasPermission('users.password.reset')
  const canManageMemberships = is_superuser || (!is_ministry_staff && hasPermission('memberships.manage'))
  const canManageGroups = is_superuser || (!is_ministry_staff && hasPermission('permissions.manage'))
  const [searchParams, setSearchParams] = useSearchParams()
  const showGroups = searchParams.get('tab') === 'groups' && canManageGroups
  const [accountDialog, setAccountDialog] = useState<{ account: UserAccount; reset: boolean } | null>(null)
  const requestSequence = useRef(0)

  const [users, setUsers] = useState<UserAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all')
  const [orgFilter, setOrgFilter] = useState('')
  const [governorateFilter, setGovernorateFilter] = useState('')
  const [governorates, setGovernorates] = useState<string[]>([])
  const [deptFilter, setDeptFilter] = useState('')
  const [sortKey, setSortKey] = useState<'full_name' | 'email' | 'username' | 'national_id' | 'created_at' | 'is_active'>('full_name')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')
  const [departments, setDepartments] = useState<DepartmentOption[]>([])
  const [organizations, setOrganizations] = useState<OrganizationInfo[]>([])
  const [permissionGroups, setPermissionGroups] = useState<PermissionGroupOption[]>([])
  const [showCreate, setShowCreate] = useState(false)
  const [createError, setCreateError] = useState('')
  const [creating, setCreating] = useState(false)
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [actionError, setActionError] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [editingAccount, setEditingAccount] = useState<UserAccount | null>(null)
  const [page, setPage] = useState(1)
  const [totalUsers, setTotalUsers] = useState(0)
  const { pageSize, changePageSize } = useTablePageSize(() => setPage(1))
  const [form, setForm] = useState<CreateForm>({
    full_name: '',
    username: '',
    national_id: '',
    email: '',
    password: '',
    organization_id: '',
    department_id: '',
    department_ids: [],
    permission_group_ids: [],
    extra_permissions: '{}',
    license_number: '',
    specialty: '',
    license_expires_at: '',
    issuing_authority: '',
    is_primary: true,
    must_change_password: true,
    link_existing: false,
  })

  useEffect(() => {
    setPage(1)
  }, [searchQuery, statusFilter, roleFilter, orgFilter, deptFilter, governorateFilter, sortKey, sortDirection])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUsers()
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchQuery, statusFilter, roleFilter, orgFilter, deptFilter, governorateFilter, sortKey, sortDirection, page, pageSize])

  useEffect(() => {
    void (async () => {
      try {
        const [orgsResponse, departmentsResponse, groupsResponse] = await Promise.allSettled([
          apiClient.get<OrganizationInfo[]>('/api/core/organizations/'),
          apiClient.get<DepartmentOption[]>('/api/core/departments/'),
          apiClient.get<PermissionGroupOption[]>('/api/auth/permission-groups/'),
        ])
        if (orgsResponse.status === 'fulfilled') setOrganizations(orgsResponse.value.data)
        if (departmentsResponse.status === 'fulfilled') setDepartments(departmentsResponse.value.data)
        if (groupsResponse.status === 'fulfilled') setPermissionGroups(groupsResponse.value.data)
      } catch {
        // Optional filter/create aids: the accounts table still loads above.
      }
    })()
  }, [])

  useEffect(() => {
    if (!is_superuser && !is_ministry_staff) return
    void apiClient.get<{ name: string }[]>('/api/ministry/governorates/')
      .then(({ data }) => setGovernorates(data.map((row) => row.name)))
      .catch(() => { /* Organization affiliations remain available as filter options. */ })
  }, [is_superuser, is_ministry_staff])

  const governorateOptions = [...new Set([...governorates, ...organizations.map((org) => org.governorate ?? '').filter(Boolean)])]
    .sort((a, b) => a.localeCompare(b, 'ar'))

  async function loadUsers() {
    const sequence = ++requestSequence.current
    setLoading(true)
    setLoadError('')
    try {
      const params = new URLSearchParams()
      const query = searchQuery.trim()
      if (query) params.set('search', query)
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (roleFilter !== 'all') params.set('role', roleFilter)
      // organization_id/department_id are only meaningful for ministry/super
      // users; including them for facility users is harmless (the backend
      // scopes the queryset to the active tenant either way).
      if (orgFilter) params.set('organization_id', orgFilter)
      if (governorateFilter) params.set('governorate', governorateFilter)
      if (deptFilter) params.set('department_id', deptFilter)
      params.set('page', String(page))
      params.set('page_size', String(pageSize))
      params.set('ordering', `${sortDirection === 'desc' ? '-' : ''}${sortKey}`)

      const suffix = params.toString() ? `?${params.toString()}` : ''
      const response = await apiClient.get<UserAccount[] | PaginatedUsers>(`/api/auth/users/${suffix}`)
      if (sequence !== requestSequence.current) return
      const payload = response.data
      if (Array.isArray(payload)) {
        setUsers(payload)
        setTotalUsers(payload.length)
      } else {
        setUsers(payload.results)
        setTotalUsers(payload.count)
      }
    } catch (error) {
      if (sequence === requestSequence.current) setLoadError(getApiErrorMessage(error))
    } finally {
      if (sequence === requestSequence.current) setLoading(false)
    }
  }


  const visibleUsers = [...users].sort((a, b) => {
    const aValue = a[sortKey]
    const bValue = b[sortKey]
    const comparison = String(aValue ?? '').localeCompare(String(bValue ?? ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    })
    return sortDirection === 'asc' ? comparison : -comparison
  })

  function toggleSort(key: typeof sortKey) {
    setPage(1)
    if (key === sortKey) {
      setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'))
      return
    }
    setSortKey(key)
    setSortDirection('asc')
  }

  function roleBadge(user: UserAccount) {
    if (user.is_superuser) return { label: 'سوبر أدمن', className: 'bg-red-100 text-red-800 ring-red-200' }
    if (user.is_ministry_staff) return { label: 'وزارة', className: 'bg-teal-100 text-teal-800 ring-teal-200' }
    if (user.organization_name) return { label: 'عضو منشأة', className: 'bg-slate-100 text-slate-700 ring-slate-200' }
    return { label: 'بدون عضوية', className: 'bg-slate-100 text-slate-500 ring-slate-200' }
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setCreating(true)
    setCreateError('')
    try {
      const permissionGroupIds = form.permission_group_ids.map(Number)
      const parsedExtraPermissions = JSON.parse(form.extra_permissions || '{}')

      const response = await apiClient.post<OnboardResponse>('/api/auth/user-onboard/', {
        full_name: form.full_name.trim(),
        username: form.username.trim() || undefined,
        national_id: form.national_id.trim() || null,
        email: form.email.trim(),
        password: form.password || undefined,
        organization_id: form.organization_id ? Number(form.organization_id) : null,
        department_id: form.department_id ? Number(form.department_id) : null,
        department_ids: form.department_ids.map(Number),
        permission_group_ids: permissionGroupIds,
        extra_permissions: parsedExtraPermissions,
        professional_license: form.license_number ? {
          license_number: form.license_number,
          specialty: form.specialty,
          expires_at: form.license_expires_at,
          issuing_authority: form.issuing_authority,
          status: 'active',
        } : null,
        is_primary: form.is_primary,
        must_change_password: form.must_change_password,
        link_existing: form.link_existing,
      })

      setUsers((current) => [response.data.user, ...current])
      setShowCreate(false)
      setForm({
        full_name: '',
        username: '',
        national_id: '',
        email: '',
        password: '',
        organization_id: '',
        department_id: '',
        department_ids: [],
        permission_group_ids: [],
        extra_permissions: '{}',
        license_number: '',
        specialty: '',
        license_expires_at: '',
        issuing_authority: '',
        is_primary: true,
        must_change_password: true,
        link_existing: false,
      })
      await loadUsers()
    } catch (error) {
      setCreateError(getApiErrorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  const relevantGroups = permissionGroups.filter((group) => {
    if (!group.is_active) return false
    if (!form.organization_id) return group.organization === null
    return group.organization === null || group.organization === Number(form.organization_id)
  })

  async function confirmAction() {
    if (!pendingAction) return
    setActionBusy(true)
    setActionError('')
    const { userId, kind } = pendingAction
    try {
      if (kind === 'soft-delete') {
        await apiClient.patch(`/api/auth/users/${userId}/status/`, {
          deleted_at: new Date().toISOString(),
        })
      } else {
        await apiClient.patch(`/api/auth/users/${userId}/status/`, {
          is_active: kind === 'activate',
        })
      }
      setPendingAction(null)
      await loadUsers()
    } catch (error) {
      setPendingAction(null)
      setActionError(getApiErrorMessage(error))
    } finally {
      setActionBusy(false)
    }
  }

  const actionLabels: Record<AccountAction, { title: string; body: string; confirm: string }> = {
    deactivate: {
      title: 'إلغاء تفعيل الحساب',
      body: 'سيتم تعطيل تسجيل الدخول لهذا الحساب دون حذف بياناته.',
      confirm: 'تأكيد إلغاء التفعيل',
    },
    activate: {
      title: 'تفعيل الحساب',
      body: 'سيتم إعادة تفعيل تسجيل الدخول لهذا الحساب.',
      confirm: 'تأكيد التفعيل',
    },
    'soft-delete': {
      title: 'حذف الحساب ناعماً',
      body: 'سيتم إخفاء الحساب منطقياً (deleted_at) دون حذف فيزيائي من قاعدة البيانات، وسيُسجّل الإجراء في سجل التدقيق.',
      confirm: 'تأكيد الحذف الناعم',
    },
  }

  return (
    <div className="w-full min-w-0">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">
            <Users size={16} aria-hidden="true" /> إدارة النظام
          </p>
          <h1 className="mt-2 text-2xl font-semibold text-slate-900">إدارة الحسابات</h1>
          <p className="mt-1 text-sm text-slate-500">
            بحث وتصفية وفرز جميع الحسابات، وإنشاء حسابات جديدة وربطها بمنشأة وقسم، مع إلغاء التفعيل والحذف الناعم.
          </p>
          {is_superuser && (
            <p className="mt-2 inline-flex rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700 ring-1 ring-red-100">
              وضع السوبر أدمن: رؤية شاملة لكل المنشآت
            </p>
          )}
        </div>
        {canManageAccounts && (!is_ministry_staff || is_superuser) && <button
          type="button"
          onClick={() => {
            setCreateError('')
            setShowCreate(true)
          }}
          className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800"
        >
          <Plus size={16} aria-hidden="true" /> إنشاء حساب جديد
        </button>}
      </header>

      {canManageGroups && <div className="mb-5 flex gap-2 rounded-xl bg-slate-100 p-1">
        {([['accounts', 'الحسابات'], ['groups', 'مجموعات الصلاحيات']] as const).map(([tab, label]) =>
          <button key={tab} type="button" className={`rounded-lg px-4 py-2 text-sm font-semibold ${showGroups === (tab === 'groups') ? 'bg-white text-teal-800 shadow-sm' : 'text-slate-600'}`}
            onClick={() => setSearchParams(tab === 'groups' ? { tab: 'groups' } : {})}>{label}</button>)}
      </div>}
      {showGroups ? <PermissionGroupsManager mode={is_ministry_staff ? 'ministry' : 'facility'} /> : <>

      {actionError && (
        <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {actionError}
        </div>
      )}

      <section className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <label className="relative md:col-span-2">
            <span className="sr-only">بحث فوري</span>
            <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="ابحث بالاسم أو البريد أو اسم المستخدم أو الرقم الوطني…"
              className="w-full rounded-xl border border-slate-300 py-2.5 pe-3 ps-9 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
            />
          </label>

          <label className="text-xs font-semibold text-slate-500">
            الحالة
            <ModernSelect value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800">
              <option value="all">الكل</option>
              <option value="active">نشط</option>
              <option value="inactive">غير نشط</option>
              <option value="deleted">محذوف ناعماً</option>
            </ModernSelect>
          </label>

          <label className="text-xs font-semibold text-slate-500">
            نوع الحساب / الدور
            <ModernSelect value={roleFilter} onChange={(event) => setRoleFilter(event.target.value as RoleFilter)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800">
              <option value="all">الكل</option>
              <option value="superadmin">سوبر أدمن</option>
              <option value="ministry">وزارة</option>
              <option value="facility">عضو منشأة</option>
              <option value="none">بدون عضوية</option>
            </ModernSelect>
          </label>

          <label className="text-xs font-semibold text-slate-500">
            المحافظة
            <ModernSelect value={governorateFilter} onChange={(event) => { setGovernorateFilter(event.target.value); setOrgFilter(''); setDeptFilter('') }} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800">
              <option value="">كل المحافظات</option>
              {governorateOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </ModernSelect>
          </label>
          <label className="text-xs font-semibold text-slate-500">
            المنشأة
            <ModernSelect value={orgFilter} onChange={(event) => { setOrgFilter(event.target.value); setDeptFilter('') }} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800">
              <option value="">الكل</option>
              {organizations.filter((org) => !governorateFilter || org.governorate === governorateFilter).map((org) => (
                <option key={org.id} value={org.id}>{org.name}</option>
              ))}
            </ModernSelect>
          </label>

          <label className="text-xs font-semibold text-slate-500">
            القسم / العيادة
            <ModernSelect value={deptFilter} onChange={(event) => setDeptFilter(event.target.value)} disabled={!orgFilter} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800 disabled:bg-slate-100">
              <option value="">الكل</option>
              {departments.filter((dept) => String(dept.organization_id) === orgFilter).map((dept) => (
                <option key={dept.id} value={dept.id}>{dept.name}</option>
              ))}
            </ModernSelect>
          </label>
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-400">
          الفرز بالنقر على عنوان العمود (الاسم، البريد، الحالة، تاريخ الإنشاء). البحث فوري ويشمل الرقم الوطني عند توفره.
        </p>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loadError && (
          <div role="alert" className="border-b border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            تعذّر تحميل قائمة الحسابات: {loadError}
            <button type="button" onClick={() => void loadUsers()} className="ms-3 font-semibold underline">إعادة المحاولة</button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="data-table min-w-[1080px] w-full text-sm">
            <colgroup>
              <col className="w-[19%]" /><col className="w-[10%]" /><col className="w-[9%]" />
              <col className="w-[8%]" /><col className="w-[7%]" /><col className="w-[19%]" />
              <col className="w-[10%]" /><col className="w-[18%]" />
            </colgroup>
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <Th label="الاسم الكامل" onClick={() => toggleSort('full_name')} active={sortKey === 'full_name'} direction={sortDirection} />
                <Th label="اسم المستخدم" onClick={() => toggleSort('username')} active={sortKey === 'username'} direction={sortDirection} />
                <Th label="الرقم الوطني" onClick={() => toggleSort('national_id')} active={sortKey === 'national_id'} direction={sortDirection} />
                <th className="px-4 py-3 text-start font-semibold">الدور</th>
                <Th label="الحالة" onClick={() => toggleSort('is_active')} active={sortKey === 'is_active'} direction={sortDirection} />
                <th className="px-4 py-3 text-start font-semibold">المنشآت والمحافظات</th>
                <Th label="تاريخ الإنشاء" onClick={() => toggleSort('created_at')} active={sortKey === 'created_at'} direction={sortDirection} />
                <th className="px-4 py-3 text-start font-semibold">الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    <Loader2 className="mx-auto mb-2 animate-spin" /> جارٍ تحميل الحسابات…
                  </td>
                </tr>
              ) : visibleUsers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    لا توجد حسابات مطابقة لمعايير البحث/التصفية الحالية.
                  </td>
                </tr>
              ) : visibleUsers.map((account) => {
                const role = roleBadge(account)
                const protectedAccount = !is_superuser && (account.is_superuser || (account.is_ministry_staff && account.id !== user?.id))
                const canAct = (permission: string) => !protectedAccount && (is_superuser || !is_ministry_staff || account.id === user?.id || hasGovernoratePermission(permission, account.organization_governorate))
                return (
                  <tr key={account.id} className="border-t border-slate-100 hover:bg-slate-50/70">
                    <td className="px-4 py-3"><p className="font-semibold text-slate-800">{account.full_name}</p>
                      <p className="mt-1 break-all text-xs text-slate-500"><bdi dir="ltr">{account.email}</bdi></p></td>
                    <td className="px-4 py-3 text-slate-600"><bdi dir="ltr">{account.username}</bdi></td>
                    <td className="px-4 py-3 text-slate-600">{account.national_id || '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${role.className}`}>{role.label}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${account.deleted_at ? 'bg-slate-200 text-slate-700 ring-slate-300' : account.is_active ? 'bg-emerald-100 text-emerald-800 ring-emerald-200' : 'bg-rose-100 text-rose-800 ring-rose-200'}`}>
                        {account.deleted_at ? 'محذوف ناعماً' : account.is_active ? 'نشط' : 'غير نشط'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {account.memberships?.length ? <div className="space-y-2">
                        {account.memberships.slice(0, 2).map((membership) => <div key={membership.id}>
                          <p className="font-medium text-slate-800">{membership.organization_name} {membership.is_primary && <span className="text-xs text-teal-700">· أساسية</span>}</p>
                          <p className="text-xs text-slate-500">{[membership.organization_governorate, membership.department_names?.join('، ')].filter(Boolean).join(' · ') || 'بدون قسم محدد'}</p>
                        </div>)}
                        {account.memberships.length > 2 && <details className="text-xs text-teal-700"><summary className="cursor-pointer">عرض {account.memberships.length - 2} ارتباطات إضافية</summary>
                          {account.memberships.slice(2).map((membership) => <p key={membership.id} className="mt-1">{membership.organization_name} · {membership.organization_governorate}</p>)}
                        </details>}
                      </div> : <span className="text-xs text-slate-500">{account.organization_name || 'لا توجد عضوية نشطة'}</span>}
                      {!!account.governorate_scopes?.length && <p className="mt-2 text-xs text-teal-700">نطاق الوزارة · {account.governorate_scopes.join('، ')}</p>}
                    </td>
                    <td className="px-4 py-3 text-slate-500">{new Date(account.created_at).toLocaleDateString('ar-EG')}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {!account.deleted_at && canManageMemberships && <TableAction action="permissions" onClick={() => setEditingAccount(account)} />}
                        {!account.deleted_at && canManageAccounts && canAct('users.manage') && <TableAction action="edit" onClick={() => setAccountDialog({ account, reset: false })} />}
                        {!account.deleted_at && canResetPassword && canAct('users.password.reset') && <button type="button" className="table-action" title="إعادة تعيين كلمة المرور" aria-label="إعادة تعيين كلمة المرور"
                          onClick={() => setAccountDialog({ account, reset: true })}><KeyRound size={16} /></button>}
                        {!account.deleted_at && canManageAccounts && canAct('users.manage') && <><TableAction action={account.is_active ? 'deactivate' : 'activate'}
                          onClick={() => setPendingAction({ userId: account.id, username: account.username, kind: account.is_active ? 'deactivate' : 'activate' })} />
                        <TableAction action="delete" label="حذف ناعم" onClick={() => setPendingAction({ userId: account.id, username: account.username, kind: 'soft-delete' })} /></>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <TablePagination page={page} total={totalUsers} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={changePageSize} disabled={loading} />
      </section>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-label="إنشاء حساب جديد">
          <form onSubmit={handleCreate} className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-slate-900">إنشاء حساب جديد وربطه بمنشأة/قسم</h2>
            <p className="mt-1 text-sm text-slate-500">يُنشئ الحساب والعضوية في معاملة واحدة عبر <span dir="ltr">user-onboard</span>، مع مجموعات صلاحيات اختيارية.</p>
            {createError && <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{createError}</div>}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field label="الاسم الكامل">
                <input required value={form.full_name} onChange={(event) => setForm((current) => ({ ...current, full_name: event.target.value }))} className="input" />
              </Field>
              <Field label="اسم المستخدم (اختياري)">
                <input dir="ltr" value={form.username} onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))} className="input" />
              </Field>
              <Field label="الرقم الوطني (اختياري)">
                <input value={form.national_id} onChange={(event) => setForm((current) => ({ ...current, national_id: event.target.value }))} className="input" />
              </Field>
              <Field label="البريد الإلكتروني">
                <input required type="email" dir="ltr" value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} className="input" />
              </Field>
              <Field label="كلمة المرور (اختياري — ستُولّد مؤقتة عند تركها فارغة)">
                <input type="password" dir="ltr" value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} className="input" />
              </Field>
              <Field label="المنشأة">
                <ModernSelect value={form.organization_id} onChange={(event) => setForm((current) => ({ ...current, organization_id: event.target.value, department_id: '', department_ids: [], permission_group_ids: [] }))} className="input">
                  <option value="">حساب وزارة بدون عضوية منشأة</option>
                  {organizations.map((org) => <option key={org.id} value={org.id}>{org.name} — {getTypeLabel(org.org_type)}</option>)}
                </ModernSelect>
              </Field>
              <Field label="القسم / العيادة الفرعي">
                <ModernSelect multiple value={form.department_ids} onChange={(event) => { const values = Array.from(event.target.selectedOptions, (option) => option.value).filter(Boolean); setForm((current) => ({ ...current, department_ids: values, department_id: values[0] ?? '' })) }} className="input min-h-28">
                  <option value="">بدون قسم محدد</option>
                  {departments.map((dept) => <option key={dept.id} value={dept.id}>{dept.name}</option>)}
                </ModernSelect>
              </Field>
              <Field label="مجموعات الصلاحيات (معرّفات مفصولة بفاصلة)">
                <ModernSelect multiple value={form.permission_group_ids} onChange={(event) => setForm((current) => ({ ...current, permission_group_ids: Array.from(event.target.selectedOptions, (option) => option.value) }))} className="input min-h-28">
                  {relevantGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                </ModernSelect>
                {relevantGroups.length > 0 && (
                  <span className="mt-1 block text-xs text-slate-400">
                    المتاح لهذه المنشأة: {relevantGroups.map((group) => `${group.id}: ${group.name}`).join(' · ')}
                  </span>
                )}
              </Field>
              <Field label="الصلاحيات الفردية (JSON)"><textarea dir="ltr" rows={3} value={form.extra_permissions} onChange={(event) => setForm((current) => ({ ...current, extra_permissions: event.target.value }))} className="input font-mono text-xs" /></Field>
              <Field label="رقم الترخيص المهني (اختياري)"><input dir="ltr" value={form.license_number} onChange={(event) => setForm((current) => ({ ...current, license_number: event.target.value }))} className="input" /></Field>
              {form.license_number && <>
                <Field label="الاختصاص"><input required value={form.specialty} onChange={(event) => setForm((current) => ({ ...current, specialty: event.target.value }))} className="input" /></Field>
                <Field label="تاريخ انتهاء الترخيص"><input required type="date" value={form.license_expires_at} onChange={(event) => setForm((current) => ({ ...current, license_expires_at: event.target.value }))} className="input" /></Field>
                <Field label="جهة إصدار الترخيص"><input required value={form.issuing_authority} onChange={(event) => setForm((current) => ({ ...current, issuing_authority: event.target.value }))} className="input" /></Field>
              </>}
            </div>
            <div className="mt-4 flex flex-wrap gap-4 text-sm text-slate-700">
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.is_primary} onChange={(event) => setForm((current) => ({ ...current, is_primary: event.target.checked }))} /> عضوية رئيسية</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.must_change_password} onChange={(event) => setForm((current) => ({ ...current, must_change_password: event.target.checked }))} /> إجبار تغيير كلمة المرور عند أول دخول</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.link_existing} onChange={(event) => setForm((current) => ({ ...current, link_existing: event.target.checked }))} /> ربط مستخدم موجود بنفس البريد بدلاً من الإنشاء</label>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreate(false)} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700">إلغاء</button>
              <button type="submit" disabled={creating} className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
                {creating && <Loader2 size={14} className="animate-spin" />} إنشاء الحساب
              </button>
            </div>
          </form>
        </div>
      )}

      {pendingAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-label={actionLabels[pendingAction.kind].title}>
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-slate-900">{actionLabels[pendingAction.kind].title}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              {actionLabels[pendingAction.kind].body} الحساب المستهدف: <span dir="ltr" className="font-semibold">{pendingAction.username}</span>
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setPendingAction(null)} disabled={actionBusy} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700">تراجع</button>
              <button type="button" onClick={() => void confirmAction()} disabled={actionBusy} className="inline-flex items-center gap-2 rounded-xl bg-rose-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
                {actionBusy && <Loader2 size={14} className="animate-spin" />} {actionLabels[pendingAction.kind].confirm}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingAccount && <AccountMembershipEditor userId={editingAccount.id} userName={editingAccount.full_name} onClose={() => setEditingAccount(null)} onSaved={() => void loadUsers()} />}
      {accountDialog && <EditAccountDialog account={accountDialog.account} reset={accountDialog.reset}
        onClose={() => setAccountDialog(null)} onSaved={() => {
          if (accountDialog.reset && accountDialog.account.id === user?.id) void refresh()
          else void loadUsers()
        }} />}
      </>}

      <style>{`.input{width:100%;border:1px solid #cbd5e1;border-radius:0.75rem;padding:0.625rem 0.75rem;font-size:0.875rem;outline:none}.input:focus{border-color:#0f766e;box-shadow:0 0 0 3px #ccfbf1}`}</style>
    </div>
  )
}

function Th({ label, onClick, active, direction }: { label: string; onClick: () => void; active: boolean; direction: 'asc' | 'desc' }) {
  const Icon = active ? (direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
  return (
    <th className="px-4 py-3 text-start font-semibold" aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={onClick} className={`data-table-sort ${active ? 'is-active' : ''}`} aria-label={`فرز حسب ${label}`}>
        {label} <Icon size={14} aria-hidden="true" />
      </button>
    </th>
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
