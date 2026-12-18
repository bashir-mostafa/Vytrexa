import { useCallback, useEffect, useRef, useState } from 'react'
import { BrainCircuit, Download, Trash2 } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { getTokens } from '../../api/tokenStore'
import { useAuth } from '../../context/AuthContext'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { ErrorAlert, PageHeader, Panel, SuccessAlert } from '../../components/OperationalUI'

interface Model { name: string; size: number | null; modified_at: string | null }
interface ModelList { active_model: string; service_available: boolean; models: Model[] }
interface AccessUser { id: number; name: string; email: string; permissions: Record<string, boolean> }
interface AccessList { permissions: string[]; users: AccessUser[] }
interface PullEvent { status?: string; error?: string; total?: number; completed?: number }

const permissionLabels: Record<string, string> = {
  'ai_models.view': 'عرض النماذج',
  'ai_models.select': 'تغيير النموذج الفعّال',
  'ai_models.manage': 'تنزيل النماذج وحذفها',
}
const canonical = (name: string) => name.split('/').at(-1)?.includes(':') ? name : name + ':latest'
const sizeLabel = (size: number | null) => typeof size === 'number' ? (size / 1e9).toFixed(2) + ' GB' : 'غير معروف'

export function AIModelsPage() {
  const { hasPermission, is_superuser } = useAuth()
  const canSelect = hasPermission('ai_models.select')
  const canManage = hasPermission('ai_models.manage')
  const [data, setData] = useState<ModelList | null>(null)
  const [access, setAccess] = useState<AccessList | null>(null)
  const [selectedUser, setSelectedUser] = useState('')
  const [permissions, setPermissions] = useState<Record<string, boolean>>({})
  const [modelName, setModelName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [progress, setProgress] = useState('')
  const pullController = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    try {
      const { data: models } = await apiClient.get<ModelList>('/api/ai/models/')
      setData(models)
      if (is_superuser) {
        const { data: grants } = await apiClient.get<AccessList>('/api/ai/models/access/')
        setAccess(grants)
      }
    } catch (failure) { setError(getApiErrorMessage(failure)) }
  }, [is_superuser])
  useEffect(() => {
    void load()
    return () => pullController.current?.abort()
  }, [load])

  async function changeModel(name: string, operation: 'select' | 'delete') {
    if (operation === 'delete' && !window.confirm(`حذف النموذج ${name} من Ollama؟`)) return
    setBusy(true); setError(''); setSuccess('')
    try {
      await apiClient.post(`/api/ai/models/${operation}/`, { model: name })
      setSuccess(operation === 'select' ? 'تم تغيير النموذج الفعّال.' : 'تم حذف النموذج.')
      await load()
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(false) }
  }

  async function pullModel() {
    const name = modelName.trim()
    if (!name) return
    setBusy(true); setError(''); setSuccess(''); setProgress('جارٍ بدء التنزيل…')
    const controller = new AbortController()
    pullController.current = controller
    try {
      const base = (apiClient.defaults.baseURL ?? '').replace(/\/$/, '')
      const token = getTokens().access
      const response = await fetch(`${base}/api/ai/models/pull/`, {
        method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ model: name }),
      })
      if (!response.ok || !response.body) throw new Error('تعذر بدء تنزيل النموذج. تحقق من الاسم والصلاحيات.')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let completed = false
      function processLine(line: string) {
        if (!line.trim()) return
        const event = JSON.parse(line) as PullEvent
        if (event.error) throw new Error(event.error)
        if (event.status === 'success') completed = true
        const percent = event.total && event.completed !== undefined
          ? ` · ${Math.round(event.completed / event.total * 100)}٪` : ''
        setProgress(`${event.status ?? 'جارٍ التنزيل'}${percent}`)
      }
      while (true) {
        const { value, done } = await reader.read()
        buffer += decoder.decode(value, { stream: !done })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        lines.forEach(processLine)
        if (done) break
      }
      if (buffer.trim()) processLine(buffer)
      if (!completed) throw new Error('انقطع التنزيل قبل اكتماله. يمكنك إعادة المحاولة.')
      setSuccess('اكتمل تنزيل النموذج. يمكنك تفعيله من القائمة.')
      setModelName('')
      await load()
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'تعذر تنزيل النموذج.')
    } finally { pullController.current = null; setBusy(false); setProgress('') }
  }

  async function saveAccess() {
    if (!selectedUser) return
    setBusy(true); setError(''); setSuccess('')
    try {
      await apiClient.patch('/api/ai/models/access/', { user_id: Number(selectedUser), permissions })
      setSuccess('تم حفظ صلاحيات الحساب.')
      await load()
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(false) }
  }

  return <div className="space-y-5">
    <PageHeader eyebrow="الذكاء الاصطناعي" title="إدارة النماذج"
      description="إدارة نماذج Ollama واختيار النموذج المستخدم في التلخيص." />
    {error && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    {!data && <p className="text-sm text-slate-500">جارٍ تحميل النماذج…</p>}
    {data && <>
      <div className="flex items-center gap-3 rounded-xl border border-teal-100 bg-teal-50 p-4 text-teal-900">
        <BrainCircuit size={22} />
        <div><p className="text-xs">النموذج الفعّال</p><p dir="ltr" className="font-semibold">{data.active_model}</p></div>
      </div>
      {!data.service_available && <ErrorAlert>تعذر الاتصال بخدمة Ollama. تحقق من تشغيل الحاوية.</ErrorAlert>}
      <Panel title="النماذج المثبتة" action={<button type="button" onClick={() => void load()} className="rounded-lg border px-3 py-2 text-sm">تحديث</button>}>
        <div className="space-y-3">
          {data.models.map((model) => {
            const active = canonical(model.name) === canonical(data.active_model)
            return <article key={model.name} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
              <div><p dir="ltr" className="font-semibold text-slate-900">{model.name}</p><p className="text-xs text-slate-500">{sizeLabel(model.size)}</p></div>
              <div className="flex gap-2">
                {active ? <span className="rounded-lg bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800">فعّال</span>
                  : canSelect && <button type="button" disabled={busy} onClick={() => void changeModel(model.name, 'select')} className="rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">تفعيل</button>}
                {canManage && !active && <button type="button" disabled={busy} onClick={() => void changeModel(model.name, 'delete')} className="rounded-lg border border-rose-200 p-2 text-rose-700 disabled:opacity-50" aria-label="حذف النموذج"><Trash2 size={16} /></button>}
              </div>
            </article>
          })}
          {data.models.length === 0 && <p className="text-sm text-slate-500">لا توجد نماذج مثبتة متاحة للعرض.</p>}
        </div>
      </Panel>
    </>}
    {canManage && <Panel title="تنزيل نموذج" description="أدخل اسم النموذج في Ollama، مثل llama3.2.">
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void pullModel() }}>
        <input dir="ltr" required value={modelName} onChange={(event) => setModelName(event.target.value)} placeholder="llama3.2"
          className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-sm" />
        <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Download size={16} /> تنزيل</button>
      </form>
      {progress && <p className="mt-3 text-sm text-slate-600" aria-live="polite">{progress}</p>}
    </Panel>}
    {is_superuser && access && <Panel title="صلاحيات إدارة النماذج" description="منح صلاحيات مستقلة لموظفي الوزارة.">
      <ModernSelect value={selectedUser} onChange={(event) => {
        setSelectedUser(event.target.value)
        setPermissions(access.users.find((user) => String(user.id) === event.target.value)?.permissions ?? {})
      }} className="mb-3">
        <option value="">اختر حساب الوزارة</option>
        {access.users.map((user) => <option key={user.id} value={user.id}>{user.name} · {user.email}</option>)}
      </ModernSelect>
      {selectedUser && <div className="space-y-3">
        {access.permissions.map((permission) => <label key={permission} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm">
          {permissionLabels[permission] ?? permission}
          <input type="checkbox" checked={permissions[permission] === true}
            onChange={(event) => setPermissions({ ...permissions, [permission]: event.target.checked })} />
        </label>)}
        <button type="button" disabled={busy} onClick={() => void saveAccess()} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">حفظ الصلاحيات</button>
      </div>}
    </Panel>}
  </div>
}
