import contextvars
from typing import Optional
from django.db import connection

# Context variables for multi-tenancy and request context
_current_tenant_id: contextvars.ContextVar[Optional[int]] = contextvars.ContextVar('current_tenant_id', default=None)
_current_user_id: contextvars.ContextVar[Optional[int]] = contextvars.ContextVar('current_user_id', default=None)
_is_ministry_staff: contextvars.ContextVar[bool] = contextvars.ContextVar('is_ministry_staff', default=False)


def get_current_tenant_id() -> Optional[int]:
    return _current_tenant_id.get()


def set_current_tenant_id(tenant_id: Optional[int]) -> None:
    if tenant_id is None or not str(tenant_id).strip():
        tenant_id = None
    else:
        tenant_id = int(tenant_id)

    _current_tenant_id.set(tenant_id)
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT set_config('app.current_tenant_id', %s, true)",
            [str(tenant_id) if tenant_id is not None else '-1'],
        )


def get_current_user_id() -> Optional[int]:
    return _current_user_id.get()


def set_current_user_id(user_id: Optional[int]) -> None:
    _current_user_id.set(user_id)
    val = str(user_id) if user_id is not None else '-1'
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT set_config('custom.app.current_user_id', %s, true)",
            [val],
        )


def get_is_ministry_staff() -> bool:
    return _is_ministry_staff.get()


def set_is_ministry_staff(is_ministry_staff: bool) -> None:
    _is_ministry_staff.set(is_ministry_staff)
    val = 'true' if is_ministry_staff else 'false'
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT set_config('custom.app.is_ministry_staff', %s, true)",
            [val],
        )


def restore_context(tenant_id: Optional[int], user_id: Optional[int], ministry_staff: bool) -> None:
    _current_tenant_id.set(tenant_id)
    _current_user_id.set(user_id)
    _is_ministry_staff.set(ministry_staff)
