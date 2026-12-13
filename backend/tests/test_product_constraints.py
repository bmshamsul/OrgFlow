"""Non-negotiable product constraints (AGENTS.md; plan section 9 item 9) kept true by a test:
single client per installation (no tenant column), no Docker, no Redis or Celery."""

import re
from pathlib import Path

from django.apps import apps

ROOT = Path(__file__).resolve().parents[2]
SKIP = {".git", ".venv", "node_modules", "dist", "android", "__pycache__", ".expo", "build"}


def tracked_files() -> list[Path]:
    found: list[Path] = []
    for path in ROOT.rglob("*"):
        if path.is_file() and not (set(path.relative_to(ROOT).parts) & SKIP):
            found.append(path)
    return found


def test_no_model_has_a_tenant_column() -> None:
    columns = [
        f"{model._meta.label}.{field.name}"
        for model in apps.get_models()
        for field in model._meta.get_fields()
        if "tenant" in field.name.lower()
    ]
    assert columns == []


def test_there_are_no_docker_files() -> None:
    names = re.compile(r"(^|/)(Dockerfile.*|docker-compose.*|compose\.ya?ml|\.dockerignore)$", re.I)
    assert [str(p) for p in tracked_files() if names.search(str(p.relative_to(ROOT)))] == []


def test_no_redis_or_celery_dependency() -> None:
    manifests = [
        ROOT / "backend" / "pyproject.toml",
        ROOT / "backend" / "uv.lock",
        ROOT / "package.json",
        ROOT / "web" / "package.json",
        ROOT / "mobile" / "package.json",
        ROOT / "pnpm-lock.yaml",
    ]
    offenders = [
        m.name
        for m in manifests
        if m.exists() and re.search(r"\b(redis|celery)\b", m.read_text(), re.I)
    ]
    assert offenders == []
