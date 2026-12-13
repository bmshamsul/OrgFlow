import os

from django.core.wsgi import get_wsgi_application
from django.urls import get_resolver

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "orgflow.settings")
application = get_wsgi_application()
# Load the URLconf now so an undeclared route stops the worker at boot, not on the first request.
get_resolver().url_patterns  # noqa: B018
