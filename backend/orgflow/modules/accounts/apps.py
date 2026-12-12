from django.apps import AppConfig


class AccountsConfig(AppConfig):
    name = "orgflow.modules.accounts"
    label = "accounts"
    verbose_name = "Accounts"

    def ready(self) -> None:
        from orgflow.modules.accounts import schema  # noqa: F401 - registers OpenAPI auth schemes
