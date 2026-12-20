import { FacilityStreetMap, type Facility } from './FacilityStreetMap'
import { useState } from 'react'
import { MapPinned, Scan, ZoomIn, ZoomOut, Building2, Radio } from 'lucide-react'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { apiClient, getApiErrorMessage } from '../../api/client'
import regions from './syria.json'

type Signal = {
  governorate: string
  code: string
  current: number
  baseline_weekly: number | null
  signal: string
}
export interface MapData {
  facilities: Facility[]
  regional_diseases: Signal[]
}

// Label anchors in the projected SVG, never used as facility positions.
const centers: Record<string, number[]> = {
  دمشق: [78, 486],
  حلب: [196, 145],
  'ريف دمشق': [186, 492],
  حمص: [276, 363],
  حماة: [147, 277],
  اللاذقية: [46, 230],
  إدلب: [112, 202],
  الحسكة: [525, 114],
  'دير الزور': [476, 300],
  طرطوس: [53, 316],
  الرقة: [337, 179],
  درعا: [70, 559],
  السويداء: [140, 579],
  القنيطرة: [26, 535],
}
const normalize = (name: string) => name.replace(/[أإآ]/g, 'ا').replace(/\s/g, '')
const match = (a: string, b: string) => normalize(a) === normalize(b)
const review = (s: Signal) => ['review', 'new_activity'].includes(s.signal)
const selectClass = 'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm'

