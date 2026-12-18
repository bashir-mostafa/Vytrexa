import { useResource } from '../../hooks/useResource'
import { apiClient } from '../../api/client'
import type { FacilityNode, FacilityTypeRecord } from './facilityTree'

type ListResponse<T> = T[] | { results?: T[] }

function asList<T>(payload: ListResponse<T>): T[] {
  return Array.isArray(payload) ? payload : Array.isArray(payload.results) ? payload.results : []
}

async function fetchFacilities(signal: AbortSignal) {
  const [facilityResponse, typeResponse] = await Promise.all([
    apiClient.get<ListResponse<FacilityNode>>('/api/ministry/facilities/', { signal }),
    apiClient.get<FacilityTypeRecord[]>('/api/core/facility-type-catalog/', { signal }),
  ])
  return {
    facilities: asList(facilityResponse.data),
    facilityTypeRecords: typeResponse.data.filter((type) => type.is_active),
  }
}
export function useFacilities() {
  const { data, loading, error, refresh } = useResource(fetchFacilities, {
    facilities: [],
    facilityTypeRecords: [],
  })
  return { ...data, loading, loadError: error, loadData: refresh }
}
