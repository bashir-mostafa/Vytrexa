import json
from urllib.error import URLError

from django.conf import settings
from django.db import transaction
from django.http import StreamingHttpResponse
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AuditLog, User
from .models import AIModelAccess, AIModelConfiguration, ModelDownload
from .downloads import start_download
from django.utils import timezone
from datetime import timedelta
from .model_service import (
    MODEL_PERMISSIONS, model_permissions, active_model, canonical_name, installed_models, is_local_model,
    ollama_request, remote_model_name, valid_model_name,
)

SERVICE_ERRORS = (URLError, OSError, TimeoutError, ValueError, UnicodeDecodeError)


class ModelPermission(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated or not user.is_active or user.deleted_at:
            return False
        if user.is_superuser:
            return True
        if not user.is_ministry_staff or getattr(view, 'superuser_only', False):
            return False
        access = model_permissions(user)
        return access.get(getattr(view, 'required_model_permission', 'ai_models.view')) is True


class ModelAPIView(APIView):
    permission_classes = [IsAuthenticated, ModelPermission]

    def audit(self, request, operation, model=None):
        AuditLog.objects.create(user=request.user, action='UPDATE', resource='ai_models',
                                metadata={'operation': operation, 'model': model})

    def model_name(self, request):
        name = request.data.get('model')
        if not valid_model_name(name):
            raise ValidationError({'model': 'اسم النموذج غير صالح.'})
        return name

    @staticmethod
    def unavailable():
        return Response({'detail': 'خدمة Ollama غير متاحة حاليًا.'}, status=503)


class ModelsView(ModelAPIView):
    def get(self, request):
        try:
            models = installed_models()
            available = True
        except SERVICE_ERRORS:
            models, available = [], False
        return Response({
            'active_model': active_model(), 'service_available': available,
            'models': [{'name': item['name'], 'size': item.get('size'), 'modified_at': item.get('modified_at')}
                       for item in models],
        })


class SelectModelView(ModelAPIView):
    required_model_permission = 'ai_models.select'

    @transaction.atomic
    def post(self, request):
        name = self.model_name(request)
        config, _ = AIModelConfiguration.objects.get_or_create(pk=1, defaults={'active_model': settings.OLLAMA_MODEL})
        config = AIModelConfiguration.objects.select_for_update().get(pk=config.pk)
        try:
            names = {canonical_name(item['name']) for item in installed_models()}
        except SERVICE_ERRORS:
            return self.unavailable()
        if canonical_name(name) not in names:
            raise ValidationError({'model': 'النموذج غير مثبت في Ollama.'})
        try:
            local = is_local_model(name)
        except SERVICE_ERRORS:
            return self.unavailable()
        if not local:
            raise ValidationError({'model': 'اختر نموذجًا محليًا لحماية بيانات النظام.'})
        config.active_model = name
        config.updated_by = request.user
        config.save()
        self.audit(request, 'select', name)
        return Response({'active_model': name})


class DeleteModelView(ModelAPIView):
    required_model_permission = 'ai_models.manage'

    @transaction.atomic
    def post(self, request):
        name = self.model_name(request)
        config, _ = AIModelConfiguration.objects.get_or_create(pk=1, defaults={'active_model': settings.OLLAMA_MODEL})
        config = AIModelConfiguration.objects.select_for_update().get(pk=config.pk)
        if canonical_name(name) == canonical_name(config.active_model):
            raise ValidationError({'model': 'اختر نموذجًا فعالًا آخر قبل حذف هذا النموذج.'})
        try:
            with ollama_request('/api/delete', {'model': name}, method='DELETE'):
                pass
        except SERVICE_ERRORS:
            return self.unavailable()
        self.audit(request, 'delete', name)
        return Response({'detail': 'تم حذف النموذج.'})


class PullModelView(ModelAPIView):
    required_model_permission = 'ai_models.manage'

    def post(self, request):
        name = self.model_name(request)
        if remote_model_name(name):
            raise ValidationError({'model': 'تنزيل النماذج السحابية غير متاح في هذه الصفحة.'})
        self.audit(request, 'pull_started', name)

        def stream():
            try:
                with ollama_request('/api/pull', {'model': name, 'stream': True}, timeout=3600) as response:
                    for line in response:
                        if line.strip():
                            yield line
            except SERVICE_ERRORS:
                yield (json.dumps({'error': 'تعذر تنزيل النموذج.'}, ensure_ascii=False) + '\n').encode('utf-8')

        return StreamingHttpResponse(stream(), content_type='application/x-ndjson')


def download_data(download):
    return {
        'id': download.pk, 'name': download.name, 'status': download.status,
        'layers': download.layers, 'message': download.message, 'updated_at': download.updated_at,
    }


class ModelDownloadsView(ModelAPIView):
    def get(self, request):
        ModelDownload.objects.filter(status='running', updated_at__lt=timezone.now() - timedelta(minutes=10)).update(
            status='interrupted', message='انقطع اتصال عامل التنزيل. يمكنك الاستئناف.',
        )
        return Response([download_data(row) for row in ModelDownload.objects.order_by('-updated_at')[:50]])

    def post(self, request):
        if not request.user.is_superuser:
            access = model_permissions(request.user)
            if not access.get('ai_models.manage'):
                raise PermissionDenied()
        name = canonical_name(self.model_name(request))
        if len(name) > 200:
            raise ValidationError({'model': 'اسم النموذج طويل جدًا.'})
        if remote_model_name(name):
            raise ValidationError({'model': 'تنزيل النماذج السحابية غير متاح في هذه الصفحة.'})
        self.audit(request, 'download_started', name)
        return Response(download_data(start_download(name)), status=202)


class ModelDownloadControlView(ModelAPIView):
    required_model_permission = 'ai_models.manage'

    def post(self, request, pk):
        download = ModelDownload.objects.filter(pk=pk).first()
        if not download:
            raise ValidationError({'download': 'طلب التنزيل غير موجود.'})
        action = request.data.get('action')
        if action == 'resume':
            download = start_download(download.name)
        elif action in ('pause', 'cancel'):
            status = 'paused' if action == 'pause' else 'cancelled'
            ModelDownload.objects.filter(pk=pk, status__in=['running', 'paused', 'interrupted', 'failed']).update(
                status=status, updated_at=timezone.now(),
            )
            download.refresh_from_db()
        else:
            raise ValidationError({'action': 'الإجراء غير صالح.'})
        self.audit(request, 'download_' + action, download.name)
        return Response(download_data(download))


class ModelAccessView(ModelAPIView):
    superuser_only = True

    def get(self, request):
        access = dict(AIModelAccess.objects.values_list('user_id', 'permissions'))
        users = User.objects.filter(is_ministry_staff=True, is_superuser=False, is_active=True, deleted_at__isnull=True)
        return Response({
            'permissions': list(MODEL_PERMISSIONS),
            'users': [{'id': user.pk, 'name': user.full_name, 'email': user.email,
                       'permissions': access.get(user.pk, {})} for user in users],
        })

    def patch(self, request):
        user_id = request.data.get('user_id')
        permissions = request.data.get('permissions')
        if not isinstance(permissions, dict) or any(
            key not in MODEL_PERMISSIONS or not isinstance(value, bool) for key, value in permissions.items()
        ):
            raise ValidationError({'permissions': 'الصلاحيات غير صالحة.'})
        if any(permissions.get(key) for key in MODEL_PERMISSIONS[1:]) and not permissions.get('ai_models.view'):
            raise ValidationError({'permissions': 'فعّل صلاحية العرض أولًا.'})
        try:
            user = User.objects.get(pk=user_id, is_ministry_staff=True, is_superuser=False,
                                    is_active=True, deleted_at__isnull=True)
        except (User.DoesNotExist, ValueError, TypeError):
            raise ValidationError({'user_id': 'حساب الوزارة غير صالح.'})
        AIModelAccess.objects.update_or_create(user=user, defaults={'permissions': permissions})
        self.audit(request, 'permissions_update')
        return Response({'permissions': permissions})
