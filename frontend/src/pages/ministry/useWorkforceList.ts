import { useEffect, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import type { TableSort } from '../../components/tables/DataTable'

interface PageResult<T> {
  count: number
  results: T[]
}
interface Options {
  resource: 'licenses' | 'professionals'
  fields: string[]
  page: number
  pageSize: number
  query: string
  governorate: string
  filter: string
  sort: TableSort
  refresh: number
  enabled?: boolean
}
export function useWorkforceList<T>({
  resource,
  fields,
  page,
  pageSize,
  query,
  governorate,
  filter,
  sort,
  refresh,
  enabled = true,
}: Options) {
  const filterKey = resource === 'licenses' ? 'status' : 'provider_type'
  const [data, setData] = useState<PageResult<T> | null>(null)
  const [governorates, setGovernorates] = useState<string[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    void apiClient
      .get<{ name: string }[]>('/api/ministry/governorates/')
      .then(({ data }) => setGovernorates(data.map((row) => row.name)))
      .catch(() => {})
  }, [])
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setLoading(true)
      setError('')
      const params = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
        ordering: `${sort.direction === 'desc' ? '-' : ''}${fields[sort.column]}`,
      })
      if (query.trim()) params.set('search', query.trim())
      if (governorate) params.set('governorate', governorate)
      if (filter) params.set(filterKey, filter)
      try {
        const { data } = await apiClient.get<PageResult<T>>(`/api/ministry/${resource}/?${params}`, {
          signal: controller.signal,
        })
        if (!controller.signal.aborted) setData(data)
      } catch (e) {
        if (!controller.signal.aborted) setError(getApiErrorMessage(e))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, 250)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [page, pageSize, query, governorate, filter, filterKey, sort, refresh, enabled, resource, fields])
  return { data, governorates, error, loading: enabled && loading }
}
