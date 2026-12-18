import { DataTable, type TableSort } from '../../components/DataTable'
import { sortTableRows } from '../../utils/tableSort'
import { ModernSelect } from '../../components/ModernSelect'
import { useEffect, useState, type FormEvent } from 'react'
import { Building2, Plus, Search } from 'lucide-react'
import { TableAction } from '../../components/TableAction'
import { apiClient } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { ErrorAlert, LoadingState, Modal, PageHeader, Panel, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
import { RecordLifecycleActions } from '../../components/RecordLifecycleActions'

interface FacilityType {
  id: number
  code: string
  name: string
  description: string
  default_modules: Record<string, boolean>
  allowed_modules: string[]
  is_active: boolean
  is_system: boolean
}

const modules = [
  { key: 'patients', name: 'المرضى والملفات الصحية', description: 'تسجيل المرضى وموافقات الوصول.' },
  { key: 'clinical', name: 'العيادات والرعاية السريرية', description: 'الزيارات والتشخيصات والوصفات.' },
  { key: 'diagnostics', name: 'المختبر والتشخيص', description: 'طلبات التحاليل ونتائجها.' },
  { key: 'pharmacy', name: 'الصيدلية', description: 'صرف الوصفات وتسليم الأدوية.' },
  { key: 'operations', name: 'تشغيل المنشأة', description: 'المواعيد والفوترة والمخزون والأسرّة.' },
  { key: 'ministry', name: 'الإدارة الوزارية', description: 'الإشراف على المنشآت والمؤشرات.' },
  { key: 'ai_assistant', name: 'المساعد الذكي', description: 'تلخيص الزيارات السريرية.' },
  { key: 'professional_licenses', name: 'التراخيص المهنية', description: 'متابعة تراخيص الكوادر الصحية.' },
]
const blank = () => ({
  code: 'type_' + crypto.randomUUID().replaceAll('-', ''),
  name: '', description: '', default_modules: {} as Record<string, boolean>,
  allowed_modules: [] as string[], is_active: true,
})

export function MinistryFacilityTypesPage() {
  const { hasPermission } = useAuth()
  const [rows, setRows] = useState<FacilityType[]>([])
  const [form, setForm] = useState(blank)
  const [editing, setEditing] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [success, setSuccess] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [sort, setSort] = useState<TableSort | null>(null)
  const [page, setPage] = useState(1)

  async function load() {
    setLoading(true)
    try {
      const { data } = await apiClient.get<FacilityType[]>('/api/ministry/facility-types/')
      setRows(data)
      setError('')
    } catch {
      setError('تعذر تحميل الأنواع. تحقق من الاتصال وصلاحية عرض أنواع المنشآت.')
    } finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  function startEdit(row?: FacilityType) {
    setEditing(row?.id ?? null)
    setForm(row ? { code: row.code, name: row.name, description: row.description,
      default_modules: { ...row.default_modules }, allowed_modules: [...row.allowed_modules],
      is_active: row.is_active } : blank())
    setFormError('')
    setSuccess('')
    setOpen(true)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    if (!form.name.trim()) { setFormError('أدخل اسم نوع المنشأة.'); return }
    setSaving(true)
    setFormError('')
    try {
      const payload = { ...form, name: form.name.trim(), description: form.description.trim() }
      if (editing !== null) await apiClient.patch('/api/ministry/facility-types/' + editing + '/', payload)
      else await apiClient.post('/api/ministry/facility-types/', payload)
      setOpen(false)
      setSuccess('تم حفظ نوع المنشأة.')
      await load()
    } catch {
      setFormError('تعذر الحفظ. تحقق من البيانات وصلاحية الإضافة أو التعديل ثم أعد المحاولة.')
    } finally { setSaving(false) }
  }

  const visible = rows.filter((row) =>
    (row.name + ' ' + row.description).includes(search.trim()) &&
    (status === 'all' || row.is_active === (status === 'active')),
  )
  const sorted = sortTableRows(visible, sort, (row) => [
    row.name, modules.filter((module) => row.allowed_modules.includes(module.key)).map((module) => module.name).join(' '),
    Number(row.is_active),
  ])
  const pages = Math.max(1, Math.ceil(sorted.length / 10))
  const currentPage = Math.min(page, pages)

  return <div dir="rtl" className="space-y-5">
    <PageHeader eyebrow="إدارة الوزارة" title="أنواع المنشآت الصحية"
      description="حدّد أنواع المنشآت والخدمات المتاحة لكل نوع، ثم خصّص خدمات كل منشأة عند تسجيلها."
      action={hasPermission('facility_types.create') && <PrimaryButton onClick={() => startEdit()}><Plus size={18} />إضافة نوع منشأة</PrimaryButton>} />
    {error && <ErrorAlert>{error}<button onClick={() => void load()} className="ms-3 underline">إعادة المحاولة</button></ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    <Panel>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <label className="min-w-52 flex-1 text-sm font-medium text-slate-700">البحث عن نوع
          <div className="relative mt-2"><Search size={18} className="pointer-events-none absolute right-3 top-3 text-slate-400" />
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} placeholder="ابحث بالاسم أو الوصف" className="h-11 w-full rounded-xl border border-slate-200 pr-10 pl-3 focus:border-teal-600 focus:outline-none" />
          </div>
        </label>
        <label className="text-sm font-medium text-slate-700">الحالة
          <ModernSelect value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }} className="mt-2 block h-11 rounded-xl border border-slate-200 bg-white px-4">
            <option value="all">جميع الحالات</option><option value="active">نشط</option><option value="inactive">معطل</option>
          </ModernSelect>
        </label>
      </div>
      {loading ? <LoadingState label="جارٍ تحميل أنواع المنشآت…" /> : <>
        <p className="mb-3 text-sm text-slate-500">عدد النتائج {visible.length.toLocaleString('ar')}</p>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <DataTable sortableColumns={[0, 1, 2]} sort={sort} onSortChange={(next) => { setSort(next); setPage(1) }} className="w-full min-w-[700px] text-right text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr>
              <th className="p-4">نوع المنشأة</th><th className="p-4">المكوّنات المتاحة</th><th className="p-4">الحالة</th><th className="p-4">الإجراءات</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">{sorted.slice((currentPage - 1) * 10, currentPage * 10).map((row) => <tr key={row.id} className="hover:bg-slate-50/60">
              <td className="max-w-xs p-4"><div className="flex items-center gap-3"><span className="rounded-xl bg-teal-50 p-2 text-teal-700"><Building2 size={20} /></span><span className="font-semibold">{row.name}</span></div>
                {row.description && <p className="mt-2 leading-6 text-slate-500">{row.description}</p>}
              </td>
              <td className="max-w-sm p-4"><div className="flex flex-wrap gap-1.5">{modules.filter((module) => row.allowed_modules.includes(module.key)).map((module) =>
                <span key={module.key} className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-600">{module.name}</span>,
              )}{row.allowed_modules.length === 0 && <span className="text-slate-400">لم تُحدد مكوّنات</span>}</div></td>
              <td className="p-4"><span className={'whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ' + (row.is_active ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-500')}>{row.is_active ? 'نشط' : 'معطل'}</span></td>
              <td className="p-4"><div className="flex gap-2">
                {hasPermission('facility_types.update') && <TableAction action="edit" label={`تعديل ${row.name}`} onClick={() => startEdit(row)} />}
                <RecordLifecycleActions name={row.name} active={row.is_active}
                  canToggle={hasPermission('facility_types.update')} canDelete={!row.is_system && hasPermission('facility_types.delete')}
                  onToggle={() => apiClient.patch(`/api/ministry/facility-types/${row.id}/`, { is_active: !row.is_active })}
                  onDelete={() => apiClient.delete(`/api/ministry/facility-types/${row.id}/`)} onChanged={() => void load()} />
              </div></td>
            </tr>)}</tbody>
          </DataTable>
          {visible.length === 0 && <p className="p-10 text-center text-slate-500">لا توجد أنواع تطابق البحث الحالي.</p>}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-slate-500">الصفحة {currentPage.toLocaleString('ar')} من {pages.toLocaleString('ar')}</span>
          <div className="flex gap-2"><SecondaryButton disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>السابق</SecondaryButton>
            <SecondaryButton disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>التالي</SecondaryButton></div>
        </div>
      </>}
    </Panel>
    {open && <Modal title={editing !== null ? 'تعديل نوع المنشأة' : 'إضافة نوع منشأة'} onClose={() => { if (!saving) setOpen(false) }} maxWidth="max-w-3xl">
      <form onSubmit={save} className="space-y-6">
        {formError && <ErrorAlert>{formError}</ErrorAlert>}
        <fieldset disabled={saving} className="space-y-5">
          <label className="block text-sm font-semibold">اسم النوع
            <input autoFocus required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="مثل مستوصف أو مركز صحي" className="mt-2 h-11 w-full rounded-xl border border-slate-200 px-3 font-normal" />
          </label>
          <label className="block text-sm font-semibold">الوصف <span className="font-normal text-slate-400">اختياري</span>
            <textarea rows={2} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="وصف مختصر لطبيعة المنشآت من هذا النوع" className="mt-2 w-full rounded-xl border border-slate-200 p-3 font-normal" />
          </label>
          <div><h3 className="font-semibold">مكوّنات المنشأة</h3>
            <p className="mt-1 text-sm leading-6 text-slate-500">حدّد المكوّنات المتاحة، ثم اختر ما يُفعّل تلقائيًا عند إنشاء منشأة جديدة من هذا النوع.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">{modules.map((module) => {
              const allowed = form.allowed_modules.includes(module.key)
              return <div key={module.key} className={'rounded-xl border p-4 ' + (allowed ? 'border-teal-300 bg-teal-50/40' : 'border-slate-200')}>
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="mt-1 accent-teal-700" checked={allowed} onChange={(event) => setForm({ ...form,
                    allowed_modules: event.target.checked ? [...form.allowed_modules, module.key] : form.allowed_modules.filter((key) => key !== module.key),
                    default_modules: { ...form.default_modules, [module.key]: event.target.checked && form.default_modules[module.key] === true },
                  })} />
                  <span><span className="text-sm font-semibold">{module.name}</span><span className="mt-1 block text-xs leading-5 text-slate-500">{module.description}</span></span>
                </label>
                <label className="mt-3 flex items-center gap-2 border-t border-slate-200 pt-3 text-xs text-slate-600">
                  <input type="checkbox" disabled={!allowed} className="accent-teal-700" checked={form.default_modules[module.key] === true} onChange={(event) => setForm({ ...form, default_modules: { ...form.default_modules, [module.key]: event.target.checked } })} />
                  تفعيل تلقائي للمنشآت الجديدة
                </label>
              </div>
            })}</div>
          </div>
          <label className="flex items-start gap-3 rounded-xl bg-slate-50 p-4"><input type="checkbox" className="mt-1 accent-teal-700" checked={form.is_active} onChange={(event) => setForm({ ...form, is_active: event.target.checked })} /><span className="text-sm font-medium">النوع نشط<span className="mt-1 block text-xs font-normal text-slate-500">يمكن اختياره عند تسجيل منشآت جديدة.</span></span></label>
        </fieldset>
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4"><SecondaryButton disabled={saving} onClick={() => setOpen(false)}>إلغاء</SecondaryButton><PrimaryButton type="submit" disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ النوع'}</PrimaryButton></div>
      </form>
    </Modal>}
  </div>
}
