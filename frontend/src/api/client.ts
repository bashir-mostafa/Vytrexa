import axios, {
  type AxiosError,
  type InternalAxiosRequestConfig,
} from 'axios'
import { clearTokens, getTokens, setTokens } from './tokenStore'

interface RefreshResponse {
  access: string
  refresh?: string
}

type RetryableRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean
}

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')

export const apiClient = axios.create({
  baseURL: apiBaseUrl,
  headers: { 'Content-Type': 'application/json' },
})

apiClient.interceptors.request.use((config) => {
  const accessToken = getTokens().access
  if (accessToken) {
    config.headers.set('Authorization', `Bearer ${accessToken}`)
  }
  return config
})

let refreshRequest: Promise<AuthRefreshTokens> | null = null

interface AuthRefreshTokens {
  access: string
  refresh: string
}

function redirectToLogin(): void {
  clearTokens()
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    window.location.assign('/login')
  }
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const request = error.config as RetryableRequestConfig | undefined
    const requestUrl = request?.url ?? ''
    const isAuthRequest =
      requestUrl.includes('/api/auth/login/') ||
      requestUrl.includes('/api/auth/refresh/')

    if (error.response?.status !== 401 || !request || request._retry || isAuthRequest) {
      return Promise.reject(error)
    }

    const currentRefreshToken = getTokens().refresh
    if (!currentRefreshToken) {
      redirectToLogin()
      return Promise.reject(error)
    }

    request._retry = true
    try {
      if (!refreshRequest) {
        refreshRequest = axios
          .post<RefreshResponse>(`${apiBaseUrl}/api/auth/refresh/`, {
            refresh: currentRefreshToken,
          })
          .then(({ data }) => ({
            access: data.access,
            refresh: data.refresh ?? currentRefreshToken,
          }))
          .finally(() => {
            refreshRequest = null
          })
      }

      const tokens = await refreshRequest
      setTokens(tokens)
      request.headers.set('Authorization', `Bearer ${tokens.access}`)
      return await apiClient(request)
    } catch (refreshError) {
      redirectToLogin()
      return Promise.reject(refreshError)
    }
  },
)

export function getApiErrorMessage(error: unknown): string {
  if (!axios.isAxiosError(error)) {
    return 'Something went wrong. Please try again.'
  }

  const data: unknown = error.response?.data
  if (typeof data === 'string' && data.trim()) return data
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    for (const key of ['detail', 'error', 'non_field_errors']) {
      const message = firstErrorMessage(record[key])
      if (message) return message
    }
    const fieldMessages = Object.entries(record)
      .filter(([key]) => key !== 'detail' && key !== 'error')
      .map(([field, value]) => {
        const message = firstErrorMessage(value)
        return message ? `${field.replaceAll('_', ' ')}: ${message}` : ''
      })
      .filter(Boolean)
    if (fieldMessages.length) return fieldMessages.join(' ')
  }
  if (error.response?.status === 401) return 'Your session has expired. Please sign in again.'
  return 'Unable to complete the request. Check your connection and try again.'
}

function firstErrorMessage(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value
  if (Array.isArray(value)) {
    for (const item of value) {
      const message = firstErrorMessage(item)
      if (message) return message
    }
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) {
      const message = firstErrorMessage(item)
      if (message) return message
    }
  }
  return null
}
