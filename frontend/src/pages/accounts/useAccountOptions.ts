import { useEffect, useState } from 'react'
import { apiClient } from '../../api/client'
import type { OrganizationInfo } from '../../types/auth'
import type { DepartmentOption, PermissionGroupOption } from './accountTypes'

export function useAccountOptions(canListGovernorates: boolean) {
  const [departments, setDepartments] = useState<DepartmentOption[]>([])
  const [organizations, setOrganizations] = useState<OrganizationInfo[]>([])
  const [permissionGroups, setPermissionGroups] = useState<PermissionGroupOption[]>([])
  const [governorates, setGovernorates] = useState<string[]>([])
  useEffect(() => {
    void (async () => {
      try {
        const [orgsResponse, departmentsResponse, groupsResponse] = await Promise.allSettled([
          apiClient.get<OrganizationInfo[]>('/api/core/organizations/'),
          apiClient.get<DepartmentOption[]>('/api/core/departments/'),
          apiClient.get<PermissionGroupOption[]>('/api/auth/permission-groups/'),
        ])
        if (orgsResponse.status === 'fulfilled') setOrganizations(orgsResponse.value.data)
        if (departmentsResponse.status === 'fulfilled') setDepartments(departmentsResponse.value.data)
        if (groupsResponse.status === 'fulfilled') setPermissionGroups(groupsResponse.value.data)
      } catch {
        // Optional filter/create aids: the accounts table still loads above.
      }
    })()
  }, [])

  useEffect(() => {
    if (!canListGovernorates) return
    void apiClient
      .get<{ name: string }[]>('/api/ministry/governorates/')
      .then(({ data }) => setGovernorates(data.map((row) => row.name)))
      .catch(() => {
        /* Organization affiliations remain available as filter options. */
      })
  }, [canListGovernorates])

  const governorateOptions = [
    ...new Set([...governorates, ...organizations.map((org) => org.governorate ?? '').filter(Boolean)]),
  ].sort((a, b) => a.localeCompare(b, 'ar'))

  return { departments, organizations, permissionGroups, governorateOptions }
}
