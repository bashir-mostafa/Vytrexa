import { TablePagination, useTablePageSize } from '../../components/TablePagination'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { BarChart3, Building2, ChevronDown, Search, ShieldCheck, UserRound, UsersRound, type LucideIcon } from 'lucide-react'
import { apiClient } from '../../api/client'
import { AccessDenied } from '../../components/PermissionGuard'
import { ErrorAlert, Modal, PageHeader, Panel, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import { ScopeSelect } from './ScopeSelect'
import { RecordLifecycleActions } from '../../components/RecordLifecycleActions'

interface Scope {
  id: number
  user: number
  governorate: number
  permissions: Record<string, boolean>
  is_active: boolean
}
interface Options {
  users: { id: number; full_name: string; username: string }[]
  governorates: { id: number; name: string; is_active: boolean }[]
}

const labels: Record<string, string> = {
  'users.view': 'عرض الحسابات',
  'users.manage': 'تعديل الحسابات',
  'users.password.reset': 'إعادة تعيين كلمات المرور',
  'facilities.view': 'عرض المنشآت',
  'facilities.create': 'إضافة منشآت',
  'facilities.update': 'تعديل المنشآت',
  'facilities.delete': 'حذف المنشآت',
  'statistics.view': 'عرض الإحصاءات',
  'managers.view': 'عرض مديري المنشآت',
  'managers.assign': 'تعيين مدير منشأة',
  'managers.revoke': 'سحب دور مدير المنشأة',
  'professionals.view': 'عرض دليل الكوادر',
  'licenses.view': 'عرض التراخيص',
  'licenses.create': 'إضافة ترخيص',
  'licenses.update': 'تعديل بيانات الترخيص',
  'licenses.verify': 'التحقق من الترخيص',
  'licenses.suspend': 'تعليق الترخيص',
  'licenses.revoke': 'إلغاء الترخيص',
  'registry.view': 'عرض الهوية الوطنية',
  'registry.create': 'تسجيل هوية وطنية',
  'registry.update': 'تعديل بيانات الهوية',
  'registry.link': 'ربط الهوية بمنشأة',
}
const permissionGroups: { title: string; icon: LucideIcon; keys: string[] }[] = [
  { title: 'الحسابات', icon: UsersRound, keys: ['users.view', 'users.manage', 'users.password.reset'] },
  { title: 'المنشآت', icon: Building2, keys: ['facilities.view', 'facilities.create', 'facilities.update', 'facilities.delete'] },
  { title: 'مديرو المنشآت', icon: UsersRound, keys: ['managers.view', 'managers.assign', 'managers.revoke'] },
  { title: 'الإحصاءات', icon: BarChart3, keys: ['statistics.view'] },
  { title: 'الكوادر والتراخيص', icon: UsersRound, keys: ['professionals.view', 'licenses.view', 'licenses.create', 'licenses.update', 'licenses.verify', 'licenses.suspend', 'licenses.revoke'] },
  { title: 'الهوية الصحية الوطنية', icon: ShieldCheck, keys: ['registry.view', 'registry.create', 'registry.update', 'registry.link'] },
]
const blank = () => ({ user: '', governorate: '', permissions: {} as Record<string, boolean>, is_active: true })

function ToggleTrack({ active }: { active: boolean }) {
  return <span aria-hidden="true" className={`flex h-6 w-11 shrink-0 items-center rounded-full p-1 transition-colors ${active ? 'justify-end bg-teal-700' : 'justify-start bg-slate-300'}`}>
    <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
  </span>
}

function PermissionPicker({ permissions, onChange }: { permissions: Record<string, boolean>; onChange: (permissions: Record<string, boolean>) => void }) {
  const count = Object.values(permissions).filter(Boolean).length
  return <fieldset className="space-y-4">
    <legend className="mb-2 text-base font-bold text-slate-900">صلاحيات المحافظة</legend>
    <div className="flex items-center justify-between gap-2 rounded-xl bg-teal-50 px-3 py-2 text-sm text-teal-900">
      <span className="flex items-center gap-2"><ShieldCheck size={17} /> الصلاحيات المحددة</span>
      <span className="rounded-full bg-white px-2.5 py-0.5 font-bold">{count}</span>
    </div>
    {permissionGroups.map(({ title, icon: Icon, keys }) => <section key={title} className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-700"><Icon size={17} className="text-teal-700" />{title}</h3>
      <div className="grid gap-2 sm:grid-cols-2">{keys.map((key) => {
        const active = permissions[key] === true
        return <button key={key} type="button" role="switch" aria-checked={active}
  onClick={() => {
    const next = { ...permissions, [key]: !active }
    if (!active && key === 'users.password.reset') next['users.manage'] = next['users.view'] = true
    if (!active && key === 'users.manage') next['users.view'] = true
    if (active && key === 'users.view') { next['users.manage'] = false; next['users.password.reset'] = false }
    if (active && key === 'users.manage') next['users.password.reset'] = false
    onChange(next)
  }}
          className={`flex min-h-14 items-center justify-between gap-3 rounded-xl border px-3 py-3 text-right text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${active ? 'border-teal-300 bg-teal-50 text-teal-900' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
          <span>{labels[key]}</span><ToggleTrack active={active} />
        </button>
      })}</div>
    </section>)}
    <p className="text-xs text-slate-500">للوصول إلى إدارة المديرين من تفاصيل المنشأة، فعّل «عرض المنشآت» أيضًا.</p>
  </fieldset>
}

export function MinistryScopePage() {
  const { is_superuser } = useAuth()
  const [options, setOptions] = useState<Options>({ users: [], governorates: [] })
  const [rows, setRows] = useState<Scope[]>([])
  const [form, setForm] = useState(blank)
  const [editing, setEditing] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [governorateFilter, setGovernorateFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sort, setSort] = useState('name-asc')
  const [expanded, setExpanded] = useState<number[]>([])
  const [page, setPage] = useState(1)
  const { pageSize, changePageSize } = useTablePageSize(() => setPage(1))

  const governorateNames = useMemo(() => new Map(options.governorates.map((item) => [item.id, item])), [options.governorates])
  const groups = useMemo(() => {
    const users = new Map(options.users.map((user) => [user.id, { ...user, scopes: [] as Scope[] }]))
    for (const row of rows) {
      if (!users.has(row.user)) users.set(row.user, { id: row.user, full_name: 'موظف غير متاح', username: '', scopes: [] })
      users.get(row.user)!.scopes.push(row)
    }
    return [...users.values()].map((user) => ({
      ...user,
      scopes: [...user.scopes].sort((a, b) => (governorateNames.get(a.governorate)?.name ?? '').localeCompare(governorateNames.get(b.governorate)?.name ?? '', 'ar')),
    }))
  }, [options.users, rows, governorateNames])
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('ar')
    return groups.filter((user) => {
      const scopes = user.scopes.filter((row) =>
        (!governorateFilter || String(row.governorate) === governorateFilter) &&
        (statusFilter === 'all' || (statusFilter === 'active' ? row.is_active && governorateNames.get(row.governorate)?.is_active : !row.is_active || !governorateNames.get(row.governorate)?.is_active)),
      )
      if ((governorateFilter || statusFilter !== 'all') && scopes.length === 0) return false
      return !term || [user.full_name, user.username, ...scopes.map((row) => governorateNames.get(row.governorate)?.name ?? '')]
        .some((value) => value.toLocaleLowerCase('ar').includes(term))
    }).sort((a, b) => {
      const byName = (a.full_name || a.username).localeCompare(b.full_name || b.username, 'ar')
      return sort === 'name-desc' ? -byName : sort === 'count' ? b.scopes.length - a.scopes.length || byName : byName
    })
  }, [groups, query, governorateFilter, statusFilter, sort, governorateNames])
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  async function load() {
    try {
      const [choices, scopes] = await Promise.all([
        apiClient.get<Options>('/api/ministry/governorate-scope-options/'),
        apiClient.get<Scope[]>('/api/ministry/governorate-scopes/'),
      ])
      setOptions(choices.data)
      setRows(scopes.data)
    } catch { setError('تعذر تحميل نطاقات الصلاحيات.') }
  }
  useEffect(() => { if (is_superuser) void load() }, [is_superuser])
  if (!is_superuser) return <AccessDenied />

  function edit(row?: Scope, userId?: number) {
    setEditing(row?.id ?? null)
    setForm(row ? { user: String(row.user), governorate: String(row.governorate), permissions: { ...row.permissions }, is_active: row.is_active } : { ...blank(), user: userId ? String(userId) : '' })
    setError('')
    setSuccess('')
    setOpen(true)
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    try {
      const payload = { ...form, user: Number(form.user), governorate: Number(form.governorate) }
      if (editing === null) await apiClient.post('/api/ministry/governorate-scopes/', payload)
      else await apiClient.patch('/api/ministry/governorate-scopes/' + editing + '/', payload)
      setOpen(false)
      setSuccess('تم حفظ نطاق الصلاحيات.')
      await load()
    } catch { setError('تعذر الحفظ. تحقق من عدم تكرار الموظف والمحافظة ومن البيانات المختارة.') }
    finally { setSaving(false) }
  }

  return <div dir="rtl" className="space-y-5">
    <PageHeader eyebrow="إدارة الوزارة" title="نطاقات صلاحيات المحافظات" description="حدد لكل موظف المحافظات والعمليات المسموحة في كل محافظة."
      action={<PrimaryButton onClick={() => edit()}>إضافة نطاق</PrimaryButton>} />
    {error && !open && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    <Panel title="الموظفون ونطاقات الصلاحيات">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <label className="text-sm font-semibold">البحث
          <div className="relative mt-1.5"><Search size={16} className="absolute right-3 top-3 text-slate-400" />
            <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1) }} placeholder="اسم الموظف أو المحافظة" className="h-10 w-full rounded-lg border bg-white pr-9 pl-3 font-normal" />
          </div>
        </label>
        <ScopeSelect label="المحافظة" placeholder="كل المحافظات" value={governorateFilter}
          onChange={(value) => { setGovernorateFilter(value); setPage(1) }}
          options={[{ value: '', label: 'كل المحافظات' }, ...[...options.governorates].sort((a, b) => a.name.localeCompare(b.name, 'ar')).map((item) => ({ value: String(item.id), label: item.name }))]} />
        <ScopeSelect label="حالة النطاق" placeholder="كل الحالات" value={statusFilter} searchable={false}
          onChange={(value) => { setStatusFilter(value); setPage(1) }}
          options={[{ value: 'all', label: 'كل الحالات' }, { value: 'active', label: 'نشط' }, { value: 'inactive', label: 'معطّل' }]} />
        <ScopeSelect label="الفرز" placeholder="اختر الفرز" value={sort} searchable={false}
          onChange={(value) => { setSort(value); setPage(1) }}
          options={[{ value: 'name-asc', label: 'الاسم تصاعديًا' }, { value: 'name-desc', label: 'الاسم تنازليًا' }, { value: 'count', label: 'عدد المحافظات' }]} />
      </div>
      <p className="mt-4 text-xs text-slate-500">عدد الموظفين المعروضين {filtered.length}</p>
      <div className="mt-3 space-y-3">
        {visible.length === 0 && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-slate-500">لا توجد نتائج مطابقة.</p>}
        {visible.map((user) => {
          const isExpanded = expanded.includes(user.id)
          const shownScopes = user.scopes.filter((row) =>
            (!governorateFilter || String(row.governorate) === governorateFilter) &&
            (statusFilter === 'all' || (statusFilter === 'active' ? row.is_active && governorateNames.get(row.governorate)?.is_active : !row.is_active || !governorateNames.get(row.governorate)?.is_active)),
          )
          return <article key={user.id} className="overflow-hidden rounded-xl border border-slate-200">
            <button type="button" aria-expanded={isExpanded} onClick={() => setExpanded((current) => isExpanded ? current.filter((id) => id !== user.id) : [...current, user.id])}
              className="flex w-full items-center gap-3 bg-slate-50 p-4 text-right hover:bg-slate-100">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-teal-100 text-teal-800"><UserRound size={20} /></span>
              <span className="flex-1"><span className="block font-semibold text-slate-900">{user.full_name || user.username}</span>
                <span className="mt-1 block text-xs text-slate-500">{user.scopes.length} محافظة مرتبطة</span></span>
              <ChevronDown size={18} className={isExpanded ? 'rotate-180 text-slate-500' : 'text-slate-500'} />
            </button>
            {isExpanded && <div className="space-y-3 p-4">
              {shownScopes.length === 0 && <p className="text-sm text-slate-500">لم تُضف نطاقات لهذا الموظف بعد.</p>}
              {shownScopes.map((row) => {
                const governorate = governorateNames.get(row.governorate)
                const active = row.is_active && governorate?.is_active
                return <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-100 p-3">
                  <div><p className="font-semibold">{governorate?.name ?? 'محافظة غير متاحة'} <span className={`ms-1 text-xs ${active ? 'text-emerald-700' : 'text-amber-700'}`}>{active ? 'نشط' : 'معطّل'}</span></p>
                    <p className="mt-1 text-sm text-slate-500">{Object.keys(labels).filter((key) => row.permissions[key]).map((key) => labels[key]).join('، ') || 'دون صلاحيات'}</p>
                    {governorate?.is_active === false && <p className="mt-1 text-xs text-amber-700">المحافظة معطّلة في سجل المحافظات.</p>}
                  </div><div className="flex items-center gap-2"><SecondaryButton onClick={() => edit(row)}>تعديل</SecondaryButton>
                    <RecordLifecycleActions name={governorate?.name ?? 'نطاق المحافظة'} active={row.is_active} canToggle canDelete
                      onToggle={() => apiClient.patch(`/api/ministry/governorate-scopes/${row.id}/`, { is_active: !row.is_active })}
                      onDelete={() => apiClient.delete(`/api/ministry/governorate-scopes/${row.id}/`)} onChanged={() => void load()} />
                  </div>
                </div>
              })}
              <SecondaryButton onClick={() => edit(undefined, user.id)}>إضافة محافظة</SecondaryButton>
            </div>}
          </article>
        })}
      </div>
        <TablePagination page={currentPage} total={filtered.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={changePageSize} />
    </Panel>
    {open && <Modal title="نطاق صلاحيات المحافظة" onClose={() => { if (!saving) setOpen(false) }}>
      <form onSubmit={save} className="space-y-4">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <ScopeSelect label="الموظف" placeholder="اختر الموظف" required disabled={editing !== null} value={form.user}
          options={options.users.map((user) => ({ value: String(user.id), label: user.full_name || user.username })).sort((a, b) => a.label.localeCompare(b.label, 'ar'))}
          onChange={(user) => setForm({ ...form, user, governorate: '' })} />
        <ScopeSelect label="المحافظة" placeholder="اختر المحافظة" required disabled={editing !== null} value={form.governorate}
          onChange={(governorate) => setForm({ ...form, governorate })}
          options={[...options.governorates].sort((a, b) => a.name.localeCompare(b.name, 'ar')).map((item) => {
            const assigned = editing === null && rows.some((row) => row.user === Number(form.user) && row.governorate === item.id)
            return { value: String(item.id), label: item.name + (!item.is_active ? ' (معطّلة)' : assigned ? ' (مضافة)' : ''), disabled: !item.is_active || assigned }
          })} />
        <PermissionPicker permissions={form.permissions} onChange={(permissions) => setForm({ ...form, permissions })} />
        <button type="button" role="switch" aria-checked={form.is_active} onClick={() => setForm({ ...form, is_active: !form.is_active })}
          className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm font-semibold text-slate-700">
          <span>تفعيل نطاق المحافظة</span><ToggleTrack active={form.is_active} />
        </button>
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={saving}>حفظ</PrimaryButton><SecondaryButton disabled={saving} onClick={() => setOpen(false)}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
  </div>
}
