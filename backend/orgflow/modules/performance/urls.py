from django.urls import path

from orgflow.modules.performance import api

urlpatterns = [
    path("performance/cycles", api.CycleListView.as_view(), name="performance-cycles"),
    path(
        "performance/cycles/<str:cycle_id>",
        api.CycleDetailView.as_view(),
        name="performance-cycle",
    ),
    path(
        "performance/cycles/<str:cycle_id>/open",
        api.CycleOpenView.as_view(),
        name="performance-cycle-open",
    ),
    path(
        "performance/cycles/<str:cycle_id>/close",
        api.CycleCloseView.as_view(),
        name="performance-cycle-close",
    ),
    path(
        "performance/cycles/<str:cycle_id>/release",
        api.CycleReleaseView.as_view(),
        name="performance-cycle-release",
    ),
    path("performance/reviewers", api.ReviewerChoiceView.as_view(), name="performance-reviewers"),
    path("performance/reviews", api.ReviewListView.as_view(), name="performance-reviews"),
    path("performance/reviews/mine", api.MyReviewsView.as_view(), name="performance-mine"),
    path(
        "performance/reviews/assigned",
        api.AssignedReviewsView.as_view(),
        name="performance-assigned",
    ),
    path(
        "performance/reviews/<str:review_id>",
        api.ReviewDetailView.as_view(),
        name="performance-review",
    ),
    path(
        "performance/reviews/<str:review_id>/steps/<str:step>",
        api.ReviewStepView.as_view(),
        name="performance-review-step",
    ),
    path(
        "performance/reviews/<str:review_id>/reviewer",
        api.ReviewReviewerView.as_view(),
        name="performance-review-reviewer",
    ),
    path(
        "performance/reviews/<str:review_id>/release",
        api.ReviewReleaseView.as_view(),
        name="performance-review-release",
    ),
    path(
        "performance/reviews/<str:review_id>/increments",
        api.ReviewIncrementsView.as_view(),
        name="performance-review-increments",
    ),
]
