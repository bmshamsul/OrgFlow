import os
import secrets

# The settings module requires a key from the environment. Tests use a throwaway random value.
os.environ.setdefault("ORGFLOW_SECRET_KEY", secrets.token_urlsafe(50))
