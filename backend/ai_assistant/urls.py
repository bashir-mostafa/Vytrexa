from django.urls import path

from ai_assistant.views import AIStatusView, EncounterSummaryView
from ai_assistant.model_views import ModelsView, SelectModelView, DeleteModelView, PullModelView, ModelAccessView
from ai_assistant.model_views import ModelDownloadsView, ModelDownloadControlView

urlpatterns = [
    path('status/', AIStatusView.as_view(), name='ai-status'),
    path('models/', ModelsView.as_view()),
    path('models/select/', SelectModelView.as_view()),
    path('models/delete/', DeleteModelView.as_view()),
    path('models/pull/', PullModelView.as_view()),
    path('models/downloads/', ModelDownloadsView.as_view()),
    path('models/downloads/<int:pk>/', ModelDownloadControlView.as_view()),
    path('models/access/', ModelAccessView.as_view()),
    path(
        'summarize-encounter/<int:encounter_id>/',
        EncounterSummaryView.as_view(),
        name='ai-summarize-encounter',
    ),
]
