import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../api/client'

export interface ModelDownload {
  id: number
  name: string
  status: 'running' | 'paused' | 'complete' | 'failed' | 'interrupted' | 'cancelled'
  layers: Record<string, { total: number; completed: number }>
  message: string
}

export const downloadLabels: Record<ModelDownload['status'], string> = {
  running: 'جارٍ التنزيل', paused: 'متوقف مؤقتًا', complete: 'مكتمل',
  failed: 'فشل التنزيل', interrupted: 'انقطع الاتصال', cancelled: 'ملغى',
}

export function downloadBytes(download: ModelDownload) {
  return Object.values(download.layers).reduce((sum, layer) => {
    if (!Number.isFinite(layer.total) || layer.total <= 0) return sum
    const completed = Number.isFinite(layer.completed) ? Math.max(0, Math.min(layer.completed, layer.total)) : 0
    return { total: sum.total + layer.total, completed: sum.completed + completed }
  }, { total: 0, completed: 0 })
}

export function downloadPercent(download: ModelDownload) {
  if (download.status === 'complete') return 100
  const { total, completed } = downloadBytes(download)
  return total ? Math.floor(completed / total * 100) : null
}

export function formatModelBytes(bytes: number | null | undefined) {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = bytes === 0 ? 0 : Math.min(Math.floor(Math.log10(bytes) / 3), units.length - 1)
  const unitIndex = Math.max(0, index)
  const value = bytes / 1000 ** unitIndex
  return `${Number(value.toFixed(unitIndex === 0 ? 0 : 2))} ${units[unitIndex]}`
}

export function useModelDownloads(revision: number, onChanged: () => void) {
  const [downloads, setDownloads] = useState<ModelDownload[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<number | null>(null)
  const previous = useRef<Map<number, ModelDownload['status']>>(new Map())
  const changed = useRef(onChanged)
  changed.current = onChanged

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const { data } = await apiClient.get<ModelDownload[]>('/api/ai/models/downloads/', { signal })
      if (!signal?.aborted) {
        if (data.some((row) => row.status === 'complete' && previous.current.get(row.id) === 'running')) changed.current()
        previous.current = new Map(data.map((row) => [row.id, row.status]))
        setDownloads(data); setError('')
      }
    } catch (failure) {
      if (!signal?.aborted) setError(getApiErrorMessage(failure))
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    const timer = window.setInterval(() => void load(controller.signal), 3000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [load, revision])

  async function control(id: number, action: 'pause' | 'resume' | 'cancel') {
    setBusy(id); setError('')
    try {
      await apiClient.post(`/api/ai/models/downloads/${id}/`, { action })
      await load()
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(null) }
  }
  return { downloads, error, busy, control }
}
