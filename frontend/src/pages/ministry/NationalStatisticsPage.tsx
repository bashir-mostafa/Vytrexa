import { useEffect, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { LoadingState, ErrorAlert } from '../../components/OperationalUI'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { useAuth } from '../../context/AuthContext'
import { facilityTypeLabels } from '../../utils/labels'

type Count = { value: number | string; suppressed: boolean }
type Stats = {
  facilities_by_type: Record<string, Count>
  encounters: Count
  lab_orders: Count
  admissions: Count
  emergency_visits: Count
  surgeries: Count
  imaging_reports: Count
  referrals: Count
  diagnoses_by_icd10_category: Record<string, Count>
  facility_metrics: Array<{ organization_id: number; organization_name: string; organization_type: string; encounters: Count; lab_orders: Count; admissions: Count; beds: number; occupied_beds: Count; occupancy_rate: Count }>
}
type Area = { id: number; name: string; is_active?: boolean }
const value = (count?: Count) => count?.value ?? '—'

export function NationalStatisticsPage() {
  const { hasGovernoratePermission } = useAuth()
  const [governorates, setGovernorates] = useState<Area[]>([])
  const [districts, setDistricts] = useState<Area[]>([])
  const [governorate, setGovernorate] = useState('')
  const [district, setDistrict] = useState('')
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    apiClient.get<Area[]>('/api/ministry/governorates/')
      .then(({ data }) => setGovernorates(data))
      .catch((reason) => setError(getApiErrorMessage(reason)))
  }, [])
  useEffect(() => {
    if (!governorate) { setDistricts([]); setDistrict(''); return }
    apiClient.get<Area[]>('/api/ministry/statistics/districts/', { params: { governorate } })
      .then(({ data }) => setDistricts(data))
      .catch((reason) => setError(getApiErrorMessage(reason)))
  }, [governorate])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    apiClient.get<Stats>('/api/ministry/statistics/', {
      params: { ...(governorate && { governorate }), ...(district && { district }) },
      signal: controller.signal,
    }).then(({ data }) => setStats(data))
      .catch((reason) => { if (!controller.signal.aborted) setError(getApiErrorMessage(reason)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [governorate, district])

  const cards: Array<[string, Count | undefined]> = stats ? [
    ['الزيارات', stats.encounters], ['طلبات المختبر', stats.lab_orders],
    ['حالات التنويم', stats.admissions], ['زيارات الطوارئ', stats.emergency_visits],
    ['العمليات', stats.surgeries], ['تقارير التصوير', stats.imaging_reports],
    ['الإحالات', stats.referrals],
  ] : []
  return <div className="space-y-5 p-4 sm:p-6" dir="rtl">
    <div><h1 className="text-2xl font-bold text-slate-900">الإحصائيات الوطنية</h1>
      <p className="mt-1 text-sm text-slate-600">مؤشرات مجمّعة ضمن المحافظات المسموح لك بعرضها.</p></div>
    <div className="flex flex-wrap gap-3 rounded-2xl border bg-white p-4">
      <label className="min-w-52 text-sm">المحافظة
        <ModernSelect className="mt-1 h-10 w-full rounded-xl border px-3" value={governorate}
          onChange={event => { setGovernorate(event.target.value); setDistrict('') }}>
          <option value="">كل المحافظات المسموح بها</option>
          {governorates.filter(area => area.is_active !== false && hasGovernoratePermission('statistics.view', area.name))
            .map(area => <option key={area.id} value={area.id}>{area.name}</option>)}
        </ModernSelect>
      </label>
      <label className="min-w-52 text-sm">المنطقة الصحية
        <ModernSelect className="mt-1 h-10 w-full rounded-xl border px-3" value={district} disabled={!governorate}
          onChange={event => setDistrict(event.target.value)}>
          <option value="">كل المناطق</option>
          {districts.map(area => <option key={area.id} value={area.id}>{area.name}</option>)}
        </ModernSelect>
      </label>
    </div>
    {error && <ErrorAlert>{error}</ErrorAlert>}
    {loading && <LoadingState label="جارٍ تحميل الإحصائيات…" />}
    {!loading && stats && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, count]) => <div key={label} className="rounded-2xl border bg-white p-4">
          <div className="text-sm text-slate-600">{label}</div><div className="mt-2 text-2xl font-bold">{value(count)}</div>
        </div>)}
      </div>
      <section className="rounded-2xl border bg-white p-4">
        <h2 className="mb-3 text-lg font-bold">الجهات حسب النوع</h2>
        <div className="flex flex-wrap gap-2">{Object.entries(stats.facilities_by_type).map(([type, count]) =>
          <span key={type} className="rounded-xl bg-teal-50 px-3 py-2 text-sm">{facilityTypeLabels[type] || type} · {value(count)}</span>)}</div>
      </section>
      <section className="rounded-2xl border bg-white p-4">
        <h2 className="mb-3 text-lg font-bold">إحصائيات المنشآت</h2>
        <div className="overflow-x-auto"><table className="w-full text-right text-sm">
          <thead><tr className="border-b bg-slate-50"><th className="p-3">المنشأة</th><th className="p-3">النوع</th><th className="p-3">الزيارات</th><th className="p-3">المختبر</th><th className="p-3">التنويم</th><th className="p-3">إشغال الأسرة</th></tr></thead>
          <tbody>{stats.facility_metrics.map(row => <tr key={row.organization_id} className="border-b">
            <td className="p-3">{row.organization_name}</td><td className="p-3">{facilityTypeLabels[row.organization_type] || row.organization_type}</td>
            <td className="p-3">{value(row.encounters)}</td><td className="p-3">{value(row.lab_orders)}</td>
            <td className="p-3">{value(row.admissions)}</td><td className="p-3">{value(row.occupancy_rate)}%</td>
          </tr>)}</tbody>
        </table></div>
      </section>
    </>}
  </div>
}

