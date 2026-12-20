import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import L from 'leaflet'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { SearchInput } from '../../components/forms/SearchInput'
import { StreetMap } from './StreetMap'
import { buildTree, groupPoints, position, type Facility } from './facilityMapTree'
export type { Facility } from './facilityMapTree'

const typeNames: Record<string, string> = {
  directorate: 'مديرية صحة', district: 'منطقة صحية', hospital: 'مشفى',
  clinic: 'عيادة', pharmacy: 'صيدلية', lab: 'مختبر', hq: 'وزارة الصحة',
}
const typeName = (type: string) => typeNames[type] || type

export function FacilityStreetMap({ facilities, area }: { facilities: Facility[]; area?: string }) {
  const tree = useMemo(() => buildTree(facilities), [facilities])
  const [map, setMap] = useState<L.Map | null>(null)
  const [zoom, setZoom] = useState(6)
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('')
  const [facilityType, setFacilityType] = useState('')
  const [selected, setSelected] = useState<Facility | null>(null)
  const [group, setGroup] = useState<Facility[]>([])
  const [branch, setBranch] = useState<Facility | null>(null)
  const [missing, setMissing] = useState(false)
  const maxDepth = useMemo(() => Array.from(tree.depth.values()).reduce((a, b) => Math.max(a, b), 1), [tree])
  const availableTypes = useMemo(() => [...new Set(facilities.map(f => f.org_type))], [facilities])
  const hierarchyOptions = useMemo(() => {
    const options = new Map<number, Set<string>>()
    for (const facility of facilities) {
      const parent = tree.index.get(facility.parent_id ?? -1)
      const currentDepth = tree.depth.get(facility.id)
      if (!currentDepth) continue
      const parents = options.get(currentDepth) ?? new Set<string>()
      parents.add(parent ? typeName(parent.org_type) : 'نطاق العرض')
      options.set(currentDepth, parents)
    }
    return [...options].sort(([a], [b]) => a - b).map(([value, parents]) => ({
      value: String(value),
      label: 'الجهات التابعة لـ' + [...parents].join('، '),
    }))
  }, [facilities, tree])
  const [start, setStart] = useState(6)
  const [resetKey, setResetKey] = useState(0)
  const autoDepth = Math.min(maxDepth, 1 + Math.max(0, Math.floor((zoom - start) / (start >= 10 ? 1 : 2))))
  const depth = autoDepth
  const matching = useMemo(
    () =>
      facilities.filter(
        (f) =>
          (!status || f.is_active === (status === 'active')) &&
          (!facilityType || f.org_type === facilityType) &&
          (!missing || !position(f)) &&
          f.name.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [facilities, query, status, missing, facilityType],
  )
  const visible = useMemo(
    () =>
      matching.filter((f) => {
        const d = tree.depth.get(f.id)!
        if (branch) return f.parent_id === branch.id
        if (level) return d === Number(level)
        if (query.trim() || status || missing || facilityType) return true
        return d === depth || (zoom >= 14 && d < depth && !tree.children.has(f.id))
      }),
    [matching, tree, depth, query, status, missing, facilityType, level, branch, zoom],
  )
  function clear() {
    setSelected(null)
    setGroup([])
    setBranch(null)
  }
  useEffect(() => {
    if (!map) return
    setStart(map.getZoom())
    const change = () => {
      setZoom(map.getZoom())
      if (map.getZoom() < 12) setSelected(null)
      setGroup([])
    }
    change()
    map.on('zoomend', change)
    return () => {
      map.off('zoomend', change)
    }
  }, [map])
  useEffect(() => {
    if (!map) return
    const markers = L.layerGroup().addTo(map)
    const pins = selected && !visible.includes(selected) ? [...visible, selected] : visible
    const points = pins.flatMap((f) => {
      const point = tree.anchors.get(f.id)
      if (!point) return []
      const { x, y } = map.project(point, zoom)
      return [{ x, y, point, f }]
    })
    for (const items of groupPoints(points)) {
      const { f, point } = items[0]
      const many = items.length > 1
      const approximate = !position(f)
      const title = many
        ? items.length + ' جهات متقاربة'
        : f.name + (approximate ? ' · مركز النطاق التقريبي' : '')
      const color = many ? '#143c56' : !f.is_active ? '#64748b' : approximate ? '#b45309' : '#04786b'
      const icon = L.divIcon({
        className: '',
        iconSize: [36, 36],
        iconAnchor: [18, 18],
        html:
          '<span style="display:grid;place-items:center;width:36px;height:36px;background:' +
          color +
          ';border:2px ' +
          (approximate && !many ? 'dashed' : 'solid') +
          ' white;border-radius:50%;box-shadow:0 2px 6px #0004;color:white;font:bold 15px Arial">' +
          (many ? items.length : approximate ? '≈' : f.is_active ? '+' : '−') +
          '</span>',
      })
      const tip = document.createElement('span')
      tip.textContent = title
      L.marker(point, { icon, title })
        .bindTooltip(tip)
        .on('click', () => {
          setGroup(many ? items.map((item) => item.f) : [])
          setSelected(many ? null : f)
        })
        .addTo(markers)
    }
    return () => {
      markers.remove()
    }
  }, [map, tree, zoom, visible, selected])
  function locate(f: Facility) {
    setSelected(f)
    const p = tree.anchors.get(f.id)
    if (p && map) {
      map.setView(p, position(f) ? 19 : Math.min(14, Math.max(10, zoom + 2)), { animate: false })
      setSelected(f)
    }
  }
  const active = facilities.filter((f) => f.is_active).length
  const entries = group.length ? group : visible
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-sm">
        {(
          [
            ['', 'الكل', facilities.length],
            ['active', 'نشطة', active],
            ['inactive', 'غير نشطة', facilities.length - active],
          ] as const
        ).map(([v, label, n]) => (
          <button
            key={v}
            type="button"
            aria-pressed={status === v}
            onClick={() => {
              setStatus(v)
              clear()
            }}
            className={
              'rounded-xl border px-3 py-2 font-semibold ' +
              (status === v ? 'border-teal-700 bg-teal-700 text-white' : 'bg-white text-slate-600')
            }
          >
            {label} · {n}
          </button>
        ))}
        <div className="min-w-52 flex-1">
          <ModernSelect
            aria-label="المستوى الإداري"
            className="h-10 w-full rounded-xl border px-3"
            value={level}
            onChange={(e) => {
              setLevel(e.target.value)
              clear()
            }}
          >
            <option value="">
              تلقائي حسب التقريب{' '}
              {status || query.trim() || missing || facilityType ? '· كل النتائج' : ''}
            </option>
            {hierarchyOptions.map(option =>
              <option key={option.value} value={option.value}>{option.label}</option>)}
          </ModernSelect>
        </div>
        <div className="min-w-44">
          <ModernSelect aria-label="نوع الجهة" className="h-10 w-full rounded-xl border px-3" value={facilityType}
            onChange={(e) => { setFacilityType(e.target.value); setLevel(''); clear() }}>
            <option value="">كل أنواع الجهات</option>
            {availableTypes.map(type => <option key={type} value={type}>{typeName(type)}</option>)}
          </ModernSelect>
        </div>
        <button
          type="button"
          className="px-2 text-teal-800"
          onClick={() => {
            clear()
            setQuery('')
            setStatus('')
            setMissing(false)
            setLevel('')
            setFacilityType('')
            setResetKey(value => value + 1)
          }}
        >
          إعادة الضبط
        </button>
      </div>
      <div className="grid border-y lg:grid-cols-[minmax(0,1fr)_340px]">
        <StreetMap key={resetKey} area={area} onMap={setMap} />
        <aside className="space-y-3 p-4">
          <p className="text-xs text-slate-500">{visible.length} جهة في العرض · {visible.filter(f=>!position(f)).length} دون إحداثيات</p>
          <SearchInput
            placeholder="البحث باسم المنشأة"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              clear()
            }}
          />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={missing}
              onChange={(e) => {
                setMissing(e.target.checked)
                clear()
              }}
            />
            دون إحداثيات فقط
          </label>
          <div className="flex items-center justify-between text-sm font-bold">
            <span>
              {group.length ? 'جهات متقاربة' : branch ? 'فروع ' + branch.name : 'الجهات المعروضة'} ·{' '}
              {entries.length}
            </span>
            {(branch || selected || group.length > 0) && (
              <button type="button" className="text-teal-700" onClick={clear}>
                مسح التحديد
              </button>
            )}
          </div>
          {selected && (
            <div className="rounded-xl bg-teal-50 p-3 text-sm">
              <Link className="font-bold text-teal-900 underline" to={'/ministry-facilities/' + selected.id}>
                {selected.name} · التفاصيل
              </Link>
              <p className="mt-1 text-xs">
                {position(selected)
                  ? selected.latitude + ' , ' + selected.longitude
                  : tree.anchors.has(selected.id)
                    ? 'مركز تقريبي للنطاق، موقع الجهة غير مسجّل'
                    : 'لا توجد إحداثيات مسجلة'}
              </p>
              {tree.children.has(selected.id) && (
                <button
                  type="button"
                  className="mt-2 text-teal-800"
                  onClick={() => {
                    setLevel('')
                    setStatus('')
                    setQuery('')
                    setMissing(false)
                    setSelected(null)
                    setGroup([])
                    setBranch(selected)
                    const bounds = L.latLngBounds([])
                    for (const child of tree.children.get(selected.id) ?? []) {
                      const point = tree.anchors.get(child.id)
                      if (point) bounds.extend(point)
                    }
                    if (bounds.isValid())
                      map?.fitBounds(bounds, { maxZoom: 15, padding: [36, 36], animate: false })
                  }}
                >
                  عرض الجهات التابعة ({tree.children.get(selected.id)?.length})
                </button>
              )}
            </div>
          )}
          <div className="max-h-80 divide-y overflow-y-auto">
            {entries.map((f) => (
              <button
                type="button"
                key={f.id}
                onClick={() => locate(f)}
                className="block w-full rounded-lg p-2 text-start text-sm hover:bg-slate-50"
              >
                <span className="font-semibold">{f.name}</span>{' '}
                {!f.is_active && <span className="rounded bg-slate-100 px-1 text-xs">غير نشطة</span>}
                <small className="block text-slate-500">
                  {f.governorate || 'بلا محافظة'} · {typeName(f.org_type)} ·{' '}
                  {tree.index.get(f.parent_id ?? -1)?.name || 'أعلى النطاق'}
                  {!position(f) && ' · دون إحداثيات'}
                </small>
              </button>
            ))}
            {!entries.length && <p className="text-sm text-slate-500">لا توجد جهات مطابقة.</p>}
          </div>
        </aside>
      </div>
      <footer className="flex flex-wrap gap-4 p-4 text-xs text-slate-600">
        <span>🟢 نشطة</span>
        <span>⚪ غير نشطة</span>
        <span>≈ مركز تقريبي للنطاق</span>
        <span>اضغط الرقم لعرض الجهات المتقاربة</span>
        <span dir="ltr">geoBoundaries · UNCS / OCHA 2017 · CC BY 3.0 IGO</span>
      </footer>
    </>
  )
}
