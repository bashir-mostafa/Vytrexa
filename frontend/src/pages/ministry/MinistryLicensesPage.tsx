import { SearchInput } from '../../components/forms/SearchInput'
import { useWorkforceList } from './useWorkforceList'
import { useState } from 'react'
import { CheckCircle2, PauseCircle, Ban } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { DataTable, type TableSort } from '../../components/tables/DataTable'
import { TablePagination, useTablePageSize } from '../../components/tables/TablePagination'
import { ModernSelect } from '../../components/forms/ModernSelect'
import {
  ConfirmationDialog,
  ErrorAlert,
  EmptyState,
  PageHeader,
  Panel,
  PrimaryButton,
  StatusBadge,
  SuccessAlert,
} from '../../components/OperationalUI'
import { TableAction } from '../../components/tables/TableAction'
import { useAuth } from '../../context/AuthContext'
import { LicenseFormModal } from './LicenseFormModal'

interface License {
  id: number
  user_name: string
  user_email: string
  organization_name: string | null
  governorate: string
  license_number: string
  specialty: string
  status: string
  expires_at: string
  issuing_authority: string
  is_valid: boolean
}
const fields = [
  'user_name',
  'specialty',
  'license_number',
  'organization_name',
  'governorate',
  'expires_at',
  'status',
]
type Action = 'verify' | 'suspend' | 'revoke'
const actionLabels: Record<Action, string> = { verify: 'التحقق', suspend: 'التعليق', revoke: 'الإلغاء' }

