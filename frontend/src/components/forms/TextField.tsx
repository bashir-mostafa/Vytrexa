export function TextField({
  label,
  value,
  onChange,
  type = 'text',
  min,
  placeholder,
  required = false,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  type?: string
  min?: string
  placeholder?: string
  required?: boolean
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
      <input
        type={type}
        min={min}
        placeholder={placeholder}
        required={required}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="form-control outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
      />
    </label>
  )
}
