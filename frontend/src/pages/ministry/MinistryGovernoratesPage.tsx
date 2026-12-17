import { useEffect, useState, type FormEvent } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { apiClient } from '../../api/client'
import { ErrorAlert, Modal, PageHeader, Panel, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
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
      <div className="divide-y divide-slate-100">{rows.map((row) => <div key={row.id} className="flex items-center justify-between gap-3 py-3">
        <div><p className="font-semibold">{row.name}</p><p className="text-xs text-slate-500">{row.is_active ? 'نشطة' : 'معطلة'}</p></div>
        {hasPermission('organizations.manage') && <SecondaryButton onClick={() => edit(row)}><Pencil size={15} />تعديل</SecondaryButton>}
      </div>)}</div>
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
