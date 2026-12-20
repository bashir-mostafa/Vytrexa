import { SurveillanceMap, type MapData } from './SurveillanceMap'
import { LoadingState } from '../../components/OperationalUI'
import { useEffect, useMemo, useState } from 'react'
import { Activity } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { ErrorAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'

interface Area {
  id: number
  name: string
  is_active?: boolean
}
const diseaseLabels: Record<string, string> = {
  A00: 'الكوليرا',
  A01: 'التيفوئيد والباراتيفوئيد',
  A09: 'التهاب المعدة والأمعاء المعدي أو غير المحدد',
  A15: 'السل التنفسي المؤكد',
  A16: 'السل التنفسي غير المؤكد',
  A90: 'حمى الضنك',
  B01: 'جدري الماء',
  B05: 'الحصبة',
  B06: 'الحصبة الألمانية',
  B34: 'عدوى فيروسية غير محددة',
  U07: 'فئة U07',
  J09: 'إنفلونزا حيوانية أو جائحة',
  J10: 'إنفلونزا بفيروس محدد',
  J11: 'إنفلونزا غير محددة الفيروس',
}
export function NationalDashboardPage() {
  const { hasGovernoratePermission } = useAuth()
  const [governorates, setGovernorates] = useState<Area[]>([])
  const [districts, setDistricts] = useState<Area[]>([])
  const [governorate, setGovernorate] = useState('')
  const [district, setDistrict] = useState('')
  const [insights, setInsights] = useState<MapData | null>(null)
  const [insightsError, setInsightsError] = useState('')
  const [insightsLoading, setInsightsLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const [areaError, setAreaError] = useState('')

  const params = useMemo(
    () => ({
      ...(governorate ? { governorate } : {}),
      ...(district ? { district } : {}),
    }),
    [governorate, district],
  )

  useEffect(() => {
    let active = true
    apiClient
      .get<Area[]>('/api/ministry/governorates/')
      .then(({ data }) => {
        if (active) setGovernorates(data)
      })
      .catch(() => {
        if (active) setAreaError('تعذر تحميل المحافظات.')
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    let active = true
    setDistricts([])
    if (governorate) {
      apiClient
        .get<Area[]>('/api/ministry/statistics/districts/', { params: { governorate } })
        .then(({ data }) => {
          if (active) setDistricts(data)
        })
        .catch(() => {
          if (active) setAreaError('تعذر تحميل المناطق الصحية.')
        })
    }
    return () => {
      active = false
    }
  }, [governorate])

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    setInsights(null)
    setInsightsError('')
    setInsightsLoading(true)
    apiClient
      .get<MapData>('/api/ministry/statistics/insights/', { params: {...params, layer: 'sites'}, signal: controller.signal })
      .then(({ data }) => {
        if (active) setInsights(data)
      })
      .catch((failure) => {
        if (active) setInsightsError(getApiErrorMessage(failure))
      })
      .finally(() => {
        if (active) setInsightsLoading(false)
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [params, refresh])

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700">
          <Activity size={19} />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">لوحة المؤشرات الوطنية</h1>
          <p className="text-xs text-slate-500 sm:text-sm">المنشآت ورصد الأمراض ضمن نطاق صلاحياتك</p>
        </div>
      </div>
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid items-end gap-3 sm:grid-cols-3">
          <label className="text-sm font-semibold">
            المحافظة
            <ModernSelect
              value={governorate}
              onChange={(event) => {
                setDistrict('')
                setAreaError('')
                setGovernorate(event.target.value)
              }}
              className="mt-2 h-11 w-full rounded-xl border bg-white px-3 font-normal"
            >
              <option value="">كل المحافظات المصرّح بها</option>
              {governorates
                .filter(
                  (area) =>
                    area.is_active !== false && hasGovernoratePermission('statistics.view', area.name),
                )
                .map((area) => (
                  <option key={area.id} value={area.id}>
                    {area.name}
                  </option>
                ))}
            </ModernSelect>
          </label>
          <label className="text-sm font-semibold">
            المنطقة الصحية
            <ModernSelect
              value={district}
              disabled={!governorate}
              onChange={(event) => setDistrict(event.target.value)}
              className="mt-2 h-11 w-full rounded-xl border bg-white px-3 font-normal disabled:bg-slate-50"
            >
              <option value="">كل المناطق</option>
              {districts.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name}
                </option>
              ))}
            </ModernSelect>
          </label>
          <button
            type="button"
            onClick={() => setRefresh((value) => value + 1)}
            className="h-11 rounded-xl border border-teal-200 px-4 text-sm font-semibold text-teal-800"
          >
            تحديث المؤشرات
          </button>
        </div>
        {areaError && <p className="mt-2 text-sm text-amber-700">{areaError}</p>}
      </section>
      {insightsLoading && <LoadingState label="جارٍ تحميل المؤشرات…" />}

      {insightsError && <ErrorAlert>{insightsError}</ErrorAlert>}
      {insights && (
        <SurveillanceMap
          key={governorate + '-' + district}
          data={insights}
          labels={diseaseLabels}
          params={params}
          area={governorates.find((item) => String(item.id) === governorate)?.name}
          district={districts.find((item) => String(item.id) === district)?.name}
        />
      )}
    </div>
  )
}
