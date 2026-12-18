import type { TableSort } from '../components/tables/DataTable'

const collator = new Intl.Collator('ar', { numeric: true, sensitivity: 'base' })

export function sortTableRows<T>(rows: T[], sort: TableSort | null, values: (row: T) => (string | number)[]): T[] {
  if (!sort) return rows
  const direction = sort.direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const left = values(a)[sort.column] ?? ''
    const right = values(b)[sort.column] ?? ''
    return direction * (typeof left === 'number' && typeof right === 'number'
      ? left - right : collator.compare(String(left), String(right)))
  })
}
