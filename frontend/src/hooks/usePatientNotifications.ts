import { useEffect, useState } from 'react'
import { apiClient } from '../api/client'

export function notifyPatientNotificationsChanged() {
  window.dispatchEvent(new Event('patient-notifications-changed'))
}

export function usePatientNotifications(userId: number | undefined, enabled: boolean) {
  const [unread, setUnread] = useState(0)
  useEffect(() => {
    if (!enabled || !userId) { setUnread(0); return }
    let active = true
    async function refresh() {
      if (document.visibilityState === 'hidden') return
      try {
        const { data } = await apiClient.get<{ unread_count: number }>('/api/patients/portal/notifications/', { params: { summary: 1 } })
        if (active) setUnread(data.unread_count)
      } catch {
        // The notification page reports errors when opened.
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 60000)
    window.addEventListener('focus', refresh)
    window.addEventListener('patient-notifications-changed', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('patient-notifications-changed', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, userId])
  return unread
}
