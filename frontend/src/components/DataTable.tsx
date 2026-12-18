import { Children, cloneElement, isValidElement, useState, type ReactElement, type ReactNode, type TableHTMLAttributes } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { TablePagination, useTablePageSize } from './TablePagination'

export type TableSort = { column: number; direction: 'asc' | 'desc' }
type Element = ReactElement<{ children?: ReactNode; className?: string; value?: unknown; 'data-sort'?: string | number; 'aria-sort'?: 'ascending' | 'descending' | 'none' }>

const collator = new Intl.Collator('ar', { numeric: true, sensitivity: 'base' })

function textValue(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textValue).join(' ')
  if (!isValidElement(node)) return ''
  const element = node as Element
  if (element.props['data-sort'] !== undefined) return String(element.props['data-sort'])
  if (element.props.children !== undefined) return textValue(element.props.children)
  return typeof element.props.value === 'string' ? element.props.value : ''
}

function sortValue(row: ReactNode, column: number): string {
  if (!isValidElement(row)) return ''
  return textValue(Children.toArray((row as Element).props.children)[column]).trim()
}

function compareValues(left: string, right: string): number {
  const normalize = (value: string) => value.replace(/[٠-٩۰-۹]/g, (digit) =>
    String(digit.charCodeAt(0) - (digit >= '۰' ? 0x06f0 : 0x0660)))
  const a = normalize(left)
  const b = normalize(right)
  if (/^-?\d+(\.\d+)?$/.test(a) && /^-?\d+(\.\d+)?$/.test(b)) return Number(a) - Number(b)
  return collator.compare(a, b)
}

export function DataTable({ children, className = '', sortableColumns, sort: controlledSort, onSortChange, autoPaginate, ...props }:
  TableHTMLAttributes<HTMLTableElement> & {
    sortableColumns: number[]
    sort?: TableSort | null
    onSortChange?: (sort: TableSort) => void
    autoPaginate?: boolean
  }) {
  const [localSort, setLocalSort] = useState<TableSort | null>(null)
  const [page, setPage] = useState(1)
  const { pageSize, changePageSize } = useTablePageSize(() => setPage(1))
  // Controlled tables already manage their pages in the parent or on the server.
  const paginate = autoPaginate ?? (controlledSort === undefined && !onSortChange)
  let total = 0
  const sort = controlledSort === undefined ? localSort : controlledSort
  function changeSort(column: number) {
    const next: TableSort = { column, direction: sort?.column === column && sort.direction === 'asc' ? 'desc' : 'asc' }
    if (controlledSort === undefined) setLocalSort(next)
    setPage(1)
    onSortChange?.(next)
  }
  const sections = Children.map(children, (section) => {
    if (!isValidElement(section)) return section
    const element = section as Element
    if (element.type === 'thead') {
      return cloneElement(element, {}, Children.map(element.props.children, (row) => {
        if (!isValidElement(row)) return row
        const header = row as Element
        return cloneElement(header, {}, Children.map(header.props.children, (cell, column) => {
          if (!isValidElement(cell) || !sortableColumns.includes(column)) return cell
          const th = cell as Element
          const active = sort?.column === column
          const Icon = active ? (sort.direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
          return cloneElement(th, { 'aria-sort': active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none' },
            <button type="button" className={`data-table-sort ${active ? 'is-active' : ''}`} onClick={() => changeSort(column)}
              aria-label={`فرز حسب ${textValue(th.props.children)}`}>
              {th.props.children}<Icon size={14} aria-hidden="true" />
            </button>)
        }))
      }))
    }
    if (element.type === 'tbody') {
      const rows = Children.toArray(element.props.children)
      if (sort && controlledSort === undefined) {
        const direction = sort.direction === 'asc' ? 1 : -1
        rows.sort((a, b) => direction * compareValues(sortValue(a, sort.column), sortValue(b, sort.column)))
      }
      if (paginate) {
        total = rows.length
        const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
        return cloneElement(element, {}, rows.slice((current - 1) * pageSize, current * pageSize))
      }
      return cloneElement(element, {}, rows)
    }
    return section
  })
  return <><table {...props} className={`data-table ${className}`}>{sections}</table>
    {paginate && total > 0 && <TablePagination page={page} total={total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={changePageSize} />}</>
}
