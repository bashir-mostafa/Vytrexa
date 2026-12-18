export interface UserAccount {
  id: number
  username: string
  email: string
  full_name: string
  national_id?: string | null
  is_active: boolean
  is_ministry_staff: boolean
  is_superuser?: boolean
  organization_name?: string | null
  organization_governorate?: string | null
  default_department_name?: string | null
  default_department?: number | null
  created_at: string
  deleted_at?: string | null
  memberships?: {
    id: number
    organization: number
    organization_name: string
    organization_governorate: string
    department_names: string[]
    is_primary: boolean
  }[]
  governorate_scopes?: string[]
}

export type RoleFilter = 'all' | 'superadmin' | 'ministry' | 'facility' | 'none'
export type StatusFilter = 'all' | 'active' | 'inactive' | 'deleted'

export interface DepartmentOption {
  id: number
  name: string
  organization_id: number
}

export interface PermissionGroupOption {
  id: number
  name: string
  organization: number | null
  is_active: boolean
}

export interface PaginatedUsers {
  count: number
  next: string | null
  previous: string | null
  results: UserAccount[]
}
