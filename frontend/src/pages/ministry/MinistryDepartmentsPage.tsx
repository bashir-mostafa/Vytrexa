import { useEffect, useState, type FormEvent } from 'react'
import { Layers3, Plus, Search } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { DataTable, type TableSort } from '../../components/DataTable'
import { TableAction } from '../../components/TableAction'
import { EmptyState, ErrorAlert, Modal, PageHeader, Panel, PrimaryButton, SecondaryButton, StatusBadge, SuccessAlert } from '../../components/OperationalUI'
import { sortTableRows } from '../../utils/tableSort'

interface Template { id: number; name: string; is_active: boolean }
interface Catalog { can_create: boolean; can_rename: boolean; results: Template[] }

export function MinistryDepartmentsPage() {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<TableSort>({ column: 0, direction: 'asc' })
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Template | null>(null)
  const [lifecycle, setLifecycle] = useState<{ row: Template; action: 'activate' | 'deactivate' | 'delete' } | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let active = true
    apiClient.get<Catalog>('/api/ministry/department-templates/').then(({ data }) => { if (active) setCatalog(data) })
      .catch((failure) => { if (active) setError(getApiErrorMessage(failure)) })
    return () => { active = false }
  }, [refresh])

  function showForm(row?: Template) {
    setEditing(row ?? null); setName(row?.name ?? ''); setError(''); setSuccess(''); setOpen(true)
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      if (editing) await apiClient.patch(`/api/ministry/department-templates/${editing.id}/`, { name: name.trim() })
      else await apiClient.post('/api/ministry/department-templates/', { name: name.trim() })
      setOpen(false); setSuccess('تم حفظ اسم القسم.'); setRefresh((n) => n + 1)
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(false) }
  }
  async function confirmLifecycle() {
    if (!lifecycle || busy) return
    setBusy(true); setError('')
    try {
      const { row, action } = lifecycle
      if (action === 'delete') await apiClient.delete(`/api/ministry/department-templates/${row.id}/`)
      else await apiClient.patch(`/api/ministry/department-templates/${row.id}/`, { is_active: action === 'activate' })
      setLifecycle(null)
      setSuccess(action === 'delete' ? 'تم حذف الاسم من السجل.' : action === 'activate' ? 'تم تفعيل اسم القسم.' : 'تم إلغاء تفعيل اسم القسم.')
      setRefresh((n) => n + 1)
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(false) }
  }
  const matches = (catalog?.results ?? []).filter((row) => row.name.toLocaleLowerCase('ar').includes(query.trim().toLocaleLowerCase('ar')))
  const sorted = sortTableRows(matches, sort, (row) => [row.name])
  const pageCount = Math.max(1, Math.ceil(sorted.length / 10))
  const currentPage = Math.min(page, pageCount)
  return <div dir="rtl" className="space-y-5">
    <PageHeader eyebrow="إدارة المنشآت" title="الأقسام الرئيسية" description="سجل أسماء الأقسام المتاحة للاختيار من داخل صفحة كل منشأة."
      action={catalog?.can_create && <PrimaryButton onClick={() => showForm()}><Plus size={16} />إضافة اسم قسم</PrimaryButton>} />
    {error && !open && !lifecycle && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    <Panel title="سجل أسماء الأقسام">
      <label className="mb-5 block text-sm font-semibold">البحث
        <div className="relative mt-2"><Search size={16} className="absolute right-3 top-3 text-slate-400" />
          <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1) }} placeholder="اسم القسم"
            className="h-11 w-full rounded-xl border pe-9 ps-3 font-normal" /></div>
      </label>
      <div className="overflow-x-auto rounded-xl">
        <DataTable className="min-w-[320px] text-sm" sortableColumns={[0]} sort={sort}
          onSortChange={(next) => { setSort(next); setPage(1) }}>
          <thead><tr><th>اسم القسم</th><th>الحالة</th>{catalog?.can_rename && <th>الإجراءات</th>}</tr></thead>
          <tbody>{sorted.slice((currentPage - 1) * 10, currentPage * 10).map((row) => <tr key={row.id}>
            <td><div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-lg bg-teal-50 text-teal-700"><Layers3 size={17} /></span><span className="font-semibold">{row.name}</span></div></td>
            <td><StatusBadge value={row.is_active ? 'active' : 'inactive'} /></td>
            {catalog?.can_rename && <td><div className="flex gap-2">
              <TableAction action="edit" label={`تعديل اسم ${row.name}`} onClick={() => showForm(row)} />
              <TableAction action={row.is_active ? 'deactivate' : 'activate'} label={`${row.is_active ? 'إلغاء تفعيل' : 'تفعيل'} ${row.name}`}
                onClick={() => { setError(''); setLifecycle({ row, action: row.is_active ? 'deactivate' : 'activate' }) }} />
              <TableAction action="delete" label={`حذف ${row.name}`} onClick={() => { setError(''); setLifecycle({ row, action: 'delete' }) }} />
            </div></td>}
          </tr>)}</tbody>
        </DataTable>
      </div>
      {!matches.length && catalog && <EmptyState title="لا توجد أقسام مطابقة" description="أضف اسم قسم أو غيّر البحث." />}
      <div className="mt-4 flex items-center justify-between gap-3 text-sm text-slate-600"><span>صفحة {currentPage} من {pageCount}</span>
        <div className="flex gap-2"><SecondaryButton disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>السابق</SecondaryButton>
          <SecondaryButton disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>التالي</SecondaryButton></div></div>
    </Panel>
    {open && <Modal title={editing ? 'تعديل اسم القسم المشترك' : 'إضافة اسم قسم'} onClose={() => { if (!busy) setOpen(false) }}>
      <form className="space-y-4" onSubmit={(event) => void save(event)}>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {editing && <p className="text-sm text-slate-600">سيُحدّث الاسم في جميع المنشآت المرتبطة.</p>}
        <label className="block text-sm font-semibold">اسم القسم
          <input required maxLength={255} value={name} onChange={(event) => setName(event.target.value)} placeholder="مثل الطب الباطني" className="mt-2 h-11 w-full rounded-xl border px-3" />
        </label>
        <PrimaryButton type="submit" disabled={busy}>حفظ الاسم</PrimaryButton>
      </form>
    </Modal>}
    {lifecycle && <Modal title={lifecycle.action === 'delete' ? 'حذف اسم القسم' : lifecycle.action === 'activate' ? 'تفعيل اسم القسم' : 'إلغاء تفعيل اسم القسم'}
      onClose={() => { if (!busy) setLifecycle(null) }}>
      <div className="space-y-4">
        <p className="text-sm leading-6 text-slate-700">
          {lifecycle.action === 'delete' ? `سيُحذف «${lifecycle.row.name}» من سجل الأسماء المتاحة. ستبقى الأقسام المرتبطة بالمنشآت محفوظة.`
            : lifecycle.action === 'deactivate' ? `لن يكون «${lifecycle.row.name}» متاحًا لإسنادات جديدة. ستبقى الارتباطات الحالية.`
            : `هل تريد تفعيل «${lifecycle.row.name}»؟`}
        </p>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div className="flex gap-2"><PrimaryButton disabled={busy} onClick={() => void confirmLifecycle()}>تأكيد</PrimaryButton>
          <SecondaryButton disabled={busy} onClick={() => setLifecycle(null)}>إلغاء</SecondaryButton></div>
      </div>
    </Modal>}
  </div>
}
