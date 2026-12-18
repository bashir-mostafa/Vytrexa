import { DataTable, type TableSort } from '../../components/DataTable'
import { useEffect, useMemo, useState } from 'react'
import { Activity, BedDouble, Building2, ClipboardList, Download, FlaskConical, HeartPulse, Siren } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/ModernSelect'
import { AIServiceStatus } from '../../components/AIServiceStatus'
import { ErrorAlert, Panel } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import { useFacilityTypeLabel } from '../../hooks/useFacilityTypeLabel'

interface Count { value: number | string; suppressed: boolean }
interface FacilityMetric {
  organization_id: number
  organization_name: string
  beds: number
  occupancy_rate: Count
}
interface Statistics {
  facilities_by_type: Record<string, Count>
  diagnoses_by_icd10_category: Record<string, Count>
  encounters: Count
  lab_orders: Count
  admissions: Count
  emergency_visits: Count
  surgeries: Count
  imaging_reports: Count
  referrals: Count
  facility_metrics: FacilityMetric[]
  alerts: { organization_id: number; organization_name: string; occupancy_rate: number }[]
}
interface Area { id: number; name: string; is_active?: boolean }
interface ChartItem { label: string; count: Count }
interface Insights {
  as_of: string
  period_start: string
  week_start: string
  scorecard: Scorecard
  drugs: { name: string; quantity: number }[]
  operations: {
    low_stock_batches: number; expiring_batches: number; expired_batches: number
    upcoming_appointments: Count; no_show_appointments: Count; pending_orders: number
    total_beds: number; occupied_beds: Count; maintenance_beds: number; occupancy_rate: number | null
  }
  diseases: {
    code: string; current: number; baseline_weekly: number | null; ratio: number | null
    signal: 'review' | 'new_activity' | 'no_signal' | 'insufficient_data'
  }[]
}
interface Scorecard {
  period: { start: string; end_exclusive: string; previous_start: string; timezone: string }
  metrics: {
    key: string; label: string; definition: string; current: Count; previous: Count; change_percent: number | null
  }[]
  coverage: { eligible_facilities: number; facilities_with_activity: number; percent: number | null }
  regions: { name: string; current: Count; previous: Count }[]
  weekly_trends: { key: string; label: string; weeks: { start: string; count: Count }[] }[]
}

const diseaseLabels: Record<string, string> = {
  A00: 'الكوليرا', A01: 'التيفوئيد والباراتيفوئيد', A09: 'التهاب المعدة والأمعاء المعدي أو غير المحدد',
  A15: 'السل التنفسي المؤكد', A16: 'السل التنفسي غير المؤكد', A90: 'حمى الضنك',
  B01: 'جدري الماء', B05: 'الحصبة', B06: 'الحصبة الألمانية', B34: 'عدوى فيروسية غير محددة',
  U07: 'فئة U07', J09: 'إنفلونزا حيوانية أو جائحة', J10: 'إنفلونزا بفيروس محدد', J11: 'إنفلونزا غير محددة الفيروس',
}
const dateFormat = new Intl.DateTimeFormat('ar-SY', { dateStyle: 'medium' })
const plainCount = (value: number): Count => ({ value, suppressed: false })

const metricIcons = { encounters: HeartPulse, emergency: Siren, admissions: BedDouble, lab: FlaskConical }
const formatDay = (day: string) => dateFormat.format(new Date(day + 'T12:00:00'))

