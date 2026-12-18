import unicodedata
from uuid import uuid4


def department_name_key(name):
    return unicodedata.normalize('NFKC', ' '.join(name.split())).casefold()


def assign_department(organization, template):
    """Called inside a transaction with the organization locked."""
    from core.models import Department

    departments = Department.all_objects.filter(organization=organization, deleted_at__isnull=True)
    existing = departments.filter(template=template).first()
    if existing:
        return existing, False
    # Reuse a legacy department when it already has the same name.
    for existing in departments.filter(template__isnull=True):
        if department_name_key(existing.name) == template.normalized_name:
            existing.template = template
            existing.save(update_fields=['template', 'updated_at'])
            return existing, False
    code = f'D-{template.pk}'
    if departments.filter(code=code).exists():
        code = f'D-{uuid4().hex}'
    return Department.all_objects.create(
        organization=organization, template=template, name=template.name, code=code, is_active=True,
    ), True
