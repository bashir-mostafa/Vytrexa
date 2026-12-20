import { useEffect, useState, useSyncExternalStore } from 'react'
import { getPendingRequests, subscribeToRequests } from '../../api/requestActivity'

export function RequestLoadingIndicator() {
  const pending = useSyncExternalStore(subscribeToRequests, getPendingRequests, () => 0)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!pending) {
      const timer = window.setTimeout(() => setVisible(false), 0)
      return () => window.clearTimeout(timer)
    }
    const timer = window.setTimeout(() => setVisible(true), 180)
    return () => window.clearTimeout(timer)
  }, [pending])

  if (!visible) return null
  return <div role="status" aria-label="جارٍ تحميل البيانات"
    className="request-loading fixed inset-x-0 top-0 z-[100] h-1 overflow-hidden bg-teal-100">
    <span className="request-loading-bar" />
  </div>
}
