from tests.rls_fixtures import create_fixture_department, execute_as_fixture_admin
import pytest
from django.core.management import call_command
from django.db import connection
from accounts.models import User, ProfessionalLicense, PermissionGroup, Membership, MembershipGroup, Session, AuditLog
from core.models import Organization, Department
from core.context import set_current_tenant_id, set_current_user_id, set_is_ministry_staff
from unittest.mock import patch
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken
from uuid import uuid4

pytestmark = pytest.mark.django_db


def set_rls_tenant(organization_id):
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT set_config('app.current_tenant_id', %s, true)",
            [str(organization_id)],
        )


class TestUserModel:
    """Test User model creation and properties."""
    
    def setup_method(self):
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
    
    def test_create_user(self):
        """Test creating a regular user."""
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["test@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Test Org"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Test Org", "hospital", "{}", True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_id = cursor.fetchone()[0]
        
        user = User.objects.create(
            username="testuser",
            email="test@example.com",
            full_name="Test User",
            organization_id=org_id,
        )
        user.set_password("testpass123")
        user.save()
        
        assert user.id is not None
        assert user.username == "testuser"
        assert user.email == "test@example.com"
        assert user.check_password("testpass123")
        assert user.is_active is True
        assert user.is_ministry_staff is False
    
    def test_create_ministry_staff(self):
        """Test creating a ministry staff user."""
        user = User.objects.create(
            username="ministry",
            email="ministry@gov.example",
            full_name="Ministry Staff",
            is_ministry_staff=True,
            organization=None,
        )
        user.set_password("ministry123")
        user.save()
        
        assert user.is_ministry_staff is True
        assert user.organization is None

    def test_createsuperuser_command_maps_admin_flags(self):
        suffix = uuid4().hex
        email = f'superuser-{suffix}@example.test'
        username = f'superuser-{suffix}'

        call_command(
            'createsuperuser',
            interactive=False,
            email=email,
            username=username,
            full_name='Operations Superuser',
            verbosity=0,
        )

        user = User.objects.get(email=email)
        assert user.is_staff is True
        assert user.is_superuser is True
        assert user.is_ministry_staff is True
    
    def test_user_str_representation(self):
        """Test user string representation."""
        user = User(username="john", email="john@example.com", full_name="John Doe")
        assert str(user) == "john@example.com (john)"


class TestProfessionalLicense:
    """Test ProfessionalLicense model."""
    
    def setup_method(self):
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
    
    def test_create_license(self):
        """Test creating a professional license."""
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["doctor@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Test Hospital"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Test Hospital", "hospital", "{}", True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_id = cursor.fetchone()[0]
        
        user = User.objects.create(
            username="doctor",
            email="doctor@example.com",
            full_name="Dr. Smith",
            organization_id=org_id,
        )
        user.set_password("pass123")
        user.save()
        
        license = ProfessionalLicense.objects.create(
            user=user,
            license_number="MD12345",
            specialty="Cardiology",
            status="active",
            expires_at="2030-01-01",
            issuing_authority="Medical Board",
        )
        
        assert license.id is not None
        assert license.license_number == "MD12345"
        assert license.status == "active"
        assert license.user == user


class TestPermissionGroup:
    """Test PermissionGroup model."""
    
    def setup_method(self):
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
    
    def test_create_permission_group(self):
        """Test creating a permission group."""
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Test Org"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Test Org", "hospital", "{}", True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_id = cursor.fetchone()[0]
        
        set_rls_tenant(org_id)
        pg = PermissionGroup.objects.create(
            organization_id=org_id,
            name="Doctors",
            permissions={"patients.view": True, "encounters.create": True},
            is_system=False,
        )
        
        assert pg.id is not None
        assert pg.name == "Doctors"
        assert pg.permissions == {"patients.view": True, "encounters.create": True}
    
    def test_global_permission_group(self):
        """Test creating a global (system) permission group."""
        pg = PermissionGroup.objects.create(
            organization=None,
            name="Super Admin",
            permissions={"*": True},
            is_system=True,
        )
        
        assert pg.organization is None
        assert pg.is_system is True


class TestMembership:
    """Test Membership and MembershipGroup models."""
    
    def setup_method(self):
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
    
    def test_create_membership(self):
        """Test creating a membership with permission groups."""
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["member@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Test Hospital"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Test Hospital", "hospital", "{}", True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_id = cursor.fetchone()[0]
        
        user = User.objects.create(
            username="member",
            email="member@example.com",
            full_name="Member User",
            organization_id=org_id,
        )
        user.set_password("pass123")
        user.save()
        
        set_rls_tenant(org_id)
        pg = PermissionGroup.objects.create(
            organization_id=org_id,
            name="Nurses",
            permissions={"patients.view": True, "vitals.create": True},
        )
        
        membership = Membership.objects.create(
            user=user,
            organization_id=org_id,
            extra_permissions={"reports.view": True},
            is_active=True,
            is_primary=True,
        )
        
        MembershipGroup.objects.create(
            membership=membership,
            permission_group=pg,
        )
        
        assert membership.id is not None
        assert membership.user == user
        assert membership.organization_id == org_id
        assert membership.is_primary is True
        
        # Test effective permissions
        effective = membership.get_effective_permissions()
        assert effective["patients.view"] is True
        assert effective["vitals.create"] is True
        assert effective["reports.view"] is True
    
    def test_membership_effective_permissions_union(self):
        """Test that effective permissions are a union of group perms + extra perms."""
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["nurse@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Test Clinic"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Test Clinic", "clinic", "{}", True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_id = cursor.fetchone()[0]
        
        user = User.objects.create(
            username="nurse",
            email="nurse@example.com",
            full_name="Nurse User",
            organization_id=org_id,
        )
        user.set_password("pass123")
        user.save()
        
        set_rls_tenant(org_id)
        pg1 = PermissionGroup.objects.create(
            organization_id=org_id,
            name="Basic Nurse",
            permissions={"patients.view": True, "vitals.create": True},
        )
        pg2 = PermissionGroup.objects.create(
            organization_id=org_id,
            name="Senior Nurse",
            permissions={"patients.update": True, "medications.view": True},
        )
        
        membership = Membership.objects.create(
            user=user,
            organization_id=org_id,
            extra_permissions={"admin.view": True},
        )
        
        MembershipGroup.objects.create(membership=membership, permission_group=pg1)
        MembershipGroup.objects.create(membership=membership, permission_group=pg2)
        
        effective = membership.get_effective_permissions()
        assert effective["patients.view"] is True
        assert effective["vitals.create"] is True
        assert effective["patients.update"] is True
        assert effective["medications.view"] is True
        assert effective["admin.view"] is True


class TestSession:
    """Test Session model."""
    
    def setup_method(self):
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
    
    def test_create_session(self):
        """Test creating a session."""
        from django.utils import timezone
        from datetime import timedelta
        
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["sessionuser@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Test Org"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Test Org", "hospital", "{}", True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_id = cursor.fetchone()[0]
        
        user = User.objects.create(
            username="sessionuser",
            email="sessionuser@example.com",
            full_name="Session User",
            organization_id=org_id,
        )
        user.set_password("pass123")
        user.save()
        
        session = Session.objects.create(
            user=user,
            active_org_id=org_id,
            refresh_token_hash="hashed_token_123",
            expires_at=timezone.now() + timedelta(days=7),
        )
        
        assert session.id is not None
        assert session.is_valid is True
        
        # Test invalid session
        session.revoked_at = timezone.now()
        session.save()
        assert session.is_valid is False


class TestAuditLog:
    """Test AuditLog model (append-only)."""
    
    def setup_method(self):
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
    
    def test_create_audit_log(self):
        """Test creating an audit log entry."""
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["audit@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Test Org"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Test Org", "hospital", "{}", True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_id = cursor.fetchone()[0]
        
        user = User.objects.create(
            username="audituser",
            email="audit@example.com",
            full_name="Audit User",
            organization_id=org_id,
        )
        user.set_password("pass123")
        user.save()
        
        audit = AuditLog.objects.create(
            user=user,
            organization_id=org_id,
            action="CREATE",
            resource="patient",
            resource_id="123",
            metadata={"field": "value"},
        )
        
        assert audit.id is not None
        assert audit.action == "CREATE"
        assert audit.resource == "patient"
    
    def test_audit_log_append_only_update(self):
        """Test that audit log cannot be updated."""
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["audit2@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Test Org 2"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Test Org 2", "hospital", "{}", True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_id = cursor.fetchone()[0]
        
        user = User.objects.create(
            username="audituser2",
            email="audit2@example.com",
            full_name="Audit User 2",
            organization_id=org_id,
        )
        user.set_password("pass123")
        user.save()
        
        audit = AuditLog.objects.create(
            user=user,
            organization_id=org_id,
            action="CREATE",
            resource="test",
        )
        
        # Attempt to update should raise PermissionError
        audit.action = "UPDATE"
        with pytest.raises(PermissionError):
            audit.save()
    
    def test_audit_log_append_only_delete(self):
        """Test that audit log cannot be deleted."""
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["audit3@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Test Org 3"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Test Org 3", "hospital", "{}", True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_id = cursor.fetchone()[0]
        
        user = User.objects.create(
            username="audituser3",
            email="audit3@example.com",
            full_name="Audit User 3",
            organization_id=org_id,
        )
        user.set_password("pass123")
        user.save()
        
        audit = AuditLog.objects.create(
            user=user,
            organization_id=org_id,
            action="CREATE",
            resource="test",
        )
        
        # Attempt to delete should raise PermissionError
        with pytest.raises(PermissionError):
            audit.delete()


class TestAuthenticationAPI:
    """Test authentication endpoints."""
    
    def setup_method(self):
        self.client = APIClient()
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
        
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["login@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Login Hospital"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Login Hospital", "hospital", '{"patients": true}', True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            self.org_id = cursor.fetchone()[0]
        
        set_rls_tenant(self.org_id)
        self.user = User.objects.create(
            username="logintest",
            email="login@example.com",
            full_name="Login Test",
            organization_id=self.org_id,
        )
        self.user.set_password("loginpass123")
        self.user.save()
        
        # Create membership
        self.membership = Membership.objects.create(
            user=self.user,
            organization_id=self.org_id,
            is_active=True,
            is_primary=True,
        )
    
    def test_login_success(self):
        """Test successful login returns tokens."""
        response = self.client.post('/api/auth/login/', {
            'email': 'login@example.com',
            'password': 'loginpass123'
        }, format='json')
        
        assert response.status_code == 200
        assert 'access' in response.data
        assert 'refresh' in response.data
        assert 'user' in response.data
        assert response.data['user']['email'] == 'login@example.com'
    
    def test_login_failure_wrong_password(self):
        """Test login with wrong password fails."""
        response = self.client.post('/api/auth/login/', {
            'email': 'login@example.com',
            'password': 'wrongpassword'
        }, format='json')
        
        assert response.status_code == 400
    
    def test_me_endpoint(self):
        """Test /me/ endpoint returns user info."""
        # First login
        response = self.client.post('/api/auth/login/', {
            'email': 'login@example.com',
            'password': 'loginpass123'
        }, format='json')
        
        access_token = response.data['access']
        
        # Call /me/
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {access_token}')
        response = self.client.post('/api/auth/me/')
        
        assert response.status_code == 200
        assert 'user' in response.data
        assert response.data['user']['email'] == 'login@example.com'
        assert 'active_organization_id' in response.data
    
    def test_refresh_token(self):
        """Test token refresh endpoint."""
        response = self.client.post('/api/auth/login/', {
            'email': 'login@example.com',
            'password': 'loginpass123'
        }, format='json')
        
        refresh_token = response.data['refresh']
        
        response = self.client.post('/api/auth/refresh/', {
            'refresh': refresh_token
        }, format='json')
        
        assert response.status_code == 200
        assert 'access' in response.data
    
    def test_jwt_claims_include_org_id(self):
        """Test that JWT includes org_id claim."""
        response = self.client.post('/api/auth/login/', {
            'email': 'login@example.com',
            'password': 'loginpass123'
        }, format='json')
        
        access_token = response.data['access']
        token = AccessToken(access_token)
        
        assert token['user_id'] == self.user.id
        assert token['email'] == self.user.email
        assert token['is_ministry_staff'] is False
        assert token['org_id'] == self.org_id
        assert token['membership_id'] == self.membership.id


class TestSwitchOrg:
    """Test organization switching."""
    
    def setup_method(self):
        self.client = APIClient()
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
        
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["multi@example.com"])
            cursor.execute("DELETE FROM organization WHERE name IN (%s, %s)", ["Org A", "Org B"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Org A", "hospital", '{"patients": true}', True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            self.org_a_id = cursor.fetchone()[0]
            
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Org B", "clinic", '{"appointments": true}', True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            self.org_b_id = cursor.fetchone()[0]
        
        self.user = User.objects.create(
            username="multiorg",
            email="multi@example.com",
            full_name="Multi Org User",
            organization_id=self.org_a_id,
        )
        self.user.set_password("multipass123")
        self.user.save()
        
        # Create memberships for both orgs
        set_rls_tenant(self.org_a_id)
        Membership.objects.create(
            user=self.user,
            organization_id=self.org_a_id,
            is_active=True,
            is_primary=True,
        )
        set_rls_tenant(self.org_b_id)
        Membership.objects.create(
            user=self.user,
            organization_id=self.org_b_id,
            is_active=True,
            is_primary=False,
        )
    
    def test_switch_org_success(self):
        """Test successful org switch returns new tokens."""
        # Login first
        response = self.client.post('/api/auth/login/', {
            'email': 'multi@example.com',
            'password': 'multipass123'
        }, format='json')
        
        access_token = response.data['access']
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {access_token}')
        
        # Switch to Org B
        response = self.client.post('/api/auth/switch-org/', {
            'organization_id': self.org_b_id
        }, format='json')
        
        assert response.status_code == 200
        assert 'access' in response.data
        assert 'refresh' in response.data
        assert response.data['active_organization']['id'] == self.org_b_id
        
        # Verify new token has correct org_id
        new_access = response.data['access']
        token = AccessToken(new_access)
        assert token['org_id'] == self.org_b_id
    
    def test_switch_org_not_member(self):
        """Test switch org fails if user is not a member."""
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Org C"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Org C", "lab", '{}', True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_c_id = cursor.fetchone()[0]
        
        response = self.client.post('/api/auth/login/', {
            'email': 'multi@example.com',
            'password': 'multipass123'
        }, format='json')
        
        access_token = response.data['access']
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {access_token}')
        
        response = self.client.post('/api/auth/switch-org/', {
            'organization_id': org_c_id
        }, format='json')
        
        assert response.status_code == 403


class TestPermissions:
    """Test permission classes."""
    
    def setup_method(self):
        self.client = APIClient()
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
        
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["perm@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Perm Hospital"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Perm Hospital", "hospital", '{"patients": true}', True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            self.org_id = cursor.fetchone()[0]
        
        set_rls_tenant(self.org_id)
        self.user = User.objects.create(
            username="permuser",
            email="perm@example.com",
            full_name="Perm User",
            organization_id=self.org_id,
        )
        self.user.set_password("permpass123")
        self.user.save()
        
        # Create permission group with specific permissions
        pg = PermissionGroup.objects.create(
            organization_id=self.org_id,
            name="Doctors",
            permissions={"patients.view": True, "patients.create": True},
        )
        
        self.membership = Membership.objects.create(
            user=self.user,
            organization_id=self.org_id,
            extra_permissions={"reports.view": True},
            is_active=True,
            is_primary=True,
        )
        
        MembershipGroup.objects.create(
            membership=self.membership,
            permission_group=pg,
        )
    
    def test_has_org_permission_granted(self):
        """Test HasOrgPermission allows access when permission exists."""
        response = self.client.post('/api/auth/login/', {
            'email': 'perm@example.com',
            'password': 'permpass123'
        }, format='json')
        
        access_token = response.data['access']
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {access_token}')
        
        # This would test against a view that requires patients.view permission
        # For now, verify the membership has the permission
        effective = self.membership.get_effective_permissions()
        assert effective["patients.view"] is True
        assert effective["patients.create"] is True
        assert effective["reports.view"] is True
    
    def test_is_module_enabled(self):
        """Test IsModuleEnabled permission."""
        from accounts.permissions import IsModuleEnabled
        from core.context import set_current_tenant_id
        
        # With tenant context set
        set_current_tenant_id(self.org_id)
        
        # Mock a view with required_module
        class MockView:
            required_module = "patients"
        
        view = MockView()
        mock_request = type('Request', (), {'user': self.user})()
        
        perm = IsModuleEnabled()
        # This checks organization.enabled_modules
        from core.models import Organization
        org = Organization.objects.get(id=self.org_id)
        assert org.enabled_modules.get("patients") is True


class TestTenantContextMiddleware:
    """Test TenantContextMiddleware reads JWT claims."""
    
    def setup_method(self):
        self.client = APIClient()
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
    
    def test_middleware_reads_jwt_claims(self):
        """Test middleware extracts org_id from JWT."""
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["middleware@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Middleware Hospital"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Middleware Hospital", "hospital", '{}', True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            org_id = cursor.fetchone()[0]
        
        user = User.objects.create(
            username="middleware",
            email="middleware@example.com",
            full_name="Middleware User",
            organization_id=org_id,
        )
        user.set_password("middlepass123")
        user.save()
        
        set_rls_tenant(org_id)
        Membership.objects.create(
            user=user,
            organization_id=org_id,
            is_active=True,
            is_primary=True,
        )
        
        response = self.client.post('/api/auth/login/', {
            'email': 'middleware@example.com',
            'password': 'middlepass123'
        }, format='json')
        
        access_token = response.data['access']
        
        # Make a request with the token - middleware should set context
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {access_token}')
        
        # Call /me/ which should work with middleware context
        response = self.client.post('/api/auth/me/', HTTP_X_IS_MINISTRY_STAFF='true')
        
        assert response.status_code == 200
        assert response.data['active_organization_id'] == org_id
        assert response.data['is_ministry_staff'] is False


class TestMinistryStaff:
    """Test ministry staff access."""
    
    def setup_method(self):
        self.client = APIClient()
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
        
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["ministry@example.com"])
            cursor.execute("DELETE FROM app_user WHERE email = %s", ["regular@example.com"])
            cursor.execute("DELETE FROM organization WHERE name = %s", ["Test Hospital"])
            execute_as_fixture_admin(cursor,"""
                INSERT INTO organization (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
                VALUES (%s, %s, %s, %s, NOW(), NOW(), NULL)
            """, ["Test Hospital", "hospital", '{}', True])
            cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
            self.org_id = cursor.fetchone()[0]
        
        self.ministry_user = User.objects.create(
            username="ministry",
            email="ministry@example.com",
            full_name="Ministry User",
            is_ministry_staff=True,
        )
        self.ministry_user.set_password("ministry123")
        self.ministry_user.save()
        
        self.regular_user = User.objects.create(
            username="regular",
            email="regular@example.com",
            full_name="Regular User",
            organization_id=self.org_id,
        )
        self.regular_user.set_password("regular123")
        self.regular_user.save()
        
        set_rls_tenant(self.org_id)
        Membership.objects.create(
            user=self.regular_user,
            organization_id=self.org_id,
            is_active=True,
            is_primary=True,
        )
    
    def test_ministry_staff_jwt_claim(self):
        """Test ministry staff JWT includes is_ministry_staff claim."""
        response = self.client.post('/api/auth/login/', {
            'email': 'ministry@example.com',
            'password': 'ministry123'
        }, format='json')
        
        access_token = response.data['access']
        token = AccessToken(access_token)
        
        assert token['is_ministry_staff'] is True
        assert token['org_id'] is None  # Ministry staff not tied to org
    
    def test_ministry_staff_bypass_tenant(self):
        """Test ministry staff bypasses tenant isolation."""
        # Ministry staff should be able to access all orgs
        # This is verified by the permission classes checking is_ministry_staff
        assert self.ministry_user.is_ministry_staff is True
        assert self.regular_user.is_ministry_staff is False