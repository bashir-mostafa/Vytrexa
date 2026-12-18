from rest_framework.routers import DefaultRouter
from operations.workforce_views import StaffShiftViewSet, StaffLeaveViewSet, ShiftHandoverViewSet
from operations.supply_views import SupplierViewSet, WarehouseViewSet, SupplyItemViewSet, StockViewSet, PurchaseOrderViewSet
from operations.care_views import EmergencyViewSet, SurgeryRoomViewSet, SurgeryBookingViewSet, ImagingReportViewSet, CareReferralViewSet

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
router.register(r'emergency-visits', EmergencyViewSet, basename='emergency-visit')
router.register(r'surgery-rooms', SurgeryRoomViewSet, basename='surgery-room')
router.register(r'surgery-bookings', SurgeryBookingViewSet, basename='surgery-booking')
router.register(r'imaging-reports', ImagingReportViewSet, basename='imaging-report')
router.register(r'care-referrals', CareReferralViewSet, basename='care-referral')
router.register(r'suppliers', SupplierViewSet, basename='supplier')
router.register(r'warehouses', WarehouseViewSet, basename='warehouse')
router.register(r'supply-items', SupplyItemViewSet, basename='supply-item')
router.register(r'supply-stock', StockViewSet, basename='supply-stock')
router.register(r'purchase-orders', PurchaseOrderViewSet, basename='purchase-order')
router.register(r'staff-shifts', StaffShiftViewSet, basename='staff-shift')
router.register(r'staff-leaves', StaffLeaveViewSet, basename='staff-leave')
router.register(r'shift-handovers', ShiftHandoverViewSet, basename='shift-handover')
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
