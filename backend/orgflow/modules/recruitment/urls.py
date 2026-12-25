from django.urls import path

from orgflow.modules.recruitment import api, public_api

urlpatterns = [
    # the careers add-on's public routes (no sign-in; only for the allowed websites)
    path("careers/addon.js", public_api.AddonScriptView.as_view(), name="careers-addon-script"),
    path("careers/embed", public_api.EmbedView.as_view(), name="careers-embed"),
    path("careers/openings", public_api.OpeningsView.as_view(), name="careers-openings"),
    path("careers/openings/<str:slug>", public_api.OpeningView.as_view(), name="careers-opening"),
    path("careers/openings/<str:slug>/apply", public_api.ApplyView.as_view(), name="careers-apply"),
    # signed in
    path("recruitment/settings", api.SettingsView.as_view(), name="recruitment-settings"),
    path("recruitment/addon", api.AddonView.as_view(), name="recruitment-addon"),
    path(
        "recruitment/addon/rotate-key",
        api.AddonRotateKeyView.as_view(),
        name="recruitment-addon-rotate-key",
    ),
    path(
        "recruitment/interviewers",
        api.InterviewerListView.as_view(),
        name="recruitment-interviewers",
    ),
    path("recruitment/positions", api.PositionListView.as_view(), name="recruitment-positions"),
    path(
        "recruitment/positions/<str:position_id>",
        api.PositionDetailView.as_view(),
        name="recruitment-position",
    ),
    path(
        "recruitment/positions/<str:position_id>/cancel",
        api.PositionCancelView.as_view(),
        name="recruitment-position-cancel",
    ),
    path("recruitment/openings", api.OpeningListView.as_view(), name="recruitment-openings"),
    path(
        "recruitment/openings/<str:opening_id>",
        api.OpeningDetailView.as_view(),
        name="recruitment-opening",
    ),
    path(
        "recruitment/openings/<str:opening_id>/publish",
        api.OpeningPublishView.as_view(),
        name="recruitment-opening-publish",
    ),
    path(
        "recruitment/openings/<str:opening_id>/unpublish",
        api.OpeningUnpublishView.as_view(),
        name="recruitment-opening-unpublish",
    ),
    path(
        "recruitment/openings/<str:opening_id>/close",
        api.OpeningCloseView.as_view(),
        name="recruitment-opening-close",
    ),
    path(
        "recruitment/openings/<str:opening_id>/reopen",
        api.OpeningReopenView.as_view(),
        name="recruitment-opening-reopen",
    ),
    path(
        "recruitment/openings/<str:opening_id>/stages",
        api.OpeningStagesView.as_view(),
        name="recruitment-opening-stages",
    ),
    path(
        "recruitment/openings/<str:opening_id>/candidates",
        api.OpeningCandidatesView.as_view(),
        name="recruitment-opening-candidates",
    ),
    path(
        "recruitment/openings/<str:opening_id>/interviews",
        api.OpeningInterviewsView.as_view(),
        name="recruitment-opening-interviews",
    ),
    path("recruitment/candidates", api.CandidateListView.as_view(), name="recruitment-candidates"),
    path(
        "recruitment/candidates/<str:candidate_id>",
        api.CandidateDetailView.as_view(),
        name="recruitment-candidate",
    ),
    path(
        "recruitment/candidates/<str:candidate_id>/move",
        api.CandidateMoveView.as_view(),
        name="recruitment-candidate-move",
    ),
    path(
        "recruitment/candidates/<str:candidate_id>/cv",
        api.CandidateCvView.as_view(),
        name="recruitment-candidate-cv",
    ),
    path(
        "recruitment/candidates/<str:candidate_id>/offer",
        api.CandidateOfferView.as_view(),
        name="recruitment-candidate-offer",
    ),
    path(
        "recruitment/candidates/<str:candidate_id>/offer/pdf",
        api.CandidateOfferPdfView.as_view(),
        name="recruitment-candidate-offer-pdf",
    ),
    path(
        "recruitment/candidates/<str:candidate_id>/hire",
        api.CandidateHireView.as_view(),
        name="recruitment-candidate-hire",
    ),
    path(
        "recruitment/candidates/<str:candidate_id>/interviews",
        api.CandidateInterviewsView.as_view(),
        name="recruitment-candidate-interviews",
    ),
    path(
        "recruitment/interviews/mine",
        api.MyInterviewsView.as_view(),
        name="recruitment-interviews-mine",
    ),
    path(
        "recruitment/interviews/<str:interview_id>",
        api.InterviewDetailView.as_view(),
        name="recruitment-interview",
    ),
    path(
        "recruitment/interviews/<str:interview_id>/scorecard",
        api.ScorecardView.as_view(),
        name="recruitment-scorecard",
    ),
]
