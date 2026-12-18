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

export function TablePagination({ page, total, pageSize, onPageChange, onPageSizeChange, disabled = false }: {
  page: number; total: number; pageSize: number; onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void; disabled?: boolean
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const current = Math.min(page, pages)
  return <div dir="rtl" className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-3 py-3 text-sm text-slate-600">
    <label className="flex items-center gap-2">عدد الصفوف
      <select aria-label="عدد الصفوف في الصفحة" value={pageSize} disabled={disabled} onChange={(e) => onPageSizeChange(Number(e.target.value))}
        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800">
        {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
      </select>
    </label>
    <span>صفحة {current} من {pages} · {total} سجل</span>
    <div className="flex gap-2">
      <button type="button" disabled={disabled || current <= 1} onClick={() => onPageChange(current - 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">السابق</button>
      <button type="button" disabled={disabled || current >= pages} onClick={() => onPageChange(current + 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">التالي</button>
    </div>
  </div>
}
