from uuid import uuid4

import pytest
from django.db import DatabaseError, connection, transaction

from accounts.models import Membership, MinistryGovernorateScope, User
from core.context import (
    get_current_tenant_id, get_current_user_id, get_is_ministry_staff,
    set_current_tenant_id, set_current_user_id, set_is_ministry_staff,
)
from core.models import Department, Governorate, Organization


@pytest.mark.django_db
def test_organization_and_department_rls():
    previous = get_current_tenant_id(), get_current_user_id(), get_is_ministry_staff()
    suffix = uuid4().hex

    def create_user(label, **kwargs):
        return User.objects.create(
            username=label + suffix, email=label + suffix + '@example.test',
            full_name=label, **kwargs,
        )

    try:
        admin = create_user('admin', is_ministry_staff=True, is_superuser=True)
        local = create_user('local')
        scoped = create_user('scoped', is_ministry_staff=True)
        set_current_tenant_id(None)
        set_current_user_id(admin.pk)
        set_is_ministry_staff(True)
        hq = Organization.objects.create(name='HQ ' + suffix, org_type='hq')
        a = Organization.objects.create(name='A ' + suffix, org_type='hospital', governorate='دمشق')
        b = Organization.objects.create(name='B ' + suffix, org_type='clinic', governorate='حلب')
        da = Department.all_objects.create(organization=a, name='A', code='A')
        db = Department.all_objects.create(organization=b, name='B', code='B')
        gov = Governorate.objects.get(name='دمشق')
        MinistryGovernorateScope.objects.create(
            user=scoped, governorate=gov,
            permissions={'facilities.create': True, 'facilities.update': True, 'managers.view': True},
        )
        set_current_tenant_id(a.pk)
        Membership.objects.create(user=local, organization=a, extra_permissions={'departments.manage': True})
        set_current_user_id(local.pk)
        set_is_ministry_staff(False)

        assert set(Organization.objects.filter(pk__in=[a.pk, b.pk]).values_list('pk', flat=True)) == {a.pk}
        assert set(Department.all_objects.filter(pk__in=[da.pk, db.pk]).values_list('pk', flat=True)) == {da.pk}
        assert Department.all_objects.filter(pk=db.pk).update(name='blocked') == 0
        Department.objects.create(organization=a, name='A2', code='A2')
        with pytest.raises(DatabaseError), transaction.atomic():
            Department.all_objects.create(organization=b, name='blocked', code='X')

        set_current_tenant_id(None)
        assert Organization.objects.filter(pk__in=[a.pk, b.pk]).count() == 1
        assert Department.all_objects.filter(pk__in=[da.pk, db.pk]).count() == 0
        set_current_user_id(scoped.pk)
        set_is_ministry_staff(True)
        assert set(Organization.objects.filter(pk__in=[a.pk, b.pk]).values_list('pk', flat=True)) == {a.pk}
        assert set(Department.all_objects.filter(pk__in=[da.pk, db.pk]).values_list('pk', flat=True)) == {da.pk}
        assert Membership.objects.filter(user=local, organization=a).exists()
        assert Organization.objects.filter(pk=hq.pk).exists()
        Organization.objects.create(name='C ' + suffix, org_type='clinic', governorate='دمشق', parent=hq)
        with pytest.raises(DatabaseError), transaction.atomic():
            Organization.objects.create(name='blocked ' + suffix, org_type='clinic', governorate='حلب')
        assert Department.all_objects.filter(pk=db.pk).update(name='blocked') == 0
    finally:
        set_current_tenant_id(previous[0])
        set_current_user_id(previous[1])
        set_is_ministry_staff(previous[2])
