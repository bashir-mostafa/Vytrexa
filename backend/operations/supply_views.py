from django.db import connection, transaction
from django.db.models import F
from django.utils import timezone
from rest_framework import serializers, mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError, PermissionDenied
from rest_framework.response import Response

from operations.models import Supplier, SupplyWarehouse, SupplyItem, SupplyBalance, PurchaseOrder, PurchaseLine, SupplyMovement
from operations.views import OperationsViewSetMixin, current_tenant_id
from types import SimpleNamespace
from accounts.permissions import HasOrgPermission


def lock_balance(org, warehouse, item):
    with connection.cursor() as cursor:
        cursor.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))',
                       [f'supply:{org}:{warehouse}:{item}'])
    balance, _ = SupplyBalance.all_objects.get_or_create(
        organization_id=org, warehouse_id=warehouse, item_id=item, defaults={'quantity': 0},
    )
    return SupplyBalance.all_objects.select_for_update().get(pk=balance.pk)


def reserve_reference(org, reference):
    with connection.cursor() as cursor:
        cursor.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))',
                       [f'supply-reference:{org}:{reference}'])
    if SupplyMovement.all_objects.filter(organization_id=org, reference=reference).exists():
        raise ValidationError('مرجع الحركة مسجل مسبقاً.')


class SupplyMixin(OperationsViewSetMixin):
    action_permissions = {'list': 'supply.view', 'create': 'supply.manage'}
    model = None

    def get_queryset(self):
        return self.model.all_objects.filter(organization_id=current_tenant_id(self.request))

    def perform_create(self, serializer):
        obj = serializer.save(organization_id=current_tenant_id(self.request))
        self.audit('CREATE', obj)


def model_serializer(model, fields):
    class Serializer(serializers.ModelSerializer):
        class Meta:
            pass
    Serializer.Meta.model = model
    Serializer.Meta.fields = fields
    return Serializer


class SupplyCatalogMixin(SupplyMixin, mixins.UpdateModelMixin, mixins.DestroyModelMixin):
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']
    action_permissions = {**SupplyMixin.action_permissions, 'partial_update': 'supply.manage', 'destroy': 'supply.manage'}

    def get_queryset(self):
        return super().get_queryset().filter(deleted_at__isnull=True)

    def perform_update(self, serializer):
        obj = serializer.save()
        self.audit('UPDATE', obj)

    def perform_destroy(self, instance):
        instance.is_active = False
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['is_active', 'deleted_at'])
        self.audit('DELETE', instance, {'soft_delete': True})


