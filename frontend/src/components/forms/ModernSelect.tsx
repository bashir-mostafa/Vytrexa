import { SearchInput } from './SearchInput'
import { useEffect, useId, useLayoutEffect, useRef, useState, type SelectHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'

interface Choice {
  value: string
  label: string
  disabled: boolean
  selected: boolean
}

// Keep a native select for form values, validation and existing change handlers.
export function ModernSelect(props: SelectHTMLAttributes<HTMLSelectElement> & { searchable?: boolean }) {
  const {
    searchable = true,
    children,
    className = '',
    id,
    disabled,
    multiple,
    required,
    onChange,
    onInvalid,
    value,
    defaultValue,
    ...rest
  } = props
  const native = useRef<HTMLSelectElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [choices, setChoices] = useState<Choice[]>([])
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(-1)
  const [invalid, setInvalid] = useState(false)
  const [revision, setRevision] = useState(0)
  const [placement, setPlacement] = useState<{
    left: number
    width: number
    top?: number
    bottom?: number
    maxHeight: number
    direction: 'rtl' | 'ltr'
  }>({
    left: 0,
    width: 0,
    top: 0,
    maxHeight: 240,
    direction: 'rtl',
  })

  useLayoutEffect(() => {
    if (!native.current) return
    const next = Array.from(native.current.options, (option) => ({
      value: option.value,
      label: option.label,
      selected: option.selected,
      disabled:
        option.disabled ||
        (option.parentElement instanceof HTMLOptGroupElement && option.parentElement.disabled),
    }))
    setChoices((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next))
  }, [children, value, defaultValue, revision])

  useEffect(() => {
    if (!open) return
    ;(searchable ? search.current : popup.current)?.focus()
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node)) {
        setOpen(false)
        setQuery('')
        setActive(-1)
      }
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, searchable])
  useLayoutEffect(() => {
    if (!open) return
    function positionPopup() {
      const rect = trigger.current?.getBoundingClientRect()
      if (!rect) return
      const below = window.innerHeight - rect.bottom - 8
      const above = rect.top - 8
      const upwards = below < 240 && above > below
      const width = Math.min(Math.max(rect.width, 220), window.innerWidth - 16)
      setPlacement({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        width,
        ...(upwards ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
        maxHeight: Math.max(70, Math.min(290, upwards ? above : below)),
        direction: trigger.current && getComputedStyle(trigger.current).direction === 'rtl' ? 'rtl' : 'ltr',
      })
    }
    positionPopup()
    window.addEventListener('resize', positionPopup)
    window.addEventListener('scroll', positionPopup, true)
    return () => {
      window.removeEventListener('resize', positionPopup)
      window.removeEventListener('scroll', positionPopup, true)
    }
  }, [open])
  if (disabled && open) {
    setOpen(false)
    setQuery('')
    setActive(-1)
  }

  const selected = choices.filter((choice) => choice.selected)
  const filtered = choices
    .map((choice, index) => ({ ...choice, index }))
    .filter((choice) => choice.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  function close(focus = false) {
    setOpen(false)
    setQuery('')
    setActive(-1)
    if (focus) trigger.current?.focus()
  }
  function choose(index: number) {
    const select = native.current
    if (!select || select.options[index]?.disabled || choices[index]?.disabled) return
    if (multiple) select.options[index].selected = !select.options[index].selected
    else select.selectedIndex = index
    select.dispatchEvent(new Event('change', { bubbles: true }))
    setRevision((n) => n + 1)
    setInvalid(false)
    if (!multiple) close(true)
  }
  function navigate(key: string) {
    const available = filtered.filter((choice) => !choice.disabled).map((choice) => choice.index)
    if (!available.length) return
    const position = available.indexOf(active)
    const next =
      key === 'ArrowDown'
        ? available[(position + 1) % available.length]
        : available[(position <= 0 ? available.length : position) - 1]
    setActive(next)
    document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <div ref={root} className="modern-select relative min-w-0">
      <button
        ref={trigger}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={rest['aria-label']}
        aria-labelledby={rest['aria-labelledby']}
        aria-describedby={rest['aria-describedby']}
        aria-invalid={invalid || undefined}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setOpen(true)
          }
        }}
        className={`modern-select-trigger ${className}`}
      >
        <span
          className={selected.length && selected.some((item) => item.value !== '') ? '' : 'text-slate-400'}
        >
          {selected.length ? selected.map((item) => item.label).join('، ') : 'اختر خيارًا'}
        </span>
        <ChevronDown
          size={16}
          className={open ? 'shrink-0 rotate-180 text-teal-700' : 'shrink-0 text-slate-400'}
          aria-hidden="true"
        />
      </button>
      <select
        {...rest}
        ref={native}
        tabIndex={-1}
        aria-hidden="true"
        className="modern-select-native"
        disabled={disabled}
        multiple={multiple}
        required={required}
        value={value}
        defaultValue={defaultValue}
        onChange={(event) => {
          onChange?.(event)
          setRevision((n) => n + 1)
          setInvalid(false)
        }}
        onInvalid={(event) => {
          event.preventDefault()
          setInvalid(true)
          onInvalid?.(event)
          trigger.current?.focus()
        }}
      >
        {children}
      </select>
      {invalid && <span className="mt-1 block text-xs text-rose-700">يرجى اختيار قيمة.</span>}
      {open &&
        createPortal(
          <div
            ref={popup}
            tabIndex={-1}
            dir={placement.direction}
            style={{
              position: 'fixed',
              left: placement.left,
              width: placement.width,
              top: placement.top,
              bottom: placement.bottom,
              maxHeight: placement.maxHeight,
            }}
            className="modern-select-popup z-[100] flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-2 shadow-xl"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                close(true)
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                navigate(event.key)
              } else if (event.key === 'Enter' && active >= 0) {
                event.preventDefault()
                choose(active)
              } else if (event.key === 'Tab') close(true)
            }}
          >
            {searchable && (
              <SearchInput
                compact
                ref={search}
                role="combobox"
                aria-label="البحث في الخيارات"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setActive(-1)
                }}
                placeholder="ابحث في الخيارات…"
                className="mb-1.5 shrink-0"
              />
            )}
            <div
              id={listId}
              role="listbox"
              aria-multiselectable={multiple || undefined}
              className="min-h-0 overflow-y-auto overscroll-contain"
            >
              {filtered.length === 0 && <p className="px-3 py-3 text-sm text-slate-500">لا توجد نتائج.</p>}
              {filtered.map((choice) => (
                <button
                  type="button"
                  role="option"
                  key={choice.index}
                  id={`${listId}-${choice.index}`}
                  aria-selected={choice.selected}
                  disabled={choice.disabled}
                  onClick={() => choose(choice.index)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-right text-sm disabled:opacity-40 ${choice.selected ? 'bg-teal-50 font-semibold text-teal-800' : active === choice.index ? 'bg-slate-100' : 'text-slate-700 hover:bg-slate-50'}`}
                >
                  <span>{choice.label}</span>
                  {choice.selected && <Check size={15} />}
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
