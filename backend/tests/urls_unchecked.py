"""Same bad routes, without enforcement at import: proves the ``manage.py check`` path."""

from django.urls import path

from tests.dummy_modules import views

urlpatterns = [path("t/undeclared", views.Undeclared.as_view())]
