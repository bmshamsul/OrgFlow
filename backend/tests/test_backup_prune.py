"""Retention of ``deploy/bin/orgflow-prune`` (P1-K): daily, weekly and monthly keepers."""

import sys
from datetime import datetime, timedelta
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
from types import ModuleType

PATH = Path(__file__).resolve().parents[2] / "deploy" / "bin" / "orgflow-prune"


def load() -> ModuleType:
    sys.dont_write_bytecode = True  # do not leave __pycache__ next to the script
    spec = spec_from_loader("orgflow_prune", SourceFileLoader("orgflow_prune", str(PATH)))
    assert spec is not None
    module = module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def days(count: int, newest: datetime = datetime(2026, 12, 1, 2, 30)) -> dict[str, datetime]:
    return {f"s{i:03d}": newest - timedelta(days=i) for i in range(count)}


def test_the_newest_daily_backups_are_always_kept() -> None:
    stems = days(60)
    keep = load().plan(stems, daily=14, weekly=0, monthly=0)
    assert keep == {f"s{i:03d}" for i in range(14)}


def test_one_backup_per_week_and_month_survives_beyond_the_daily_window() -> None:
    stems = days(200)
    keep = load().plan(stems, daily=14, weekly=8, monthly=6)
    older = [stems[s] for s in keep if s not in {f"s{i:03d}" for i in range(14)}]
    weeks = [d.isocalendar()[:2] for d in older]
    assert len(set(weeks)) >= 6  # weekly keepers (some weeks are already covered by the daily set)
    months = {(d.year, d.month) for d in (stems[s] for s in keep)}
    assert len(months) >= 6  # six distinct months are represented
    # Never more than daily + weekly + monthly backups.
    assert len(keep) <= 14 + 8 + 6


def test_fewer_backups_than_the_limits_are_all_kept() -> None:
    stems = days(5)
    assert load().plan(stems, daily=14, weekly=8, monthly=6) == set(stems)
