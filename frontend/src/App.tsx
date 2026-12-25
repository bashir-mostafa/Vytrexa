import { lazy, Suspense } from 'react'
import { LoadingState } from './components/OperationalUI'
import { Navigate, Route, Routes } from 'react-router-dom'
import { MinistryPermissionGroupsPage } from './pages/ministry/MinistryPermissionGroupsPage'
import { AppShell } from './components/layout/AppShell'
import { staffPermissions, ministryManagementPermissions } from './config/navigation'
import { PermissionGuard } from './components/access/PermissionGuard'
import { ProtectedRoute } from './components/access/ProtectedRoute'
import { LoginPage } from './pages/LoginPage'
import { MedicalSpecialtiesPage } from './pages/ministry/MedicalSpecialtiesPage'
import { useAuth } from './context/AuthContext'

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then(({ DashboardPage }) => ({ default: DashboardPage })),
)
const AccountSettingsPage = lazy(() =>
  import('./pages/AccountSettingsPage').then(({ AccountSettingsPage }) => ({ default: AccountSettingsPage })),
)
const PatientsDirectoryPage = lazy(() =>
  import('./pages/patients/PatientsDirectoryPage').then(({ PatientsDirectoryPage }) => ({
    default: PatientsDirectoryPage,
  })),
)
const PatientProfilePage = lazy(() =>
  import('./pages/patients/PatientProfilePage').then(({ PatientProfilePage }) => ({
    default: PatientProfilePage,
  })),
)
const EncountersPage = lazy(() =>
  import('./pages/clinical/EncountersPage').then(({ EncountersPage }) => ({ default: EncountersPage })),
)
const EncounterDetailPage = lazy(() =>
  import('./pages/clinical/EncounterDetailPage').then(({ EncounterDetailPage }) => ({
    default: EncounterDetailPage,
  })),
)
const DiagnosticsPage = lazy(() =>
  import('./pages/diagnostics/DiagnosticsPage').then(({ DiagnosticsPage }) => ({ default: DiagnosticsPage })),
)
const PharmacyPage = lazy(() =>
  import('./pages/pharmacy/PharmacyPage').then(({ PharmacyPage }) => ({ default: PharmacyPage })),
)
const OperationsPage = lazy(() =>
  import('./pages/operations/OperationsPage').then(({ OperationsPage }) => ({ default: OperationsPage })),
)
const BillingPage = lazy(() =>
  import('./pages/operations/BillingPage').then(({ BillingPage }) => ({ default: BillingPage })),
)
const InpatientPage = lazy(() =>
  import('./pages/operations/InpatientPage').then(({ InpatientPage }) => ({ default: InpatientPage })),
)
const WorkforcePage = lazy(() =>
  import('./pages/operations/WorkforcePage').then(({ WorkforcePage }) => ({ default: WorkforcePage })),
)
const SupplyPage = lazy(() =>
  import('./pages/operations/SupplyPage').then(({ SupplyPage }) => ({ default: SupplyPage })),
)
const CareServicesPage = lazy(() =>
  import('./pages/clinical/CareServicesPage').then(({ CareServicesPage }) => ({ default: CareServicesPage })),
)
const ReceptionPage = lazy(() =>
  import('./pages/operations/ReceptionPage').then(({ ReceptionPage }) => ({ default: ReceptionPage })),
)
const StaffPage = lazy(() =>
  import('./pages/staff/StaffPage').then(({ StaffPage }) => ({ default: StaffPage })),
)
const AuditLogsPage = lazy(() =>
  import('./pages/audit/AuditLogsPage').then(({ AuditLogsPage }) => ({ default: AuditLogsPage })),
)
const MinistryGovernancePage = lazy(() =>
  import('./pages/ministry/MinistryGovernancePage').then(({ MinistryGovernancePage }) => ({
    default: MinistryGovernancePage,
  })),
)
const NationalDashboardPage = lazy(() =>
  import('./pages/ministry/NationalDashboardPage').then(({ NationalDashboardPage }) => ({
    default: NationalDashboardPage,
  })),
)
const NationalStatisticsPage = lazy(() =>
  import('./pages/ministry/NationalStatisticsPage').then(({ NationalStatisticsPage }) => ({ default: NationalStatisticsPage })),
)
const AIModelsPage = lazy(() =>
  import('./pages/ministry/AIModelsPage').then(({ AIModelsPage }) => ({ default: AIModelsPage })),
)
const MinistryFacilityTypesPage = lazy(() =>
  import('./pages/ministry/MinistryFacilityTypesPage').then(({ MinistryFacilityTypesPage }) => ({
    default: MinistryFacilityTypesPage,
  })),
)
const MinistryGovernoratesPage = lazy(() =>
  import('./pages/ministry/MinistryGovernoratesPage').then(({ MinistryGovernoratesPage }) => ({
    default: MinistryGovernoratesPage,
  })),
)
const MinistryScopePage = lazy(() =>
  import('./pages/ministry/MinistryScopePage').then(({ MinistryScopePage }) => ({
    default: MinistryScopePage,
  })),
)
const MinistryLicensesPage = lazy(() =>
  import('./pages/ministry/MinistryLicensesPage').then(({ MinistryLicensesPage }) => ({
    default: MinistryLicensesPage,
  })),
)
const FacilityDetailsPage = lazy(() =>
  import('./pages/ministry/FacilityDetailsPage').then(({ FacilityDetailsPage }) => ({
    default: FacilityDetailsPage,
  })),
)
const MinistryDepartmentsPage = lazy(() =>
  import('./pages/ministry/MinistryDepartmentsPage').then(({ MinistryDepartmentsPage }) => ({
    default: MinistryDepartmentsPage,
  })),
)
const AccountsManagementPage = lazy(() =>
  import('./pages/accounts/AccountsManagementPage').then(({ AccountsManagementPage }) => ({
    default: AccountsManagementPage,
  })),
)
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then(({ ReportsPage }) => ({ default: ReportsPage })),
)
const MinistryRegistryPage = lazy(() =>
  import('./pages/ministry/MinistryRegistryPage').then(({ MinistryRegistryPage }) => ({
    default: MinistryRegistryPage,
  })),
)
const MinistryProfessionalsPage = lazy(() =>
  import('./pages/ministry/MinistryProfessionalsPage').then(({ MinistryProfessionalsPage }) => ({
    default: MinistryProfessionalsPage,
  })),
)
const PatientPortalPage = lazy(() =>
  import('./pages/patients/PatientPortalPage').then(({ PatientPortalPage }) => ({
    default: PatientPortalPage,
  })),
)
const PatientAccessHistoryPage = lazy(() =>
  import('./pages/patients/PatientAccessHistoryPage').then(({ PatientAccessHistoryPage }) => ({
    default: PatientAccessHistoryPage,
  })),
)
const PatientNotificationsPage = lazy(() =>
  import('./pages/patients/PatientNotificationsPage').then(({ PatientNotificationsPage }) => ({
    default: PatientNotificationsPage,
  })),
)
const FacilityPrivacyPage = lazy(() =>
  import('./pages/patients/FacilityPrivacyPage').then(({ FacilityPrivacyPage }) => ({
    default: FacilityPrivacyPage,
  })),
)

