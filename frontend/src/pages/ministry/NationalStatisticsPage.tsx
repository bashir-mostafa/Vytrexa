import { useEffect, useMemo, useState } from 'react'
import {
  Activity, BedDouble, Building2, ClipboardList, FlaskConical, Hospital,
  RefreshCw, ShieldCheck, Siren, Stethoscope, Waves,
} from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { LoadingState, ErrorAlert } from '../../components/OperationalUI'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { SearchInput } from '../../components/forms/SearchInput'
import { DataTable } from '../../components/tables/DataTable'
import { useAuth } from '../../context/AuthContext'
import { useFacilityTypeLabel } from '../../hooks/useFacilityTypeLabel'

type Count = { value: number | string; suppressed: boolean }
type FacilityMetric = {
  organization_id: number; organization_name: string; organization_type: string
  encounters: Count; lab_orders: Count; admissions: Count; beds: number
  occupied_beds: Count; occupancy_rate: Count
}
type Stats = {
  facilities_by_type: Record<string, Count>
  encounters: Count; lab_orders: Count; admissions: Count; emergency_visits: Count
  surgeries: Count; imaging_reports: Count; referrals: Count
  facility_metrics: FacilityMetric[]
}
type Area = { id: number; name: string; is_active?: boolean }

const numberFormat = new Intl.NumberFormat('ar-SY')
const formatNumber = (n: number) => numberFormat.format(n)
const formatCount = (count?: Count) => !count ? '—' : count.suppressed
  ? 'أقل من ٥' : typeof count.value === 'number' ? formatNumber(count.value) : String(count.value)
const numeric = (count?: Count) => count && !count.suppressed && typeof count.value === 'number' ? count.value : null

function Distribution({ rows, empty }: { rows: Array<{ label: string; count: Count }>; empty: string }) {
  const max = Math.max(0, ...rows.map(row => numeric(row.count) ?? 0))
  if (!rows.length) return <p className="py-6 text-sm text-slate-500">{empty}</p>
  return <div className="space-y-4">
    {rows.map(({ label, count }, index) => {
      const n = numeric(count)
      return <div key={label + index}>
        <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
          <span className="font-medium text-slate-700">{label}</span>
          <span className="font-semibold tabular-nums text-slate-900">{formatCount(count)}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
          <div className="h-full rounded-full bg-teal-600" style={{ width: (n !== null && max > 0 ? n / max * 100 : 0) + '%' }} />
        </div>
      </div>
    })}
  </div>
}

