import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'

export function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50" role="status">
      <div className="flex items-center gap-3 text-sm font-medium text-slate-600">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-teal-700 border-t-transparent" />
        جارٍ تحميل مساحة العمل الآمنة…
      </div>
    </div>
  )
}

export function ProtectedRoute() {
  const { isAuthenticated, isLoading, user } = useAuth()
  const location = useLocation()

  if (isLoading) return <LoadingScreen />
  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }
  if (user?.must_change_password && location.pathname !== '/account-settings') {
    return <Navigate to="/account-settings" replace />
  }
  return <Outlet />
}
