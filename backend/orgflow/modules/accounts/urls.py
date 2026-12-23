from django.urls import path

from orgflow.modules.accounts import admin_api, api, two_step_api

urlpatterns = [
    path("auth/csrf", api.CsrfView.as_view(), name="auth-csrf"),
    path("auth/login", api.WebLoginView.as_view(), name="auth-login"),
    path("auth/logout", api.LogoutView.as_view(), name="auth-logout"),
    path("auth/logout-all", api.LogoutAllView.as_view(), name="auth-logout-all"),
    path("auth/token", api.TokenObtainView.as_view(), name="auth-token"),
    path("auth/token/refresh", api.TokenRefreshView.as_view(), name="auth-token-refresh"),
    path("auth/password/change", api.PasswordChangeView.as_view(), name="auth-password-change"),
    path("auth/password/reset-request", api.ResetRequestView.as_view(), name="auth-reset-request"),
    path("auth/password/reset-confirm", api.ResetConfirmView.as_view(), name="auth-reset-confirm"),
    path("auth/two-step", two_step_api.TwoStepStatusView.as_view(), name="two-step-status"),
    path("auth/two-step/start", two_step_api.TwoStepStartView.as_view(), name="two-step-start"),
    path(
        "auth/two-step/confirm", two_step_api.TwoStepConfirmView.as_view(), name="two-step-confirm"
    ),
    path(
        "auth/two-step/disable", two_step_api.TwoStepDisableView.as_view(), name="two-step-disable"
    ),
    path(
        "auth/two-step/recovery-codes",
        two_step_api.TwoStepRecoveryCodesView.as_view(),
        name="two-step-recovery-codes",
    ),
    path("auth/two-step/verify", two_step_api.TwoStepVerifyView.as_view(), name="two-step-verify"),
    path(
        "users/<str:user_id>/two-step/reset",
        two_step_api.UserTwoStepResetView.as_view(),
        name="user-two-step-reset",
    ),
    path("me", api.MeView.as_view(), name="me"),
    path("users", admin_api.UserListView.as_view(), name="users"),
    path("users/<str:user_id>", admin_api.UserDetailView.as_view(), name="user-detail"),
    path(
        "users/<str:user_id>/deactivate",
        admin_api.UserDeactivateView.as_view(),
        name="user-deactivate",
    ),
    path(
        "users/<str:user_id>/activate", admin_api.UserActivateView.as_view(), name="user-activate"
    ),
    path(
        "users/<str:user_id>/reset-password",
        admin_api.UserResetPasswordView.as_view(),
        name="user-reset-password",
    ),
    path(
        "users/<str:user_id>/link-employee",
        admin_api.UserLinkEmployeeView.as_view(),
        name="user-link-employee",
    ),
    path(
        "users/<str:user_id>/revoke-sessions",
        admin_api.UserRevokeSessionsView.as_view(),
        name="user-revoke-sessions",
    ),
    path(
        "users/<str:user_id>/access-overview",
        admin_api.UserAccessOverviewView.as_view(),
        name="user-access-overview",
    ),
    path(
        "users/<str:user_id>/effective-access",
        admin_api.UserEffectiveAccessView.as_view(),
        name="user-effective-access",
    ),
    path("permissions", admin_api.PermissionListView.as_view(), name="permissions"),
    path("roles", admin_api.RoleListView.as_view(), name="roles"),
    path("roles/templates", admin_api.RoleTemplateListView.as_view(), name="role-templates"),
    path(
        "roles/from-template",
        admin_api.RoleFromTemplateView.as_view(),
        name="role-from-template",
    ),
    path("roles/<str:role_id>", admin_api.RoleDetailView.as_view(), name="role-detail"),
    path("roles/<str:role_id>/copy", admin_api.RoleCopyView.as_view(), name="role-copy"),
    path("roles/<str:role_id>/holders", admin_api.RoleHoldersView.as_view(), name="role-holders"),
    path(
        "roles/<str:role_id>/deactivate",
        admin_api.RoleDeactivateView.as_view(),
        name="role-deactivate",
    ),
    path(
        "roles/<str:role_id>/reactivate",
        admin_api.RoleReactivateView.as_view(),
        name="role-reactivate",
    ),
    path("role-assignments", admin_api.AssignmentListView.as_view(), name="role-assignments"),
    path(
        "role-assignments/<str:assignment_id>",
        admin_api.AssignmentDetailView.as_view(),
        name="role-assignment-detail",
    ),
    path(
        "role-assignments/<str:assignment_id>/targets",
        admin_api.AssignmentTargetsView.as_view(),
        name="role-assignment-targets",
    ),
    path(
        "role-assignments/<str:assignment_id>/targets/<str:target_id>",
        admin_api.AssignmentTargetDetailView.as_view(),
        name="role-assignment-target-detail",
    ),
    path("sensitive-access", admin_api.SensitiveAccessView.as_view(), name="sensitive-access"),
]
