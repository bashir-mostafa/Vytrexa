from django.urls import path

from core.views import DepartmentListView, OrganizationListView

urlpatterns = [
    path('organizations/', OrganizationListView.as_view(), name='organization-list'),
    path('departments/', DepartmentListView.as_view(), name='department-list'),
]
