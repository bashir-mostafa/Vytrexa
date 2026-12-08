from django.urls import include, path
from rest_framework.routers import DefaultRouter

from ministry.views import (
    FacilityViewSet,
    MinistryStatisticsView,
    ProfessionalLicenseViewSet,
    deny_individual_ehr,
)

router = DefaultRouter()
router.register(r'facilities', FacilityViewSet, basename='ministry-facility')
router.register(r'licenses', ProfessionalLicenseViewSet, basename='ministry-license')
router.register(r'statistics', MinistryStatisticsView, basename='ministry-statistics')

urlpatterns = [
    path('', include(router.urls)),
    path('<path:resource>', deny_individual_ehr, name='ministry-deny-ehr'),
]
