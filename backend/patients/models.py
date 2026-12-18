from django.conf import settings
from django.db import models
from django.utils import timezone
import uuid

from core.context import get_current_tenant_id
from core.models import Organization, TenantManager


class PatientTenantFieldManager(models.Manager):
    tenant_field = 'organization'

    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if not tenant_id:
            return super().get_queryset().none()
        return super().get_queryset().filter(**{f'{self.tenant_field}_id': tenant_id})


class RequestTenantManager(PatientTenantFieldManager):
    tenant_field = 'requesting_org'


class ConsentTenantManager(PatientTenantFieldManager):
    tenant_field = 'granted_by_org'


class MasterPatient(models.Model):
    id = models.BigAutoField(primary_key=True)
    vytrexa_uid = models.CharField(
        max_length=50,
        unique=True,
        null=True,
        blank=True,
        db_column='national_id',
    )
    full_name = models.CharField(max_length=255)
    first_name = models.CharField(max_length=80, blank=True, default='')
    father_name = models.CharField(max_length=80, blank=True, default='')
    family_name = models.CharField(max_length=80, blank=True, default='')
    mother_name = models.CharField(max_length=150, blank=True, default='')
    emergency_card_token = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    normalized_name = models.CharField(max_length=255, blank=True, default='')
    date_of_birth = models.DateField(db_column='birth_date')
    birth_place = models.CharField(max_length=150, blank=True, default='')
    gender = models.CharField(max_length=10, blank=True, default='')
    phone = models.CharField(max_length=50, blank=True, default='')
    registration_governorate = models.ForeignKey(
        'core.Governorate', on_delete=models.PROTECT, null=True, blank=True, related_name='+',
    )
    portal_user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='national_patient_identity', db_column='portal_user_id',
    )
    blood_type = models.CharField(max_length=3, blank=True, default='')
    allergies = models.JSONField(default=list, blank=True)
    chronic_conditions = models.JSONField(default=list, blank=True)
    is_active = models.BooleanField(default=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    merged_into = models.ForeignKey(
        'self',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='merged_into_id',
        related_name='merged_patients',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = models.Manager()

    class Meta:
        db_table = 'master_patient'
        ordering = ['id']
        indexes = [
            models.Index(fields=['full_name'], name='idx_master_patient_name'),
            models.Index(fields=['date_of_birth'], name='idx_master_patient_dob'),
        ]

    def __str__(self):
        return f'{self.full_name} ({self.vytrexa_uid or self.pk})'

    def save(self, *args, **kwargs):
        self.normalized_name = ' '.join(self.full_name.casefold().split())
        super().save(*args, **kwargs)


class PatientIdentityPhoto(models.Model):
    patient = models.OneToOneField(MasterPatient, on_delete=models.CASCADE, related_name='identity_photo')
    image = models.BinaryField(editable=False)
    updated_at = models.DateTimeField(auto_now=True)


class PatientLink(models.Model):
    id = models.BigAutoField(primary_key=True)
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.CASCADE,
        db_column='patient_id',
        related_name='patient_links',
    )
    organization = models.ForeignKey(
        Organization,
        on_delete=models.CASCADE,
        db_column='organization_id',
        related_name='patient_links',
    )
    local_mrn = models.CharField(max_length=64)
    is_primary = models.BooleanField(default=False)
    linked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='linked_by_id',
        related_name='patient_links_created',
    )
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = TenantManager()
    all_objects = models.Manager()

    class Meta:
        db_table = 'patient_link'
        ordering = ['id']
        constraints = [
            models.UniqueConstraint(
                fields=['organization', 'local_mrn'],
                name='uq_patient_link_org_mrn',
            ),
            models.UniqueConstraint(
                fields=['organization', 'patient'],
                condition=models.Q(is_primary=True, deleted_at__isnull=True),
                name='uq_patient_link_primary',
            ),
        ]

    def __str__(self):
        return f'{self.local_mrn} @ {self.organization_id}'


class FacilityIdentityRequest(models.Model):
    patient = models.ForeignKey(MasterPatient, on_delete=models.PROTECT, related_name='facility_identity_requests')
    organization = models.ForeignKey(Organization, on_delete=models.PROTECT, related_name='identity_requests')
    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, related_name='+')
    status = models.CharField(max_length=16, default='pending', choices=[('pending', 'Pending'), ('linked', 'Linked')])
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True)

    class Meta:
        db_table = 'facility_identity_request'
        constraints = [models.UniqueConstraint(fields=['patient', 'organization'], name='uq_facility_identity_request')]


class MatchCandidate(models.Model):
    STATUS_PENDING = 'pending'
    STATUS_CONFIRMED = 'confirmed'
    STATUS_REJECTED = 'rejected'
    STATUS_CHOICES = [
        (STATUS_PENDING, 'Pending'),
        (STATUS_CONFIRMED, 'Confirmed'),
        (STATUS_REJECTED, 'Rejected'),
    ]

    id = models.BigAutoField(primary_key=True)
    source_patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.CASCADE,
        db_column='source_patient_id',
        related_name='match_candidates_as_source',
    )
    target_patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.CASCADE,
        db_column='target_patient_id',
        related_name='match_candidates_as_target',
    )
    similarity_score = models.DecimalField(max_digits=5, decimal_places=4)
    match_reasons = models.JSONField(default=list)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_PENDING)
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='reviewed_by_id',
        related_name='patient_matches_reviewed',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'match_candidate'
        ordering = ['-similarity_score', '-created_at']
        constraints = [
            models.UniqueConstraint(
                fields=['source_patient', 'target_patient'],
                name='uq_match_candidate_pair',
            ),
            models.CheckConstraint(
                condition=~models.Q(source_patient=models.F('target_patient')),
                name='ck_match_candidate_distinct',
            ),
        ]


