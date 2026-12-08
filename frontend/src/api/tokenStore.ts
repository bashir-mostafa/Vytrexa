import type { AuthTokens } from '../types/auth'

const ACCESS_TOKEN_KEY = 'vytrexa.access'
const REFRESH_TOKEN_KEY = 'vytrexa.refresh'

function storage(): Storage | null {
  return typeof window === 'undefined' ? null : window.sessionStorage
}

export function getTokens(): Partial<AuthTokens> {
  const currentStorage = storage()
  return {
    access: currentStorage?.getItem(ACCESS_TOKEN_KEY) ?? undefined,
    refresh: currentStorage?.getItem(REFRESH_TOKEN_KEY) ?? undefined,
  }
}

export function setTokens(tokens: AuthTokens): void {
  const currentStorage = storage()
  currentStorage?.setItem(ACCESS_TOKEN_KEY, tokens.access)
  currentStorage?.setItem(REFRESH_TOKEN_KEY, tokens.refresh)
}

export function clearTokens(): void {
  const currentStorage = storage()
  currentStorage?.removeItem(ACCESS_TOKEN_KEY)
  currentStorage?.removeItem(REFRESH_TOKEN_KEY)
}
