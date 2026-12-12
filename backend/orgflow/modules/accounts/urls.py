from django.urls import path

from orgflow.modules.accounts import api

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
    path("me", api.MeView.as_view(), name="me"),
]
