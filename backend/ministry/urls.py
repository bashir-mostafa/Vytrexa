from django.urls import include, path
from rest_framework.routers import DefaultRouter

from ministry.views import (
    MedicalSpecialtyViewSet,
    MinistryDepartmentDetailView,
    GovernorateScopeViewSet,
    ScopeOptionsViewSet,
    GovernorateViewSet,
    FacilityViewSet,
    MinistryStatisticsView,
    ProfessionalLicenseViewSet,
    ProfessionalDirectoryViewSet,
    deny_individual_ehr,
    FacilityTypeViewSet,
    MinistryDepartmentListView,
    DepartmentTemplateView,
    DepartmentTemplateAssignView,
)

router = DefaultRouter()
router.register(r'medical-specialties', MedicalSpecialtyViewSet, basename='medical-specialty')
router.register(r'governorate-scopes', GovernorateScopeViewSet, basename='governorate-scope')
router.register(r'governorate-scope-options', ScopeOptionsViewSet, basename='governorate-scope-options')
router.register(r'governorates', GovernorateViewSet, basename='ministry-governorate')
router.register(r'facilities', FacilityViewSet, basename='ministry-facility')
router.register(r'facility-types', FacilityTypeViewSet, basename='ministry-facility-type')
router.register(r'licenses', ProfessionalLicenseViewSet, basename='ministry-license')
router.register(r'professionals', ProfessionalDirectoryViewSet, basename='ministry-professional')
router.register(r'statistics', MinistryStatisticsView, basename='ministry-statistics')

urlpatterns = [
    path('departments/', MinistryDepartmentListView.as_view(), name='ministry-departments'),
    path('departments/<int:pk>/', MinistryDepartmentDetailView.as_view(), name='ministry-department-detail'),
    path('department-templates/', DepartmentTemplateView.as_view(), name='department-templates'),
    path('department-templates/<int:pk>/', DepartmentTemplateView.as_view(), name='department-template-detail'),
    path('department-templates/<int:pk>/assign/', DepartmentTemplateAssignView.as_view(), name='department-template-assign'),
    path('', include(router.urls)),
    path('<path:resource>', deny_individual_ehr, name='ministry-deny-ehr'),
]
