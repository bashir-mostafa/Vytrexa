import { ModernSelect } from '../../components/ModernSelect'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Building2, MapPin, Plus, Search } from 'lucide-react'
import { apiClient } from '../../api/client'
import { ErrorAlert, Modal, PageHeader, Panel, PrimaryButton, SecondaryButton, StatusBadge, SuccessAlert } from '../../components/OperationalUI'
import { DataTable, type TableSort } from '../../components/DataTable'
import { TableAction } from '../../components/TableAction'
import { FacilityLifecycleActions } from '../../components/FacilityLifecycleActions'
import { sortTableRows } from '../../utils/tableSort'
import { useFacilityTypes } from '../../hooks/useFacilityTypes'

interface Unit {
  id: number
  name: string
  org_type: string
  governorate: string
  parent_id: number | null
  status: string
  enabled_modules: Record<string, boolean>
  children?: Unit[]
}

interface Governorate { id: number; name: string; is_active: boolean }

function flatten(nodes: Unit[]): Unit[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children ?? [])])
}

export function MinistryAdministrativeUnitsPage() {
  const { types } = useFacilityTypes(true)
  const [units, setUnits] = useState<Unit[]>([])
  const [governorates, setGovernorates] = useState<Governorate[]>([])
  const [filter, setFilter] = useState('')
  const [section, setSection] = useState<'directorates' | 'districts'>('directorates')
  const [selectedDirectorate, setSelectedDirectorate] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState<TableSort | null>(null)
  const pageSize = 10
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Unit | null>(null)
  const [form, setForm] = useState({ name: '', org_type: 'directorate', governorate: '', parent_id: '', is_active: true })
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)

  async function load() {
    try {
      const [tree, provinces] = await Promise.all([
        apiClient.get<Unit[]>('/api/ministry/facilities/'),
        apiClient.get<Governorate[]>('/api/ministry/governorates/'),
      ])
      setUnits(flatten(tree.data))
      setGovernorates(provinces.data)
    } catch { setError('تعذر تحميل الهيكل الإداري. أعد المحاولة.') }
  }
  useEffect(() => { void load() }, [])

  function edit(unit?: Unit, type = 'directorate', parent?: Unit) {
    setEditing(unit ?? null)
    setForm(unit ? {
      name: unit.name, org_type: unit.org_type, governorate: unit.governorate,
      parent_id: unit.parent_id ? String(unit.parent_id) : '', is_active: unit.status === 'active',
    } : { name: '', org_type: type, governorate: parent?.governorate || filter, parent_id: parent ? String(parent.id) : '', is_active: true })
    setError('')
    setSuccess('')
    setOpen(true)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving || !form.name.trim()) return
    const type = types.find((item) => item.code === form.org_type)
    if (!type) { setError('نوع الجهة الإدارية غير متاح.'); return }
    setSaving(true)
    setError('')
    try {
      const payload = {
        ...form, governorate: inheritedGovernorate || form.governorate, name: form.name.trim(), parent_id: form.parent_id ? Number(form.parent_id) : null,
        enabled_modules: editing && editing.org_type === form.org_type
          ? editing.enabled_modules : { ...type.default_modules },
      }
      if (editing) await apiClient.patch('/api/ministry/facilities/' + editing.id + '/', payload)
      else await apiClient.post('/api/ministry/facilities/', payload)
      setOpen(false)
      setSuccess('تم حفظ الجهة الإدارية.')
      await load()
    } catch { setError('تعذر الحفظ. تحقق من المحافظة والجهة الأم والبيانات المدخلة.') }
    finally { setSaving(false) }
  }

  const administrativeUnits = units.filter((unit) => ['directorate', 'district'].includes(unit.org_type))
  const directorate = units.find((unit) => unit.id === selectedDirectorate)
  function belongsToDirectorate(unit: Unit, id: number) {
    const visited = new Set<number>()
    let parentId = unit.parent_id
    while (parentId !== null && !visited.has(parentId)) {
      if (parentId === id) return true
      visited.add(parentId)
      parentId = units.find((parent) => parent.id === parentId)?.parent_id ?? null
    }
    return false
  }
  const visible = administrativeUnits.filter((unit) => {
    const kind = directorate || section === 'districts' ? 'district' : 'directorate'
    return unit.org_type === kind &&
      (!directorate || belongsToDirectorate(unit, directorate.id)) &&
      (!filter || unit.governorate === filter) &&
      (unit.name + ' ' + unit.governorate).toLocaleLowerCase('ar').includes(search.trim().toLocaleLowerCase('ar'))
  })
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const parentName = (unit: Unit) => units.find((parent) => parent.id === unit.parent_id)?.name ?? '—'
  const sortedUnits = sortTableRows(visible, sort, (unit) => [unit.name, unit.governorate, parentName(unit), unit.status])
  const pagedUnits = sortedUnits.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  function changeSection(next: 'directorates' | 'districts') {
    setSection(next)
    setSelectedDirectorate(null)
    setSearch('')
    setFilter('')
    setPage(1)
    setSort(null)
  }
  const parents = units.filter((unit) => unit.status === 'active' && unit.id !== editing?.id &&
    (!editing || !belongsToDirectorate(unit, editing.id)) &&
    (form.org_type === 'district' ? ['directorate', 'district'].includes(unit.org_type) : unit.org_type === 'hq') &&
    (!unit.governorate || !form.governorate || unit.governorate === form.governorate))
  const inheritedGovernorate = units.find((unit) => String(unit.id) === form.parent_id)?.governorate || ''

  return <div dir="rtl" className="space-y-5">
    <PageHeader eyebrow="الهيكل الإداري" title="المديريات والمناطق الصحية"
      description="أنشئ المديريات والمناطق الصحية واربطها بالمحافظات والجهات الأم."
      action={directorate
        ? <PrimaryButton onClick={() => edit(undefined, 'district', directorate)}><Plus size={16} />إضافة منطقة للمديرية</PrimaryButton>
        : <PrimaryButton onClick={() => edit(undefined, section === 'directorates' ? 'directorate' : 'district')}><Plus size={16} />{section === 'directorates' ? 'إضافة مديرية' : 'إضافة منطقة صحية'}</PrimaryButton>} />
    {error && !open && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    <Panel title={directorate ? directorate.name : 'الجهات الإدارية'}>
      {directorate ? <button type="button" className="mb-4 inline-flex items-center gap-2 text-sm text-teal-700" onClick={() => { setSelectedDirectorate(null); setSearch(''); setPage(1) }}><ArrowRight size={16} />العودة للمديريات</button>
        : <div className="mb-5 flex gap-2 border-b border-slate-200 pb-3">
          <button type="button" onClick={() => changeSection('directorates')} className={'rounded-xl px-4 py-2 text-sm font-semibold ' + (section === 'directorates' ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700')}>المديريات</button>
          <button type="button" onClick={() => changeSection('districts')} className={'rounded-xl px-4 py-2 text-sm font-semibold ' + (section === 'districts' ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700')}>المناطق الصحية</button>
        </div>}
      <div className="mb-4 flex flex-wrap items-end gap-3">
      <label className="min-w-52 flex-1 text-sm font-medium">البحث
        <div className="relative mt-2"><Search size={16} className="absolute right-3 top-3 text-slate-400" />
          <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} placeholder="ابحث بالاسم أو المحافظة" className="h-11 w-full rounded-xl border pr-9 pl-3" />
        </div>
      </label>
      {!directorate && <label className="block text-sm font-medium">تصفية حسب المحافظة
        <ModernSelect value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1) }} className="mt-2 block h-11 rounded-xl border bg-white px-3">
          <option value="">جميع المحافظات</option>{governorates.map((item) => <option key={item.id}>{item.name}</option>)}
        </ModernSelect>
      </label>}
      </div>
      {directorate && <h3 className="mb-2 font-semibold">المناطق التابعة للمديرية</h3>}
      <div className="overflow-x-auto rounded-2xl">
        <DataTable sortableColumns={[0, 1, 2, 3]} sort={sort} onSortChange={(next) => { setSort(next); setPage(1) }}
          className="min-w-[700px] text-sm">
          <thead><tr><th>الجهة الإدارية</th><th>المحافظة</th><th>الجهة الأم</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
          <tbody>{pagedUnits.map((unit) => <tr key={unit.id}>
            <td><div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-teal-100 bg-teal-50 text-teal-700">
                {unit.org_type === 'directorate' ? <Building2 size={20} /> : <MapPin size={20} />}</span>
              <div><p className="font-bold text-slate-800">{unit.name}</p><p className="mt-1 text-xs text-slate-500">{unit.org_type === 'directorate' ? 'مديرية صحة' : 'منطقة صحية'}</p></div>
            </div></td>
            <td className="text-slate-600">{unit.governorate || '—'}</td>
            <td className="text-slate-600">{parentName(unit)}</td>
            <td><StatusBadge value={unit.status} /></td>
            <td><div className="flex items-center gap-2">
              {unit.org_type === 'directorate' && <TableAction action="regions" onClick={() => { setSelectedDirectorate(unit.id); setSearch(''); setFilter(''); setPage(1); setSort(null) }} />}
              <TableAction action="edit" label={`تعديل ${unit.name}`} onClick={() => edit(unit)} />
              <FacilityLifecycleActions facility={unit} onChanged={() => { setSelectedDirectorate(null); void load() }} />
            </div></td>
          </tr>)}</tbody>
        </DataTable>
      </div>
      {visible.length === 0 && <p className="py-6 text-center text-sm text-slate-500">لا توجد جهات إدارية ضمن هذا الاختيار.</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-sm">
        <span className="text-slate-500">الصفحة {currentPage.toLocaleString('ar')} من {pageCount.toLocaleString('ar')} · {visible.length.toLocaleString('ar')} نتيجة</span>
        <div className="flex gap-2">
          <SecondaryButton disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>السابق</SecondaryButton>
          <SecondaryButton disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>التالي</SecondaryButton>
        </div>
      </div>
    </Panel>
    {open && <Modal title={editing ? 'تعديل الجهة الإدارية' : 'إضافة جهة إدارية'} onClose={() => { if (!saving) setOpen(false) }}>
      <form onSubmit={save} className="space-y-4">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <label className="block text-sm font-semibold">نوع الجهة
          <ModernSelect value={form.org_type} onChange={(event) => setForm({ ...form, org_type: event.target.value, parent_id: '' })} className="mt-2 h-11 w-full rounded-xl border bg-white px-3">
            <option value="directorate">مديرية صحة</option><option value="district">منطقة صحية</option>
          </ModernSelect>
        </label>
        {editing && editing.org_type !== form.org_type && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">عند تغيير النوع ستُطبّق مكوّنات النوع الجديد الافتراضية. حدد الجهة الأم المناسبة قبل الحفظ.</p>}
        <label className="block text-sm font-semibold">اسم الجهة<input required maxLength={255} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="مثل مديرية صحة دمشق" className="mt-2 h-11 w-full rounded-xl border px-3" /></label>
        <label className="block text-sm font-semibold">المحافظة
          <ModernSelect required disabled={Boolean(inheritedGovernorate)} value={inheritedGovernorate || form.governorate} onChange={(event) => setForm({ ...form, governorate: event.target.value, parent_id: '' })} className="mt-2 h-11 w-full rounded-xl border bg-white px-3">
            <option value="">اختر المحافظة</option>{governorates.filter((item) => item.is_active || item.name === form.governorate).map((item) => <option key={item.id}>{item.name}</option>)}
          </ModernSelect>
          {inheritedGovernorate && <span className="mt-1 block text-xs text-slate-500">المحافظة محددة تلقائيًا من الجهة الأم.</span>}
        </label>
        <label className="block text-sm font-semibold">الجهة الأم
          <ModernSelect required={form.org_type === 'district'} value={form.parent_id} onChange={(event) => {
            const parent = units.find((unit) => String(unit.id) === event.target.value)
            setForm({ ...form, parent_id: event.target.value, governorate: parent?.governorate || form.governorate })
          }} className="mt-2 h-11 w-full rounded-xl border bg-white px-3">
            <option value="">{form.org_type === 'district' ? 'اختر المديرية أو المنطقة الأم' : 'المقر الرئيسي أو دون جهة أم'}</option>
            {parents.map((parent) => <option key={parent.id} value={parent.id}>{parent.name}</option>)}
          </ModernSelect>
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={(event) => setForm({ ...form, is_active: event.target.checked })} />الجهة نشطة</label>
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={saving}>حفظ</PrimaryButton><SecondaryButton disabled={saving} onClick={() => setOpen(false)}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
  </div>
}
