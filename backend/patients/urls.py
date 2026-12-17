from rest_framework.routers import DefaultRouter
from django.urls import path

from patients.views import (
    AccessRequestViewSet,
    ConsentViewSet,
    EmergencyAccessViewSet,
    MasterPatientViewSet,
    MatchCandidateViewSet,
    PatientLinkViewSet,
)
from patients.national_registry import NationalPatientRegistryView, NationalPatientLinkView, NationalRegistryOrganizationsView, NationalPatientAccountLinkView
from patients.facility_privacy import FacilityPrivacyView
from patients.patient_portal import (
    PatientPortalView, PatientPortalDecisionView, PatientPortalRevokeView, PatientPortalHistoryView,
    PatientPortalNotificationsView, PatientPortalNotificationReadView,
)

router = DefaultRouter()
router.register(r'master-patients', MasterPatientViewSet, basename='master-patient')
router.register(r'match-candidates', MatchCandidateViewSet, basename='match-candidate')
router.register(r'links', PatientLinkViewSet, basename='patient-link')
router.register(r'access-requests', AccessRequestViewSet, basename='access-request')
router.register(r'consents', ConsentViewSet, basename='patient-consent')
router.register(r'emergency-access', EmergencyAccessViewSet, basename='emergency-access')

urlpatterns = [
    path('facility-privacy/', FacilityPrivacyView.as_view(), name='facility-privacy'),
    path('portal/', PatientPortalView.as_view(), name='patient-portal'),
    path('portal/access-history/', PatientPortalHistoryView.as_view(), name='patient-portal-access-history'),
    path('portal/notifications/', PatientPortalNotificationsView.as_view(), name='patient-portal-notifications'),
    path('portal/notifications/read-all/', PatientPortalNotificationReadView.as_view(), name='patient-portal-notifications-read-all'),
    path('portal/notifications/<int:notification_id>/read/', PatientPortalNotificationReadView.as_view(), name='patient-portal-notification-read'),
    path('portal/requests/<int:request_id>/decision/', PatientPortalDecisionView.as_view(), name='patient-portal-decision'),
    path('portal/consents/<int:consent_id>/revoke/', PatientPortalRevokeView.as_view(), name='patient-portal-revoke'),
    path('national-registry/organizations/', NationalRegistryOrganizationsView.as_view(), name='national-registry-organizations'),
    path("national-registry/<int:patient_id>/link/", NationalPatientLinkView.as_view(), name="national-patient-link"),
    path('national-registry/<int:patient_id>/account/', NationalPatientRegistryView.as_view(), name='national-patient-account'),
    path('national-registry/<int:patient_id>/account/link/', NationalPatientAccountLinkView.as_view(), name='national-patient-account-link'),
    path('national-registry/', NationalPatientRegistryView.as_view(), name='national-patient-registry'),
    path('national-registry/<int:patient_id>/', NationalPatientRegistryView.as_view(), name='national-patient-registry-detail'),
] + router.urls
