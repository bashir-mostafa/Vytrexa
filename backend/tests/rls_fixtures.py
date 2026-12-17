from contextlib import contextmanager
from uuid import uuid4

from accounts.models import User
from core.context import (
    get_current_user_id, get_is_ministry_staff, set_current_user_id, set_is_ministry_staff,
)
from core.models import Department


@contextmanager
def fixture_administrator():
    previous = get_current_user_id(), get_is_ministry_staff()
    suffix = uuid4().hex
    admin = User.objects.create(
        username='fixture-' + suffix, email=suffix + '@example.test',
        full_name='Fixture administrator', is_ministry_staff=True, is_superuser=True,
    )
    set_current_user_id(admin.pk)
    set_is_ministry_staff(True)
    try:
        yield admin
    finally:
        set_current_user_id(previous[0])
        set_is_ministry_staff(previous[1])


def create_fixture_department(**kwargs):
    with fixture_administrator():
        return Department.all_objects.create(**kwargs)


def execute_as_fixture_admin(cursor, sql, params=None):
    with fixture_administrator():
        cursor.execute(sql, params)
