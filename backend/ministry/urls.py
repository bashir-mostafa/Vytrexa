from django.urls import include, path
from rest_framework.routers import DefaultRouter

from ministry.views import (
    GovernorateScopeViewSet,
    ScopeOptionsViewSet,
    GovernorateViewSet,
    FacilityViewSet,
    MinistryStatisticsView,
    ProfessionalLicenseViewSet,
    ProfessionalDirectoryViewSet,
    deny_individual_ehr,
    FacilityTypeViewSet,
)

router = DefaultRouter()
router.register(r'governorate-scopes', GovernorateScopeViewSet, basename='governorate-scope')
router.register(r'governorate-scope-options', ScopeOptionsViewSet, basename='governorate-scope-options')
router.register(r'governorates', GovernorateViewSet, basename='ministry-governorate')
router.register(r'facilities', FacilityViewSet, basename='ministry-facility')
router.register(r'facility-types', FacilityTypeViewSet, basename='ministry-facility-type')
router.register(r'licenses', ProfessionalLicenseViewSet, basename='ministry-license')
router.register(r'professionals', ProfessionalDirectoryViewSet, basename='ministry-professional')
router.register(r'statistics', MinistryStatisticsView, basename='ministry-statistics')

urlpatterns = [
    path('', include(router.urls)),
    path('<path:resource>', deny_individual_ehr, name='ministry-deny-ehr'),
]
