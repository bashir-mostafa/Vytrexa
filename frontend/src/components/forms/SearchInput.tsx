import { forwardRef, type InputHTMLAttributes } from 'react'
import { Search } from 'lucide-react'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { compact?: boolean }

export const SearchInput = forwardRef<HTMLInputElement, Props>(function SearchInput(
  { className = '', compact = false, ...props },
  ref,
) {
  return (
    <span className={['search-field', compact ? 'search-field-compact' : '', className].join(' ')}>
      <Search size={compact ? 16 : 17} className="shrink-0 text-slate-400" aria-hidden="true" />
      <input
        {...props}
        type={props.role === 'combobox' ? 'text' : 'search'}
        ref={ref}
        aria-label={props['aria-label'] ?? props.placeholder}
      />
    </span>
  )
})
