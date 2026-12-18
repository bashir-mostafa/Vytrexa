import { useCallback, useEffect, useRef, useState } from 'react'
import { getApiErrorMessage } from '../api/client'

// Pass a stable loader. A refresh supersedes the previous request.
export function useResource<T>(loader: (signal: AbortSignal) => Promise<T>, initial: T) {
  const [data, setData] = useState(initial)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  const cancel = useCallback(() => active.current?.abort(), [])
  const request = useCallback(() => {
    cancel()
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    return loader(signal)
      .then((next) => {
        if (!signal.aborted) {
          setData(next)
          setError('')
        }
      })
      .catch((e) => {
        if (!signal.aborted) setError(getApiErrorMessage(e))
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false)
      })
  }, [cancel, loader])
  useEffect(() => {
    void request()
    return cancel
  }, [request, cancel])
  const refresh = useCallback(() => {
    setLoading(true)
    setError('')
    return request()
  }, [request])
  return { data, loading, error, refresh }
}
