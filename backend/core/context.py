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
    _current_tenant_id.set(tenant_id)
    try:
        val = str(tenant_id) if tenant_id is not None else '-1'
        with connection.cursor() as cursor:
            cursor.execute("SET custom.app.current_tenant_id = %s", [val])
    except Exception:
        pass


def get_current_user_id() -> Optional[int]:
    return _current_user_id.get()


def set_current_user_id(user_id: Optional[int]) -> None:
    _current_user_id.set(user_id)
    try:
        val = str(user_id) if user_id is not None else '-1'
        with connection.cursor() as cursor:
            cursor.execute("SET custom.app.current_user_id = %s", [val])
    except Exception:
        pass


def get_is_ministry_staff() -> bool:
    return _is_ministry_staff.get()


def set_is_ministry_staff(is_ministry_staff: bool) -> None:
    _is_ministry_staff.set(is_ministry_staff)
    try:
        val = 'true' if is_ministry_staff else 'false'
        with connection.cursor() as cursor:
            cursor.execute("SET custom.app.is_ministry_staff = %s", [val])
    except Exception:
        pass
