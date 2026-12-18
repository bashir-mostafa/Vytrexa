from django.db import models
from django.conf import settings


class AIModelConfiguration(models.Model):
    active_model = models.CharField(max_length=200)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)


class AIModelAccess(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='ai_model_access')
    permissions = models.JSONField(default=dict)
