import { useEffect, useState, type FormEvent } from 'react'
import { MapPin, Plus, Search } from 'lucide-react'
import { apiClient } from '../../api/client'
import { ErrorAlert, Modal, PageHeader, Panel, PrimaryButton, SecondaryButton, StatusBadge, SuccessAlert } from '../../components/OperationalUI'
import { DataTable, type TableSort } from '../../components/DataTable'
import { TableAction } from '../../components/TableAction'
import { RecordLifecycleActions } from '../../components/RecordLifecycleActions'
import { sortTableRows } from '../../utils/tableSort'
import { useAuth } from '../../context/AuthContext'

interface Governorate {
  id: number
  name: string
  is_active: boolean
}

export function MinistryGovernoratesPage() {
  const { hasPermission } = useAuth()
  const [rows, setRows] = useState<Governorate[]>([])
  const [editing, setEditing] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [active, setActive] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState<TableSort | null>(null)
  const filtered = sortTableRows(rows.filter((row) => row.name.toLocaleLowerCase('ar').includes(search.trim().toLocaleLowerCase('ar'))),
    sort, (row) => [row.name, Number(row.is_active)])
  const pages = Math.max(1, Math.ceil(filtered.length / 10))
  const currentPage = Math.min(page, pages)

  async function load() {
    try {
      const { data } = await apiClient.get<Governorate[]>('/api/ministry/governorates/')
      setRows(data)
    } catch { setError('تعذر تحميل سجل المحافظات.') }
  }
  useEffect(() => { void load() }, [])

  function edit(row?: Governorate) {
    setEditing(row?.id ?? null)
    setName(row?.name ?? '')
    setActive(row?.is_active ?? true)
    setError('')
    setSuccess('')
    setOpen(true)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    setError('')
    try {
      const payload = { name: name.trim(), is_active: active }
      if (editing === null) await apiClient.post('/api/ministry/governorates/', payload)
      else await apiClient.patch('/api/ministry/governorates/' + editing + '/', payload)
      setOpen(false)
      setSuccess('تم حفظ المحافظة.')
      await load()
    } catch { setError('تعذر الحفظ. تحقق من الاسم وصلاحية إدارة المنشآت.') }
    finally { setSaving(false) }
  }

  return <div dir="rtl" className="space-y-5">
    <PageHeader eyebrow="إدارة الوزارة" title="إدارة المحافظات" description="إدارة سجل المحافظات المستخدم عند تسجيل المنشآت الصحية."
      action={hasPermission('organizations.manage') && <PrimaryButton onClick={() => edit()}><Plus size={16} />إضافة محافظة</PrimaryButton>} />
    {error && !open && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    <Panel title="سجل المحافظات">
      <label className="mb-5 block text-sm font-medium">البحث في المحافظات
        <div className="relative mt-2"><Search size={16} className="absolute right-3 top-3 text-slate-400" />
          <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} placeholder="اسم المحافظة"
            className="h-11 w-full rounded-xl border border-slate-200 pr-9 pl-3" />
        </div>
      </label>
      <div className="overflow-x-auto rounded-2xl">
        <DataTable sortableColumns={[0, 1]} sort={sort} onSortChange={(next) => { setSort(next); setPage(1) }} className="min-w-[420px] text-sm">
          <thead><tr><th>المحافظة</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
          <tbody>{filtered.slice((currentPage - 1) * 10, currentPage * 10).map((row) => <tr key={row.id}>
            <td><div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-teal-100 bg-teal-50 text-teal-700"><MapPin size={20} /></span>
              <span className="font-bold text-slate-800">{row.name}</span>
            </div></td>
            <td><StatusBadge value={row.is_active ? 'active' : 'inactive'} /></td>
            <td><div className="flex items-center gap-2">{hasPermission('organizations.manage') && <>
              <TableAction action="edit" label={`تعديل ${row.name}`} onClick={() => edit(row)} />
              <RecordLifecycleActions name={row.name} active={row.is_active} canToggle canDelete
                onToggle={() => apiClient.patch(`/api/ministry/governorates/${row.id}/`, { is_active: !row.is_active })}
                onDelete={() => apiClient.delete(`/api/ministry/governorates/${row.id}/`)} onChanged={() => void load()} />
            </>}</div></td>
          </tr>)}</tbody>
        </DataTable>
      </div>
      {!filtered.length && <p className="py-6 text-center text-sm text-slate-500">لا توجد محافظات مطابقة.</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="text-slate-500">الصفحة {currentPage.toLocaleString('ar')} من {pages.toLocaleString('ar')} · {filtered.length.toLocaleString('ar')} نتيجة</span>
        <div className="flex gap-2"><SecondaryButton disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>السابق</SecondaryButton>
          <SecondaryButton disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>التالي</SecondaryButton></div>
      </div>
    </Panel>
    {open && <Modal title={editing === null ? 'إضافة محافظة' : 'تعديل محافظة'} onClose={() => { if (!saving) setOpen(false) }}>
      <form onSubmit={save} className="space-y-4">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <label className="block text-sm font-semibold">اسم المحافظة<input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className="mt-2 h-11 w-full rounded-xl border px-3" /></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />نشطة</label>
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={saving}>حفظ</PrimaryButton><SecondaryButton onClick={() => setOpen(false)} disabled={saving}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
  </div>
}