function WeeklyChart({ series }: { series: Scorecard['weekly_trends'] }) {
  const [selected, setSelected] = useState('encounters')
  const current = series.find((item) => item.key === selected) ?? series[0]
  const weeks = current?.weeks ?? []
  const values = weeks.map((week) => numeric(week.count))
  const max = Math.max(4, Math.ceil(Math.max(0, ...values.map((value) => value ?? 0)) / 4) * 4)
  const x = (index: number) => 55 + index * 75
  const y = (value: number) => 185 - value / max * 155
  const path = values.map((value, index) => value === null ? '' :
    `${index === 0 || values[index - 1] === null ? 'M' : 'L'} ${x(index)} ${y(value)}`).join(' ')
  const shortDay = new Intl.DateTimeFormat('ar-SY', { day: 'numeric', month: 'short' })
  return <Panel title="اتجاه الخدمات الأسبوعي" description="آخر ٨ أسابيع مكتملة"
    action={<ModernSelect value={selected} onChange={(event) => setSelected(event.target.value)}
      aria-label="المؤشر المعروض" className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm">
      {series.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
    </ModernSelect>}>
    {values.some((value) => value !== null && value > 0) ? <>
      <svg viewBox="0 0 600 225" className="w-full" role="img" aria-label={`الاتجاه الأسبوعي لمؤشر ${current.label}`}>
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => <g key={fraction}>
          <line x1="55" x2="580" y1={y(max * fraction)} y2={y(max * fraction)} stroke="#e2e8f0" strokeDasharray="4 4" />
          <text x="47" y={y(max * fraction) + 4} textAnchor="end" fontSize="11" fill="#64748b">
            {numberFormat.format(Math.round(max * fraction))}
          </text>
        </g>)}
        <path d={path} fill="none" stroke="#0f766e" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        {weeks.map((week, index) => <g key={week.start}>
          {values[index] !== null && <circle cx={x(index)} cy={y(values[index]!)} r="4" fill="#0f766e" stroke="white" strokeWidth="1.5">
            <title>{formatDay(week.start)} · {display(week.count)}</title>
          </circle>}
          {index % 2 === 0 && <text x={x(index)} y="208" textAnchor="middle" fontSize="11" fill="#64748b">
            {shortDay.format(new Date(week.start + 'T12:00:00'))}
          </text>}
        </g>)}
      </svg>
      <details className="mt-2 text-sm text-slate-600">
        <summary className="cursor-pointer">القيم الأسبوعية</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {weeks.filter((week) => !week.count.suppressed).map((week) => <p key={week.start}>{formatDay(week.start)} · {display(week.count)}</p>)}
        </div>
      </details>
    </> : <p className="text-sm text-slate-500">لا تتوفر قيم منشورة كافية لرسم الاتجاه.</p>}
    <p className="mt-3 text-xs text-slate-500">الفجوات تعني قيمًا غير منشورة. الصفر يعني عدم وجود سجلات في الفترة.</p>
  </Panel>
}

