import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'

export interface ScopeOption {
  value: string
  label: string
  disabled?: boolean
}

export function ScopeSelect({ label, value, options, onChange, placeholder, disabled = false, searchable = true, required = false }: {
  label: string
  value: string
  options: ScopeOption[]
  onChange: (value: string) => void
  placeholder: string
  disabled?: boolean
  searchable?: boolean
  required?: boolean
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(-1)
  const selected = options.find((option) => option.value === value)
  const filtered = options.filter((option) => option.label.toLocaleLowerCase('ar').includes(query.trim().toLocaleLowerCase('ar')))

  function close() { setOpen(false); setQuery(''); setActive(-1) }
  function choose(option: ScopeOption) {
    if (option.disabled) return
    onChange(option.value)
    close()
  }
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) {
        setOpen(false); setQuery(''); setActive(-1)
      }
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') { event.preventDefault(); close(); return }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) setOpen(true)
      const available = filtered.map((option, index) => option.disabled ? -1 : index).filter((index) => index >= 0)
      if (!available.length) return
      const position = available.indexOf(active)
      const next = event.key === 'ArrowDown'
        ? available[(position + 1) % available.length]
        : available[(position <= 0 ? available.length : position) - 1]
      setActive(next)
      document.getElementById(`${id}-option-${next}`)?.scrollIntoView({ block: 'nearest' })
    }
    if (event.key === 'Enter' && open) {
      event.preventDefault()
      if (active >= 0 && filtered[active]) choose(filtered[active])
    }
    if (event.key === 'Tab') close()
  }
  return <div ref={root} className="relative min-w-0">
    <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</label>
    <div className={`flex min-h-11 items-center gap-2 rounded-xl border bg-white px-3 transition ${disabled ? 'border-slate-200 bg-slate-50' : open ? 'border-teal-500 ring-2 ring-teal-100' : 'border-slate-200 hover:border-teal-300'}`}>
      {searchable && <Search size={16} className="shrink-0 text-slate-400" aria-hidden="true" />}
      <input id={id} ref={input} role="combobox" aria-expanded={open} aria-controls={`${id}-list`}
        aria-activedescendant={open && active >= 0 ? `${id}-option-${active}` : undefined}
        aria-autocomplete={searchable ? 'list' : 'none'} disabled={disabled} readOnly={!searchable} required={required}
        value={open && searchable ? query : selected?.label ?? ''} placeholder={open && searchable ? 'ابحث هنا…' : placeholder}
        onFocus={() => { if (!disabled) setOpen(true) }}
        onClick={() => { if (!disabled) setOpen(true) }}
        onChange={(event) => { setQuery(event.target.value); setActive(-1); setOpen(true) }}
        onKeyDown={onKeyDown} className="min-w-0 flex-1 bg-transparent py-2.5 text-sm text-slate-800 outline-none placeholder:text-slate-400 disabled:text-slate-500" />
      <button type="button" disabled={disabled} tabIndex={-1} aria-label={open ? 'إغلاق القائمة' : 'فتح القائمة'}
        onClick={() => { if (open) close(); else { setOpen(true); input.current?.focus() } }}
        className="rounded-md p-1 text-slate-500 disabled:opacity-40">
        <ChevronDown size={17} className={open ? 'rotate-180 transition-transform' : 'transition-transform'} />
      </button>
    </div>
    {open && !disabled && <div id={`${id}-list`} role="listbox" aria-label={label}
      className="absolute inset-x-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
      {filtered.length === 0 && <p className="px-3 py-3 text-sm text-slate-500">لا توجد نتائج.</p>}
      {filtered.map((option, index) => <button key={option.value} id={`${id}-option-${index}`} type="button" role="option"
        aria-selected={value === option.value} disabled={option.disabled} tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)}
        onMouseEnter={() => setActive(index)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-right text-sm disabled:cursor-not-allowed disabled:opacity-45 ${value === option.value ? 'bg-teal-50 font-semibold text-teal-800' : active === index ? 'bg-slate-100 text-slate-900' : 'text-slate-700 hover:bg-slate-50'}`}>
        <span>{option.label}</span>{value === option.value && <Check size={16} />}
      </button>)}
    </div>}
  </div>
}
