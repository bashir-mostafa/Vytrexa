import { Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from './components/AppShell'
import { PermissionGuard } from './components/PermissionGuard'
import { ProtectedRoute } from './components/ProtectedRoute'
import { DashboardPage } from './pages/DashboardPage'
import { LoginPage } from './pages/LoginPage'
import { ModulePage } from './pages/ModulePage'
import { PatientsDirectoryPage } from './pages/patients/PatientsDirectoryPage'
import { PatientProfilePage } from './pages/patients/PatientProfilePage'
import { EncountersPage } from './pages/clinical/EncountersPage'
import { EncounterDetailPage } from './pages/clinical/EncounterDetailPage'
import { useAuth } from './context/AuthContext'
import { navigationItems } from './config/navigation'

function HomeRedirect() {
  const { isLoading, user } = useAuth()
  if (isLoading) return null
  return <Navigate to={user ? '/dashboard' : '/login'} replace />
}

function NotFoundPage() {
  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
      <p className="text-sm font-semibold uppercase tracking-[0.18em] text-teal-700">Vytrexa Portal</p>
      <h1 className="mt-4 text-3xl font-semibold text-slate-900">Page not found</h1>
      <p className="mt-2 text-slate-500">The requested page is not available.</p>
    </div>
  )
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route
            path="/patients"
            element={
              <PermissionGuard requiredPermissions={['patients.view']}>
                <PatientsDirectoryPage />
              </PermissionGuard>
            }
          />
          <Route
            path="/patients/:id"
            element={
              <PermissionGuard requiredPermissions={['patients.view']}>
                <PatientProfilePage />
              </PermissionGuard>
            }
          />
          <Route
            path="/clinical"
            element={
              <PermissionGuard requiredPermissions={['clinical.view']}>
                <EncountersPage />
              </PermissionGuard>
            }
          />
          <Route
            path="/clinical/:id"
            element={
              <PermissionGuard requiredPermissions={['clinical.view']}>
                <EncounterDetailPage />
              </PermissionGuard>
            }
          />
          {navigationItems.filter((item) => item.path !== '/patients' && item.path !== '/clinical').map((item) => (
            <Route
              key={item.path}
              path={item.path.slice(1)}
              element={
                <PermissionGuard requiredPermissions={item.requiredPermissions}>
                  <ModulePage item={item} />
                </PermissionGuard>
              }
            />
          ))}
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  )
}
