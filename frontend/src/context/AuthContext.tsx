import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { apiClient } from '../api/client'
import { clearTokens, getTokens, setTokens } from '../api/tokenStore'
import type {
  AuthState,
  AuthTokens,
  MeResponse,
  OrganizationInfo,
} from '../types/auth'

interface LoginCredentials {
  email: string
  password: string
}

interface AuthContextValue extends AuthState {
  isLoading: boolean
  isAuthenticated: boolean
  activeOrganization: OrganizationInfo | null
  login: (credentials: LoginCredentials) => Promise<AuthState>
  refresh: () => Promise<AuthState>
  logout: () => void
  switchOrganization: (organizationId: number | null) => Promise<void>
  hasPermission: (required: string | string[]) => boolean
  hasGovernoratePermission: (permission: string, governorate?: string | null) => boolean
}

const emptyAuthState: AuthState = {
  is_patient_portal: false,
  governorate_permissions: {},
  accessToken: null,
  refreshToken: null,
  user: null,
  active_organization_id: null,
  membership_id: null,
  is_ministry_staff: false,
  is_superuser: false,
  roles: [],
  permissions: {},
  organizations: [],
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

async function fetchAuthProfile(): Promise<{
  profile: MeResponse
  organizations: OrganizationInfo[]
}> {
  const [profileResponse, organizationsResponse] = await Promise.all([
    apiClient.post<MeResponse>('/api/auth/me/'),
    apiClient.get<OrganizationInfo[] | { results?: OrganizationInfo[] }>('/api/core/organizations/'),
  ])
  return {
    profile: profileResponse.data,
    organizations: Array.isArray(organizationsResponse.data) ? organizationsResponse.data : organizationsResponse.data.results ?? [],
  }
}

function stateFromProfile(
  profile: MeResponse,
  organizations: OrganizationInfo[],
): AuthState {
  const tokens = getTokens()
  return {
    is_patient_portal: profile.is_patient_portal ?? false,
    governorate_permissions: profile.governorate_permissions ?? {},
    accessToken: tokens.access ?? null,
    refreshToken: tokens.refresh ?? null,
    user: profile.user,
    active_organization_id: profile.active_organization_id,
    membership_id: profile.membership_id,
    is_ministry_staff: profile.is_ministry_staff,
    is_superuser: profile.is_superuser ?? profile.user.is_superuser,
    roles: profile.roles,
    permissions: profile.permissions,
    organizations,
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState>(emptyAuthState)
  const [isLoading, setIsLoading] = useState(true)

  const hydrate = useCallback(async () => {
    const { profile, organizations } = await fetchAuthProfile()
    const nextAuth = stateFromProfile(profile, organizations)
    setAuth(nextAuth)
    return nextAuth
  }, [])

  useEffect(() => {
    let active = true
    const tokens = getTokens()

    if (!tokens.access || !tokens.refresh) {
      clearTokens()
      setIsLoading(false)
      return () => {
        active = false
      }
    }

    hydrate()
      .catch(() => {
        clearTokens()
        if (active) setAuth(emptyAuthState)
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
    }
  }, [hydrate])

  const login = useCallback(async (credentials: LoginCredentials) => {
    const response = await apiClient.post<AuthTokens & { active_organization_id?: number | null }>('/api/auth/login/', credentials)
    setTokens(response.data)
    try {
      const state = await hydrate()
      if (response.data.active_organization_id && state.active_organization_id !== response.data.active_organization_id) {
        setAuth((previous) => ({ ...previous, active_organization_id: response.data.active_organization_id ?? null }))
        return { ...state, active_organization_id: response.data.active_organization_id }
      }
      return state
    } catch (error) {
      clearTokens()
      setAuth(emptyAuthState)
      throw error
    }
  }, [hydrate])

  const logout = useCallback(() => {
    clearTokens()
    setAuth(emptyAuthState)
  }, [])

  const switchOrganization = useCallback(async (organizationId: number | null) => {
    const response = await apiClient.post<AuthTokens & {
    active_organization: { id: number; name: string } | null
    workspace: 'facility' | 'ministry'
    }>('/api/auth/switch-org/', {
      organization_id: organizationId,
      facility_workspace: organizationId !== null && auth.user?.is_ministry_staff === true &&
        auth.user.memberships.some(m => m.is_active && Number(m.organization) === organizationId),
    })

    setTokens(response.data)
    setAuth((previous) => ({
      ...previous,
      accessToken: response.data.access,
      refreshToken: response.data.refresh,
      active_organization_id: response.data.active_organization?.id ?? null,
      is_ministry_staff: response.data.workspace === 'ministry',
      membership_id:
        previous.organizations.find((item) => item.id === organizationId)?.membership_id ?? null,
      roles: [],
      permissions: {},
    }))
    await hydrate()
  }, [hydrate, auth.user])

  const hasPermission = useCallback(
    (required: string | string[]) => {
      if (!auth.user) return false
      // Superusers bypass every permission check, even without an active
      // organization or membership (mirrors the backend HasOrgPermission).
      if (auth.is_superuser) return true
      if (auth.is_ministry_staff) {
        const permissions = Array.isArray(required) ? required : [required]
        return permissions.some((permission) => auth.permissions[permission] === true)
      }
      const permissions = Array.isArray(required) ? required : [required]
      return permissions.some((permission) => auth.permissions[permission] === true)
    },
    [auth.is_ministry_staff, auth.is_superuser, auth.permissions, auth.user],
  )

  const activeOrganization = useMemo(
    () =>
      auth.organizations.find((organization) => organization.id === auth.active_organization_id) ??
      null,
    [auth.active_organization_id, auth.organizations],
  )

  const hasGovernoratePermission = useCallback((permission: string, governorate?: string | null) => {
    if (auth.is_superuser) return true
    return Boolean(governorate && auth.governorate_permissions[governorate]?.[permission] === true)
  }, [auth.is_superuser, auth.governorate_permissions])

  const value = useMemo<AuthContextValue>(
    () => ({
      ...auth,
      isLoading,
      isAuthenticated: auth.user !== null,
      activeOrganization,
      login,
      refresh: hydrate,
      logout,
      switchOrganization,
      hasPermission,
      hasGovernoratePermission,
    }),
    [activeOrganization, auth, hasPermission, hasGovernoratePermission, hydrate, isLoading, login, logout, switchOrganization],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider')
  }
  return context
}
