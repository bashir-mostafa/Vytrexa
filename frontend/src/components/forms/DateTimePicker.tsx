import { useEffect, useId, useState } from 'react'
import Dialog from '@mui/material/Dialog'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs'
import { DateCalendar } from '@mui/x-date-pickers/DateCalendar'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { StaticTimePicker } from '@mui/x-date-pickers/StaticTimePicker'
import { ar } from '@mui/x-date-pickers/locales'
import dayjs, { type Dayjs } from 'dayjs'
import customParseFormat from 'dayjs/plugin/customParseFormat'
import 'dayjs/locale/ar-iq'
import { CalendarDays, Clock } from 'lucide-react'

dayjs.extend(customParseFormat)

const pickerTheme = createTheme({
  direction: 'rtl',
  palette: { primary: { main: '#0f766e' } },
  typography: { fontFamily: 'inherit' },
}, ar)

type Kind = 'date' | 'time'
const formats = { date: 'YYYY-MM-DD', time: 'HH:mm' }

function parseValue(text: string, kind: Kind) {
  const digits = text.trim().replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
  const normalized = kind === 'time'
    ? digits.replace(/^(\d{1,2})(\d{2})$/, '$1:$2').padStart(5, '0')
    : digits.replaceAll('/', '-').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
  return dayjs(normalized, formats[kind], 'en', true)
}

export function DateTimePicker({ kind, value, onChange, label, min, max }: {
  kind: Kind
  value: string
  onChange: (value: string) => void
  label: string
  min?: string
  max?: string
}) {
  const id = useId()
  const [text, setText] = useState(value)
  const [error, setError] = useState('')
  const [selection, setSelection] = useState<Dayjs | null>(null)
  const [open, setOpen] = useState(false)
  const format = formats[kind]
  const isDate = kind === 'date'
  const Icon = isDate ? CalendarDays : Clock

  useEffect(() => { setText(value); setError('') }, [value])

  function validationMessage(candidate: Dayjs) {
    if (!candidate.isValid()) return isDate ? 'أدخل تاريخًا صالحًا، مثل 2026-03-15.' : 'أدخل وقتًا صالحًا، مثل 14:30.'
    const formatted = candidate.format(format)
    if (min && formatted < min) return `أقل قيمة مسموحة هي ${min}.`
    if (max && formatted > max) return `أكبر قيمة مسموحة هي ${max}.`
    return ''
  }

  function commit(candidate: Dayjs | null) {
    const message = candidate ? validationMessage(candidate) : ''
    setError(message)
    if (message) return
    const next = candidate?.format(format) ?? ''
    setText(next)
    if (next !== value) onChange(next)
  }

  function openPicker() {
    const typed = parseValue(text, kind)
    let initial = typed.isValid() && !validationMessage(typed) ? typed : dayjs().second(0).millisecond(0)
    if (min && initial.format(format) < min) initial = parseValue(min, kind)
    if (max && initial.format(format) > max) initial = parseValue(max, kind)
    setSelection(initial)
    setOpen(true)
  }

  const lower = min ? parseValue(min, kind) : undefined
  const upper = max ? parseValue(max, kind) : undefined

  return <div dir="rtl" className="mt-1 min-w-0">
    <div className="flex min-h-11 items-center rounded-xl border border-slate-200 bg-white px-2 focus-within:border-teal-700">
      <button type="button" aria-label={`فتح ${isDate ? 'التقويم' : 'الساعة'}، ${label}`} aria-haspopup="dialog"
        onClick={openPicker} className="rounded-lg p-2 text-teal-700 hover:bg-teal-50"><Icon size={18} /></button>
      <input dir="ltr" aria-label={label} aria-invalid={Boolean(error)} aria-describedby={error ? id + '-error' : undefined}
        inputMode="numeric" autoComplete="off" placeholder={format} value={text}
        className="min-w-0 flex-1 bg-transparent px-1 text-start text-sm font-medium tabular-nums text-slate-800"
        onChange={event => { setText(event.target.value); setError('') }}
        onBlur={() => commit(text.trim() ? parseValue(text, kind) : null)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
    </div>
    {error && <p id={id + '-error'} role="alert" className="mt-1 text-xs text-rose-700">{error}</p>}
    {open && <ThemeProvider theme={pickerTheme}>
      <LocalizationProvider dateAdapter={AdapterDayjs} adapterLocale="ar-iq">
        <Dialog open dir="rtl" aria-labelledby={id} onClose={() => setOpen(false)}
          slotProps={{ paper: { sx: { borderRadius: 3, m: 1, maxWidth: 'calc(100% - 16px)', overflowX: 'auto' } } }}>
          <h2 id={id} className="border-b border-slate-100 px-5 py-3 text-base font-bold text-slate-800">{label}</h2>
          {isDate
            ? <DateCalendar value={selection} minDate={lower} maxDate={upper} onChange={setSelection}
                dayOfWeekFormatter={date => date.format('dd')} autoFocus />
            : <StaticTimePicker ampm={false} orientation="portrait" value={selection} minTime={lower} maxTime={upper}
                onChange={setSelection} slotProps={{ actionBar: { actions: [] } }} />}
          <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-3 text-sm font-semibold">
            <button type="button" disabled={!selection || Boolean(validationMessage(selection))}
              className="rounded-lg bg-teal-700 px-4 py-2 text-white hover:bg-teal-800 disabled:opacity-40"
              onClick={() => { commit(selection); setOpen(false) }}>تطبيق</button>
            <button type="button" className="rounded-lg px-3 py-2 hover:bg-slate-100" onClick={() => setOpen(false)}>إلغاء</button>
            <button type="button" className="ms-auto rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-100"
              onClick={() => { commit(null); setOpen(false) }}>مسح</button>
          </div>
        </Dialog>
      </LocalizationProvider>
    </ThemeProvider>}
  </div>
}