function HomeRedirect() {
  const {
    isLoading,
    user,
    is_ministry_staff,
    is_superuser,
    permissions,
    is_patient_portal,
    active_organization_id,
  } = useAuth()
  if (isLoading) return null
  const noFacilityMinistryMembership =
    is_ministry_staff && (!active_organization_id || (user?.memberships.length ?? 0) === 0)
  const hasFacilityScope = ['facilities.view', 'facilities.create', 'facilities.update'].some(
    (key) => permissions[key],
  )
  const hasScope = hasFacilityScope || permissions['statistics.view']
  const destination = noFacilityMinistryMembership
    ? !is_superuser && !hasScope
      ? permissions['professionals.view']
        ? '/ministry-professionals'
        : permissions['licenses.view'] || permissions['licenses.create']
          ? '/ministry-licenses'
          : permissions['registry.view'] || permissions['registry.create']
            ? '/ministry-registry'
            : permissions['audit.view']
              ? '/ministry-audit'
              : permissions['ai_models.view']
                ? '/ministry-ai-models'
                : '/ministry-welcome'
      : is_superuser || permissions['statistics.view']
        ? '/ministry-dashboard'
        : '/ministry-facilities'
    : is_patient_portal && !active_organization_id
      ? '/patient-portal'
      : user
        ? '/dashboard'
        : '/login'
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
    <Suspense fallback={<LoadingState />}>
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/login" element={<LoginPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AppShell />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route
              path="/reception"
              element={
                <PermissionGuard requiredPermissions={['operations.appointments.view']} denyMinistry>
                  <ReceptionPage />
                </PermissionGuard>
              }
            />
            <Route path="/patient-portal" element={<PatientPortalPage />} />
            <Route path="/patient-portal/history" element={<PatientAccessHistoryPage />} />
            <Route path="/patient-portal/notifications" element={<PatientNotificationsPage />} />
            <Route
              path="/facility-privacy"
              element={
                <PermissionGuard requiredPermissions={['patients.view']} denyMinistry>
                  <FacilityPrivacyPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/reports"
              element={
                <PermissionGuard requiredPermissions={['operations.appointments.view']} denyMinistry>
                  <ReportsPage />
                </PermissionGuard>
              }
            />
            <Route path="/account-settings" element={<AccountSettingsPage />} />
            <Route
              path="/ministry-welcome"
              element={
                <section className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8">
                  <h1 className="text-xl font-bold text-slate-900">مرحبًا بك في بوابة الوزارة</h1>
                  <p className="mt-3 text-sm leading-7 text-slate-600">
                    لم تُعيّن لك صلاحيات المحافظات بعد. تواصل مع مدير الوزارة لتحديد نطاق عملك.
                  </p>
                </section>
              }
            />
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
            <Route
              path="/diagnostics"
              element={
                <PermissionGuard requiredPermissions={['lab.view']} denyMinistry>
                  <DiagnosticsPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/pharmacy"
              element={
                <PermissionGuard requiredPermissions={['pharmacy.view']} denyMinistry>
                  <PharmacyPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/billing"
              element={
                <PermissionGuard requiredPermissions={['operations.billing.view']} denyMinistry>
                  <BillingPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/inpatient"
              element={
                <PermissionGuard requiredPermissions={['operations.beds.view']} denyMinistry>
                  <InpatientPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/workforce"
              element={
                <PermissionGuard requiredPermissions={['workforce.attend', 'workforce.view']} denyMinistry>
                  <WorkforcePage />
                </PermissionGuard>
              }
            />
            <Route
              path="/supply"
              element={
                <PermissionGuard requiredPermissions={['supply.view']} denyMinistry>
                  <SupplyPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/care-services"
              element={
                <PermissionGuard requiredPermissions={['clinical.view']} denyMinistry>
                  <CareServicesPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/operations"
              element={
                <PermissionGuard
                  requiredPermissions={[
                    'operations.appointments.view',
                    'operations.billing.view',
                    'operations.beds.view',
                  ]}
                  denyMinistry
                >
                  <OperationsPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/staff"
              element={
                <PermissionGuard
                  requiredPermissions={staffPermissions}
                >
                  <StaffPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/audit-logs"
              element={
                <PermissionGuard requiredPermissions={['audit.view']}>
                  <AuditLogsPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/accounts-management"
              element={
                <PermissionGuard
                  requiredPermissions={['users.view', 'organizations.manage', 'memberships.manage']}
                >
                  <AccountsManagementPage />
                </PermissionGuard>
              }
            />
            <Route path="/ministry-governance" element={<Navigate to="/ministry-facilities" replace />} />
            <Route
              path="/ministry-facilities"
              element={
                <PermissionGuard
                  requiredPermissions={ministryManagementPermissions['ministry-facilities']}
                >
                  <MinistryGovernancePage />
                </PermissionGuard>
              }
            />
            <Route
              path="/ministry-facility-types"
              element={
                <PermissionGuard requiredPermissions={ministryManagementPermissions['ministry-facility-types']}>
                  <MinistryFacilityTypesPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/ministry-departments"
              element={
                <PermissionGuard requiredPermissions={ministryManagementPermissions['ministry-departments']}>
                  <MinistryDepartmentsPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/ministry-governorates"
              element={
                <PermissionGuard requiredPermissions={ministryManagementPermissions['ministry-governorates']}>
                  <MinistryGovernoratesPage />
                </PermissionGuard>
              }
            />
            <Route path="/ministry-administrative-units" element={<Navigate to="/ministry-facilities" replace />} />
            <Route path="/ministry-scopes" element={<MinistryScopePage />} />
            <Route
              path="/ministry-dashboard"
              element={
                <PermissionGuard requiredPermissions={['statistics.view']}>
                  <NationalDashboardPage />
                </PermissionGuard>
              }
            />
            <Route path="/ministry-statistics" element={
              <PermissionGuard requiredPermissions={['statistics.view']}><NationalStatisticsPage /></PermissionGuard>
            } />
            <Route
              path="/ministry-ai-models"
              element={
                <PermissionGuard requiredPermissions={ministryManagementPermissions['ministry-ai-models']}>
                  <AIModelsPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/ministry-registry"
              element={
                <PermissionGuard requiredPermissions={['registry.view', 'registry.create']}>
                  <MinistryRegistryPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/ministry-professionals"
              element={
                <PermissionGuard requiredPermissions={['professionals.view']}>
                  <MinistryProfessionalsPage />
                </PermissionGuard>
              }
            />
            <Route path="/medical-specialties" element={
              <PermissionGuard requiredPermissions={ministryManagementPermissions['medical-specialties']}><MedicalSpecialtiesPage /></PermissionGuard>
            } />
            <Route
              path="/ministry-licenses"
              element={
                <PermissionGuard requiredPermissions={ministryManagementPermissions['ministry-licenses']}>
                  <MinistryLicensesPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/ministry-accounts"
              element={
                <PermissionGuard requiredPermissions={ministryManagementPermissions['ministry-accounts']}>
                  <AccountsManagementPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/ministry-permission-groups"
              element={<PermissionGuard requiredPermissions={ministryManagementPermissions['ministry-permission-groups']}>
                <MinistryPermissionGroupsPage />
              </PermissionGuard>}
            />
            <Route
              path="/ministry-audit"
              element={
                <PermissionGuard requiredPermissions={['audit.view']}>
                  <AuditLogsPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/ministry-facilities/:id"
              element={
                <PermissionGuard requiredPermissions={['facilities.view']}>
                  <FacilityDetailsPage />
                </PermissionGuard>
              }
            />
            <Route
              path="/ministry-governance/facilities/:id"
              element={
                <PermissionGuard requiredPermissions={['facilities.view']}>
                  <FacilityDetailsPage />
                </PermissionGuard>
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  )
}
