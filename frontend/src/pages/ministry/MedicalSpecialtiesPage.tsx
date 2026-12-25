import { useEffect, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { PageHeader, ErrorAlert, PrimaryButton, SecondaryButton, Modal, StatusBadge, ConfirmationDialog, LoadingState, EmptyState } from '../../components/OperationalUI'
import { DataTable } from '../../components/tables/DataTable'
import { TableAction } from '../../components/tables/TableAction'
import { SearchInput } from '../../components/forms/SearchInput'
import { useAuth } from '../../context/AuthContext'

type Specialty = { id: number; name: string; is_active: boolean }
export function MedicalSpecialtiesPage() {
  const { hasPermission } = useAuth()
  const [rows, setRows] = useState<Specialty[]>([])
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<Specialty | null>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<Specialty | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const url = '/api/ministry/medical-specialties/'
  async function load() {
    try { setRows((await apiClient.get<Specialty[]>(url)).data) }
    catch (e) { setError(getApiErrorMessage(e)) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])
  function edit(row: Specialty | null) {
    setEditing(row); setName(row?.name ?? ''); setError(''); setOpen(true)
  }
  async function save() {
    if (!name.trim() || busy) return
    setBusy(true); setError('')
    try {
      if (editing) await apiClient.patch(url + editing.id + '/', { name: name.trim() })
      else await apiClient.post(url, { name: name.trim() })
      setOpen(false); await load()
    } catch (e) { setError(getApiErrorMessage(e)) } finally { setBusy(false) }
  }
  async function toggle() {
    if (!pending || busy) return
    setBusy(true); setError('')
    try { await apiClient.patch(url + pending.id + '/', { is_active: !pending.is_active }); setPending(null); await load() }
    catch (e) { setError(getApiErrorMessage(e)) } finally { setBusy(false) }
  }
  const filtered = rows.filter(row => row.name.includes(search.trim()))
  return <div dir="rtl" className="space-y-6">
    <PageHeader eyebrow="الكوادر والتراخيص" title="الاختصاصات الطبية" description="إدارة الاختصاصات المتاحة عند تسجيل التراخيص المهنية."
      action={hasPermission('specialties.create') && <PrimaryButton onClick={() => edit(null)}>إضافة اختصاص</PrimaryButton>} />
    {error && !open && !pending && <ErrorAlert>{error}</ErrorAlert>}
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4">
      <SearchInput placeholder="البحث عن اختصاص" value={search} onChange={e => setSearch(e.target.value)} />
      {loading ? <LoadingState label="جارٍ التحميل…" /> : !filtered.length ? <EmptyState title="لا توجد اختصاصات" description="جرّب تغيير البحث أو أضف اختصاصًا." /> :
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <DataTable className="w-full min-w-[480px] text-sm" sortableColumns={[0, 1]}>
          <thead><tr><th>الاختصاص</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
          <tbody>{filtered.map(row => <tr key={row.id}>
            <td className="font-semibold text-slate-800">{row.name}</td>
            <td><StatusBadge value={row.is_active ? 'active' : 'inactive'} /></td>
            <td><div className="flex gap-1.5">
              {hasPermission('specialties.update') && <>
                <TableAction action="edit" onClick={() => edit(row)} />
                <TableAction action={row.is_active ? 'deactivate' : 'activate'} onClick={() => { setError(''); setPending(row) }} />
              </>}
            </div></td>
          </tr>)}</tbody>
        </DataTable>
      </div>}
    </div>
    {open && <Modal title={editing ? 'تعديل الاختصاص' : 'إضافة اختصاص'} onClose={() => { if (!busy) setOpen(false) }}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save() }}>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <label className="block text-sm font-semibold">اسم الاختصاص
          <input required maxLength={255} className="mt-2 h-11 w-full rounded-xl border px-3" value={name} onChange={e => setName(e.target.value)} />
        </label>
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={busy || !name.trim()}>حفظ</PrimaryButton>
          <SecondaryButton onClick={() => setOpen(false)} disabled={busy}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
    {pending && <ConfirmationDialog title={pending.is_active ? 'إلغاء تفعيل الاختصاص' : 'تفعيل الاختصاص'}
      message={pending.name + ' · هل تريد متابعة العملية؟'} confirmLabel="تأكيد" onClose={() => setPending(null)}
      onConfirm={() => void toggle()} disabled={busy} />}
  </div>
}