type Params = { governorate?: string; district?: string }
function MapAnalysis({
  params,
  region,
  code,
  signal,
}: {
  params: Params
  region: string
  code: string
  signal: string
}) {
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  async function analyze() {
    setLoading(true)
    try {
      const { data } = await apiClient.post(
        '/api/ministry/statistics/ai-summary/',
        { map_only: true, region, code, signal },
        { params },
      )
      setText(data.summary + '\n' + data.disclaimer)
    } catch (error) {
      setText(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }
  return (
    <div>
      <button
        type="button"
        disabled={loading}
        onClick={analyze}
        className="w-full rounded-xl bg-teal-700 p-3 text-sm font-bold text-white disabled:opacity-60"
      >
        {loading ? 'جارٍ التحليل…' : 'تحليل التحديد بالذكاء الاصطناعي'}
      </button>
      {text && (
        <p role="status" className="mt-2 whitespace-pre-wrap rounded-xl bg-teal-50 p-3 text-sm leading-7">
          {text}
        </p>
      )}
    </div>
  )
}
export function SurveillanceMap({
  data,
  labels,
  area,
  district,
  params,
}: {
  params: Params
  data: MapData
  labels: Record<string, string>
  area?: string
  district?: string
}) {
  const [cases, setCases] = useState<Signal[] | null>(null)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState('')
  async function switchLayer(next: 'sites' | 'cases') {
    if (pending || mode === next) return
    setFailure('')
    if (next === 'cases' && cases === null) {
      setPending(true)
      try {
        const response = await apiClient.get<Pick<MapData, 'regional_diseases'>>(
          '/api/ministry/statistics/insights/',
          { params: { ...params, layer: 'cases' } },
        )
        setCases(response.data.regional_diseases)
        setCasesTime(new Date())
      } catch (error) {
        setFailure(getApiErrorMessage(error))
        return
      } finally {
        setPending(false)
      }
    }
    setMode(next)
    reset()
  }
  const [mode, setMode] = useState<'sites' | 'cases'>('sites')
  const [code, setCode] = useState('')
  const [signal, setSignal] = useState('')
  const [casesTime, setCasesTime] = useState<Date | null>(null)
  const [region, setRegion] = useState('')
  const [zoom, setZoom] = useState(1)
  const [focus, setFocus] = useState([350, 325])
  const sites = mode === 'sites'
  const codes = [...new Set((cases ?? []).map((s) => s.code))].sort()
  const inRegion = (item: Facility | Signal) => !region || match(item.governorate, region)
  const categories = (cases ?? []).filter((s) => !code || s.code === code)
  const signals = categories
    .filter((s) => !signal || s.signal === signal)
    .sort((a, b) => Number(review(b)) - Number(review(a)) || b.current - a.current)
  const rows = signals.filter(inRegion)
  const localCategories = categories.filter(inRegion)
  const filters = [
    { key: '', label: 'فئات الرصد حسب المحافظة', count: localCategories.length },
    {
      key: 'review',
      label: 'ارتفاعات للمراجعة',
      count: localCategories.filter((s) => s.signal === 'review').length,
    },
    {
      key: 'new_activity',
      label: 'تسجيلات حديثة',
      count: localCategories.filter((s) => s.signal === 'new_activity').length,
    },
  ]
  const loadedAt = casesTime
  function clearFilters() {
    reset()
    setCode('')
    setSignal('')
  }
  const summary = regions.map(({ name, d }) => {
    const local = signals.filter((s) => match(s.governorate, name))
    const value = code ? (local[0]?.current ?? 0) : local.length
    return { name, d, value, alert: local.some(review) }
  })
  const max = Math.max(1, ...summary.map((r) => r.value))
  function reset() {
    setZoom(1)
    setFocus([350, 325])
    setRegion('')
  }
  function choose(name: string) {
    if (region === name) {
      reset()
      return
    }
    setRegion(name)
    setFocus(centers[name])
    setZoom(2)
  }
  const w = 720 / zoom,
    h = 660 / zoom
  const left = Math.max(-10, Math.min(710 - w, focus[0] - w / 2))
  const top = Math.max(-5, Math.min(655 - h, focus[1] - h / 2))
  const unit = code ? 'مريضًا مسجّلًا' : 'فئة تشخيص'
  const color = '#4338ca'
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <MapPinned className="text-teal-700" />
            الخريطة الصحية لسوريا
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {[
              area || 'المحافظات المصرّح بها',
              district,
              sites ? 'حسب التسلسل الإداري للمنشآت' : 'التشخيصات الأولية خلال آخر ٧ أيام',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="flex rounded-xl bg-slate-100 p-1 text-sm font-semibold">
          {(['sites', 'cases'] as const).map((m) => (
            <button
              type="button"
              key={m}
              aria-pressed={mode === m}
              disabled={pending}
              onClick={() => void switchLayer(m)}
              className={
                'flex items-center gap-2 rounded-lg px-3 py-2 ' +
                (mode === m ? 'bg-white text-teal-800 shadow-sm' : 'text-slate-500')
              }
            >
              {m === 'sites' ? (
                <>
                  <Building2 size={16} />
                  المنشآت
                </>
              ) : (
                <>
                  <Radio size={16} />
                  رصد الأمراض
                </>
              )}
            </button>
          ))}
        </div>
      </header>
      {pending && (
        <p role="status" className="px-5 pb-3 text-sm text-teal-700">
          جارٍ تحميل بيانات الرصد…
        </p>
      )}
      {failure && (
        <p role="alert" className="px-5 pb-3 text-sm text-rose-700">
          {failure}
        </p>
      )}
      {sites ? (
        <FacilityStreetMap facilities={data.facilities} area={area} />
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2 px-4 pb-3" role="group" aria-label="تصفية نتائج الخريطة">
            {filters.map(({ key, label, count }, index) => {
              const selected = signal === key
              return (
                <button
                  type="button"
                  key={key}
                  aria-pressed={selected}
                  onClick={() => {
                    setSignal(selected ? '' : key)
                    setZoom(1)
                  }}
                  className={
                    'rounded-xl border p-3 text-start transition sm:flex sm:items-center sm:justify-between ' +
                    (selected
                      ? 'border-teal-600 bg-teal-50 text-teal-900'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50')
                  }
                >
                  <span className="block text-xs font-semibold sm:text-sm">{label}</span>
                  <strong
                    className={
                      'text-xl tabular-nums ' + (count && index > 0 ? 'text-orange-700' : 'text-teal-800')
                    }
                  >
                    {count}
                  </strong>
                </button>
              )
            })}
          </div>
          <div className="flex flex-wrap justify-between gap-2 px-5 pb-3 text-xs text-slate-500">
            <span>كل نتيجة تمثّل فئة مرضية واحدة في محافظة واحدة</span>
            {loadedAt && (
              <span>
                آخر تحميل {loadedAt.toLocaleTimeString('ar-SY', { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>
          <div className="grid border-y border-slate-100 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div
              className="relative overflow-hidden bg-[#eff6f8]"
              style={{
                backgroundImage: 'radial-gradient(#cbdde3 0.8px, transparent 0.8px)',
                backgroundSize: '16px 16px',
              }}
            >
              <svg
                direction="ltr"
                role="group"
                aria-label="محافظات سوريا، اختر محافظة لتصفية القائمة"
                className="mx-auto block h-[390px] w-full sm:h-[490px]"
                viewBox={[left, top, w, h].join(' ')}
              >
                {summary.map(({ name, d, value, alert }) => {
                  const selected = region === name,
                    enabled = !area || match(area, name)
                  const fill = alert ? '#c2410c' : color
                  return (
                    <path
                      key={name}
                      d={d}
                      fill={value ? fill : '#d5e1e7'}
                      fillRule="evenodd"
                      fillOpacity={
                        !enabled || (region && !selected) ? 0.32 : value ? 0.18 + (0.4 * value) / max : 0.84
                      }
                      stroke={selected ? '#0f172a' : 'white'}
                      strokeWidth={selected ? 3 : 1.6}
                      vectorEffect="non-scaling-stroke"
                      tabIndex={enabled ? 0 : -1}
                      role="button"
                      aria-pressed={selected}
                      aria-disabled={!enabled}
                      aria-label={name}
                      className={
                        enabled
                          ? 'cursor-pointer hover:stroke-teal-800 focus:stroke-teal-900 focus:outline-none'
                          : ''
                      }
                      onClick={() => enabled && choose(name)}
                      onKeyDown={(e) => {
                        if (enabled && ['Enter', ' '].includes(e.key)) {
                          e.preventDefault()
                          choose(name)
                        }
                      }}
                    >
                      <title>
                        {name} · {value ? value + ' ' + unit : 'لا توجد بيانات معروضة'}
                      </title>
                    </path>
                  )
                })}
                {summary.map(({ name, value, alert }) => {
                  const [x, y] = centers[name],
                    radius = (13 + 17 * Math.sqrt(value / max)) / zoom
                  const offset = name === 'القنيطرة' ? 8 : name === 'درعا' ? 29 : name === 'دمشق' ? -28 : 0
                  return (
                    <g
                      key={name}
                      transform={`translate(${x} ${y})`}
                      pointerEvents="none"
                      textAnchor="middle"
                      opacity={region && region !== name ? 0.45 : 1}
                    >
                      {value > 0 && zoom < 3 && (
                        <>
                          <circle r={radius + 5 / zoom} fill={alert ? '#ea580c' : color} opacity=".16" />
                          <circle
                            r={radius}
                            fill={alert ? '#c2410c' : color}
                            stroke="white"
                            strokeWidth={2 / zoom}
                          />
                          <text y={5 / zoom} fontWeight="bold" fontSize={15 / zoom} fill="white">
                            {value}
                          </text>
                        </>
                      )}
                      <text
                        x={offset / zoom}
                        y={value && zoom < 3 ? radius + 20 / zoom : 5 / zoom}
                        fill="#18354b"
                        stroke="#f8fafc"
                        strokeWidth={4 / zoom}
                        paintOrder="stroke"
                        fontWeight="bold"
                        fontSize={17 / zoom}
                      >
                        {name}
                      </text>
                    </g>
                  )
                })}
              </svg>
              <div className="absolute left-3 top-3 grid gap-1 rounded-xl border bg-white p-1 shadow-sm">
                {(
                  [
                    [ZoomIn, 'تكبير', () => setZoom(Math.min(64, zoom * 2))],
                    [ZoomOut, 'تصغير', () => setZoom(Math.max(1, zoom / 2))],
                    [Scan, 'عرض سوريا كاملة', reset],
                  ] as const
                ).map(([Icon, label, action]) => (
                  <button
                    key={String(label)}
                    type="button"
                    aria-label={String(label)}
                    title={String(label)}
                    onClick={action}
                    className="rounded-lg p-2 text-slate-700 hover:bg-slate-100"
                  >
                    <Icon size={17} />
                  </button>
                ))}
              </div>
              <div className="absolute bottom-3 right-3 rounded-xl bg-white/95 p-3 text-xs leading-5 text-slate-700 shadow-sm">
                <p>● حجم الدائرة حسب عدد {code ? 'المرضى المسجلين' : 'فئات التشخيص'}</p>
                <p className="text-orange-800">● برتقالي · إشارة تستحق المراجعة</p>
              </div>
            </div>
            <aside className="space-y-3 p-4">
              <div className="flex items-center justify-between">
                <h3 className="font-bold">{region || area || 'النطاق المحدد'}</h3>
                {(region || code || signal) && (
                  <button type="button" onClick={clearFilters} className="text-xs font-bold text-teal-700">
                    مسح فلاتر الخريطة
                  </button>
                )}
              </div>
              <ModernSelect className={selectClass} value={code} onChange={(e) => setCode(e.target.value)}>
                <option value="">كل فئات الأمراض المرصودة</option>
                {codes.map((c) => (
                  <option key={c} value={c}>
                    {labels[c] || c} · {c}
                  </option>
                ))}
              </ModernSelect>
              {rows.length > 0 && (
                <MapAnalysis
                  key={JSON.stringify([region, code, signal])}
                  params={params}
                  region={rows[0].governorate && region ? rows[0].governorate : ''}
                  code={code}
                  signal={signal}
                />
              )}
              <div className="max-h-80 divide-y overflow-y-auto">
                {rows.map((s) => (
                  <div key={s.code + s.governorate} className="space-y-1 py-3 text-sm">
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span>{labels[s.code] || s.code}</span>
                      <b className="text-base text-indigo-800">{s.current}</b>
                    </div>
                    <p className="text-xs text-slate-500">
                      {regions.some((r) => match(r.name, s.governorate)) ? (
                        <button
                          type="button"
                          className="font-bold text-teal-700 underline"
                          onClick={() => choose(regions.find((r) => match(r.name, s.governorate))!.name)}
                        >
                          {s.governorate}
                        </button>
                      ) : (
                        s.governorate
                      )}{' '}
                      · {s.code} ·{' '}
                      {s.baseline_weekly === null
                        ? 'لا يتوفر متوسط كافٍ'
                        : 'المتوسط الأسبوعي السابق ' + s.baseline_weekly}
                    </p>
                    {s.baseline_weekly !== null && s.baseline_weekly > 0 && (
                      <p className="text-xs font-semibold text-slate-600">
                        {s.current === s.baseline_weekly
                          ? 'دون تغيّر'
                          : (s.current > s.baseline_weekly ? 'ارتفاع ' : 'انخفاض ') +
                            Math.abs((s.current / s.baseline_weekly - 1) * 100).toFixed(1) +
                            '٪ عن المتوسط'}
                      </p>
                    )}
                    {review(s) && (
                      <p className="text-xs font-bold text-orange-700">
                        {s.signal === 'review' ? 'ارتفاع للمراجعة' : 'تسجيل حديث للمراجعة'}
                      </p>
                    )}
                  </div>
                ))}
                {!rows.length && (
                  <p className="rounded-xl bg-slate-50 p-4 text-sm leading-7 text-slate-600">
                    لا توجد نتائج قابلة للعرض بهذا التحديد. تُحجب الفئات التي يقل عدد مرضاها عن خمسة.
                  </p>
                )}
              </div>
            </aside>
          </div>
          <footer className="flex flex-wrap justify-between gap-2 p-4 text-xs leading-5 text-slate-500">
            <p>
              التوزيع حسب محافظة المنشأة المسجّلة. لا يحدّد مكان العدوى ولا يثبت تفشيًا. الرمادي يعني غياب
              بيانات معروضة.
            </p>
            <span dir="ltr">
              <a href="https://www.geoboundaries.org/" target="_blank" rel="noreferrer">
                geoBoundaries · UNCS / OCHA 2017
              </a>{' '}
              · <a href="https://creativecommons.org/licenses/by/3.0/igo/">CC BY 3.0 IGO</a> · SVG
            </span>
          </footer>
        </>
      )}
    </section>
  )
}
