from django.db import models
from django.contrib.auth.models import AbstractBaseUser, BaseUserManager
from django.utils import timezone
from core.models import Organization, Department, Governorate
from core.context import get_current_tenant_id


class UserManager(BaseUserManager):
    """Custom manager for User model."""

    @staticmethod
    def _map_admin_flags(extra_fields):
        is_staff = extra_fields.pop('is_staff', None)
        ministry_staff = extra_fields.get('is_ministry_staff')
        if is_staff is not None:
            if ministry_staff is not None and ministry_staff != is_staff:
                raise ValueError('is_staff and is_ministry_staff must have the same value')
            extra_fields['is_ministry_staff'] = is_staff
        if extra_fields.get('is_superuser', False) and not extra_fields.get('is_ministry_staff', False):
            raise ValueError('Superusers must also be ministry staff.')
    
    def create_user(self, email, username, password=None, **extra_fields):
        if not email:
            raise ValueError('Email is required')
        if not username:
            raise ValueError('Username is required')
        
        self._map_admin_flags(extra_fields)
        email = self.normalize_email(email)
        user = self.model(email=email, username=username, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user
    
    def create_superuser(self, email, username, password=None, **extra_fields):
        extra_fields.setdefault('is_staff', True)
        extra_fields.setdefault('is_superuser', True)
        extra_fields.setdefault('is_active', True)
        extra_fields.setdefault('is_ministry_staff', True)
        if extra_fields['is_staff'] is not True:
            raise ValueError('Superusers must have is_staff=True')
        if extra_fields['is_superuser'] is not True:
            raise ValueError('Superusers must have is_superuser=True')
        if extra_fields['is_ministry_staff'] is not True:
            raise ValueError('Superusers must have is_ministry_staff=True')
        return self.create_user(email, username, password, **extra_fields)


class User(AbstractBaseUser):
    """
    Custom user model matching app_user table in schema.sql.
    Uses BigAutoField (BigSERIAL) as primary key.
    Supports email/username login, organization FK, department FK,
    is_ministry_staff flag, is_active, deleted_at.
    """
    
    id = models.BigAutoField(primary_key=True)
    username = models.CharField(max_length=100, unique=True)
    email = models.EmailField(max_length=255, unique=True)
    full_name = models.CharField(max_length=255)
    national_id = models.CharField(max_length=50, null=True, blank=True)
    is_ministry_staff = models.BooleanField(default=False)
    is_superuser = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    must_change_password = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    # FK to organization (nullable for ministry staff)
    organization = models.ForeignKey(
        Organization,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='organization_id',
        related_name='users',
    )
    
    # FK to default department (nullable)
    default_department = models.ForeignKey(
        Department,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='default_department_id',
        related_name='default_users',
    )
    
    objects = UserManager()
    all_objects = models.Manager()
    
    USERNAME_FIELD = 'email'
    REQUIRED_FIELDS = ['username', 'full_name']
    
    class Meta:
        db_table = 'app_user'
        ordering = ['id']
        constraints = [
            models.UniqueConstraint(
                fields=['national_id'],
                condition=models.Q(national_id__isnull=False) & ~models.Q(national_id=''),
                name='uniq_app_user_national_id_when_present',
            ),
        ]
    
    def __str__(self):
        return f"{self.email} ({self.username})"
    
    def save(self, *args, **kwargs):
        # Django's set_password handles password hashing
        # We just need to ensure the field is set correctly
        super().save(*args, **kwargs)
    
    @property
    def is_staff(self):
        """Required by Django admin."""
        return self.is_ministry_staff
    
    def has_perm(self, perm, obj=None):
        """Check if user has a specific permission via RBAC system."""
        # Use the RBAC system for permission checks
        from accounts.models import Membership
        tenant_id = get_current_tenant_id()
        if not tenant_id and self.organization_id:
            tenant_id = self.organization_id
        if tenant_id:
            membership = Membership.objects.filter(
                user=self,
                organization_id=tenant_id,
                is_active=True,
                deleted_at__isnull=True
            ).first()
            if membership:
                effective_perms = membership.get_effective_permissions()
                return bool(effective_perms.get(perm, False))
        return self.is_superuser
    
    def has_module_perms(self, app_label):
        """Check if user has permissions in a module."""
        return self.is_superuser
    
    def get_active_memberships(self):
        """Get active memberships for this user."""
        return self.memberships.filter(is_active=True, deleted_at__isnull=True)
    
    def get_primary_membership(self):
        """Get the primary membership for this user."""
        return self.memberships.filter(is_primary=True, is_active=True, deleted_at__isnull=True).first()


class ProfessionalLicense(models.Model):
    """Professional license for healthcare providers."""
    
    LICENSE_STATUS_CHOICES = [
        ('active', 'Active'),
        ('suspended', 'Suspended'),
        ('expired', 'Expired'),
        ('revoked', 'Revoked'),
    ]
    
    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name='professional_licenses',
        db_column='user_id',
    )
    organization = models.ForeignKey(
        Organization,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='organization_id',
        related_name='professional_licenses',
    )
    department = models.ForeignKey(
        Department,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='department_id',
        related_name='professional_licenses',
    )
    license_number = models.CharField(max_length=100, unique=True)
    specialty = models.CharField(max_length=255)
    status = models.CharField(max_length=20, choices=LICENSE_STATUS_CHOICES, default='active')
    expires_at = models.DateField()
    issuing_authority = models.CharField(max_length=255)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    class Meta:
        db_table = 'professional_license'
        ordering = ['-created_at']
    
    def __str__(self):
        return f"{self.license_number} ({self.specialty})"


