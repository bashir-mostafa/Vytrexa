import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { StreetMap, insideGovernorate } from './StreetMap'

export function FacilityLocationPicker({
  latitude,
  longitude,
  governorate,
  onChange,
}: {
  latitude: string
  longitude: string
  governorate: string
  onChange: (value: { latitude: string; longitude: string }) => void
}) {
  const [open, setOpen] = useState(false)
  const [map, setMap] = useState<L.Map | null>(null)
  const [warning, setWarning] = useState('')
  const change = useRef(onChange)
  change.current = onChange
  useEffect(() => {
    if (!map) return
    function pick(event: L.LeafletMouseEvent) {
      const { lat, lng } = event.latlng
      if (!insideGovernorate(lat, lng, governorate)) {
        setWarning('اختر نقطة داخل حدود المحافظة المحددة.')
        return
      }
      setWarning('')
      change.current({ latitude: lat.toFixed(6), longitude: lng.toFixed(6) })
    }
    map.on('click', pick)
    return () => {
      map.off('click', pick)
    }
  }, [map, governorate])
  useEffect(() => {
    if (!map || !latitude || !longitude) return
    const lat = Number(latitude),
      lon = Number(longitude)
    if (!(lat >= 32 && lat <= 37.5 && lon >= 35.5 && lon <= 42.5)) return
    const marker = L.circleMarker([lat, lon], {
      radius: 8,
      color: 'white',
      fillColor: '#e45b16',
      fillOpacity: 1,
      interactive: false,
    }).addTo(map)
    map.setView([lat, lon], Math.max(map.getZoom(), 16), { animate: false })
    return () => {
      marker.remove()
    }
  }, [map, latitude, longitude])
  return (
    <fieldset className="rounded-xl border p-3 text-sm">
      <legend className="px-2 font-semibold">الموقع على الخريطة الوطنية (اختياري)</legend>
      <div className="grid grid-cols-2 gap-3">
        {(['latitude', 'longitude'] as const).map((key) => (
          <label key={key}>
            {key === 'latitude' ? 'دائرة العرض' : 'خط الطول'}
            <input
              type="number"
              step="any"
              dir="ltr"
              className="mt-1 w-full rounded-lg border p-2"
              required={!!latitude || !!longitude}
              min={key === 'latitude' ? 32 : 35.5}
              max={key === 'latitude' ? 37.5 : 42.5}
              value={key === 'latitude' ? latitude : longitude}
              onChange={(event) => onChange({ latitude, longitude, [key]: event.target.value })}
            />
          </label>
        ))}
      </div>
      <details className="mt-3" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer font-semibold text-teal-800">
          تحديد الموقع على خريطة الشوارع
        </summary>
        <p className="my-2 text-xs">
          كبّر الخريطة ثم انقر على موقع المنشأة. يمكنك تصحيح النقطة بالنقر مرة أخرى.
        </p>
        {open && <StreetMap area={governorate} compact onMap={setMap} />}
        {warning && (
          <p role="alert" className="text-sm text-amber-800">
            {warning}
          </p>
        )}
        <button
          type="button"
          className="mt-2 text-sm text-teal-700"
          onClick={() => {
            setWarning('')
            onChange({ latitude: '', longitude: '' })
          }}
        >
          مسح الموقع
        </button>
      </details>
    </fieldset>
  )
}
