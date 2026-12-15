from django.urls import path, include
from rest_framework.routers import DefaultRouter
from accounts.views import (
    CustomTokenObtainPairView,
    CustomTokenRefreshView,
    me_view,
    change_password_view,
    switch_org_view,
    user_onboard_view,
    user_reset_password_view,
    user_lookup_view,
    permission_catalog_view,
    user_status_view,
    UserViewSet,
    ProfessionalLicenseViewSet,
    PermissionGroupViewSet,
    MembershipViewSet,
    SessionViewSet,
    AuditLogViewSet,
)

router = DefaultRouter()
router.register(r'users', UserViewSet, basename='user')
router.register(r'licenses', ProfessionalLicenseViewSet, basename='license')
router.register(r'permission-groups', PermissionGroupViewSet, basename='permissiongroup')
router.register(r'memberships', MembershipViewSet, basename='membership')
router.register(r'sessions', SessionViewSet, basename='session')
router.register(r'audit-logs', AuditLogViewSet, basename='auditlog')

urlpatterns = [
    # Authentication endpoints
    path('login/', CustomTokenObtainPairView.as_view(), name='token_obtain_pair'),
    path('refresh/', CustomTokenRefreshView.as_view(), name='token_refresh'),
    path('me/', me_view, name='me'),
    path('change-password/', change_password_view, name='change_password'),
    path('switch-org/', switch_org_view, name='switch_org'),
    
    # User management endpoints
    path('users/onboard/', user_onboard_view, name='user_onboard'),
    path('user-onboard/', user_onboard_view, name='user_onboard_legacy'),
    path('users/lookup/', user_lookup_view, name='user_lookup'),
    path('users/<int:user_id>/reset-password/', user_reset_password_view, name='user_reset_password'),
    path('users/<int:user_id>/status/', user_status_view, name='user_status'),
    
    # Permission catalog
    path('permission-catalog/', permission_catalog_view, name='permission_catalog'),
    
    # API endpoints
    path('', include(router.urls)),
]