function GlobalOverview({ data, alerts, onReport }: { data: Insights; alerts: Statistics['alerts']; onReport: () => void }) {
  const score = data.scorecard
  const [allRegions, setAllRegions] = useState(false)
  const [allAlerts, setAllAlerts] = useState(false)
  const sortedAlerts = [...alerts].sort((a, b) => b.occupancy_rate - a.occupancy_rate)
  const metrics = score.metrics.filter((row) => (numeric(row.current) ?? 0) > 0 ||
    (numeric(row.current) === 0 && (numeric(row.previous) ?? 0) > 0))
  const signals = data.diseases.filter((row) => row.signal === 'review' || row.signal === 'new_activity')
  const operational = [
    { label: 'دفعات منتهية الصلاحية', value: data.operations.expired_batches },
    { label: 'دفعات منخفضة المخزون', value: data.operations.low_stock_batches },
    { label: 'دفعات تنتهي خلال ٣٠ يومًا', value: data.operations.expiring_batches },
    { label: 'طلبات شراء قيد المتابعة', value: data.operations.pending_orders },
    { label: 'أسرة للصيانة', value: data.operations.maintenance_beds },
  ].filter((item) => item.value > 0)
  return <div className="space-y-5">
    <section className="overflow-hidden rounded-3xl bg-gradient-to-l from-teal-900 to-teal-700 p-5 text-white shadow-sm sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-teal-200">المتابعة الوطنية</p>
          <h2 className="mt-1 text-2xl font-bold">نظرة عامة على النظام الصحي</h2>
          <p className="mt-2 text-sm text-teal-100">آخر ٣٠ يومًا مكتملًا · {formatDay(score.period.start)} حتى بداية {formatDay(score.period.end_exclusive)}</p>
        </div>
        <button type="button" onClick={onReport} className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-teal-900">
          <Download size={17} /> تنزيل التقرير
        </button>
      </div>
    </section>
    {metrics.length > 0 && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.map((row) => <article key={row.key} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="text-sm font-semibold text-slate-600">{row.label}</p>
        <p className="mt-2 text-3xl font-bold text-slate-900">{display(row.current)}</p>
        {row.change_percent !== null && <p className="mt-2 text-xs font-semibold text-teal-800">
          {row.change_percent > 0 ? '↑' : row.change_percent < 0 ? '↓' : '↔'} {numberFormat.format(Math.abs(row.change_percent))}٪ عن الفترة السابقة
        </p>}
        {numeric(row.current) === 0 && <p className="mt-1 text-xs text-amber-700">تحقق من الإبلاغ الحالي</p>}
      </article>)}
    </div>}
    <div className="grid items-start gap-5 xl:grid-cols-[1.7fr_1fr]">
      <WeeklyChart series={score.weekly_trends} />
      <Panel title="ما يحتاج متابعة" description="إشارات الرصد ومشكلات التشغيل المسجلة.">
        {signals.length + alerts.length + operational.length === 0
          ? <p className="text-sm text-slate-500">لا توجد إشارات منشورة وفق قواعد المتابعة الحالية.</p>
          : <div className="space-y-3">
            {signals.map((row) => <div key={row.code} className="rounded-xl border border-red-100 bg-red-50 p-3 text-sm text-red-900">
              <p className="font-semibold">{diseaseLabels[row.code] || row.code} · {row.code}</p>
              <p className="mt-1">{row.signal === 'new_activity' ? 'ظهور حديث' : 'ارتفاع يستدعي المراجعة'} · {numberFormat.format(row.current)} خلال ٧ أيام</p>
            </div>)}
            {(allAlerts ? sortedAlerts : sortedAlerts.slice(0, 5)).map((alert) => <div key={alert.organization_id} className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              إشغال مرتفع · {alert.organization_name} · {numberFormat.format(alert.occupancy_rate)}٪
            </div>)}
            {operational.map((item) => <div key={item.label} className="flex justify-between gap-2 rounded-xl bg-slate-50 p-3 text-sm">
              <span>{item.label}</span><strong>{numberFormat.format(item.value)}</strong>
            </div>)}
          </div>}
        {sortedAlerts.length > 5 && <button type="button" onClick={() => setAllAlerts(!allAlerts)}
          className="mt-3 text-sm font-semibold text-teal-700">{allAlerts ? 'عرض أقل' : 'عرض كل تنبيهات الإشغال'}</button>}
        {signals.length > 0 && <p className="mt-3 text-xs text-slate-500">إشارات الرصد تحتاج مراجعة بشرية.</p>}
      </Panel>
    </div>
    <div className="grid items-start gap-5 xl:grid-cols-2">
      {score.regions.length > 0 && <Panel title="النشاط حسب المحافظة" description="الزيارات المسجلة في الفترتين المتتاليتين.">
        <div className="space-y-3">
          {(allRegions ? score.regions : score.regions.slice(0, 5)).map((region) => <div key={region.name} className="flex justify-between gap-3 border-b border-slate-100 pb-2 text-sm">
            <span className="font-semibold text-slate-800">{region.name}</span>
            {!region.current.suppressed && <span>{display(region.current)} حاليًا</span>}
            {!region.previous.suppressed && <span className="text-slate-500">{display(region.previous)} سابقًا</span>}
          </div>)}
        </div>
        {score.regions.length > 5 && <button type="button" onClick={() => setAllRegions(!allRegions)} className="mt-3 text-sm font-semibold text-teal-700">
          {allRegions ? 'عرض أقل' : 'عرض جميع المحافظات'}
        </button>}
        <p className="mt-3 text-xs text-slate-500">تعكس الأعداد حجم التسجيل وتتأثر بعدد السكان والمنشآت.</p>
      </Panel>}
      {data.drugs.length > 0 && <Panel title="الأدوية الأكثر صرفًا" description="الكميات المصروفة المسجلة خلال آخر ٣٠ يومًا.">
        <Bars items={data.drugs.slice(0, 5).map((drug) => ({ label: drug.name, count: plainCount(drug.quantity) }))} />
      </Panel>}
    </div>
    {score.coverage.percent !== null && <Panel title="نشاط التسجيل" description="نسبة المنشآت السريرية النشطة التي سجلت ٥ مرضى على الأقل خلال الفترة.">
      <div className="flex items-center gap-4">
        <span className="text-2xl font-bold text-teal-800">{numberFormat.format(score.coverage.percent)}٪</span>
        <div className="h-2 flex-1 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-teal-600" style={{ width: `${score.coverage.percent}%` }} /></div>
      </div>
      <p className="mt-2 text-xs text-slate-500">يقيس النشاط المسجل، ولا يثبت اكتمال الإبلاغ.</p>
    </Panel>}
    <p className="text-xs text-slate-500">تصميم مستلهم من <a className="text-teal-700 underline" href="https://dhis2.org/health-data-toolkit/" target="_blank" rel="noreferrer">DHIS2</a> و
      <a className="text-teal-700 underline" href="https://iris.who.int/bitstream/handle/10665/369380/9789240071407-eng.pdf" target="_blank" rel="noreferrer"> دليل منظمة الصحة العالمية</a>.</p>
  </div>
}

