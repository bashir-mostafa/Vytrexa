import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import type { UserAccount, RoleFilter, StatusFilter, PaginatedUsers } from './accountTypes'

interface Query {
  searchQuery: string
  statusFilter: StatusFilter
  roleFilter: RoleFilter
  orgFilter: string
  governorateFilter: string
  deptFilter: string
  page: number
  pageSize: number
  sortKey: keyof UserAccount
  sortDirection: 'asc' | 'desc'
}

export function useAccountList({
  searchQuery,
  statusFilter,
  roleFilter,
  orgFilter,
  governorateFilter,
  deptFilter,
  page,
  pageSize,
  sortKey,
  sortDirection,
}: Query) {
  const activeRequest = useRef<AbortController | null>(null)
  const cancelRequest = useCallback(() => activeRequest.current?.abort(), [])

  const [users, setUsers] = useState<UserAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [totalUsers, setTotalUsers] = useState(0)
  const loadUsers = useCallback(async () => {
    cancelRequest()
    const controller = new AbortController()
    activeRequest.current = controller
    const { signal } = controller
    setLoading(true)
    setLoadError('')
    try {
      const params = new URLSearchParams()
      const query = searchQuery.trim()
      if (query) params.set('search', query)
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (roleFilter !== 'all') params.set('role', roleFilter)
      if (orgFilter) params.set('organization_id', orgFilter)
      if (governorateFilter) params.set('governorate', governorateFilter)
      if (deptFilter) params.set('department_id', deptFilter)
      params.set('page', String(page))
      params.set('page_size', String(pageSize))
      params.set('ordering', `${sortDirection === 'desc' ? '-' : ''}${sortKey}`)

      const response = await apiClient.get<UserAccount[] | PaginatedUsers>('/api/auth/users/', {
        params,
        signal,
      })
      if (signal.aborted) return
      const payload = response.data
      if (Array.isArray(payload)) {
        setUsers(payload)
        setTotalUsers(payload.length)
      } else {
        setUsers(payload.results)
        setTotalUsers(payload.count)
      }
    } catch (error) {
      if (!signal.aborted) setLoadError(getApiErrorMessage(error))
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [
    cancelRequest,
    searchQuery,
    statusFilter,
    roleFilter,
    orgFilter,
    governorateFilter,
    deptFilter,
    page,
    pageSize,
    sortKey,
    sortDirection,
  ])

  useEffect(() => {
    const timer = window.setTimeout(() => void loadUsers(), 300)
    return () => {
      window.clearTimeout(timer)
      cancelRequest()
    }
  }, [loadUsers, cancelRequest])

  return { users, totalUsers, loading, loadError, loadUsers }
}
