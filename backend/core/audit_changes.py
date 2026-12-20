from copy import deepcopy


def snapshot_fields(instance, fields):
    """Capture explicitly selected administrative fields before a serializer mutates the instance."""
    values = {}
    for field in fields:
        value = getattr(instance, field)
        values[field] = value.isoformat() if hasattr(value, 'isoformat') else deepcopy(value)
    return values


def changed_fields(before, after):
    changed = [field for field in before if before[field] != after.get(field)]
    return {
        'before': {field: before[field] for field in changed},
        'after': {field: after[field] for field in changed},
    }


ORGANIZATION_AUDIT_FIELDS = (
    'name', 'org_type', 'governorate', 'parent_id', 'latitude', 'longitude', 'enabled_modules', 'is_active',
)
