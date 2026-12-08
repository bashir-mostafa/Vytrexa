from django.urls import path

from ai_assistant.views import EncounterSummaryView

urlpatterns = [
    path(
        'summarize-encounter/<int:encounter_id>/',
        EncounterSummaryView.as_view(),
        name='ai-summarize-encounter',
    ),
]