function ManagementScorecard({ data, onReport }: { data: Scorecard; onReport: () => void }) {
  const [allRegions, setAllRegions] = useState(false)
  const [regionSort, setRegionSort] = useState<TableSort | null>(null)
  const regions = [...data.regions].sort((a, b) => {
    if (!regionSort) return 0
    const direction = regionSort.direction === 'asc' ? 1 : -1
    if (regionSort.column === 0) return direction * a.name.localeCompare(b.name, 'ar')
    const key = regionSort.column === 1 ? 'current' : 'previous'
    const left = numeric(a[key])
    const right = numeric(b[key])
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1
    return direction * (left - right)
  })
  const { period, coverage } = data
  const metrics = data.metrics.filter((row) => (numeric(row.current) ?? 0) > 0 ||
    (numeric(row.current) === 0 && (numeric(row.previous) ?? 0) > 0))
  return <section className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold text-teal-700">المتابعة الوطنية</p>
        <h2 className="mt-1 text-xl font-bold text-slate-900">الملخص الرقابي</h2>
        <p className="mt-1 text-sm text-slate-600">آخر ٣٠ يومًا مكتملًا، مقارنة بالـ ٣٠ يومًا السابقة.</p>
        <p className="mt-1 text-xs text-slate-500">من {formatDay(period.start)} حتى بداية {formatDay(period.end_exclusive)} · {period.timezone}</p>
      </div>
      <button type="button" onClick={onReport}
        className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800">
        <Download size={17} /> تنزيل التقرير الرقابي
      </button>
    </div>
    {metrics.length > 0 && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.map((row) => {
        const Icon = metricIcons[row.key as keyof typeof metricIcons] || Activity
        const change = row.change_percent
        const previous = numeric(row.previous)
        const current = numeric(row.current) ?? 0
        const max = Math.max(current, previous ?? 0)
        return <article key={row.key} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-slate-600">{row.label}</span>
            <span className="rounded-xl bg-teal-50 p-2 text-teal-700"><Icon size={20} /></span>
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">{display(row.current)}</p>
          {current === 0 && <p className="mt-1 text-xs font-semibold text-amber-700">لا سجلات في الفترة الحالية، تحقق من الإبلاغ.</p>}
          {change !== null && <p className="mt-1 text-sm font-semibold text-slate-600">
            {change > 0 ? '↑' : change < 0 ? '↓' : '↔'} {numberFormat.format(Math.abs(change))}٪ عن الفترة السابقة
          </p>}
          {previous !== null && previous > 0 && <div className="mt-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs text-slate-500"><span className="w-12">الحالية</span>
              <span className="h-2 flex-1 rounded-full bg-slate-100"><span className="block h-2 rounded-full bg-teal-600" style={{ width: `${current / max * 100}%` }} /></span>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-500"><span className="w-12">السابقة</span>
              <span className="h-2 flex-1 rounded-full bg-slate-100"><span className="block h-2 rounded-full bg-slate-400" style={{ width: `${previous / max * 100}%` }} /></span>
            </div>
          </div>}
        </article>
      })}
    </div>}
    {coverage.percent !== null && <div className="rounded-2xl border border-teal-100 bg-teal-50/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-slate-900">نشاط التسجيل في المنشآت السريرية</h3>
          <p className="mt-1 text-sm text-slate-600">{numberFormat.format(coverage.facilities_with_activity)} من {numberFormat.format(coverage.eligible_facilities)} منشأة سجلت ٥ مرضى على الأقل خلال الفترة.</p>
        </div>
        <span className="text-2xl font-bold text-teal-800">{numberFormat.format(coverage.percent)}٪</span>
      </div>
      <div className="mt-3 h-2 rounded-full bg-teal-100" aria-hidden="true">
        <div className="h-2 rounded-full bg-teal-700" style={{ width: `${coverage.percent}%` }} />
      </div>
      <p className="mt-2 text-xs text-slate-600">مؤشر نشاط مسجل للمنشآت المفعّل فيها النظام السريري. لا يقيس اكتمال الإبلاغ.</p>
    </div>}
    {data.regions.length > 0 && <Panel title="المقارنة بين المحافظات" description="الزيارات السريرية المسجلة في الفترتين ضمن نطاق صلاحياتك.">
      <div className="overflow-x-auto">
        <DataTable sortableColumns={[0, 1, 2]} sort={regionSort} onSortChange={setRegionSort} className="w-full text-start text-sm">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr><th className="py-2 text-start">المحافظة</th><th className="py-2 text-start">الحالية</th><th className="py-2 text-start">السابقة</th></tr>
          </thead>
          <tbody>
            {(allRegions ? regions : regions.slice(0, 5)).map((region) => <tr key={region.name} className="border-b border-slate-100 last:border-0">
              <th className="py-3 text-start font-semibold text-slate-800">{region.name}</th>
              <td className="py-3 text-teal-800">{region.current.suppressed ? '—' : display(region.current)}</td>
              <td className="py-3 text-slate-600">{region.previous.suppressed ? '—' : display(region.previous)}</td>
            </tr>)}
          </tbody>
        </DataTable>
      </div>
      {data.regions.length > 5 && <button type="button" onClick={() => setAllRegions(!allRegions)}
        className="mt-3 text-sm font-semibold text-teal-700">{allRegions ? 'عرض أقل' : 'عرض كل المحافظات'}</button>}
      <p className="mt-3 text-xs text-slate-500">الأعداد المجمّعة تعكس حجم التسجيل، وتتأثر بعدد المنشآت والسكان.</p>
    </Panel>}
    <details className="text-sm text-slate-600">
      <summary className="cursor-pointer font-semibold">تعريف المؤشرات وطريقة المقارنة</summary>
      <div className="mt-2 space-y-1">
        {data.metrics.map((row) => <p key={row.key}>{row.definition}</p>)}
        <p>الفترة السابقة تبدأ {formatDay(period.previous_start)}. تحجب القيم عند تسجيل أقل من ٥ مرضى مميزين، وتظهر نسبة التغير عند توفر قيم قابلة للمقارنة.</p>
        <p>التغير في أعداد السجلات قد يتأثر بتغير نشاط المنشآت وتغطية التسجيل.</p>
      </div>
    </details>
  </section>
}

