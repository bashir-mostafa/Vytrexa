import { useEffect, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { SearchInput } from '../../components/forms/SearchInput'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { DateTimePicker } from '../../components/forms/DateTimePicker'
import { ErrorAlert, PageHeader, Panel, getStatusLabel } from '../../components/OperationalUI'
import { DataTable, type TableSort } from '../../components/tables/DataTable'
import { TableAction } from '../../components/tables/TableAction'
import { TablePagination, useTablePageSize } from '../../components/tables/TablePagination'
import { auditResourceLabels } from '../../utils/labels'
import { formatDateTime } from '../../utils/format'

interface AuditLog {
  id: number
  user: number | null
  user_email: string | null
  organization: number | null
  organization_name: string | null
  action: string
  resource: string
  resource_id: string | null
  metadata: Record<string, unknown> | null
  created_at: string
}
interface FilterOptions {
  organizations: { id: number; name: string }[]
  users: { id: number; name: string }[]
}

const orderFields: Record<number, string> = { 0: 'created_at', 2: 'action', 3: 'resource' }
const actions = ['CREATE', 'READ', 'UPDATE', 'DELETE', 'LOGIN', 'AUTH_LOGIN', 'LOGOUT']

export function AuditLogsPage() {
  const [records, setRecords] = useState<AuditLog[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [action, setAction] = useState('')
  const [organization, setOrganization] = useState('')
  const [user, setUser] = useState('')
  const [dateMode, setDateMode] = useState<'all' | 'single' | 'range'>('all')
  const [timeMode, setTimeMode] = useState<'all' | 'single' | 'range'>('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [timeFrom, setTimeFrom] = useState('')
  const [timeTo, setTimeTo] = useState('')
  const [options, setOptions] = useState<FilterOptions>({ organizations: [], users: [] })
  const [optionsError, setOptionsError] = useState('')
  const [page, setPage] = useState(1)
  const { pageSize, changePageSize } = useTablePageSize(() => setPage(1))
  const [sort, setSort] = useState<TableSort>({ column: 0, direction: 'desc' })
  const [detail, setDetail] = useState<AuditLog | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    void apiClient.get<FilterOptions>('/api/auth/audit-logs/filter_options/', {
      params: { organization: organization || undefined }, signal: controller.signal,
    }).then(({ data }) => {
      if (!controller.signal.aborted) { setOptions(data); setOptionsError('') }
    }).catch(e => { if (!controller.signal.aborted) setOptionsError(getApiErrorMessage(e)) })
    return () => controller.abort()
  }, [organization])

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setLoading(true)
      setError('')
      try {
        const { data } = await apiClient.get<{ count: number; results: AuditLog[] }>('/api/auth/audit-logs/', {
          signal: controller.signal,
          params: {
            page, page_size: pageSize, search: search.trim(), action: action || undefined,
            organization: organization || undefined, user: user || undefined,
            date_from: dateMode !== 'all' ? dateFrom || undefined : undefined,
            date_to: dateMode === 'single' ? dateFrom || undefined : dateMode === 'range' ? dateTo || undefined : undefined,
            time_from: timeMode !== 'all' ? timeFrom || undefined : undefined,
            time_to: timeMode === 'single' ? (timeFrom ? timeFrom + ':59.999999' : undefined) : timeMode === 'range' && timeTo ? timeTo + ':59.999999' : undefined,
            ordering: (sort.direction === 'desc' ? '-' : '') + orderFields[sort.column],
          },
        })
        if (!controller.signal.aborted) { setRecords(data.results); setTotal(data.count) }
      } catch (e) {
        if (!controller.signal.aborted) setError(getApiErrorMessage(e))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, 250)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [page, pageSize, search, action, organization, user, sort, dateMode, timeMode, dateFrom, dateTo, timeFrom, timeTo])

  return <div dir="rtl" className="space-y-5">
    <PageHeader eyebrow="الأمان والامتثال" title="السجل الرقابي" description="مراجعة أحداث الوصول والتغييرات ضمن نطاق صلاحياتك." />
    {error && <ErrorAlert>{error}</ErrorAlert>}
    <Panel title="أحداث التدقيق" description="ابحث عن المستخدم أو المنشأة أو المورد، وصفِّ النتائج حسب الإجراء.">
      {optionsError && <ErrorAlert>{optionsError}</ErrorAlert>}
      <div className="mb-5 grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="text-sm font-semibold">البحث
          <SearchInput className="mt-1" value={search} placeholder="المستخدم أو المنشأة أو المورد"
            onChange={e => { setSearch(e.target.value); setPage(1) }} />
        </label>
        <label className="min-w-0 text-sm font-semibold">المنشأة
          <ModernSelect className="mt-1" value={organization} onChange={e => {
            setOrganization(e.target.value); setUser(''); setPage(1)
          }}>
            <option value="">كل المنشآت</option>
            {options.organizations.map(org => <option key={org.id} value={org.id}>{org.name}</option>)}
          </ModernSelect>
        </label>
        <label className="min-w-0 text-sm font-semibold">الحساب أو الموظف
          <ModernSelect className="mt-1" value={user} onChange={e => { setUser(e.target.value); setPage(1) }}>
            <option value="">كل الموظفين</option>
            {options.users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </ModernSelect>
        </label>
        <label className="text-sm font-semibold">الإجراء
          <ModernSelect className="mt-1" value={action} onChange={e => { setAction(e.target.value); setPage(1) }}>
            <option value="">كل الإجراءات</option>
            {actions.map(a => <option key={a} value={a}>{getStatusLabel(a)}</option>)}
          </ModernSelect>
        </label>
      </div>
      <div className="mb-5 grid items-start gap-3 lg:grid-cols-2" dir="rtl">
        <fieldset className="min-w-0 rounded-xl border border-slate-200 p-3">
          <legend className="px-1 text-sm font-semibold">التاريخ</legend>
          <ModernSelect searchable={false} value={dateMode} onChange={e => {
            setDateMode(e.target.value as typeof dateMode); setPage(1)
          }}>
            <option value="all">كل التواريخ</option>
            <option value="single">تاريخ محدد</option>
            <option value="range">بين تاريخين</option>
          </ModernSelect>
          {dateMode !== 'all' && <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div className="text-xs font-semibold">{dateMode === 'single' ? 'التاريخ' : 'من تاريخ'}
              <DateTimePicker kind="date" label={dateMode === 'single' ? 'التاريخ' : 'من تاريخ'} value={dateFrom} max={dateMode === 'range' ? dateTo || undefined : undefined}
                onChange={value => { setDateFrom(value); setPage(1) }} />
            </div>
            {dateMode === 'range' && <div className="text-xs font-semibold">إلى تاريخ
              <DateTimePicker kind="date" label="إلى تاريخ" value={dateTo} min={dateFrom || undefined}
                onChange={value => { setDateTo(value); setPage(1) }} />
            </div>}
          </div>}
        </fieldset>
        <fieldset className="min-w-0 rounded-xl border border-slate-200 p-3">
          <legend className="px-1 text-sm font-semibold">الساعة</legend>
          <ModernSelect searchable={false} value={timeMode} onChange={e => {
            setTimeMode(e.target.value as typeof timeMode); setPage(1)
          }}>
            <option value="all">كل الأوقات</option>
            <option value="single">ساعة محددة</option>
            <option value="range">بين ساعتين</option>
          </ModernSelect>
          {timeMode !== 'all' && <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div className="text-xs font-semibold">{timeMode === 'single' ? 'الساعة' : 'من الساعة'}
              <DateTimePicker kind="time" label={timeMode === 'single' ? 'الساعة' : 'من الساعة'} value={timeFrom}
                max={timeMode === 'range' ? timeTo || undefined : undefined} onChange={value => { setTimeFrom(value); setPage(1) }} />
            </div>
            {timeMode === 'range' && <div className="text-xs font-semibold">إلى الساعة
              <DateTimePicker kind="time" label="إلى الساعة" value={timeTo} min={timeFrom || undefined}
                onChange={value => { setTimeTo(value); setPage(1) }} />
            </div>}
          </div>}
        </fieldset>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <DataTable autoPaginate={false} sortableColumns={[0, 2, 3]} sort={sort}
          onSortChange={next => { setSort(next); setPage(1) }} className="w-full min-w-[800px] text-sm">
          <thead><tr><th>تاريخ ووقت الحدث</th><th>المستخدم</th><th>الإجراء</th><th>المورد</th><th>الجهة</th><th>التفاصيل</th></tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={6} className="p-6 text-center">جارٍ التحميل…</td></tr>
              : records.length === 0 ? <tr><td colSpan={6} className="p-6 text-center text-slate-500">لا توجد أحداث مطابقة.</td></tr>
              : records.map(record => <tr key={record.id}>
                <td>{formatDateTime(record.created_at)}</td>
                <td><bdi>{record.user_email ?? (record.user ? String(record.user) : 'غير محدد')}</bdi></td>
                <td>{getStatusLabel(record.action)}</td>
                <td>{auditResourceLabels[record.resource] ?? record.resource}<span className="block text-xs text-slate-500">{record.resource_id ?? '—'}</span></td>
                <td>{record.organization_name ?? (record.organization ? `جهة رقم ${record.organization}` : 'عام')}</td>
                <td><TableAction action="view" label="عرض تفاصيل الحدث" onClick={() => setDetail(record)} /></td>
              </tr>)}
          </tbody>
        </DataTable>
      </div>
      <TablePagination page={page} total={total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={changePageSize} disabled={loading} />
    </Panel>
    {detail && <AuditDetail record={detail} onClose={() => setDetail(null)} />}
  </div>
}

import { Modal, SecondaryButton } from '../../components/OperationalUI'

function AuditDetail({ record, onClose }: { record: AuditLog; onClose: () => void }) {
  return <Modal title={`تفاصيل الحدث رقم ${record.id}`} onClose={onClose}>
    <dl dir="rtl" className="grid gap-3 sm:grid-cols-2">
      {[
        ['الوقت', formatDateTime(record.created_at)],
        ['المستخدم', record.user_email ?? String(record.user ?? 'غير محدد')],
        ['الإجراء', getStatusLabel(record.action)],
        ['المورد', auditResourceLabels[record.resource] ?? record.resource],
        ['معرّف المورد', record.resource_id ?? '—'],
        ['الجهة', record.organization_name ?? String(record.organization ?? 'عام')],
      ].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-3">
        <dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 break-words font-semibold">{value}</dd>
      </div>)}
    </dl>
    {record.metadata && Object.keys(record.metadata).length > 0 && <details className="mt-4">
      <summary className="cursor-pointer text-sm font-semibold text-teal-700">البيانات الوصفية</summary>
      <pre dir="ltr" className="mt-2 overflow-auto rounded-xl bg-slate-50 p-3 text-xs">{JSON.stringify(record.metadata, null, 2)}</pre>
    </details>}
    <div className="mt-5"><SecondaryButton onClick={onClose}>إغلاق</SecondaryButton></div>
  </Modal>
}
