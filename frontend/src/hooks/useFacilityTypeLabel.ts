import { facilityTypeLabels } from '../utils/labels'
import { useFacilityTypes } from './useFacilityTypes'

export function useFacilityTypeLabel() {
  const { types } = useFacilityTypes(true)
  return (code: string | null | undefined) =>
    types.find((type) => type.code === code)?.name ?? (code ? facilityTypeLabels[code] : undefined) ?? 'منشأة'
}
