import { useCallback, useEffect, useState } from 'react'
import { apiClient } from '../../api/client'

type AIStatus = 'ready' | 'model_missing' | 'unavailable'

const labels: Record<AIStatus, string> = {
  ready: 'النموذج متاح',
  model_missing: 'خدمة Ollama تعمل، لكن النموذج المطلوب غير مثبت',
  unavailable: 'خدمة Ollama غير متاحة حاليًا',
}

export function AIServiceStatus() {
  const [status, setStatus] = useState<AIStatus | null>(null)
  const [checking, setChecking] = useState(true)
  const [failed, setFailed] = useState(false)

  const check = useCallback(async () => {
    setChecking(true)
    setFailed(false)
    try {
      const { data } = await apiClient.get<{ status: AIStatus }>('/api/ai/status/')
      setStatus(data.status)
    } catch {
      setStatus(null)
      setFailed(true)
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => { void check() }, [check])

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 text-sm" aria-live="polite">
      <span className={status === 'ready' && !failed ? 'text-teal-700' : 'text-amber-800'}>
        {checking ? 'جارٍ فحص خدمة الذكاء الاصطناعي…' : failed ? 'تعذر التحقق من حالة الخدمة' : status ? labels[status] : ''}
      </span>
      <button type="button" disabled={checking} onClick={() => void check()} className="rounded-lg border px-3 py-1 disabled:opacity-50">
        تحديث الحالة
      </button>
    </div>
  )
}