export function NationalStatisticsPage() {
  const { hasGovernoratePermission } = useAuth()
  const typeLabel = useFacilityTypeLabel()
  const [governorates, setGovernorates] = useState<Area[]>([])
  const [districts, setDistricts] = useState<Area[]>([])
  const [governorate, setGovernorate] = useState('')
  const [district, setDistrict] = useState('')
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [areaError, setAreaError] = useState('')
  const [updated, setUpdated] = useState<Date | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [search, setSearch] = useState('')
  const [facilityType, setFacilityType] = useState('')

  useEffect(() => {
    let active = true
    apiClient.get<Area[]>('/api/ministry/governorates/')
      .then(({ data }) => { if (active) setGovernorates(data) })
      .catch(reason => { if (active) setAreaError(getApiErrorMessage(reason)) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setDistricts([])
    if (governorate) {
      apiClient.get<Area[]>('/api/ministry/statistics/districts/', {
        params: { governorate }, signal: controller.signal,
      }).then(({ data }) => setDistricts(data))
        .catch(reason => { if (!controller.signal.aborted) setAreaError(getApiErrorMessage(reason)) })
    }
    return () => controller.abort()
  }, [governorate])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setStats(null)
    apiClient.get<Stats>('/api/ministry/statistics/', {
      params: { ...(governorate && { governorate }), ...(district && { district }) },
      signal: controller.signal,
    }).then(({ data }) => {
      if (!controller.signal.aborted) { setStats(data); setUpdated(new Date()) }
    }).catch(reason => { if (!controller.signal.aborted) setError(getApiErrorMessage(reason)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [governorate, district, refresh])

  const scope = district ? districts.find(a => String(a.id) === district)?.name ?? 'المنطقة المحددة'
    : governorate ? governorates.find(a => String(a.id) === governorate)?.name ?? 'المحافظة المحددة'
      : 'كل المحافظات المسموح بها'
  const types = useMemo(() => Object.entries(stats?.facilities_by_type ?? {})
    .sort((a, b) => (numeric(b[1]) ?? 0) - (numeric(a[1]) ?? 0)), [stats])
  const totalFacilities = types.every(([, count]) => numeric(count) !== null)
    ? types.reduce((sum, [, count]) => sum + (numeric(count) ?? 0), 0) : null
  const rows = useMemo(() => (stats?.facility_metrics ?? []).filter(row =>
    (!facilityType || row.organization_type === facilityType) &&
    row.organization_name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  ), [stats, facilityType, search])

  const cards = stats ? [
    { label: 'الجهات المسجلة', value: totalFacilities === null ? '—' : formatNumber(totalFacilities), icon: Building2, tone: 'bg-teal-50 text-teal-700' },
    { label: 'الزيارات السريرية', value: formatCount(stats.encounters), icon: Stethoscope, tone: 'bg-sky-50 text-sky-700' },
    { label: 'طلبات المختبر', value: formatCount(stats.lab_orders), icon: FlaskConical, tone: 'bg-violet-50 text-violet-700' },
    { label: 'حالات التنويم', value: formatCount(stats.admissions), icon: BedDouble, tone: 'bg-amber-50 text-amber-700' },
  ] : []
  const services = stats ? [
    { label: 'زيارات الطوارئ', count: stats.emergency_visits },
    { label: 'العمليات المكتملة', count: stats.surgeries },
    { label: 'تقارير التصوير المعتمدة', count: stats.imaging_reports },
    { label: 'الإحالات', count: stats.referrals },
  ].sort((a, b) => (numeric(b.count) ?? -1) - (numeric(a.count) ?? -1)) : []

  return <div className="space-y-5 p-4 sm:p-6" dir="rtl">
    <header className="overflow-hidden rounded-2xl bg-slate-900 text-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 px-5 py-5 sm:px-7">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-teal-400/15 p-3 text-teal-200"><Waves size={23} aria-hidden="true" /></span>
          <div>
            <p className="text-xs font-semibold text-teal-200">وزارة الصحة · المتابعة الوطنية</p>
            <h1 className="mt-1 text-2xl font-bold sm:text-3xl">الإحصائيات الوطنية</h1>
          </div>
        </div>
        <button type="button" disabled={loading} onClick={() => setRefresh(n => n + 1)}
          className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/15 disabled:opacity-50">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> تحديث البيانات
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 text-xs text-slate-300 sm:px-7">
        <span className="inline-flex items-center gap-2"><ShieldCheck size={15} className="text-teal-300" /> النطاق: {scope}</span>
        {updated && <span>آخر جلب للبيانات · {updated.toLocaleTimeString('ar-SY', { hour: '2-digit', minute: '2-digit' })}</span>}
      </div>
    </header>

    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-52 flex-1">
          <label htmlFor="stats-governorate" className="mb-1.5 block text-sm font-semibold text-slate-700">المحافظة</label>
          <ModernSelect id="stats-governorate" className="h-10 w-full rounded-xl border border-slate-200 px-3" value={governorate}
            onChange={event => { setAreaError(''); setGovernorate(event.target.value); setDistrict('') }}>
            <option value="">كل المحافظات المسموح بها</option>
            {governorates.filter(a => a.is_active !== false && hasGovernoratePermission('statistics.view', a.name))
              .map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </ModernSelect>
        </div>
        <div className="min-w-52 flex-1">
          <label htmlFor="stats-district" className="mb-1.5 block text-sm font-semibold text-slate-700">المنطقة الصحية</label>
          <ModernSelect id="stats-district" className="h-10 w-full rounded-xl border border-slate-200 px-3"
            value={district} disabled={!governorate} onChange={event => setDistrict(event.target.value)}>
            <option value="">كل المناطق</option>
            {districts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </ModernSelect>
        </div>
        {(governorate || district) && <button type="button" onClick={() => { setGovernorate(''); setDistrict(''); setAreaError('') }}
          className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">مسح التصفية</button>}
      </div>
    </section>
    {(error || areaError) && <ErrorAlert>{error || areaError}</ErrorAlert>}
    {loading && <LoadingState label="جارٍ تحميل الإحصائيات…" />}
    {!loading && stats && <>
      <section aria-label="المؤشرات الرئيسية">
        <div className="mb-3"><h2 className="text-lg font-bold text-slate-900">المؤشرات الرئيسية</h2>
          <p className="text-sm text-slate-500">إجماليات السجلات المتاحة ضمن النطاق المحدد.</p></div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map(({ label, value, icon: Icon, tone }) => <article key={label}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <span className={'inline-flex rounded-xl p-2.5 ' + tone}><Icon size={21} aria-hidden="true" /></span>
            <p className="mt-4 text-sm font-medium text-slate-600">{label}</p>
            <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900">{value}</p>
          </article>)}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex items-start gap-3">
            <span className="rounded-xl bg-teal-50 p-2.5 text-teal-700"><Hospital size={20} /></span>
            <div><h2 className="font-bold text-slate-900">توزيع الجهات حسب النوع</h2>
              <p className="mt-1 text-sm text-slate-500">عدد الجهات في السجل الإداري.</p></div>
          </div>
          <Distribution rows={types.map(([type, count]) => ({ label: typeLabel(type), count }))} empty="لا توجد جهات ضمن النطاق." />
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex items-start gap-3">
            <span className="rounded-xl bg-sky-50 p-2.5 text-sky-700"><Activity size={20} /></span>
            <div><h2 className="font-bold text-slate-900">نشاط الخدمات الصحية</h2>
              <p className="mt-1 text-sm text-slate-500">أعداد الخدمات المسجلة حسب نوع الخدمة.</p></div>
          </div>
          <Distribution rows={services} empty="لا توجد بيانات خدمات." />
          <p className="mt-5 flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-500">
            <ShieldCheck size={16} className="mt-0.5 shrink-0" /> تُحجب الأعداد الصغيرة وفق قواعد الخصوصية.
          </p>
        </section>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="rounded-xl bg-slate-100 p-2.5 text-slate-700"><ClipboardList size={20} /></span>
            <div><h2 className="text-lg font-bold text-slate-900">تفاصيل الجهات والمنشآت</h2>
              <p className="text-sm text-slate-500">ابحث وفرز المؤشرات لكل جهة ضمن النطاق.</p></div>
          </div>
          <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-800">{formatNumber(rows.length)} جهة</span>
        </div>
        <div className="mb-4 flex flex-wrap gap-3">
          <SearchInput className="min-w-48 flex-1" placeholder="البحث باسم المنشأة" value={search} onChange={e => setSearch(e.target.value)} />
          <div className="min-w-44">
            <ModernSelect aria-label="نوع الجهة" className="h-10 w-full rounded-xl border border-slate-200 px-3"
              value={facilityType} onChange={e => setFacilityType(e.target.value)}>
              <option value="">كل الأنواع</option>
              {types.map(([type]) => <option key={type} value={type}>{typeLabel(type)}</option>)}
            </ModernSelect>
          </div>
        </div>
        {rows.length ? <div className="overflow-x-auto"><DataTable sortableColumns={[0, 1, 2, 3, 4, 5]} className="min-w-[700px] text-sm">
          <thead><tr><th>الجهة</th><th>النوع</th><th>الزيارات</th><th>المختبر</th><th>التنويم</th><th>إشغال الأسرة</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.organization_id}>
            <td className="font-semibold text-slate-800">{row.organization_name}</td>
            <td><span className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700">{typeLabel(row.organization_type)}</span></td>
            <td data-sort={numeric(row.encounters) ?? undefined}>{formatCount(row.encounters)}</td>
            <td data-sort={numeric(row.lab_orders) ?? undefined}>{formatCount(row.lab_orders)}</td>
            <td data-sort={numeric(row.admissions) ?? undefined}>{formatCount(row.admissions)}</td>
            <td data-sort={row.beds ? numeric(row.occupancy_rate) ?? undefined : undefined}>
              {row.occupancy_rate.suppressed ? 'محجوب' : !row.beds ? 'لا توجد أسرّة مسجلة'
                : formatNumber(Number(row.occupancy_rate.value)) + '٪'}
            </td>
          </tr>)}</tbody>
        </DataTable></div> : <p className="py-8 text-center text-sm text-slate-500">لا توجد نتائج مطابقة.</p>}
      </section>
      <p className="flex items-center gap-2 text-xs text-slate-500"><Siren size={15} /> المؤشرات تراكمية بحسب السجلات المتاحة، وقد تختلف التغطية بين المنشآت.</p>
    </>}
  </div>
}
