from rest_framework.routers import DefaultRouter

from pharmacy.views import MedicationDispenseViewSet

router = DefaultRouter()
router.register(r'dispenses', MedicationDispenseViewSet, basename='medication-dispense')

urlpatterns = router.urls
