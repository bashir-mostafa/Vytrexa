from django.db import models


class MedicalSpecialty(models.Model):
    name = models.CharField(max_length=255, unique=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ['name']
from core.context import get_current_tenant_id


class TenantManager(models.Manager):
    """
    Manager that automatically filters querysets by the current tenant.
    Returns qs.none() when no tenant context is set.
    """
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if not tenant_id:
            return super().get_queryset().none()
        return super().get_queryset().filter(organization_id=tenant_id)


class Organization(models.Model):
    """
    Represents a tenant organization (e.g., hospital, clinic, lab, pharmacy, HQ).
    """
    name = models.CharField(max_length=255)
    latitude = models.FloatField(null=True, blank=True)
    longitude = models.FloatField(null=True, blank=True)
    governorate = models.CharField(max_length=100, blank=True, default='', db_default='')
    org_type = models.CharField(max_length=50)
    parent = models.ForeignKey(
        'self',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='children',
        db_column='parent_id',
    )
    enabled_modules = models.JSONField(default=dict)
    is_active = models.BooleanField(default=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    # Keep both the conventional manager used by application code and an
    # explicit unscoped manager used by administrative maintenance commands.
    objects = models.Manager()
    all_objects = models.Manager()

    class Meta:
        db_table = 'organization'

    def __str__(self):
        return f"{self.name} ({self.org_type})"


class Governorate(models.Model):
    name = models.CharField(max_length=100, unique=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = 'governorate'
        ordering = ['name']

    def __str__(self):
        return self.name


class FacilityType(models.Model):
    code = models.CharField(max_length=50, unique=True)
    name = models.CharField(max_length=120)
    description = models.TextField(blank=True, default='')
    default_modules = models.JSONField(default=dict)
    is_active = models.BooleanField(default=True)
    is_system = models.BooleanField(default=False)
    allowed_modules = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'facility_type'
        ordering = ['name', 'id']


class TenantModel(models.Model):
    """
    Abstract base model for all tenant-scoped entities.
    Enforces organization_id foreign key and TenantManager.
    """
    organization = models.ForeignKey(
        Organization,
        on_delete=models.CASCADE,
        db_column='organization_id',
        related_name='%(class)ss',
    )

    objects = TenantManager()
    all_objects = models.Manager()

    class Meta:
        abstract = True


class DepartmentTemplate(models.Model):
    """A shared department name that can be assigned to multiple organizations."""
    name = models.CharField(max_length=255)
    normalized_name = models.CharField(max_length=255, unique=True, editable=False)
    is_active = models.BooleanField(default=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'department_template'
        ordering = ['name', 'id']


class Department(TenantModel):
    """
    Department within an organization. Inherits TenantModel for tenant isolation.
    """
    name = models.CharField(max_length=255)
    template = models.ForeignKey(
        DepartmentTemplate, null=True, blank=True, on_delete=models.PROTECT,
        related_name='assignments',
    )
    code = models.CharField(max_length=50)
    is_active = models.BooleanField(default=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'department'
        constraints = [
            models.UniqueConstraint(fields=['organization', 'template'], condition=models.Q(deleted_at__isnull=True),
                                    name='unique_department_template_per_org'),
        ]

    def __str__(self):
        return f"{self.name} - {self.code}"
