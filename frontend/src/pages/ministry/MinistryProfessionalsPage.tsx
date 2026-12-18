import { useEffect, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { DataTable, type TableSort } from '../../components/DataTable'
import { TablePagination, useTablePageSize } from '../../components/TablePagination'
import { ModernSelect } from '../../components/ModernSelect'
import { EmptyState, ErrorAlert, PageHeader, Panel, StatusBadge } from '../../components/OperationalUI'
import { UserOnboardingModal } from '../../components/UserOnboardingModal'
import { useAuth } from '../../context/AuthContext'

type Professional = { id: number; user_name: string; user_email: string; organization_name: string | null; department_name: string | null; governorate: string; specialty: string; license_number: string; status: string; expires_at: string }
type PageResult = { count: number; next: string | null; previous: string | null; results: Professional[] }
const fields = ['user_name', 'specialty', 'organization_name', 'governorate', 'license_number', 'expires_at', 'status']

export function MinistryProfessionalsPage() {
  const auth = useAuth()
  const [query, setQuery] = useState('')
  const [governorate, setGovernorate] = useState('')
  const [governorates, setGovernorates] = useState<string[]>([])
  const [kind, setKind] = useState('')
  const [page, setPage] = useState(1)
  const { pageSize, changePageSize } = useTablePageSize(() => setPage(1))
  const [sort, setSort] = useState<TableSort>({ column: 0, direction: 'asc' })
  const [data, setData] = useState<PageResult | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [addOpen, setAddOpen] = useState(false)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    void apiClient.get<{ name: string }[]>('/api/ministry/governorates/').then(({ data }) => setGovernorates(data.map((row) => row.name))).catch(() => {})
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setLoading(true); setError('')
      const params = new URLSearchParams({ page: String(page), page_size: String(pageSize), ordering: `${sort.direction === 'desc' ? '-' : ''}${fields[sort.column]}` })
      if (query.trim()) params.set('search', query.trim())
      if (governorate) params.set('governorate', governorate)
      if (kind) params.set('provider_type', kind)
      try { const response = await apiClient.get<PageResult>(`/api/ministry/professionals/?${params}`, { signal: controller.signal }); if (!controller.signal.aborted) setData(response.data) }
      catch (e) { if (!controller.signal.aborted) setError(getApiErrorMessage(e)) }
      finally { if (!controller.signal.aborted) setLoading(false) }
    }, 250)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [query, governorate, kind, page, pageSize, sort, refresh])
  const input = 'mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-normal'
  return <div dir="rtl" className="space-y-6">
    <PageHeader eyebrow="بوابة الوزارة" title="دليل الكوادر الصحية" description="الكوادر والمنشآت والتراخيص ضمن نطاق صلاحياتك."
      action={auth.is_superuser && <button type="button" onClick={() => setAddOpen(true)} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">إضافة كادر</button>} />
    <UserOnboardingModal isOpen={addOpen} onClose={() => { setAddOpen(false); setRefresh((n) => n + 1) }} professionalRole organizations={auth.organizations} />
    <Panel title="دليل الكوادر">
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs font-semibold text-slate-600">البحث<input className={input} value={query} onChange={(e) => { setQuery(e.target.value); setPage(1) }} placeholder="الاسم أو الاختصاص أو رقم الترخيص" /></label>
        <label className="text-xs font-semibold text-slate-600">المحافظة<ModernSelect className={input} value={governorate} onChange={(e) => { setGovernorate(e.target.value); setPage(1) }}><option value="">كل المحافظات المتاحة</option>{governorates.map((name) => <option key={name}>{name}</option>)}</ModernSelect></label>
        <label className="text-xs font-semibold text-slate-600">نوع الكادر<ModernSelect className={input} value={kind} onChange={(e) => { setKind(e.target.value); setPage(1) }}><option value="">كل الكوادر</option><option>طبيب</option><option>صيدلي</option><option>مختبر</option></ModernSelect></label>
      </div>
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {!loading && !data?.results.length && !error && <EmptyState title="لا توجد كوادر مطابقة" description="جرّب تغيير البحث أو الفلاتر." />}
      <div className="overflow-x-auto rounded-xl border border-slate-200"><DataTable className="w-full min-w-[980px] text-sm" sortableColumns={[0, 1, 2, 3, 4, 5, 6]} sort={sort} onSortChange={(next) => { setSort(next); setPage(1) }}>
        <thead><tr>{['الكادر', 'الاختصاص', 'المنشأة والقسم', 'المحافظة', 'رقم الترخيص', 'الانتهاء', 'الحالة'].map((label) => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{data?.results.map((person) => <tr key={person.id}>
          <td><p className="font-semibold text-slate-800">{person.user_name}</p><p className="text-xs text-slate-500"><bdi>{person.user_email}</bdi></p></td>
          <td>{person.specialty}</td><td>{person.organization_name ?? '—'}{person.department_name && <p className="text-xs text-slate-500">{person.department_name}</p>}</td>
          <td>{person.governorate || '—'}</td><td><bdi>{person.license_number}</bdi></td><td>{person.expires_at}</td><td><StatusBadge value={person.status} /></td>
        </tr>)}</tbody>
      </DataTable></div>
      <TablePagination page={page} total={data?.count ?? 0} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={changePageSize} disabled={loading} />
    </Panel>
  </div>
}
