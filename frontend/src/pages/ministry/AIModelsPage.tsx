import { useCallback, useEffect, useState } from 'react'
import { ArrowLeftRight, BrainCircuit, Download, Pause, Play, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { downloadBytes, downloadLabels, downloadPercent, formatModelBytes, useModelDownloads } from '../../hooks/useModelDownloads'
import { SearchInput } from '../../components/forms/SearchInput'
import { ConfirmationDialog, ErrorAlert, LoadingState, PageHeader, Panel, SuccessAlert } from '../../components/OperationalUI'
import { DataTable } from '../../components/tables/DataTable'
import { useAuth } from '../../context/AuthContext'

interface Model { name: string; size: number | null; modified_at: string | null }
interface ModelList { active_model: string; service_available: boolean; models: Model[] }

const canonical = (name: string) => name.split('/').at(-1)?.includes(':') ? name : name + ':latest'
const suggestions = [
  'qwen3:4b', 'qwen3:8b', 'qwen3:14b', 'qwen3:32b',
  'gemma3:1b', 'gemma3:4b', 'gemma3:12b', 'gemma3:27b',
  'llama3.2:1b', 'llama3.2:3b', 'llama3.1:8b', 'deepseek-r1:8b', 'deepseek-r1:14b',
]
type Action = { name: string; operation: 'select' | 'delete' }

export function AIModelsPage() {
  const { hasPermission } = useAuth()
  const canSelect = hasPermission('ai_models.select')
  const canManage = hasPermission('ai_models.manage')
  const [data, setData] = useState<ModelList | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'all' | 'installed' | 'suggested'>('all')
  const [newName, setNewName] = useState('')
  const [adding, setAdding] = useState(false)
  const [pendingAction, setPendingAction] = useState<Action | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [downloadRevision, setDownloadRevision] = useState(0)

  const load = useCallback(async () => {
    try {
      const { data: models } = await apiClient.get<ModelList>('/api/ai/models/')
      setData(models)
    } catch (failure) { setError(getApiErrorMessage(failure)) }
  }, [])
  const downloads = useModelDownloads(downloadRevision, () => void load())
  useEffect(() => { void load() }, [load])

  async function changeModel(action: Action) {
    setPendingAction(null)
    setBusy(true); setError(''); setSuccess('')
    try {
      await apiClient.post(`/api/ai/models/${action.operation}/`, { model: action.name })
      setSuccess(action.operation === 'select' ? 'تم تغيير النموذج الفعّال.' : 'تم حذف النموذج.')
      await load()
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(false) }
  }

  async function download(name: string) {
    const trimmed = name.trim()
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(trimmed) || trimmed.includes('..')) {
      setError('اسم النموذج غير صالح.')
      return
    }
    setBusy(true); setError(''); setSuccess('')
    try {
      await apiClient.post('/api/ai/models/downloads/', { model: trimmed })
      setDownloadRevision((revision) => revision + 1)
      setNewName(''); setAdding(false)
      setSuccess('تم تسجيل طلب التنزيل. تابع تقدمه في جدول طلبات التنزيل.')
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(false) }
  }

  const installed = data?.models ?? []
  const requestedNames = downloads.downloads.filter((item) => item.status !== 'complete').map((item) => item.name)
  const availableNames = [...new Set([...suggestions, ...requestedNames])]
  const suggested = availableNames.filter((name) => !installed.some((model) => canonical(model.name) === canonical(name)))
    .map((name): Model => ({ name, size: null, modified_at: null }))
  const rows = [
    ...(filter === 'suggested' ? [] : installed.map((model) => ({ ...model, installed: true }))),
    ...(filter === 'installed' ? [] : suggested.map((model) => ({ ...model, installed: false }))),
  ].filter((model) => model.name.toLowerCase().includes(search.trim().toLowerCase()))

  return <div className="space-y-5" dir="rtl">
    <PageHeader eyebrow="الذكاء الاصطناعي" title="إدارة النماذج" description="إدارة نماذج Ollama وتحديد النموذج المستخدم في التلخيص." />
    {error && <ErrorAlert>{error}</ErrorAlert>}
    {downloads.error && <ErrorAlert>{downloads.error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    {!data && !error && <LoadingState label="جارٍ تحميل النماذج…" />}
    {data && <>
      <div className="flex items-center gap-3 rounded-xl border border-teal-100 bg-teal-50 p-4 text-teal-900">
        <BrainCircuit size={22} />
        <div><p className="text-xs">النموذج الفعّال</p><p dir="ltr" className="font-semibold">{data.active_model}</p></div>
      </div>
      {!data.service_available && <ErrorAlert>تعذر الاتصال بخدمة Ollama. تحقق من تشغيل الحاوية.</ErrorAlert>}
      <Panel title="جدول النماذج" description="فعّل نموذجًا مثبتًا أو احذفه أو اطلب تنزيل نموذج من الجدول."
        action={<div className="flex flex-wrap gap-2">
          {canManage && <button type="button" disabled={busy} onClick={() => setAdding(!adding)}
            className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-2 text-sm font-semibold text-white"><Plus size={16} /> إضافة نموذج</button>}
          <button type="button" onClick={() => void load()} disabled={busy} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm"><RefreshCw size={16} /> تحديث</button>
        </div>}>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <SearchInput className="min-w-0 flex-1" placeholder="البحث باسم النموذج" value={search} onChange={(event) => setSearch(event.target.value)} />
          <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
            {([['all', 'الكل'], ['installed', 'المثبتة'], ['suggested', 'المقترحة']] as const).map(([key, label]) =>
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
                className={`rounded-lg px-3 py-1.5 text-sm ${filter === key ? 'bg-white font-semibold text-teal-800 shadow-sm' : 'text-slate-600'}`}>{label}</button>)}
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <DataTable sortableColumns={[0, 1, 2, 3]} className="min-w-[650px] text-sm">
              {canManage && adding && <caption className="bg-teal-50 p-3 text-start">
                <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void download(newName) }}>
                  <input dir="ltr" required value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="model:tag"
                    aria-label="اسم النموذج الجديد" className="min-w-0 flex-1 rounded-lg border px-3 py-2" />
                  <button type="submit" disabled={busy || !newName.trim()} className="rounded-lg bg-teal-700 px-3 py-2 text-white disabled:opacity-50">طلب التنزيل</button>
                  <button type="button" onClick={() => setAdding(false)} className="rounded-lg border px-3 py-2">إلغاء</button>
                </form>
              </caption>}
            <thead><tr><th>النموذج</th><th>الحجم</th><th>آخر تعديل</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
            <tbody>
              {rows.map((model) => {
                const active = model.installed && canonical(model.name) === canonical(data.active_model)
                const request = downloads.downloads.find((item) => canonical(item.name) === canonical(model.name))
                const pending = request && request.status !== 'complete' ? request : undefined
                const percent = pending ? downloadPercent(pending) : null
                const bytes = pending ? downloadBytes(pending) : null
                const downloading = pending?.status === 'running'
                return <tr key={model.name}>
                  <td dir="ltr" className="font-semibold text-slate-900">{model.name}</td>
                  <td data-sort={model.size ?? bytes?.total ?? -1}>
                    {model.installed ? <span dir="ltr">{formatModelBytes(model.size)}</span>
                      : bytes?.total ? <div><span dir="ltr">{formatModelBytes(bytes.total)}</span>
                        <p className="text-xs text-slate-500">حجم الطبقات المعروفة</p></div>
                        : <span className="text-xs text-slate-500">غير معروف بعد</span>}
                  </td>
                  <td data-sort={model.modified_at ?? ''}>{model.modified_at && !Number.isNaN(Date.parse(model.modified_at))
                    ? new Intl.DateTimeFormat('ar-SY', { dateStyle: 'medium' }).format(new Date(model.modified_at)) : '—'}</td>
                  <td className="min-w-36">
                    {pending ? <div className="space-y-1">
                      <p className="text-xs font-semibold text-teal-800">{downloadLabels[pending.status]}</p>
                      <div role="progressbar" aria-label="تقدم التنزيل" aria-valuenow={percent ?? undefined} aria-valuemin={0} aria-valuemax={100}
                        className="h-2 overflow-hidden rounded-full bg-teal-100">
                        <div className="h-full rounded-full bg-teal-700 transition-all" style={{ width: (percent ?? 0) + '%' }} />
                      </div>
                      <p className="text-xs text-slate-500">{percent === null ? 'بانتظار الحجم' : percent + '٪ من الطبقات المعروفة'}</p>
                      {bytes && bytes.total > 0 && <p dir="ltr" className="text-xs text-slate-500">{formatModelBytes(bytes.completed)} / {formatModelBytes(bytes.total)}</p>}
                      {pending.message && <p className="text-xs text-rose-700">{pending.message}</p>}
                    </div> : active ? <span className="rounded-lg bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-800">فعّال</span> : model.installed ? 'مثبّت' : 'مقترح'}
                  </td>
                  <td><div className="flex flex-wrap gap-2">
                    {pending && canManage && <>
                      {downloading ? <button type="button" disabled={downloads.busy !== null} onClick={() => void downloads.control(pending.id, 'pause')}
                        className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs"><Pause size={14} /> إيقاف مؤقت</button>
                        : <button type="button" disabled={downloads.busy !== null} onClick={() => void downloads.control(pending.id, 'resume')}
                          className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs"><Play size={14} /> استئناف</button>}
                      {['running', 'paused'].includes(pending.status) && <button type="button" disabled={downloads.busy !== null}
                        onClick={() => void downloads.control(pending.id, 'cancel')} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs"><X size={14} /> إلغاء</button>}
                    </>}
                    {model.installed && canSelect && !active && <button type="button" disabled={busy || downloading || !data.service_available}
                      className="inline-flex items-center gap-1 rounded-lg border border-teal-200 px-2 py-1.5 text-xs font-semibold text-teal-800 disabled:opacity-50"
                      onClick={() => setPendingAction({ name: model.name, operation: 'select' })}><ArrowLeftRight size={14} /> تبديل إليه</button>}
                    {model.installed && canManage && <button type="button" disabled={busy || active || downloading || !data.service_available}
                      title={active ? 'فعّل نموذجًا آخر أولًا' : 'حذف النموذج'}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1.5 text-xs font-semibold text-rose-700 disabled:opacity-40"
                      onClick={() => setPendingAction({ name: model.name, operation: 'delete' })}><Trash2 size={14} /> حذف</button>}
                    {!model.installed && canManage && !pending && <button type="button" disabled={busy}
                      className="inline-flex items-center gap-1 rounded-lg border border-teal-200 px-2 py-1.5 text-xs font-semibold text-teal-800 disabled:opacity-50"
                      onClick={() => void download(model.name)}><Download size={14} /> تنزيل</button>}
                  </div></td>
                </tr>
              })}
              {rows.length === 0 && <tr><td colSpan={5} className="text-center text-slate-500">لا توجد نماذج مطابقة.</td></tr>}
            </tbody>
          </DataTable>
        </div>
        {canManage && <p className="mt-3 text-xs text-slate-500">لحذف النموذج الفعّال، بدّل إلى نموذج مثبت آخر أولًا.</p>}
      </Panel>
    </>}
    {pendingAction && <ConfirmationDialog title={pendingAction.operation === 'select' ? 'تغيير النموذج الفعّال' : 'حذف النموذج'}
      message={pendingAction.operation === 'select' ? `تفعيل ${pendingAction.name} لاستخدامه في التلخيص؟` : `حذف ${pendingAction.name} من Ollama؟`}
      confirmLabel={pendingAction.operation === 'select' ? 'تفعيل' : 'حذف'} onClose={() => setPendingAction(null)}
      onConfirm={() => void changeModel(pendingAction)} />}
  </div>
}
