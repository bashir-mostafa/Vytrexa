from rest_framework.routers import DefaultRouter

from clinical.views import (
    ClinicalOrderViewSet,
    DiagnosisViewSet,
    EncounterViewSet,
    PrescriptionViewSet,
)

router = DefaultRouter()
router.register(r'encounters', EncounterViewSet, basename='clinical-encounter')
router.register(r'diagnoses', DiagnosisViewSet, basename='clinical-diagnosis')
router.register(r'prescriptions', PrescriptionViewSet, basename='clinical-prescription')
router.register(r'orders', ClinicalOrderViewSet, basename='clinical-order')

urlpatterns = router.urls