class SupplierViewSet(SupplyCatalogMixin, mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    model = Supplier
    audit_resource = 'supplier'
    serializer_class = model_serializer(Supplier, ['id', 'name', 'contact', 'is_active'])


class WarehouseViewSet(SupplyCatalogMixin, mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    model = SupplyWarehouse
    audit_resource = 'supply_warehouse'
    serializer_class = model_serializer(SupplyWarehouse, ['id', 'name', 'is_active'])


class SupplyItemViewSet(SupplyCatalogMixin, mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    model = SupplyItem
    audit_resource = 'supply_item'
    serializer_class = model_serializer(SupplyItem, ['id', 'code', 'name', 'unit', 'is_active'])

    def perform_create(self, serializer):
        org = current_tenant_id(self.request)
        if SupplyItem.all_objects.filter(organization_id=org, code=serializer.validated_data['code']).exists():
            raise ValidationError({'code': 'رمز الصنف مستخدم مسبقاً.'})
        from django.db import IntegrityError
        try:
            with transaction.atomic():
                super().perform_create(serializer)
        except IntegrityError as error:
            raise ValidationError({'code': 'تعذر حفظ رمز الصنف.'}) from error


class BalanceSerializer(serializers.ModelSerializer):
    class Meta:
        model = SupplyBalance
        fields = ['id', 'warehouse', 'item', 'quantity']
        read_only_fields = fields


class MovementSerializer(serializers.ModelSerializer):
    class Meta:
        model = SupplyMovement
        fields = ['id', 'warehouse', 'item', 'quantity', 'kind', 'order', 'reference', 'actor', 'created_at']
        read_only_fields = fields


class StockViewSet(SupplyMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    model = SupplyBalance
    audit_resource = 'supply_movement'
    serializer_class = BalanceSerializer
    action_permissions = {'list': 'supply.view', 'movements': 'supply.view',
                          'transfer': 'supply.manage', 'adjust': 'supply.approve'}

    @action(detail=False, methods=['get'])
    def movements(self, request):
        rows = SupplyMovement.all_objects.filter(organization_id=current_tenant_id(request))[:500]
        self.audit('READ', metadata={'operation': 'movements'})
        return Response(MovementSerializer(rows, many=True).data)

    def inputs(self, request, warehouse_keys):
        org = current_tenant_id(request)
        try:
            item = int(request.data.get('item'))
            warehouses = [int(request.data.get(key)) for key in warehouse_keys]
            quantity = int(request.data.get('quantity'))
        except (ValueError, TypeError):
            raise ValidationError('أدخل معرفات وكميات صحيحة.')
        reference = request.data.get('reference', '')
        if not isinstance(reference, str) or not reference.strip() or len(reference) > 200 or quantity == 0:
            raise ValidationError('أدخل مرجعاً وكمية غير صفرية.')
        if not SupplyItem.all_objects.filter(pk=item, organization_id=org, is_active=True, deleted_at__isnull=True).exists() or SupplyWarehouse.all_objects.filter(
            pk__in=warehouses, organization_id=org, is_active=True, deleted_at__isnull=True,
        ).count() != len(set(warehouses)):
            raise ValidationError('الصنف أو المستودع غير متاح.')
        return org, item, warehouses, quantity, reference.strip()

    @action(detail=False, methods=['post'])
    @transaction.atomic
    def transfer(self, request):
        org, item, warehouses, quantity, reference = self.inputs(request, ['from_warehouse', 'to_warehouse'])
        if quantity < 1 or warehouses[0] == warehouses[1]:
            raise ValidationError('اختر مستودعين مختلفين وكمية موجبة.')
        reserve_reference(org, reference)
        balances = {w: lock_balance(org, w, item) for w in sorted(warehouses)}
        if balances[warehouses[0]].quantity < quantity:
            raise ValidationError('الرصيد غير كافٍ.')
        for w, delta in ((warehouses[0], -quantity), (warehouses[1], quantity)):
            balance = balances[w]
            balance.quantity += delta
            balance.save(update_fields=['quantity'])
            SupplyMovement.all_objects.create(organization_id=org, item_id=item, warehouse_id=w,
                quantity=delta, kind='transfer', reference=reference, actor=request.user)
        self.audit('CREATE', metadata={'operation': 'transfer', 'reference': reference})
        return Response({'detail': 'تم التحويل.'})

    @action(detail=False, methods=['post'])
    @transaction.atomic
    def adjust(self, request):
        org, item, warehouses, quantity, reference = self.inputs(request, ['warehouse'])
        reserve_reference(org, reference)
        balance = lock_balance(org, warehouses[0], item)
        if balance.quantity + quantity < 0:
            raise ValidationError('لا يمكن أن يصبح الرصيد سالباً.')
        balance.quantity += quantity
        balance.save(update_fields=['quantity'])
        SupplyMovement.all_objects.create(organization_id=org, item_id=item, warehouse_id=warehouses[0],
            quantity=quantity, kind='adjustment', reference=reference, actor=request.user)
        self.audit('CREATE', balance, {'operation': 'adjustment', 'quantity': quantity})
        return Response(BalanceSerializer(balance).data)


class LineInput(serializers.Serializer):
    item = serializers.PrimaryKeyRelatedField(queryset=SupplyItem.all_objects.all())
    quantity = serializers.IntegerField(min_value=1)
    unit_price = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0)
    received = serializers.IntegerField(read_only=True)


class OrderSerializer(serializers.ModelSerializer):
    lines = LineInput(many=True)

    class Meta:
        model = PurchaseOrder
        fields = ['id', 'supplier', 'warehouse', 'status', 'created_by', 'approved_by', 'created_at', 'lines']
        read_only_fields = ['id', 'status', 'created_by', 'approved_by', 'created_at']

    def validate(self, attrs):
        org = current_tenant_id(self.context['request'])
        if attrs['supplier'].organization_id != org or attrs['warehouse'].organization_id != org:
            raise serializers.ValidationError('المورد والمستودع يجب أن يتبعا المنشأة.')
        if not attrs['supplier'].is_active or not attrs['warehouse'].is_active or attrs['supplier'].deleted_at or attrs['warehouse'].deleted_at:
            raise serializers.ValidationError('المورد أو المستودع غير نشط.')
        items = [line['item'] for line in attrs['lines']]
        if not items or len({i.pk for i in items}) != len(items) or any(i.organization_id != org or not i.is_active or i.deleted_at for i in items):
            raise serializers.ValidationError('اختر أصنافاً فريدة ضمن المنشأة.')
        return attrs


class PurchaseOrderViewSet(SupplyMixin, mixins.ListModelMixin, mixins.CreateModelMixin, mixins.UpdateModelMixin,
                           mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    http_method_names = ['get', 'post', 'put', 'head', 'options']
    model = PurchaseOrder
    serializer_class = OrderSerializer
    audit_resource = 'purchase_order'
    action_permissions = {'list': 'supply.view', 'retrieve': 'supply.view', 'create': 'supply.manage',
                          'transition': 'supply.view', 'receive': 'supply.manage', 'update': 'supply.manage'}

    @transaction.atomic
    def perform_create(self, serializer):
        org = current_tenant_id(self.request)
        lines = serializer.validated_data.pop('lines')
        order = serializer.save(organization_id=org, created_by=self.request.user)
        for line in lines:
            PurchaseLine.all_objects.create(organization_id=org, order=order, **line)
        self.audit('CREATE', order)

    @transaction.atomic
    def perform_update(self, serializer):
        order = PurchaseOrder.all_objects.select_for_update().get(pk=serializer.instance.pk)
        if order.status != 'draft':
            raise ValidationError('يمكن تعديل المسودة فقط.')
        lines = serializer.validated_data.pop('lines')
        serializer.instance = order
        order = serializer.save()
        PurchaseLine.all_objects.filter(order=order).delete()
        for line in lines:
            PurchaseLine.all_objects.create(organization_id=order.organization_id, order=order, **line)
        self.audit('UPDATE', order)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def transition(self, request, pk=None):
        order = self.get_object()
        order = PurchaseOrder.all_objects.select_for_update().get(pk=order.pk)
        target = request.data.get('status')
        permission = 'supply.approve' if target == 'approved' else 'supply.manage'
        if not HasOrgPermission().has_permission(request, SimpleNamespace(required_permission=permission)):
            raise PermissionDenied('لا تملك صلاحية هذا الإجراء.')
        if order.status == 'draft' and target == 'submitted':
            pass
        elif order.status == 'submitted' and target == 'approved':
            if not HasOrgPermission().has_permission(request, SimpleNamespace(required_permission='supply.approve')):
                raise PermissionDenied('تحتاج صلاحية اعتماد المشتريات.')
            if order.created_by_id == request.user.pk:
                raise PermissionDenied('يجب أن يعتمد الطلب موظف آخر.')
            order.approved_by = request.user
        elif order.status in ('draft', 'submitted', 'approved') and target == 'cancelled':
            pass
        else:
            raise ValidationError('انتقال حالة غير صالح.')
        order.status = target
        order.save(update_fields=['status', 'approved_by'])
        self.audit('UPDATE', order, {'status': target})
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def receive(self, request, pk=None):
        order = self.get_object()
        order = PurchaseOrder.all_objects.select_for_update().get(pk=order.pk)
        if order.status not in ('approved', 'partial'):
            raise ValidationError('الطلب غير جاهز للاستلام.')
        try:
            item_id = int(request.data.get('item'))
            quantity = int(request.data.get('quantity'))
        except (ValueError, TypeError):
            raise ValidationError('أدخل الصنف والكمية.')
        reference = request.data.get('reference', '')
        if not isinstance(reference, str) or not reference.strip() or len(reference) > 200 or quantity < 1:
            raise ValidationError('أدخل مرجع استلام وكمية موجبة.')
        reserve_reference(order.organization_id, reference.strip())
        line = PurchaseLine.all_objects.select_for_update().filter(order=order, item_id=item_id).first()
        if not line or line.received + quantity > line.quantity:
            raise ValidationError('الكمية تتجاوز المتبقي أو الصنف غير موجود.')
        balance = lock_balance(order.organization_id, order.warehouse_id, item_id)
        balance.quantity += quantity
        balance.save(update_fields=['quantity'])
        line.received += quantity
        line.save(update_fields=['received'])
        SupplyMovement.all_objects.create(organization_id=order.organization_id, warehouse_id=order.warehouse_id,
            item_id=item_id, quantity=quantity, kind='receipt', order=order, reference=reference.strip(), actor=request.user)
        order.status = 'partial' if order.lines.filter(received__lt=F('quantity')).exists() else 'received'
        order.save(update_fields=['status'])
        self.audit('UPDATE', order, {'operation': 'receive', 'quantity': quantity})
        return Response(self.get_serializer(order).data)
