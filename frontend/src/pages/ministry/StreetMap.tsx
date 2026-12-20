import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import regions from './syria.json'
import type { Position } from './facilityMapTree'

const outlines = regions.map(({ name, d }) => ({
  name,
  rings: d
    .split('Z')
    .filter(Boolean)
    .map((r) =>
      r
        .slice(1)
        .split(' ')
        .map((pair) => {
          const [x, y] = pair.split(',').map(Number)
          return [37.5 - y / 122, 35.5 + x / 100] as Position
        }),
    ),
}))
const normalize = (name: string) => name.replace(/[أإآ]/g, 'ا').replace(/\s/g, '')

export function insideGovernorate(lat: number, lon: number, area: string) {
  return outlines.some((item) => {
    if (area && normalize(area) !== normalize(item.name)) return false
    let inside = false
    for (const ring of item.rings) {
      for (let i = 1; i < ring.length; i++) {
        const [y, x] = ring[i - 1],
          [b, a] = ring[i]
        if (y > lat !== b > lat && lon < x + ((a - x) * (lat - y)) / (b - y)) inside = !inside
      }
    }
    return inside
  })
}

export function StreetMap({
  area,
  onMap,
  compact = false,
}: {
  area?: string
  onMap: (map: L.Map | null) => void
  compact?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    if (!ref.current) return
    const map = L.map(ref.current, {
      minZoom: 5,
      maxZoom: 19,
      zoomControl: true,
      zoomSnap: 0.5,
      maxBounds: [
        [29, 32],
        [41, 46],
      ],
      maxBoundsViscosity: 1,
    })
    const base = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      updateWhenIdle: true,
    })
    base
      .on('tileerror', () => setOffline(true))
      .on('tileload', () => setOffline(false))
      .addTo(map)
    const boundaries = L.layerGroup().addTo(map)
    let bounds = L.latLngBounds([32.25, 35.55], [37.35, 42.4])
    for (const item of outlines) {
      const selected = area && normalize(item.name) === normalize(area)
      const poly = L.polygon(item.rings, {
        interactive: false,
        weight: selected ? 3 : 1,
        color: '#08776d',
        fillOpacity: selected ? 0.12 : 0.035,
      }).addTo(boundaries)
      if (selected) bounds = poly.getBounds()
    }
    const toggle = () => {
      if (map.getZoom() > 11) boundaries.remove()
      else boundaries.addTo(map)
    }
    map.on('zoomend', toggle)
    map.fitBounds(bounds, { padding: [10, 10], animate: false })
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(ref.current)
    onMap(map)
    return () => {
      observer.disconnect()
      onMap(null)
      map.remove()
    }
  }, [area, onMap])
  return (
    <div dir="ltr" className="relative isolate">
      <div ref={ref} className={compact ? 'h-72 rounded-xl' : 'h-[420px] sm:h-[540px]'} />
      {offline && (
        <span dir="rtl" className="absolute bottom-7 left-2 z-[1000] rounded bg-white p-2 text-xs">
          تعذر تحميل بعض الشوارع. تحقق من الإنترنت.
        </span>
      )}
    </div>
  )
}
