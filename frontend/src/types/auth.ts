export interface AuthTokens {
  access: string
  refresh: string
}

export interface MembershipSummary {
  id: number
  organization: number
  organization_name: string
  is_active: boolean
  is_primary: boolean
}

export interface UserProfile {
  id: number
  username: string
  email: string
  full_name: string
  national_id?: string | null
  is_ministry_staff: boolean
  is_superuser: boolean
  is_active: boolean
  must_change_password?: boolean
  organization: number | null
  organization_name?: string | null
  default_department?: number | null
  default_department_name?: string | null
  memberships: MembershipSummary[]
}

export interface OrganizationInfo {
  id: number
  name: string
  governorate?: string
  org_type: 'hq' | 'directorate' | 'district' | 'hospital' | 'clinic' | 'lab' | 'pharmacy' | string
  parent_id: number | null
  parent_name: string | null
  parent_type: string | null
  enabled_modules: Record<string, boolean>
  membership_id: number | null
  is_primary: boolean
  is_active: boolean
  organization_is_active: boolean
}

export interface MeResponse {
  is_patient_portal: boolean
  governorate_permissions?: Record<string, Record<string, boolean>>
  user: UserProfile
  active_organization_id: number | null
  is_ministry_staff: boolean
  is_superuser: boolean
  membership_id: number | null
  roles: string[]
  permissions: Record<string, boolean>
}

export interface AuthState {
  is_patient_portal: boolean
  governorate_permissions: Record<string, Record<string, boolean>>
  accessToken: string | null
  refreshToken: string | null
  user: UserProfile | null
  active_organization_id: number | null
  membership_id: number | null
  is_ministry_staff: boolean
  is_superuser: boolean
  roles: string[]
  permissions: Record<string, boolean>
  organizations: OrganizationInfo[]
}
