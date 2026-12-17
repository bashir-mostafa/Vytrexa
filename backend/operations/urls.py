from rest_framework.routers import DefaultRouter

from operations.views import (
    AppointmentViewSet,
    BedAdmissionViewSet,
    BedViewSet,
    InvoiceItemViewSet,
    InvoiceViewSet,
    InsuranceClaimViewSet,
    MedicationStockViewSet,
    PaymentViewSet,
    WardViewSet,
)

router = DefaultRouter()
router.register(r'medication-stock', MedicationStockViewSet, basename='medication-stock')
router.register(r'appointments', AppointmentViewSet, basename='appointment')
router.register(r'invoices', InvoiceViewSet, basename='invoice')
router.register(r'invoice-items', InvoiceItemViewSet, basename='invoice-item')
router.register(r'payments', PaymentViewSet, basename='payment')
router.register(r'insurance-claims', InsuranceClaimViewSet, basename='insurance-claim')
router.register(r'wards', WardViewSet, basename='ward')
router.register(r'beds', BedViewSet, basename='bed')
router.register(r'bed-admissions', BedAdmissionViewSet, basename='bed-admission')

urlpatterns = router.urls