function InsightPanels({ data }: { data: Insights }) {
  const operations = data.operations
  const signals = data.diseases.filter((disease) => disease.signal === 'review' || disease.signal === 'new_activity')
  const operationalMetrics = [
    { label: 'دفعات منتهية الصلاحية', count: plainCount(operations.expired_batches) },
    { label: 'دفعات دوائية منخفضة المخزون', count: plainCount(operations.low_stock_batches) },
    { label: 'دفعات تنتهي خلال ٣٠ يومًا', count: plainCount(operations.expiring_batches) },
    { label: 'طلبات شراء قيد المتابعة', count: plainCount(operations.pending_orders) },
    { label: 'أسرة للصيانة', count: plainCount(operations.maintenance_beds) },
  ].filter(({ count }) => (numeric(count) ?? 0) > 0)
  const serviceMetrics = [
    { label: 'مواعيد خلال ٧ أيام', count: operations.upcoming_appointments },
    { label: 'عدم حضور خلال ٣٠ يومًا', count: operations.no_show_appointments },
    { label: 'إجمالي الأسرة', count: plainCount(operations.total_beds) },
    { label: 'أسرة مشغولة', count: operations.occupied_beds },
  ].filter(({ count }) => (numeric(count) ?? 0) > 0)
  return <>
    {(data.drugs.length > 0 || operationalMetrics.length > 0) && <div className="grid gap-5 xl:grid-cols-2">
      {data.drugs.length > 0 && <Panel title="الأدوية الأكثر صرفًا" description="الكميات المصروفة المسجلة خلال آخر ٣٠ يومًا.">
        <Bars items={data.drugs.slice(0, 5).map((drug) => ({ label: drug.name, count: plainCount(drug.quantity) }))} />
      </Panel>}
      {operationalMetrics.length > 0 && <Panel title="متابعة التشغيل" description="المخزون والشراء والصيانة التي تحتاج متابعة.">
        <div className="grid gap-3 sm:grid-cols-2">
          {operationalMetrics.map(({ label, count }) => <div key={label} className="rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-600">{label}</p>
            <p className="mt-1 text-xl font-bold text-slate-900">{display(count)}</p>
          </div>)}
        </div>
      </Panel>}
    </div>}
    {serviceMetrics.length > 0 && <details className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <summary className="cursor-pointer font-semibold text-slate-800">تفاصيل المواعيد والأسرة</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {serviceMetrics.map(({ label, count }) => <div key={label} className="rounded-xl border border-slate-200 p-3">
          <p className="text-xs text-slate-600">{label}</p>
          <p className="mt-1 text-xl font-bold text-slate-900">{display(count)}</p>
        </div>)}
      </div>
    </details>}
    {signals.length > 0 && <Panel title="تنبيهات الرصد الوبائي" description="ارتفاع أو ظهور حديث في التشخيصات المسجلة يستدعي المراجعة.">
      <div className="space-y-3">
        {signals.map((disease) => <div key={disease.code} className="rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">{diseaseLabels[disease.code] || 'فئة تشخيصية'} · {disease.code}</span>
            <span className={disease.signal === 'review' || disease.signal === 'new_activity'
              ? 'rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-800'
              : 'rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700'}>
              {disease.signal === 'new_activity' ? 'ظهور حديث يستدعي المراجعة'
                : disease.signal === 'review' ? 'ارتفاع يستدعي المراجعة'
                : disease.signal === 'insufficient_data' ? 'بيانات سابقة غير كافية' : 'لا إشارة وفق القاعدة'}
            </span>
          </div>
          <div className="mt-3 space-y-2">
            {[{ label: 'آخر ٧ أيام', value: disease.current },
              ...(disease.baseline_weekly === null ? [] : [{ label: 'المتوسط الأسبوعي السابق', value: disease.baseline_weekly }])]
              .map(({ label, value }) => <div key={label}>
                <div className="mb-1 flex justify-between text-xs text-slate-600"><span>{label}</span><span>{numberFormat.format(value)}</span></div>
                <div className="h-2 rounded-full bg-slate-100" aria-hidden="true">
                  <div className="h-2 rounded-full bg-teal-600" style={{ width: `${value / Math.max(disease.current, disease.baseline_weekly ?? 0) * 100}%` }} />
                </div>
              </div>)}
          </div>
        </div>)}
      </div>
      <p className="mt-3 text-xs text-slate-500">الإشارات تحتاج مراجعة بشرية وقد تتأثر بتأخر الإبلاغ والموسمية.</p>
    </Panel>}
    <p className="text-xs text-slate-500">آخر تحديث للبيانات {dateFormat.format(new Date(data.as_of))}</p>
  </>
}

