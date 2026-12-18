import { SearchInput } from '../../components/forms/SearchInput'
import { useAccountList } from './useAccountList'
import { ConfirmationDialog } from '../../components/OperationalUI'
import { CreateAccountDialog } from './CreateAccountDialog'
import type { UserAccount, RoleFilter, StatusFilter } from './accountTypes'
import { DataTable, type TableSort } from '../../components/tables/DataTable'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { KeyRound, Loader2, Plus, Users } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useAccountOptions } from './useAccountOptions'
import { AccountMembershipEditor } from './AccountMembershipEditor'
import { TableAction } from '../../components/tables/TableAction'
import { TablePagination, useTablePageSize } from '../../components/tables/TablePagination'
import { PermissionGroupsManager } from '../../components/access/PermissionGroupsManager'
import { EditAccountDialog } from './EditAccountDialog'

type AccountAction = 'deactivate' | 'activate' | 'soft-delete'

interface PendingAction {
  userId: number
  username: string
  kind: AccountAction
}

export function AccountsManagementPage() {
  const { is_superuser, is_ministry_staff, hasPermission, hasGovernoratePermission, user, refresh } =
    useAuth()
  const canManageAccounts = is_superuser || hasPermission('users.manage')
  const canResetPassword = is_superuser || hasPermission('users.password.reset')
  const canManageMemberships = is_superuser || (!is_ministry_staff && hasPermission('memberships.manage'))
  const canManageGroups = is_superuser || (!is_ministry_staff && hasPermission('permissions.manage'))
  const [searchParams, setSearchParams] = useSearchParams()
  const showGroups = searchParams.get('tab') === 'groups' && canManageGroups
  const [accountDialog, setAccountDialog] = useState<{ account: UserAccount; reset: boolean } | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all')
  const [orgFilter, setOrgFilter] = useState('')
  const [governorateFilter, setGovernorateFilter] = useState('')
  const [deptFilter, setDeptFilter] = useState('')
  const [sort, setSort] = useState<TableSort>({ column: 0, direction: 'asc' })
  const sortKey = accountColumns[sort.column]
  const sortDirection = sort.direction

  const [showCreate, setShowCreate] = useState(false)
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [actionError, setActionError] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [editingAccount, setEditingAccount] = useState<UserAccount | null>(null)
  const [page, setPage] = useState(1)
  const { pageSize, changePageSize } = useTablePageSize(() => setPage(1))
  const { users, totalUsers, loading, loadError, loadUsers } = useAccountList({
    searchQuery,
    statusFilter,
    roleFilter,
    orgFilter,
    governorateFilter,
    deptFilter,
    page,
    pageSize,
    sortKey,
    sortDirection,
  })

  const { departments, organizations, permissionGroups, governorateOptions } = useAccountOptions(
    is_superuser || is_ministry_staff,
  )

  function roleBadge(user: UserAccount) {
    if (user.is_superuser) return { label: 'سوبر أدمن', className: 'bg-red-100 text-red-800 ring-red-200' }
    if (user.is_ministry_staff)
      return { label: 'وزارة', className: 'bg-teal-100 text-teal-800 ring-teal-200' }
    if (user.organization_name)
      return { label: 'عضو منشأة', className: 'bg-slate-100 text-slate-700 ring-slate-200' }
    return { label: 'بدون عضوية', className: 'bg-slate-100 text-slate-500 ring-slate-200' }
  }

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
            بحث وتصفية وفرز جميع الحسابات، وإنشاء حسابات جديدة وربطها بمنشأة وقسم، مع إلغاء التفعيل والحذف
            الناعم.
          </p>
          {is_superuser && (
            <p className="mt-2 inline-flex rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700 ring-1 ring-red-100">
              وضع السوبر أدمن: رؤية شاملة لكل المنشآت
            </p>
          )}
        </div>
        {canManageAccounts && (!is_ministry_staff || is_superuser) && (
          <button
            type="button"
            onClick={() => {
              setShowCreate(true)
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800"
          >
            <Plus size={16} aria-hidden="true" /> إنشاء حساب جديد
          </button>
        )}
      </header>

      {canManageGroups && (
        <div className="mb-5 flex gap-2 rounded-xl bg-slate-100 p-1">
          {(
            [
              ['accounts', 'الحسابات'],
              ['groups', 'مجموعات الصلاحيات'],
            ] as const
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              className={`rounded-lg px-4 py-2 text-sm font-semibold ${showGroups === (tab === 'groups') ? 'bg-white text-teal-800 shadow-sm' : 'text-slate-600'}`}
              onClick={() => setSearchParams(tab === 'groups' ? { tab: 'groups' } : {})}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {showGroups ? (
        <PermissionGroupsManager mode={is_ministry_staff ? 'ministry' : 'facility'} />
      ) : (
        <>
          {actionError && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
            >
              {actionError}
            </div>
          )}

          <section className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              <label className="text-xs font-semibold text-slate-500 md:col-span-2">
                البحث
                <SearchInput
                  className="mt-1"
                  value={searchQuery}
                  onChange={(event) => {
                    setPage(1)
                    setSearchQuery(event.target.value)
                  }}
                  placeholder="ابحث بالاسم أو البريد أو اسم المستخدم أو الرقم الوطني…"
                />
              </label>

              <label className="text-xs font-semibold text-slate-500">
                الحالة
                <ModernSelect
                  value={statusFilter}
                  onChange={(event) => {
                    setPage(1)
                    setStatusFilter(event.target.value as StatusFilter)
                  }}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800"
                >
                  <option value="all">الكل</option>
                  <option value="active">نشط</option>
                  <option value="inactive">غير نشط</option>
                  <option value="deleted">محذوف ناعماً</option>
                </ModernSelect>
              </label>

              <label className="text-xs font-semibold text-slate-500">
                نوع الحساب / الدور
                <ModernSelect
                  value={roleFilter}
                  onChange={(event) => {
                    setPage(1)
                    setRoleFilter(event.target.value as RoleFilter)
                  }}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800"
                >
                  <option value="all">الكل</option>
                  <option value="superadmin">سوبر أدمن</option>
                  <option value="ministry">وزارة</option>
                  <option value="facility">عضو منشأة</option>
                  <option value="none">بدون عضوية</option>
                </ModernSelect>
              </label>

              <label className="text-xs font-semibold text-slate-500">
                المحافظة
                <ModernSelect
                  value={governorateFilter}
                  onChange={(event) => {
                    setPage(1)
                    setGovernorateFilter(event.target.value)
                    setOrgFilter('')
                    setDeptFilter('')
                  }}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800"
                >
                  <option value="">كل المحافظات</option>
                  {governorateOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </ModernSelect>
              </label>
              <label className="text-xs font-semibold text-slate-500">
                المنشأة
                <ModernSelect
                  value={orgFilter}
                  onChange={(event) => {
                    setPage(1)
                    setOrgFilter(event.target.value)
                    setDeptFilter('')
                  }}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800"
                >
                  <option value="">الكل</option>
                  {organizations
                    .filter((org) => !governorateFilter || org.governorate === governorateFilter)
                    .map((org) => (
                      <option key={org.id} value={org.id}>
                        {org.name}
                      </option>
                    ))}
                </ModernSelect>
              </label>

              <label className="text-xs font-semibold text-slate-500">
                القسم / العيادة
                <ModernSelect
                  value={deptFilter}
                  onChange={(event) => {
                    setPage(1)
                    setDeptFilter(event.target.value)
                  }}
                  disabled={!orgFilter}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-800 disabled:bg-slate-100"
                >
                  <option value="">الكل</option>
                  {departments
                    .filter((dept) => String(dept.organization_id) === orgFilter)
                    .map((dept) => (
                      <option key={dept.id} value={dept.id}>
                        {dept.name}
                      </option>
                    ))}
                </ModernSelect>
              </label>
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-400">
              الفرز بالنقر على عنوان العمود (الاسم، البريد، الحالة، تاريخ الإنشاء). البحث فوري ويشمل الرقم
              الوطني عند توفره.
            </p>
          </section>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {loadError && (
              <div
                role="alert"
                className="border-b border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-700"
              >
                تعذّر تحميل قائمة الحسابات: {loadError}
                <button
                  type="button"
                  onClick={() => void loadUsers()}
                  className="ms-3 font-semibold underline"
                >
                  إعادة المحاولة
                </button>
              </div>
            )}
            <div className="overflow-x-auto">
              <DataTable
                sortableColumns={Object.keys(accountColumns).map(Number)}
                sort={sort}
                onSortChange={(next) => {
                  setSort(next)
                  setPage(1)
                }}
                className="min-w-[1080px] w-full text-sm"
              >
                <colgroup>
                  <col className="w-[19%]" />
                  <col className="w-[10%]" />
                  <col className="w-[9%]" />
                  <col className="w-[8%]" />
                  <col className="w-[7%]" />
                  <col className="w-[19%]" />
                  <col className="w-[10%]" />
                  <col className="w-[18%]" />
                </colgroup>
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-3 text-start font-semibold">الاسم الكامل</th>
                    <th className="px-4 py-3 text-start font-semibold">اسم المستخدم</th>
                    <th className="px-4 py-3 text-start font-semibold">الرقم الوطني</th>
                    <th className="px-4 py-3 text-start font-semibold">الدور</th>
                    <th className="px-4 py-3 text-start font-semibold">الحالة</th>
                    <th className="px-4 py-3 text-start font-semibold">المنشآت والمحافظات</th>
                    <th className="px-4 py-3 text-start font-semibold">تاريخ الإنشاء</th>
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
                  ) : users.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                        لا توجد حسابات مطابقة لمعايير البحث/التصفية الحالية.
                      </td>
                    </tr>
                  ) : (
                    users.map((account) => {
                      const role = roleBadge(account)
                      const protectedAccount =
                        !is_superuser &&
                        (account.is_superuser || (account.is_ministry_staff && account.id !== user?.id))
                      const canAct = (permission: string) =>
                        !protectedAccount &&
                        (is_superuser ||
                          !is_ministry_staff ||
                          account.id === user?.id ||
                          hasGovernoratePermission(permission, account.organization_governorate))
                      return (
                        <tr key={account.id} className="border-t border-slate-100 hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-800">{account.full_name}</p>
                            <p className="mt-1 break-all text-xs text-slate-500">
                              <bdi dir="ltr">{account.email}</bdi>
                            </p>
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            <bdi dir="ltr">{account.username}</bdi>
                          </td>
                          <td className="px-4 py-3 text-slate-600">{account.national_id || '—'}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${role.className}`}
                            >
                              {role.label}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${account.deleted_at ? 'bg-slate-200 text-slate-700 ring-slate-300' : account.is_active ? 'bg-emerald-100 text-emerald-800 ring-emerald-200' : 'bg-rose-100 text-rose-800 ring-rose-200'}`}
                            >
                              {account.deleted_at ? 'محذوف ناعماً' : account.is_active ? 'نشط' : 'غير نشط'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {account.memberships?.length ? (
                              <div className="space-y-2">
                                {account.memberships.slice(0, 2).map((membership) => (
                                  <div key={membership.id}>
                                    <p className="font-medium text-slate-800">
                                      {membership.organization_name}{' '}
                                      {membership.is_primary && (
                                        <span className="text-xs text-teal-700">· أساسية</span>
                                      )}
                                    </p>
                                    <p className="text-xs text-slate-500">
                                      {[
                                        membership.organization_governorate,
                                        membership.department_names?.join('، '),
                                      ]
                                        .filter(Boolean)
                                        .join(' · ') || 'بدون قسم محدد'}
                                    </p>
                                  </div>
                                ))}
                                {account.memberships.length > 2 && (
                                  <details className="text-xs text-teal-700">
                                    <summary className="cursor-pointer">
                                      عرض {account.memberships.length - 2} ارتباطات إضافية
                                    </summary>
                                    {account.memberships.slice(2).map((membership) => (
                                      <p key={membership.id} className="mt-1">
                                        {membership.organization_name} · {membership.organization_governorate}
                                      </p>
                                    ))}
                                  </details>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-slate-500">
                                {account.organization_name || 'لا توجد عضوية نشطة'}
                              </span>
                            )}
                            {!!account.governorate_scopes?.length && (
                              <p className="mt-2 text-xs text-teal-700">
                                نطاق الوزارة · {account.governorate_scopes.join('، ')}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-500">
                            {new Date(account.created_at).toLocaleDateString('ar-EG')}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              {!account.deleted_at && canManageMemberships && (
                                <TableAction
                                  action="permissions"
                                  onClick={() => setEditingAccount(account)}
                                />
                              )}
                              {!account.deleted_at && canManageAccounts && canAct('users.manage') && (
                                <TableAction
                                  action="edit"
                                  onClick={() => setAccountDialog({ account, reset: false })}
                                />
                              )}
                              {!account.deleted_at && canResetPassword && canAct('users.password.reset') && (
                                <button
                                  type="button"
                                  className="table-action"
                                  title="إعادة تعيين كلمة المرور"
                                  aria-label="إعادة تعيين كلمة المرور"
                                  onClick={() => setAccountDialog({ account, reset: true })}
                                >
                                  <KeyRound size={16} />
                                </button>
                              )}
                              {!account.deleted_at && canManageAccounts && canAct('users.manage') && (
                                <>
                                  <TableAction
                                    action={account.is_active ? 'deactivate' : 'activate'}
                                    onClick={() =>
                                      setPendingAction({
                                        userId: account.id,
                                        username: account.username,
                                        kind: account.is_active ? 'deactivate' : 'activate',
                                      })
                                    }
                                  />
                                  <TableAction
                                    action="delete"
                                    label="حذف ناعم"
                                    onClick={() =>
                                      setPendingAction({
                                        userId: account.id,
                                        username: account.username,
                                        kind: 'soft-delete',
                                      })
                                    }
                                  />
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </DataTable>
            </div>
            <TablePagination
              page={page}
              total={totalUsers}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={changePageSize}
              disabled={loading}
            />
          </section>

          {showCreate && (
            <CreateAccountDialog
              organizations={organizations}
              departments={departments}
              permissionGroups={permissionGroups}
              onClose={() => setShowCreate(false)}
              onSaved={() => {
                setShowCreate(false)
                void loadUsers()
              }}
            />
          )}

          {pendingAction && (
            <ConfirmationDialog
              title={actionLabels[pendingAction.kind].title}
              message={
                <>
                  {actionLabels[pendingAction.kind].body} الحساب المستهدف:{' '}
                  <span dir="ltr" className="font-semibold">
                    {pendingAction.username}
                  </span>
                </>
              }
              confirmLabel={actionLabels[pendingAction.kind].confirm}
              disabled={actionBusy}
              onClose={() => setPendingAction(null)}
              onConfirm={() => void confirmAction()}
            />
          )}

          {editingAccount && (
            <AccountMembershipEditor
              userId={editingAccount.id}
              userName={editingAccount.full_name}
              onClose={() => setEditingAccount(null)}
              onSaved={() => void loadUsers()}
            />
          )}
          {accountDialog && (
            <EditAccountDialog
              account={accountDialog.account}
              reset={accountDialog.reset}
              onClose={() => setAccountDialog(null)}
              onSaved={() => {
                if (accountDialog.reset && accountDialog.account.id === user?.id) void refresh()
                else void loadUsers()
              }}
            />
          )}
        </>
      )}
    </div>
  )
}

const accountColumns: Record<number, keyof UserAccount> = {
  0: 'full_name',
  1: 'username',
  2: 'national_id',
  4: 'is_active',
  6: 'created_at',
}
