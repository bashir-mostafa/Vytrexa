import { Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from './components/AppShell'
import { PermissionGuard } from './components/PermissionGuard'
import { ProtectedRoute } from './components/ProtectedRoute'
import { DashboardPage } from './pages/DashboardPage'
import { LoginPage } from './pages/LoginPage'
import { AccountSettingsPage } from './pages/AccountSettingsPage'
import { PatientsDirectoryPage } from './pages/patients/PatientsDirectoryPage'
import { PatientProfilePage } from './pages/patients/PatientProfilePage'
import { EncountersPage } from './pages/clinical/EncountersPage'
import { EncounterDetailPage } from './pages/clinical/EncounterDetailPage'
import { DiagnosticsPage } from './pages/diagnostics/DiagnosticsPage'
import { PharmacyPage } from './pages/pharmacy/PharmacyPage'
import { OperationsPage } from './pages/operations/OperationsPage'
import { StaffPage } from './pages/staff/StaffPage'
import { AuditLogsPage } from './pages/audit/AuditLogsPage'
import { MinistryGovernancePage } from './pages/ministry/MinistryGovernancePage'
import { MinistryLicensesPage } from './pages/ministry/MinistryLicensesPage'
import { MinistryPermissionGroupsPage } from './pages/ministry/MinistryPermissionGroupsPage'
import { FacilityDetailsPage } from './pages/ministry/FacilityDetailsPage'
import { AccountsManagementPage } from './pages/accounts/AccountsManagementPage'
import { useAuth } from './context/AuthContext'

function HomeRedirect() {
  const { isLoading, user, is_ministry_staff } = useAuth()
  if (isLoading) return null
  const noFacilityMinistryMembership =
    is_ministry_staff && (user?.memberships.length ?? 0) === 0
  const destination = noFacilityMinistryMembership
    ? '/ministry-dashboard'
    : user ? '/dashboard' : '/login'
  return <Navigate to={destination} replace />
}

function NotFoundPage() {
  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
      <p className="text-sm font-semibold uppercase tracking-[0.18em] text-teal-700">بوابة Vytrexa</p>
      <h1 className="mt-4 text-3xl font-semibold text-slate-900">الصفحة غير موجودة</h1>
      <p className="mt-2 text-slate-500">الصفحة المطلوبة غير متاحة.</p>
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
          <Route path="/account-settings" element={<AccountSettingsPage />} />
          <Route
            path="/patients"
            element={
              <PermissionGuard requiredPermissions={['patients.view']} denyMinistry>
                <PatientsDirectoryPage />
              </PermissionGuard>
            }
          />
          <Route
            path="/patients/:id"
            element={
              <PermissionGuard requiredPermissions={['patients.view']} denyMinistry>
                <PatientProfilePage />
              </PermissionGuard>
            }
          />
          <Route
            path="/clinical"
            element={
              <PermissionGuard requiredPermissions={['clinical.view']} denyMinistry>
                <EncountersPage />
              </PermissionGuard>
            }
          />
          <Route
            path="/clinical/:id"
            element={
              <PermissionGuard requiredPermissions={['clinical.view']} denyMinistry>
                <EncounterDetailPage />
              </PermissionGuard>
            }
          />
          <Route path="/diagnostics" element={<PermissionGuard requiredPermissions={['lab.view']} denyMinistry><DiagnosticsPage /></PermissionGuard>} />
          <Route path="/pharmacy" element={<PermissionGuard requiredPermissions={['pharmacy.view']} denyMinistry><PharmacyPage /></PermissionGuard>} />
          <Route path="/operations" element={<PermissionGuard requiredPermissions={['operations.appointments.view', 'operations.billing.view', 'operations.beds.view', 'operations.stock.view']} denyMinistry><OperationsPage /></PermissionGuard>} />
          <Route path="/staff" element={<PermissionGuard requiredPermissions={['memberships.manage', 'users.view', 'permissions.manage']}><StaffPage /></PermissionGuard>} />
          <Route path="/audit-logs" element={<PermissionGuard requiredPermissions={['audit.view']}><AuditLogsPage /></PermissionGuard>} />
          <Route path="/accounts-management" element={
            <PermissionGuard requiredPermissions={['users.view', 'organizations.manage', 'memberships.manage']}>
              <AccountsManagementPage />
            </PermissionGuard>
          } />
          <Route path="/ministry-governance" element={<PermissionGuard requiredPermissions={['ministry.view']}><MinistryGovernancePage /></PermissionGuard>} />
          <Route path="/ministry-dashboard" element={<PermissionGuard requiredPermissions={['ministry.view']}><MinistryGovernancePage /></PermissionGuard>} />
          <Route path="/ministry-licenses" element={<PermissionGuard requiredPermissions={['ministry.view']}><MinistryLicensesPage /></PermissionGuard>} />
          <Route path="/ministry-accounts" element={<PermissionGuard requiredPermissions={['ministry.view']}><AccountsManagementPage /></PermissionGuard>} />
          <Route path="/ministry-permission-groups" element={<PermissionGuard requiredPermissions={['ministry.view']}><MinistryPermissionGroupsPage /></PermissionGuard>} />
          <Route path="/ministry-audit" element={<PermissionGuard requiredPermissions={['ministry.view']}><AuditLogsPage /></PermissionGuard>} />
          <Route path="/ministry-governance/facilities/:id" element={<PermissionGuard requiredPermissions={['ministry.view']}><FacilityDetailsPage /></PermissionGuard>} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  )
}
