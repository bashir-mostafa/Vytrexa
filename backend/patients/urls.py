from rest_framework.routers import DefaultRouter

from patients.views import (
    AccessRequestViewSet,
    ConsentViewSet,
    EmergencyAccessViewSet,
    MasterPatientViewSet,
    MatchCandidateViewSet,
    PatientLinkViewSet,
)

router = DefaultRouter()
router.register(r'master-patients', MasterPatientViewSet, basename='master-patient')
router.register(r'match-candidates', MatchCandidateViewSet, basename='match-candidate')
router.register(r'links', PatientLinkViewSet, basename='patient-link')
router.register(r'access-requests', AccessRequestViewSet, basename='access-request')
router.register(r'consents', ConsentViewSet, basename='patient-consent')
router.register(r'emergency-access', EmergencyAccessViewSet, basename='emergency-access')

urlpatterns = router.urls
