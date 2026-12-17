from django.urls import path

from core.views import (
    DepartmentDetailView,
    DepartmentListView,
    OrganizationDetailView,
    OrganizationListView,
    FacilityDashboardView,
    FacilityReportView,
    FacilityTypeCatalogView,
)

urlpatterns = [
    path('facility-type-catalog/', FacilityTypeCatalogView.as_view(), name='facility-type-catalog'),
    path('dashboard/', FacilityDashboardView.as_view(), name='facility-dashboard'),
    path('reports/', FacilityReportView.as_view(), name='facility-reports'),
    path('organizations/', OrganizationListView.as_view(), name='organization-list'),
    path('organizations/<int:pk>/', OrganizationDetailView.as_view(), name='organization-detail'),
    path('departments/', DepartmentListView.as_view(), name='department-list'),
    path('departments/<int:pk>/', DepartmentDetailView.as_view(), name='department-detail'),
]