export function MinistryLicensesPage() {
  const { hasPermission, hasGovernoratePermission } = useAuth()
  const canView = hasPermission('licenses.view')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<License | null>(null)
  const [success, setSuccess] = useState('')
  const [query, setQuery] = useState('')
  const [governorate, setGovernorate] = useState('')
  const [status, setStatus] = useState('all')
  const [sort, setSort] = useState<TableSort>({ column: 5, direction: 'asc' })
  const [page, setPage] = useState(1)
  const { pageSize, changePageSize } = useTablePageSize(() => setPage(1))
  const [refresh, setRefresh] = useState(0)
  const [pending, setPending] = useState<{ item: License; action: Action } | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const { data, governorates, error, loading } = useWorkforceList<License>({
    resource: 'licenses',
    filter: status === 'all' ? '' : status,
    enabled: canView,
    fields,
    page,
    pageSize,
    query,
    governorate,
    sort,
    refresh,
  })
  const items = data?.results ?? []
  const total = data?.count ?? 0
  async function confirmAction() {
    if (!pending || busy) return
    setBusy(true)
    setActionError('')
    try {
      await apiClient.post(`/api/ministry/licenses/${pending.item.id}/${pending.action}/`)
      setSuccess(`تم ${actionLabels[pending.action]} الترخيص.`)
      setPending(null)
      setRefresh((n) => n + 1)
    } catch (e) {
      setActionError(getApiErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  function ask(item: License, action: Action) {
    setActionError('')
    setPending({ item, action })
  }
  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        eyebrow="بوابة الوزارة"
        title="التراخيص المهنية"
        description="إدارة التراخيص والتحقق منها ضمن نطاق المحافظة."
        action={
          hasPermission('licenses.create') && (
            <PrimaryButton
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              إضافة ترخيص
            </PrimaryButton>
          )
        }
      />
      {formOpen && (
        <LicenseFormModal
          license={editing ?? undefined}
          onClose={() => setFormOpen(false)}
          onSaved={() => {
            setFormOpen(false)
            setSuccess('تم حفظ الترخيص.')
            setRefresh((n) => n + 1)
          }}
        />
      )}
      {pending && (
        <ConfirmationDialog
          title={`${actionLabels[pending.action]} الترخيص`}
          message={`هل تريد ${actionLabels[pending.action]} ترخيص ${pending.item.user_name} رقم ${pending.item.license_number}؟`}
          disabled={busy}
          error={actionError}
          onClose={() => {
            if (!busy) setPending(null)
          }}
          onConfirm={() => void confirmAction()}
        />
      )}
      {canView && (
        <Panel title="قائمة التراخيص">
          <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs font-semibold">
              البحث
              <SearchInput
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setPage(1)
                }}
                placeholder="الاسم أو رقم الترخيص"
                className="mt-1"
              />
            </label>
            <label className="text-xs font-semibold">
              المحافظة
              <ModernSelect
                value={governorate}
                onChange={(e) => {
                  setGovernorate(e.target.value)
                  setPage(1)
                }}
                className="mt-1 h-11 w-full rounded-xl border px-3 text-sm font-normal"
              >
                <option value="">كل المحافظات المتاحة</option>
                {governorates.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </ModernSelect>
            </label>
            <label className="text-xs font-semibold">
              الحالة
              <ModernSelect
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value)
                  setPage(1)
                }}
                className="mt-1 h-11 w-full rounded-xl border px-3 text-sm font-normal"
              >
                <option value="all">كل الحالات</option>
                <option value="active">نشط</option>
                <option value="suspended">معلّق</option>
                <option value="expired">منتهي</option>
                <option value="revoked">ملغى</option>
              </ModernSelect>
            </label>
          </div>
          {error && <ErrorAlert>{error}</ErrorAlert>}
          {success && <SuccessAlert>{success}</SuccessAlert>}
          {!loading && !items.length && !error && (
            <EmptyState title="لا توجد تراخيص" description="جرّب تغيير الفلاتر الحالية." />
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <DataTable
              className="w-full min-w-[1100px] text-sm"
              sortableColumns={[0, 1, 2, 3, 4, 5, 6]}
              sort={sort}
              onSortChange={(next) => {
                setSort(next)
                setPage(1)
              }}
            >
              <thead>
                <tr>
                  {[
                    'صاحب الترخيص',
                    'الاختصاص',
                    'رقم الترخيص',
                    'المنشأة',
                    'المحافظة',
                    'الانتهاء',
                    'الحالة',
                    'الإجراءات',
                  ].map((label) => (
                    <th key={label}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <p className="font-semibold text-slate-800">{item.user_name}</p>
                      <p className="text-xs text-slate-500">
                        <bdi>{item.user_email}</bdi>
                      </p>
                    </td>
                    <td>
                      {item.specialty}
                      <p className="text-xs text-slate-500">{item.issuing_authority}</p>
                    </td>
                    <td>
                      <bdi>{item.license_number}</bdi>
                    </td>
                    <td>{item.organization_name ?? '—'}</td>
                    <td>{item.governorate || '—'}</td>
                    <td>{item.expires_at}</td>
                    <td>
                      <StatusBadge value={item.status} />
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        {hasGovernoratePermission('licenses.update', item.governorate) && (
                          <TableAction
                            action="edit"
                            onClick={() => {
                              setEditing(item)
                              setFormOpen(true)
                            }}
                          />
                        )}
                        {hasGovernoratePermission('licenses.verify', item.governorate) &&
                          !item.is_valid &&
                          item.status !== 'expired' && (
                            <button
                              className="table-action"
                              title="التحقق"
                              aria-label="التحقق"
                              onClick={() => ask(item, 'verify')}
                            >
                              <CheckCircle2 size={16} />
                            </button>
                          )}
                        {hasGovernoratePermission('licenses.suspend', item.governorate) &&
                          !['suspended', 'revoked'].includes(item.status) && (
                            <button
                              className="table-action"
                              title="تعليق"
                              aria-label="تعليق"
                              onClick={() => ask(item, 'suspend')}
                            >
                              <PauseCircle size={16} />
                            </button>
                          )}
                        {hasGovernoratePermission('licenses.revoke', item.governorate) &&
                          item.status !== 'revoked' && (
                            <button
                              className="table-action table-action-danger"
                              title="إلغاء"
                              aria-label="إلغاء"
                              onClick={() => ask(item, 'revoke')}
                            >
                              <Ban size={16} />
                            </button>
                          )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </div>
          <TablePagination
            page={page}
            total={total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={changePageSize}
            disabled={loading}
          />
        </Panel>
      )}
    </div>
  )
}
