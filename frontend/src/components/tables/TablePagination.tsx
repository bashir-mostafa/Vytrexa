import { ModernSelect } from '../forms/ModernSelect'
import { useState } from 'react'

export const DEFAULT_PAGE_SIZE = 10
export const PAGE_SIZES = [10, 20, 50, 100]

export function useTablePageSize(resetPage: () => void) {
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  function changePageSize(size: number) {
    if (!PAGE_SIZES.includes(size)) return
    setPageSize(size)
    resetPage()
  }
  return { pageSize, changePageSize }
}

function pageCount(total: number, size: number) {
  return Math.max(1, Math.ceil(total / size))
}

export function pageRows<T>(rows: readonly T[], page: number, size: number) {
  const current = Math.min(page, pageCount(rows.length, size))
  return rows.slice((current - 1) * size, current * size)
}

export function TablePagination({ page, total, pageSize, onPageChange, onPageSizeChange, disabled = false }: {
  page: number; total: number; pageSize: number; onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void; disabled?: boolean
}) {
  const pages = pageCount(total, pageSize)
  const current = Math.min(page, pages)
  return <div dir="rtl" className="table-pagination flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-3 py-3 text-sm text-slate-600">
    <div className="flex items-center gap-2">عدد الصفوف
      <div className="w-24"><ModernSelect searchable={false} aria-label="عدد الصفوف في الصفحة" value={pageSize} disabled={disabled} onChange={(e) => onPageSizeChange(Number(e.target.value))}
        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800">
        {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
      </ModernSelect></div>
    </div>
    <span>صفحة {current} من {pages} · {total} سجل</span>
    <div className="flex gap-2">
      <button type="button" disabled={disabled || current <= 1} onClick={() => onPageChange(current - 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">السابق</button>
      <button type="button" disabled={disabled || current >= pages} onClick={() => onPageChange(current + 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">التالي</button>
    </div>
  </div>
}
