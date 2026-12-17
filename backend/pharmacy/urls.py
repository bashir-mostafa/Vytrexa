from rest_framework.routers import DefaultRouter

from pharmacy.views import MedicationDispenseViewSet, PharmacyStockViewSet

router = DefaultRouter()
router.register(r'dispenses', MedicationDispenseViewSet, basename='medication-dispense')
router.register(r'stock', PharmacyStockViewSet, basename='pharmacy-stock')

urlpatterns = router.urls