const colors = ['#0f766e', '#2563eb', '#7c3aed', '#d97706', '#db2777', '#0891b2', '#64748b']
const numberFormat = new Intl.NumberFormat('ar-SY')
const display = (count: Count) => typeof count.value === 'number' ? numberFormat.format(count.value) : count.value
const numeric = (count: Count) => !count.suppressed && typeof count.value === 'number' ? count.value : null

function Bars({ items, percentage = false }: { items: ChartItem[]; percentage?: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const visible = items.filter((item) => (numeric(item.count) ?? 0) > 0)
  const max = percentage ? 100 : Math.max(0, ...visible.map((item) => numeric(item.count) ?? 0))
  if (!visible.length) return null
  return <div className="space-y-4">
    {(expanded ? visible : visible.slice(0, 10)).map(({ label, count }, index) => {
      const value = numeric(count)
      return <div key={label}>
        <div className="mb-1 flex justify-between gap-3 text-sm">
          <span className="text-slate-700">{label}</span>
          <span className="font-semibold text-slate-900">{display(count)}{percentage && !count.suppressed ? '٪' : ''}</span>
        </div>
        <div className="h-3 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
          {value !== null && <div className="h-full rounded-full" style={{
            width: `${max ? Math.min(100, value / max * 100) : 0}%`, backgroundColor: colors[index % colors.length],
          }} />}
        </div>
      </div>
    })}
    {visible.length > 10 && <button type="button" onClick={() => setExpanded(!expanded)}
      className="rounded-lg border border-teal-200 px-3 py-2 text-sm font-semibold text-teal-800">
      {expanded ? 'عرض أقل' : `عرض الكل (${visible.length})`}
    </button>}
  </div>
}

function Distribution({ items }: { items: ChartItem[] }) {
  const visible = items.filter((item) => (numeric(item.count) ?? 0) > 0)
  const total = visible.reduce((sum, item) => sum + (numeric(item.count) ?? 0), 0)
  let offset = 0
  const segments = visible.map((item, index) => {
    const start = offset
    offset += total ? (numeric(item.count) ?? 0) / total * 100 : 0
    return `${colors[index % colors.length]} ${start}% ${offset}%`
  })
  return <div className="flex flex-col items-center gap-6 sm:flex-row">
    <div className="grid h-40 w-40 shrink-0 place-items-center rounded-full"
      style={{ background: total ? `conic-gradient(${segments.join(', ')})` : '#e2e8f0' }}
      role="img" aria-label="توزيع أنواع المنشآت، القيم في القائمة المجاورة">
      <div className="h-24 w-24 rounded-full bg-white" />
    </div>
    <div className="w-full space-y-3">
      {visible.map((item, index) => <div key={item.label} className="flex items-center gap-2 text-sm">
        <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
        <span className="flex-1 text-slate-700">{item.label}</span>
        <span className="font-semibold">{display(item.count)}</span>
      </div>)}
    </div>
  </div>
}

export function NationalDashboardPage() {
  const { hasGovernoratePermission } = useAuth()
  const getTypeLabel = useFacilityTypeLabel()
  const [governorates, setGovernorates] = useState<Area[]>([])
  const [view, setView] = useState<'global' | 'classic'>('global')
  const [districts, setDistricts] = useState<Area[]>([])
  const [governorate, setGovernorate] = useState('')
  const [district, setDistrict] = useState('')
  const [statistics, setStatistics] = useState<Statistics | null>(null)
  const [insights, setInsights] = useState<Insights | null>(null)
  const [insightsError, setInsightsError] = useState('')
  const [insightsLoading, setInsightsLoading] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [summary, setSummary] = useState('')
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [areaError, setAreaError] = useState('')

  const params = useMemo(() => ({
    ...(governorate ? { governorate } : {}),
    ...(district ? { district } : {}),
  }), [governorate, district])

  useEffect(() => {
    let active = true
    apiClient.get<Area[]>('/api/ministry/governorates/')
      .then(({ data }) => { if (active) setGovernorates(data) })
      .catch(() => { if (active) setAreaError('تعذر تحميل المحافظات.') })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    setDistricts([])
    if (governorate) {
      apiClient.get<Area[]>('/api/ministry/statistics/districts/', { params: { governorate } })
        .then(({ data }) => { if (active) setDistricts(data) })
        .catch(() => { if (active) setAreaError('تعذر تحميل المناطق الصحية.') })
    }
    return () => { active = false }
  }, [governorate])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    setStatistics(null)
    setSummary('')
    apiClient.get<Statistics>('/api/ministry/statistics/', { params })
      .then(({ data }) => { if (active) setStatistics(data) })
      .catch((failure) => { if (active) setError(getApiErrorMessage(failure)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [params, refresh])

  useEffect(() => {
    let active = true
    setInsights(null)
    setInsightsError('')
    setInsightsLoading(true)
    apiClient.get<Insights>('/api/ministry/statistics/insights/', { params })
      .then(({ data }) => { if (active) setInsights(data) })
      .catch((failure) => { if (active) setInsightsError(getApiErrorMessage(failure)) })
      .finally(() => { if (active) setInsightsLoading(false) })
    return () => { active = false }
  }, [params, refresh])

  async function summarize() {
    setSummaryLoading(true)
    setError('')
    try {
      const { data } = await apiClient.post<{ summary: string; disclaimer: string }>(
        '/api/ministry/statistics/ai-summary/', {}, { params },
      )
      setSummary(data.summary + '\n' + data.disclaimer)
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setSummaryLoading(false) }
  }

  async function exportCsv() {
    try {
      const { data } = await apiClient.get<Blob>('/api/ministry/statistics/report/', { params, responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const link = document.createElement('a')
      link.href = url
      link.download = 'ministry-management-report.csv'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (failure) { setError(getApiErrorMessage(failure)) }
  }

  const services = statistics ? [
    { label: 'الزيارات السريرية', count: statistics.encounters },
    { label: 'طلبات المختبر', count: statistics.lab_orders },
    { label: 'التنويم', count: statistics.admissions },
    { label: 'الطوارئ', count: statistics.emergency_visits },
    { label: 'الجراحات المكتملة', count: statistics.surgeries },
    { label: 'تقارير الأشعة المعتمدة', count: statistics.imaging_reports },
    { label: 'الإحالات', count: statistics.referrals },
  ].filter(({ count }) => (numeric(count) ?? 0) > 0) : []
  const facilityTypes = statistics ? Object.entries(statistics.facilities_by_type)
    .filter(([, count]) => (numeric(count) ?? 0) > 0)
    .map(([type, count]) => ({ label: getTypeLabel(type), count })) : []
  const occupancy = statistics ? statistics.facility_metrics
    .filter((item) => item.beds > 0 && (numeric(item.occupancy_rate) ?? 0) > 0)
    .sort((a, b) => (numeric(b.occupancy_rate) ?? 0) - (numeric(a.occupancy_rate) ?? 0))
    .map((item) => ({ label: item.organization_name, count: item.occupancy_rate })) : []
  const diagnoses = statistics ? Object.entries(statistics.diagnoses_by_icd10_category)
    .filter(([, count]) => (numeric(count) ?? 0) > 0)
    .sort((a, b) => (numeric(b[1]) ?? 0) - (numeric(a[1]) ?? 0))
    .slice(0, 10).map(([label, count]) => ({ label, count })) : []

  return <div className="space-y-4">
    <div className="flex items-center gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700"><Activity size={19} /></span>
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">لوحة المؤشرات الوطنية</h1>
        <p className="text-xs text-slate-500 sm:text-sm">مؤشرات الخدمات والمنشآت ضمن نطاق صلاحياتك</p>
      </div>
    </div>
    <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1" role="group" aria-label="طريقة عرض اللوحة">
      {([{ key: 'global', label: 'عرض المتابعة' }, { key: 'classic', label: 'العرض السابق' }] as const).map((option) =>
        <button key={option.key} type="button" aria-pressed={view === option.key} onClick={() => setView(option.key)}
          className={view === option.key ? 'rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white'
            : 'rounded-lg px-4 py-2 text-sm font-semibold text-slate-600'}>{option.label}</button>)}
    </div>
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="grid items-end gap-3 sm:grid-cols-3">
        <label className="text-sm font-semibold">المحافظة
          <ModernSelect value={governorate} onChange={(event) => {
            setDistrict(''); setAreaError(''); setGovernorate(event.target.value)
          }} className="mt-2 h-11 w-full rounded-xl border bg-white px-3 font-normal">
            <option value="">كل المحافظات المصرّح بها</option>
            {governorates.filter((area) => area.is_active !== false && hasGovernoratePermission('statistics.view', area.name))
              .map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
          </ModernSelect>
        </label>
        <label className="text-sm font-semibold">المنطقة الصحية
          <ModernSelect value={district} disabled={!governorate} onChange={(event) => setDistrict(event.target.value)}
            className="mt-2 h-11 w-full rounded-xl border bg-white px-3 font-normal disabled:bg-slate-50">
            <option value="">كل المناطق</option>
            {districts.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
          </ModernSelect>
        </label>
        <button type="button" onClick={() => setRefresh((value) => value + 1)}
          className="h-11 rounded-xl border border-teal-200 px-4 text-sm font-semibold text-teal-800">تحديث المؤشرات</button>
      </div>
      {areaError && <p className="mt-2 text-sm text-amber-700">{areaError}</p>}
    </section>
    {error && <ErrorAlert>{error}</ErrorAlert>}
    {loading && <p className="text-sm text-slate-500">جارٍ تحميل المؤشرات…</p>}
    {view === 'global' && <>
      {insightsLoading && <p className="text-sm text-slate-500">جارٍ تحميل لوحة المتابعة…</p>}
      {insightsError && <ErrorAlert>{insightsError}</ErrorAlert>}
      {insights && <>
        <GlobalOverview data={insights} alerts={statistics?.alerts ?? []} onReport={() => void exportCsv()} />
        <details className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <summary className="cursor-pointer font-semibold text-slate-800">التحليل والتفاصيل الإضافية</summary>
          <div className="mt-4 space-y-4">
            <InsightPanels data={insights} />
            <AIServiceStatus />
            <button type="button" disabled={summaryLoading} onClick={() => void summarize()}
              className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {summaryLoading ? 'جارٍ التحليل…' : 'تلخيص المؤشرات بالذكاء الاصطناعي'}
            </button>
            {summary && <p className="whitespace-pre-wrap rounded-xl bg-teal-50 p-4 text-sm">{summary}</p>}
          </div>
        </details>
      </>}
    </>}
    {view === 'classic' && statistics && <>
      {insights && <ManagementScorecard data={insights.scorecard} onReport={() => void exportCsv()} />}
      {statistics.alerts.length > 0 && <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
        <h2 className="mb-2 font-semibold">تنبيهات إشغال الأسرة</h2>
        {statistics.alerts.map((alert) => <p key={alert.organization_id} className="text-sm">{alert.organization_name} · {alert.occupancy_rate}٪</p>)}
      </section>}
      {insightsLoading && <p className="text-sm text-slate-500">جارٍ تحميل مؤشرات التشغيل والترصد…</p>}
      {insightsError && <ErrorAlert>{insightsError}</ErrorAlert>}
      {insights && <InsightPanels data={insights} />}
      {(facilityTypes.length > 0 || services.length > 0 || occupancy.length > 0 || diagnoses.length > 0) &&
        <details className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <summary className="cursor-pointer font-semibold text-slate-800">تفاصيل المؤشرات والرسوم</summary>
          <div className="mt-4 grid gap-5 xl:grid-cols-2">
            {facilityTypes.length > 0 && <Panel title="توزيع الجهات حسب النوع" description="الجهات ضمن النطاق المحدد.">
              <Distribution items={facilityTypes} />
            </Panel>}
            {services.length > 0 && <Panel title="حجم الخدمات الصحية" description="أعداد الخدمات المجمّعة.">
              <Bars items={services} />
            </Panel>}
            {occupancy.length > 0 && <Panel title="إشغال الأسرة حسب المنشأة" description="أعلى نسب الإشغال المتاحة.">
              <Bars percentage items={occupancy} />
            </Panel>}
            {diagnoses.length > 0 && <Panel title="أبرز فئات التشخيص" description="الأعداد المجمّعة حسب فئة ICD-10.">
              <Bars items={diagnoses} />
            </Panel>}
          </div>
        </details>}
      <details className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <summary className="cursor-pointer font-semibold text-slate-800">التقارير والتصدير</summary>
        <div className="mt-4 space-y-3">
        <AIServiceStatus />
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void exportCsv()} className="rounded-xl border px-4 py-2 text-sm font-semibold">تصدير التقرير الرقابي CSV</button>
          <button type="button" disabled={summaryLoading} onClick={() => void summarize()}
            className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {summaryLoading ? 'جارٍ التحليل…' : 'تلخيص المؤشرات بالذكاء الاصطناعي'}
          </button>
        </div>
        {summary && <p className="mt-4 whitespace-pre-wrap rounded-xl bg-teal-50 p-4 text-sm">{summary}</p>}
        </div>
      </details>
    </>}
    <p className="flex items-center gap-2 text-xs text-slate-500"><Building2 size={15} /><ClipboardList size={15} />
      المؤشرات مجمّعة ولا تعرض سجلات المرضى الفردية.</p>
  </div>
}
