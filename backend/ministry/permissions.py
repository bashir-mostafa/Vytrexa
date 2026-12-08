from rest_framework.permissions import BasePermission


class IsMinistryStaff(BasePermission):
    message = 'Ministry staff access is required.'

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and user.is_active
            and user.deleted_at is None
            and user.is_ministry_staff is True
        )
