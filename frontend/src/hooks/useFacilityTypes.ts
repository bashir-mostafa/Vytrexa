import { useEffect, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../api/client'

export interface FacilityTypeRecord {
  id: number
  code: string
  name: string
  default_modules: Record<string, boolean>
  allowed_modules: string[]
  is_active: boolean
}

export function useFacilityTypes(enabled: boolean) {
  const [types, setTypes] = useState<FacilityTypeRecord[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    apiClient.get<FacilityTypeRecord[]>('/api/core/facility-type-catalog/').then(({ data }) => {
      if (!cancelled) {
        setTypes(data)
        setError('')
      }
    }).catch((requestError: unknown) => {
      if (!cancelled) setError(getApiErrorMessage(requestError))
    })
    return () => { cancelled = true }
  }, [enabled])

  return { types, error }
}
