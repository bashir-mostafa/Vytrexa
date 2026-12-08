from rest_framework.routers import DefaultRouter

from diagnostics.views import LabResultViewSet

router = DefaultRouter()
router.register(r'results', LabResultViewSet, basename='lab-result')

urlpatterns = router.urls
