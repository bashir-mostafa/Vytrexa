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
  is_ministry_staff: boolean
  is_superuser: boolean
  is_active: boolean
  organization: number | null
  organization_name?: string | null
  memberships: MembershipSummary[]
}

export interface OrganizationInfo {
  id: number
  name: string
  org_type: 'hq' | 'hospital' | 'clinic' | 'lab' | 'pharmacy' | string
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
  user: UserProfile
  active_organization_id: number | null
  is_ministry_staff: boolean
  membership_id: number | null
  roles: string[]
  permissions: Record<string, boolean>
}

export interface AuthState {
  accessToken: string | null
  refreshToken: string | null
  user: UserProfile | null
  active_organization_id: number | null
  membership_id: number | null
  is_ministry_staff: boolean
  roles: string[]
  permissions: Record<string, boolean>
  organizations: OrganizationInfo[]
}
