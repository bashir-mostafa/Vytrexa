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
import { BillingPage } from './pages/operations/BillingPage'
import { InpatientPage } from './pages/operations/InpatientPage'
import { WorkforcePage } from './pages/operations/WorkforcePage'
import { SupplyPage } from './pages/operations/SupplyPage'
import { CareServicesPage } from './pages/clinical/CareServicesPage'
import { ReceptionPage } from './pages/operations/ReceptionPage'
import { StaffPage } from './pages/staff/StaffPage'
import { AuditLogsPage } from './pages/audit/AuditLogsPage'
import { MinistryGovernancePage } from './pages/ministry/MinistryGovernancePage'
import { NationalDashboardPage } from './pages/ministry/NationalDashboardPage'
import { AIModelsPage } from './pages/ministry/AIModelsPage'
import { MinistryFacilityTypesPage } from './pages/ministry/MinistryFacilityTypesPage'
import { MinistryGovernoratesPage } from './pages/ministry/MinistryGovernoratesPage'
import { MinistryAdministrativeUnitsPage } from './pages/ministry/MinistryAdministrativeUnitsPage'
import { MinistryScopePage } from './pages/ministry/MinistryScopePage'
import { MinistryLicensesPage } from './pages/ministry/MinistryLicensesPage'
import { MinistryPermissionGroupsPage } from './pages/ministry/MinistryPermissionGroupsPage'
import { FacilityDetailsPage } from './pages/ministry/FacilityDetailsPage'
import { MinistryDepartmentsPage } from './pages/ministry/MinistryDepartmentsPage'
import { AccountsManagementPage } from './pages/accounts/AccountsManagementPage'
import { ReportsPage } from './pages/ReportsPage'
import { MinistryRegistryPage } from './pages/ministry/MinistryRegistryPage'
import { MinistryProfessionalsPage } from './pages/ministry/MinistryProfessionalsPage'
import { useAuth } from './context/AuthContext'
import { PatientPortalPage } from './pages/patients/PatientPortalPage'
import { PatientAccessHistoryPage } from './pages/patients/PatientAccessHistoryPage'
import { PatientNotificationsPage } from './pages/patients/PatientNotificationsPage'
import { FacilityPrivacyPage } from './pages/patients/FacilityPrivacyPage'