class AccessRequest(models.Model):
    STATUS_PENDING = 'pending'
    STATUS_APPROVED = 'approved'
    STATUS_REJECTED = 'rejected'
    STATUS_EXPIRED = 'expired'
    STATUS_CHOICES = [
        (STATUS_PENDING, 'Pending'),
        (STATUS_APPROVED, 'Approved'),
        (STATUS_REJECTED, 'Rejected'),
        (STATUS_EXPIRED, 'Expired'),
    ]

    id = models.BigAutoField(primary_key=True)
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.CASCADE,
        db_column='patient_id',
        related_name='access_requests',
    )
    requesting_org = models.ForeignKey(
        Organization,
        on_delete=models.CASCADE,
        db_column='organization_id',
        related_name='patient_access_requests',
    )
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        db_column='requested_by_id',
        related_name='patient_access_requests',
    )
    reason = models.TextField()
    requested_scope = models.JSONField(default=dict, blank=True)
    requesting_org_name = models.CharField(max_length=255, blank=True, default='')
    requested_expires_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_PENDING)
    expires_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = RequestTenantManager()
    all_objects = models.Manager()

    class Meta:
        db_table = 'access_request'
        ordering = ['-created_at']

    @property
    def is_expired(self):
        return self.expires_at is not None and self.expires_at <= timezone.now()


class Consent(models.Model):
    STATUS_ACTIVE = 'active'
    STATUS_REVOKED = 'revoked'
    STATUS_EXPIRED = 'expired'
    STATUS_CHOICES = [
        (STATUS_ACTIVE, 'Active'),
        (STATUS_REVOKED, 'Revoked'),
        (STATUS_EXPIRED, 'Expired'),
    ]

    id = models.BigAutoField(primary_key=True)
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.CASCADE,
        db_column='patient_id',
        related_name='consents',
    )
    granted_by_org = models.ForeignKey(
        Organization,
        on_delete=models.CASCADE,
        db_column='organization_id',
        related_name='patient_consents_granted',
    )
    granted_to_org = models.ForeignKey(
        Organization,
        on_delete=models.CASCADE,
        db_column='granted_to_org_id',
        related_name='patient_consents_received',
    )
    granted_by_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='granted_by_user_id',
        related_name='patient_consents_granted',
    )
    scope = models.JSONField(default=dict)
    granted_to_org_name = models.CharField(max_length=255, blank=True, default='')
    access_request = models.ForeignKey(
        AccessRequest, on_delete=models.PROTECT, null=True, blank=True, related_name='consents',
    )
    authorization_method = models.CharField(max_length=20, default='legacy')
    authorization_reference = models.CharField(max_length=255, blank=True, default='')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_ACTIVE)
    granted_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = ConsentTenantManager()
    all_objects = models.Manager()

    class Meta:
        db_table = 'consent'
        ordering = ['-granted_at']

    @property
    def is_valid(self):
        return (
            self.status == self.STATUS_ACTIVE
            and self.revoked_at is None
            and (self.expires_at is None or self.expires_at > timezone.now())
        )


class EmergencyAccess(models.Model):
    id = models.BigAutoField(primary_key=True)
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.CASCADE,
        db_column='patient_id',
        related_name='emergency_accesses',
    )
    organization = models.ForeignKey(
        Organization,
        on_delete=models.CASCADE,
        db_column='organization_id',
        related_name='patient_emergency_accesses',
    )
    accessed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        db_column='accessed_by_id',
        related_name='patient_emergency_accesses',
    )
    reason = models.TextField()
    justification_code = models.CharField(max_length=50)
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    objects = TenantManager()
    all_objects = models.Manager()

    class Meta:
        db_table = 'emergency_access'
        ordering = ['-created_at']

    @property
    def is_valid(self):
        return self.revoked_at is None and self.expires_at > timezone.now()


class PatientAccessEvent(models.Model):
    patient = models.ForeignKey(MasterPatient, on_delete=models.PROTECT, related_name='access_events')
    organization = models.ForeignKey(Organization, on_delete=models.PROTECT, related_name='patient_access_events')
    organization_name = models.CharField(max_length=255)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='patient_access_events')
    resource = models.CharField(max_length=40)
    operation = models.CharField(max_length=10)
    access_basis = models.CharField(max_length=20)
    reason = models.TextField(blank=True, default='')
    occurred_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'patient_access_event'
        ordering = ['-occurred_at', '-id']
        indexes = [models.Index(fields=['patient', '-occurred_at'], name='idx_patient_access_time')]


class PatientAccessNotification(models.Model):
    patient = models.ForeignKey(MasterPatient, on_delete=models.PROTECT, related_name='access_notifications')
    organization = models.ForeignKey(Organization, on_delete=models.PROTECT, related_name='patient_access_notifications')
    first_event = models.ForeignKey(PatientAccessEvent, on_delete=models.PROTECT, related_name='notifications')
    created_at = models.DateTimeField(default=timezone.now)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'patient_access_notification'
        ordering = ['-created_at', '-id']
        constraints = [
            models.UniqueConstraint(fields=['patient', 'organization'], name='uq_patient_access_notice_org'),
        ]
        indexes = [models.Index(fields=['patient', 'read_at'], name='idx_patient_notice_unread')]
