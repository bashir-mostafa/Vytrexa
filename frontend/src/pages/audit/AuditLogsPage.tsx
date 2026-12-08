import { useCallback, useEffect, useMemo, useState } from 'react'
import { Search, ShieldCheck } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import {
  EmptyState,
  ErrorAlert,
  PageHeader,
  Panel,
  StatusBadge,
} from '../../components/OperationalUI'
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
        eyebrow="Security & compliance"
        title="Audit logs"
        description="Review append-only access and operational events visible to your active organization."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><ShieldCheck size={15} /> Read-only</span>}
      />
      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      <Panel title="Event register" description="Filters are applied locally to the events returned by the audit API.">
        <div className="mb-5 grid gap-3 sm:grid-cols-[1fr_220px]">
          <label className="relative block">
            <Search size={16} className="pointer-events-none absolute start-3 top-3 text-slate-400" aria-hidden="true" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search user, resource, ID, or metadata" className="h-10 w-full rounded-xl border border-slate-200 ps-9 pe-3 text-sm" />
          </label>
          <select value={actionFilter} onChange={(event) => setActionFilter(event.target.value)} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm">
            <option value="">All actions</option>
            {actions.map((action) => <option key={action} value={action}>{action}</option>)}
          </select>
        </div>
        {loading ? (
          <p className="py-8 text-center text-sm text-slate-500">Loading audit events…</p>
        ) : filteredRecords.length === 0 ? (
          <EmptyState title={records.length ? 'No matching events' : 'No audit events available'} description={records.length ? 'Try adjusting the search or action filter.' : 'Events in the permitted organization scope will appear here.'} />
        ) : (
          <div className="space-y-3">
            {filteredRecords.map((record) => (
              <article key={record.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge value={record.action.toLowerCase()} />
                      <p className="font-semibold text-slate-900">{record.resource}{record.resource_id ? ` · ${record.resource_id}` : ''}</p>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{record.user_email ?? `User #${record.user ?? '—'}`} · {record.organization_name ?? (record.organization ? `Organization #${record.organization}` : 'Global')} · {formatDateTime(record.created_at)}</p>
                  </div>
                  <span className="text-[11px] text-slate-400">Event #{record.id}</span>
                </div>
                {record.metadata && Object.keys(record.metadata).length > 0 && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-xs font-semibold text-teal-800">Event metadata</summary>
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