function HomeRedirect() {
  const { isLoading, user, is_ministry_staff, is_superuser, permissions, is_patient_portal, active_organization_id } = useAuth()
  if (isLoading) return null
  const noFacilityMinistryMembership =
    is_ministry_staff && (!active_organization_id || (user?.memberships.length ?? 0) === 0)
  const hasFacilityScope = ['facilities.view', 'facilities.create', 'facilities.update'].some((key) => permissions[key])
  const hasScope = hasFacilityScope || permissions['statistics.view']
  const destination = noFacilityMinistryMembership
    ? (!is_superuser && !hasScope
      ? permissions['professionals.view'] ? '/ministry-professionals'
        : permissions['licenses.view'] || permissions['licenses.create'] ? '/ministry-licenses'
          : permissions['registry.view'] || permissions['registry.create'] ? '/ministry-registry'
            : permissions['audit.view'] ? '/ministry-audit'
              : permissions['ai_models.view'] ? '/ministry-ai-models' : '/ministry-welcome'
      : is_superuser || permissions['statistics.view'] ? '/ministry-dashboard' : '/ministry-facilities')
    : is_patient_portal && !active_organization_id ? '/patient-portal' : user ? '/dashboard' : '/login'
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
          <Route path="/reception" element={<PermissionGuard requiredPermissions={['operations.appointments.view']} denyMinistry><ReceptionPage /></PermissionGuard>} />
          <Route path="/patient-portal" element={<PatientPortalPage />} />
          <Route path="/patient-portal/history" element={<PatientAccessHistoryPage />} />
          <Route path="/patient-portal/notifications" element={<PatientNotificationsPage />} />
          <Route path="/facility-privacy" element={<PermissionGuard requiredPermissions={['patients.view']} denyMinistry><FacilityPrivacyPage /></PermissionGuard>} />
          <Route path="/reports" element={<PermissionGuard requiredPermissions={['operations.appointments.view']} denyMinistry><ReportsPage /></PermissionGuard>} />
          <Route path="/account-settings" element={<AccountSettingsPage />} />
          <Route path="/ministry-welcome" element={<section className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8">
            <h1 className="text-xl font-bold text-slate-900">مرحبًا بك في بوابة الوزارة</h1>
            <p className="mt-3 text-sm leading-7 text-slate-600">لم تُعيّن لك صلاحيات المحافظات بعد. تواصل مع مدير الوزارة لتحديد نطاق عملك.</p>
          </section>} />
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
            <Route path="/billing" element={<PermissionGuard requiredPermissions={['operations.billing.view']} denyMinistry><BillingPage /></PermissionGuard>} />
            <Route path="/inpatient" element={<PermissionGuard requiredPermissions={['operations.beds.view']} denyMinistry><InpatientPage /></PermissionGuard>} />
            <Route path="/workforce" element={<PermissionGuard requiredPermissions={['workforce.attend', 'workforce.view']} denyMinistry><WorkforcePage /></PermissionGuard>} />
            <Route path="/supply" element={<PermissionGuard requiredPermissions={['supply.view']} denyMinistry><SupplyPage /></PermissionGuard>} />
            <Route path="/care-services" element={<PermissionGuard requiredPermissions={['clinical.view']} denyMinistry><CareServicesPage /></PermissionGuard>} />
          <Route path="/operations" element={<PermissionGuard requiredPermissions={['operations.appointments.view', 'operations.billing.view', 'operations.beds.view', 'operations.stock.view']} denyMinistry><OperationsPage /></PermissionGuard>} />
          <Route path="/staff" element={<PermissionGuard requiredPermissions={['memberships.manage', 'users.view', 'permissions.manage']}><StaffPage /></PermissionGuard>} />
          <Route path="/audit-logs" element={<PermissionGuard requiredPermissions={['audit.view']}><AuditLogsPage /></PermissionGuard>} />
          <Route path="/accounts-management" element={
            <PermissionGuard requiredPermissions={['users.view', 'organizations.manage', 'memberships.manage']}>
              <AccountsManagementPage />
            </PermissionGuard>
          } />
          <Route path="/ministry-governance" element={<Navigate to="/ministry-facilities" replace />} />
          <Route path="/ministry-facilities" element={<PermissionGuard requiredPermissions={['facilities.view', 'facilities.create', 'facilities.update']}><MinistryGovernancePage /></PermissionGuard>} />
          <Route path="/ministry-facility-types" element={<PermissionGuard requiredPermissions={['facility_types.view']}><MinistryFacilityTypesPage /></PermissionGuard>} />
          <Route path="/ministry-departments" element={<PermissionGuard requiredPermissions={['facilities.view']}><MinistryDepartmentsPage /></PermissionGuard>} />
          <Route path="/ministry-governorates" element={<PermissionGuard requiredPermissions={['ministry.view']}><MinistryGovernoratesPage /></PermissionGuard>} />
          <Route path="/ministry-administrative-units" element={<PermissionGuard requiredPermissions={['ministry.view']}><MinistryAdministrativeUnitsPage /></PermissionGuard>} />
          <Route path="/ministry-scopes" element={<MinistryScopePage />} />
          <Route path="/ministry-dashboard" element={<PermissionGuard requiredPermissions={['statistics.view']}><NationalDashboardPage /></PermissionGuard>} />
          <Route path="/ministry-ai-models" element={<PermissionGuard requiredPermissions={['ai_models.view']}><AIModelsPage /></PermissionGuard>} />
          <Route path="/ministry-registry" element={<PermissionGuard requiredPermissions={['ministry.view']}><MinistryRegistryPage /></PermissionGuard>} />
          <Route path="/ministry-professionals" element={<PermissionGuard requiredPermissions={['ministry.view']}><MinistryProfessionalsPage /></PermissionGuard>} />
          <Route path="/ministry-licenses" element={<PermissionGuard requiredPermissions={['ministry.view']}><MinistryLicensesPage /></PermissionGuard>} />
          <Route path="/ministry-accounts" element={<PermissionGuard requiredPermissions={['ministry.view']}><AccountsManagementPage /></PermissionGuard>} />
          <Route path="/ministry-permission-groups" element={<PermissionGuard requiredPermissions={['ministry.view']}><MinistryPermissionGroupsPage /></PermissionGuard>} />
          <Route path="/ministry-audit" element={<PermissionGuard requiredPermissions={['audit.view']}><AuditLogsPage /></PermissionGuard>} />
          <Route path="/ministry-facilities/:id" element={<PermissionGuard requiredPermissions={['facilities.view']}><FacilityDetailsPage /></PermissionGuard>} />
          <Route path="/ministry-governance/facilities/:id" element={<PermissionGuard requiredPermissions={['facilities.view']}><FacilityDetailsPage /></PermissionGuard>} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  )
}
