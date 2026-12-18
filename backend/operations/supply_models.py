from django.conf import settings
from django.db import models
from django.db.models import Q

from core.models import TenantModel


class Supplier(TenantModel):
    name = models.CharField(max_length=200)
    contact = models.CharField(max_length=200, blank=True, default='')
    is_active = models.BooleanField(default=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'supply_supplier'


class SupplyWarehouse(TenantModel):
    name = models.CharField(max_length=150)
    is_active = models.BooleanField(default=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'supply_warehouse'


class SupplyItem(TenantModel):
    code = models.CharField(max_length=80)
    name = models.CharField(max_length=200)
    unit = models.CharField(max_length=50)
    is_active = models.BooleanField(default=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'supply_item'
        constraints = [models.UniqueConstraint(fields=['organization', 'code'], name='uq_supply_item_code')]


class SupplyBalance(TenantModel):
    warehouse = models.ForeignKey(SupplyWarehouse, on_delete=models.PROTECT)
    item = models.ForeignKey(SupplyItem, on_delete=models.PROTECT)
    quantity = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = 'supply_balance'
        constraints = [models.UniqueConstraint(fields=['warehouse', 'item'], name='uq_supply_balance')]


class PurchaseOrder(TenantModel):
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT)
    warehouse = models.ForeignKey(SupplyWarehouse, on_delete=models.PROTECT)
    status = models.CharField(max_length=20, default='draft', choices=[
        ('draft', 'Draft'), ('submitted', 'Submitted'), ('approved', 'Approved'),
        ('partial', 'Partial'), ('received', 'Received'), ('cancelled', 'Cancelled'),
    ])
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'purchase_order'
        ordering = ['-created_at']


class PurchaseLine(TenantModel):
    order = models.ForeignKey(PurchaseOrder, on_delete=models.PROTECT, related_name='lines')
    item = models.ForeignKey(SupplyItem, on_delete=models.PROTECT)
    quantity = models.PositiveIntegerField()
    received = models.PositiveIntegerField(default=0)
    unit_price = models.DecimalField(max_digits=12, decimal_places=2)

    class Meta:
        db_table = 'purchase_line'
        constraints = [
            models.UniqueConstraint(fields=['order', 'item'], name='uq_purchase_line_item'),
            models.CheckConstraint(condition=Q(quantity__gt=0, received__lte=models.F('quantity'), unit_price__gte=0),
                                   name='ck_purchase_line_amounts'),
        ]


class SupplyMovement(TenantModel):
    item = models.ForeignKey(SupplyItem, on_delete=models.PROTECT)
    warehouse = models.ForeignKey(SupplyWarehouse, on_delete=models.PROTECT)
    quantity = models.IntegerField()
    kind = models.CharField(max_length=20, choices=[('receipt', 'Receipt'), ('transfer', 'Transfer'), ('adjustment', 'Adjustment')])
    order = models.ForeignKey(PurchaseOrder, null=True, on_delete=models.PROTECT)
    reference = models.CharField(max_length=200)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'supply_movement'
        ordering = ['-created_at']
