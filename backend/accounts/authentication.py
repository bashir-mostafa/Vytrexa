from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication


class WorkspaceJWTAuthentication(JWTAuthentication):
    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        if validated_token.get('workspace') == 'facility' and user.is_ministry_staff and not user.is_superuser:
            membership_id = validated_token.get('membership_id')
            from accounts.models import Membership
            if not Membership.objects.filter(
                pk=membership_id, user=user, organization_id=validated_token.get('org_id'),
                is_active=True, deleted_at__isnull=True, organization__is_active=True,
                organization__deleted_at__isnull=True,
            ).exists():
                raise AuthenticationFailed('عضوية المنشأة لم تعد نشطة. سجّل الدخول مجددًا.')
            user._ministry_role = True
            user.is_ministry_staff = False
        return user