class PermissionGroup(models.Model):
    """
    Role/Permission group scoped to organization (or global if organization_id is null).
    Matches permission_group table in schema.sql.
    """
    
    id = models.BigAutoField(primary_key=True)
    organization = models.ForeignKey(
        Organization,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        db_column='organization_id',
        related_name='permission_groups',
    )
    name = models.CharField(max_length=100)
    permissions = models.JSONField(default=dict)  # JSONB in PostgreSQL
    is_system = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    model_users = models.ManyToManyField(User, blank=True, related_name='model_permission_groups')
    disabled_permissions = models.JSONField(default=dict, editable=False)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    objects = models.Manager()  # TenantManager would be used for organization-scoped queries
    all_objects = models.Manager()
    
    class Meta:
        db_table = 'permission_group'
        ordering = ['name']
    
    def __str__(self):
        org = self.organization.name if self.organization else "Global"
        return f"{self.name} ({org})"


class MinistryGovernorateScope(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='governorate_scopes')
    governorate = models.ForeignKey(Governorate, on_delete=models.PROTECT)
    permissions = models.JSONField(default=dict)
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = 'ministry_governorate_scope'
        constraints = [
            models.UniqueConstraint(fields=['user', 'governorate'], name='unique_ministry_governorate_scope'),
        ]


class Membership(models.Model):
    """
    User membership in an organization.
    Matches membership table in schema.sql.
    """
    
    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name='memberships',
        db_column='user_id',
    )
    organization = models.ForeignKey(
        Organization,
        on_delete=models.CASCADE,
        db_column='organization_id',
        related_name='memberships',
    )
    department = models.ForeignKey(
        Department,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='department_id',
        related_name='member_users',
    )
    departments = models.ManyToManyField(
        Department,
        blank=True,
        db_table='membership_department',
        related_name='member_memberships',
    )
    extra_permissions = models.JSONField(default=dict)
    is_active = models.BooleanField(default=True)
    is_primary = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    class Meta:
        db_table = 'membership'
        ordering = ['-is_primary', '-created_at']
    
    def __str__(self):
        return f"{self.user.username} @ {self.organization.name}"
    
    def get_effective_permissions(self):
        """
        Get effective permissions = union of permission_group permissions + extra_permissions.
        """
        if (
            not self.is_active
            or self.deleted_at is not None
            or not self.user.is_active
            or self.user.deleted_at is not None
        ):
            return {}
        effective = {key: True for key, enabled in (self.extra_permissions or {}).items()
                     if enabled is True and not key.startswith('ai_models.')}
        for mg in self.membership_groups.select_related('permission_group').filter(
            permission_group__deleted_at__isnull=True, permission_group__is_active=True,
        ):
            pg_perms = mg.permission_group.permissions or {}
            effective.update({key: True for key, enabled in pg_perms.items() if enabled is True and not key.startswith('ai_models.')})
        return effective


class MembershipGroup(models.Model):
    """
    Many-to-many link between Membership and PermissionGroup.
    Matches membership_group table in schema.sql.
    """
    
    pk = models.CompositePrimaryKey('membership_id', 'permission_group_id')
    membership = models.ForeignKey(
        Membership,
        on_delete=models.CASCADE,
        db_column='membership_id',
        related_name='membership_groups',
    )
    permission_group = models.ForeignKey(
        PermissionGroup,
        on_delete=models.CASCADE,
        db_column='permission_group_id',
        related_name='membership_groups',
    )
    assigned_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        db_table = 'membership_group'
    
    def __str__(self):
        return f"{self.membership} -> {self.permission_group}"


class Session(models.Model):
    """
    User session with refresh token.
    Matches session table in schema.sql.
    """
    
    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        db_column='user_id',
        related_name='sessions',
    )
    active_org = models.ForeignKey(
        Organization,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='active_org_id',
        related_name='active_sessions',
    )
    refresh_token_hash = models.CharField(max_length=255, unique=True)
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        db_table = 'session'
        ordering = ['-created_at']
    
    def __str__(self):
        return f"Session for {self.user.username} (org: {self.active_org})"
    
    @property
    def is_valid(self):
        return self.revoked_at is None and self.expires_at > timezone.now()


class AuditLog(models.Model):
    """
    Append-only audit log.
    Matches audit_log table in schema.sql.
    REVOKE UPDATE, DELETE from vytrexa_app enforced at database level.
    """
    
    ACTION_CHOICES = [
        ('CREATE', 'Create'),
        ('READ', 'Read'),
        ('UPDATE', 'Update'),
        ('DELETE', 'Delete'),
        ('LOGIN', 'Login'),
        ('BTG', 'Break-the-Glass'),
        ('AI_SUMMARY', 'AI Summary'),
    ]
    
    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='user_id',
        related_name='audit_logs',
    )
    organization = models.ForeignKey(
        Organization,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='organization_id',
        related_name='audit_logs',
    )
    action = models.CharField(max_length=20, choices=ACTION_CHOICES)
    resource = models.CharField(max_length=100)
    resource_id = models.CharField(max_length=64, null=True, blank=True)
    metadata = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        db_table = 'audit_log'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['organization'], name='idx_audit_log_organization'),
            models.Index(fields=['user'], name='idx_audit_log_user'),
            models.Index(fields=['-created_at'], name='idx_audit_log_created_at'),
        ]
    
    def __str__(self):
        return f"{self.action} {self.resource} by {self.user}"
    
    def save(self, *args, **kwargs):
        # Enforce append-only at application level too
        if self.pk is not None:
            raise PermissionError("AuditLog is append-only; updates are not allowed")
        super().save(*args, **kwargs)
    
    def delete(self, *args, **kwargs):
        # Enforce append-only at application level too
        raise PermissionError("AuditLog is append-only; deletion is not allowed")
