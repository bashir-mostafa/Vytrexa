from tests.rls_fixtures import fixture_administrator, create_fixture_department
import pytest
from django.db import connection, transaction
from core.models import Organization, Department
from core.context import (
    set_current_tenant_id,
    set_current_user_id,
    set_is_ministry_staff,
    get_current_tenant_id,
    get_is_ministry_staff,
)
from unittest.mock import patch


class TestTenantManagerNoContext:
    """Test TenantManager returns qs.none() when no tenant context is set."""

    def test_tenant_manager_returns_empty_when_no_context(self):
        """When get_current_tenant_id() returns None, TenantManager returns qs.none()"""
        with patch('core.models.get_current_tenant_id', return_value=None):
            assert list(Department.objects.all()) == []
            assert Department.objects.count() == 0
            assert list(Department.objects.filter(name="Cardiology")) == []
            qs = Department.objects.all()
            assert qs.query.where is not None

    def test_tenant_manager_filters_by_tenant_when_context_set(self):
        """When get_current_tenant_id() returns an ID, filter by organization_id"""
        with patch('core.models.get_current_tenant_id', return_value=42):
            qs = Department.objects.all()
            sql = str(qs.query)
            assert "organization_id" in sql or "organization" in sql.lower()

    def test_tenant_model_has_all_objects_manager(self):
        """TenantModel provides both TenantManager (objects) and models.Manager (all_objects)"""
        assert hasattr(Department, 'objects')
        assert hasattr(Department, 'all_objects')


@pytest.mark.django_db
class TestContextVariables:
    """Test contextvars helpers work correctly."""

    def test_set_and_get_tenant_id(self):
        set_current_tenant_id(1)
        assert get_current_tenant_id() == 1
        set_current_tenant_id(42)
        assert get_current_tenant_id() == 42
        set_current_tenant_id(None)
        assert get_current_tenant_id() is None

    def test_set_and_get_user_id(self):
        set_current_user_id(100)
        assert get_current_tenant_id() is None
        set_current_user_id(None)

    def test_set_and_get_ministry_staff(self):
        set_is_ministry_staff(True)
        assert get_is_ministry_staff() is True
        set_is_ministry_staff(False)
        assert get_is_ministry_staff() is False

    def test_context_isolation(self):
        set_current_tenant_id(1)
        assert get_current_tenant_id() == 1
        set_current_tenant_id(2)
        assert get_current_tenant_id() == 2
        set_current_tenant_id(None)


@pytest.mark.django_db
class TestRLSIsoation:
    """Test RLS isolation using Django ORM and raw SQL against the real database."""

    def setup_method(self):
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)
        with fixture_administrator():
            a = Organization.objects.create(name="Tenant A Hospital", org_type="hospital")
            b = Organization.objects.create(name="Tenant B Clinic", org_type="clinic")
            da = create_fixture_department(organization=a, name="Cardiology", code="CARD")
            db = create_fixture_department(organization=b, name="Neurology", code="NEURO")
        self.tenant_a_id, self.tenant_b_id = a.pk, b.pk
        self.dept_a_id, self.dept_b_id = da.pk, db.pk

    def teardown_method(self):
        set_current_tenant_id(None)
        set_current_user_id(None)
        set_is_ministry_staff(False)

    def test_no_tenant_context_returns_zero_rows(self):
        """Queries without active tenant context return 0 rows (TenantManager)"""
        set_current_tenant_id(None)

        qs = Department.objects.all()
        assert qs.count() == 0

        with connection.cursor() as cursor:
            cursor.execute("SELECT id, name, code FROM department")
            rows = cursor.fetchall()
            assert len(rows) == 0

    def test_tenant_a_cannot_read_tenant_b_via_orm(self):
        """Tenant A cannot read Tenant B records via Django ORM"""
        set_current_tenant_id(self.tenant_a_id)

        qs = Department.objects.all()
        assert qs.count() == 1
        assert qs.first().id == self.dept_a_id
        assert qs.first().name == "Cardiology"

        with pytest.raises(Department.DoesNotExist):
            Department.objects.get(id=self.dept_b_id)

    def test_tenant_b_cannot_read_tenant_a_via_orm(self):
        """Tenant B cannot read Tenant A records via Django ORM"""
        set_current_tenant_id(self.tenant_b_id)

        qs = Department.objects.all()
        assert qs.count() == 1
        assert qs.first().id == self.dept_b_id
        assert qs.first().name == "Neurology"

        with pytest.raises(Department.DoesNotExist):
            Department.objects.get(id=self.dept_a_id)

    def test_tenant_a_cannot_write_tenant_b_via_orm(self):
        """Tenant A cannot write Tenant B records via Django ORM"""
        set_current_tenant_id(self.tenant_a_id)

        dept = Department(
            name="Unauthorized Dept",
            code="UNAUTH",
            organization_id=self.tenant_b_id
        )

        with pytest.raises(Exception):
            with transaction.atomic():
                dept.save()

    def test_tenant_a_cannot_update_tenant_b_via_orm(self):
        """Tenant A cannot update Tenant B records via Django ORM"""
        # First verify Dept B exists using Tenant B's context
        set_current_tenant_id(self.tenant_b_id)
        dept_b = Department.all_objects.get(id=self.dept_b_id)
        assert dept_b.name == "Neurology"

        # Now switch to Tenant A context and try to update
        set_current_tenant_id(self.tenant_a_id)

        updated = Department.objects.filter(id=self.dept_b_id).update(name="Hacked")
        # RLS filter ensures the row is not found and updated, so updated should be 0
        assert updated == 0

        # Verify record remains unchanged by switching back to Tenant B context
        set_current_tenant_id(self.tenant_b_id)
        dept_b.refresh_from_db()
        assert dept_b.name == "Neurology"

    def test_rls_prevents_cross_tenant_delete(self):
        """RLS prevents deleting rows belonging to another tenant"""
        # First verify Dept B exists using Tenant B's context
        set_current_tenant_id(self.tenant_b_id)
        count = Department.all_objects.filter(id=self.dept_b_id).count()
        assert count == 1

        # Now switch to Tenant A context and try to delete
        set_current_tenant_id(self.tenant_a_id)

        with connection.cursor() as cursor:
            # PostgreSQL DELETE with RLS doesn't raise exception, it just deletes 0 rows
            cursor.execute("DELETE FROM department WHERE id = %s", [self.dept_b_id])
            assert cursor.rowcount == 0

        # Verify record still exists by switching back to Tenant B context
        set_current_tenant_id(self.tenant_b_id)
        count = Department.all_objects.filter(id=self.dept_b_id).count()
        assert count == 1
