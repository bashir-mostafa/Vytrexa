import { useId } from 'react'
import { ModernSelect } from './ModernSelect'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export function SelectField({ label, value, options, onChange, placeholder, disabled = false, searchable = true, required = false }: {
  label: string
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  placeholder: string
  disabled?: boolean
  searchable?: boolean
  required?: boolean
}) {
  const id = useId()
  return <div className="min-w-0">
    <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</label>
    <ModernSelect id={id} value={value} required={required} disabled={disabled}
      searchable={searchable} onChange={(event) => onChange(event.target.value)}>
      {!options.some((item) => item.value === '') && <option value="" disabled>{placeholder}</option>}
      {options.map((item) => <option key={item.value} value={item.value} disabled={item.disabled}>{item.label}</option>)}
    </ModernSelect>
  </div>
}
