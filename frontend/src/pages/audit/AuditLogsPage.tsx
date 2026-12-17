import { ModernSelect } from '../../components/ModernSelect'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Search, ShieldCheck } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import {
  EmptyState,
  ErrorAlert,
  PageHeader,
  Panel,
  StatusBadge,
  getStatusLabel,
} from '../../components/OperationalUI'
import { formatDateTime } from '../../utils/format'
import { auditResourceLabels } from '../../utils/labels'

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

export function AuditLogsPage() {
  const [records, setRecords] = useState<AuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [actionFilter, setActionFilter] = useState('')

  const loadLogs = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const response = await apiClient.get<AuditLog[]>('/api/auth/audit-logs/')
      setRecords(response.data)
    } catch (error) {
      setLoadError(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadLogs()
  }, [loadLogs])

  const filteredRecords = useMemo(() => {
    const query = search.trim().toLowerCase()
    return records.filter((record) => {
      if (actionFilter && record.action !== actionFilter) return false
      if (!query) return true
      const searchable = [
        record.user_email,
        record.organization_name,
        record.action,
        record.resource,
        record.resource_id,
        JSON.stringify(record.metadata ?? {}),
      ].join(' ').toLowerCase()
      return searchable.includes(query)
    })
  }, [actionFilter, records, search])

  const actions = [...new Set(records.map((record) => record.action))].sort()

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="الأمان والامتثال"
        title="سجلات التدقيق"
        description="راجع أحداث الوصول والعمليات غير القابلة للتعديل الظاهرة لمنشأتك النشطة."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><ShieldCheck size={15} /> للقراءة فقط</span>}
      />
      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      <Panel title="سجل الأحداث" description="تُطبّق عوامل التصفية محليًا على الأحداث التي يعيدها سجل التدقيق.">
        <div className="mb-5 grid gap-3 sm:grid-cols-[1fr_220px]">
          <label className="relative block">
            <Search size={16} className="pointer-events-none absolute start-3 top-3 text-slate-400" aria-hidden="true" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ابحث عن مستخدم أو مورد أو معرّف أو بيانات وصفية" className="h-10 w-full rounded-xl border border-slate-200 ps-9 pe-3 text-sm" />
          </label>
          <ModernSelect value={actionFilter} onChange={(event) => setActionFilter(event.target.value)} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm">
            <option value="">كل الإجراءات</option>
            {actions.map((action) => <option key={action} value={action}>{getStatusLabel(action)}</option>)}
          </ModernSelect>
        </div>
        {loading ? (
          <p className="py-8 text-center text-sm text-slate-500">جارٍ تحميل أحداث التدقيق…</p>
        ) : filteredRecords.length === 0 ? (
          <EmptyState title={records.length ? 'لا توجد أحداث مطابقة' : 'لا توجد أحداث تدقيق متاحة'} description={records.length ? 'جرّب تعديل البحث أو عامل تصفية الإجراءات.' : 'ستظهر هنا الأحداث ضمن نطاق المنشأة المصرح به.'} />
        ) : (
          <div className="space-y-3">
            {filteredRecords.map((record) => (
              <article key={record.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge value={record.action} />
                      <p className="font-semibold text-slate-900">{auditResourceLabels[record.resource] ?? record.resource.replaceAll('_', ' ')}{record.resource_id ? ` · ${record.resource_id}` : ''}</p>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{record.user_email ?? `المستخدم رقم ${record.user ?? '—'}`} · {record.organization_name ?? (record.organization ? `المنشأة رقم ${record.organization}` : 'عام')} · {formatDateTime(record.created_at)}</p>
                  </div>
                  <span className="text-[11px] text-slate-400">الحدث رقم {record.id}</span>
                </div>
                {record.metadata && Object.keys(record.metadata).length > 0 && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-xs font-semibold text-teal-800">البيانات الوصفية للحدث</summary>
                    <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs text-slate-600">{JSON.stringify(record.metadata, null, 2)}</pre>
                  </details>
                )}
              </article>
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}
