"""HR field definitions: every field type, the option rules, system fields and configuration."""

from typing import Any

import pytest

from orgflow.common.errors import Conflict, DependencyViolation, ValidationFailed
from orgflow.modules.hr import config, fieldtypes
from orgflow.modules.hr.models import HrField, HrFieldSection
from orgflow.modules.hr.values import Rights, set_values
from tests.hr_world import HrWorld

pytestmark = pytest.mark.django_db
CHOICES = [
    {"value": "a", "label": "A", "retired": False},
    {"value": "b", "label": "B", "retired": True},
]


def ok(kind: str, raw: Any, **kw: Any) -> Any:
    return fieldtypes.normalize(kind, raw, **kw)


def bad(kind: str, raw: Any, **kw: Any) -> str:
    with pytest.raises(fieldtypes.FieldProblem) as caught:
        fieldtypes.normalize(kind, raw, **kw)
    return caught.value.code


# --- every type: good and bad values ---------------------------------------------------------


@pytest.mark.parametrize(
    ("kind", "raw", "expected"),
    [
        ("text", "  Hello ", "Hello"),
        ("long_text", "Line one\nLine two", "Line one\nLine two"),
        ("number", 12, 12),
        ("number", "7", 7),
        ("decimal", "12.50", "12.5"),
        ("decimal", 3, "3"),
        ("date", "2030-02-28", "2030-02-28"),
        ("yes_no", True, True),
        ("yes_no", False, False),
        ("email", "a@example.com", "a@example.com"),
        ("phone", "+880 1712-345678", "+8801712345678"),
        ("url", "https://example.com/a", "https://example.com/a"),
        ("country", "bd", "BD"),
        ("file", "0194c4a2-8b1e-7f00-8a3c-123456789abc", "0194c4a2-8b1e-7f00-8a3c-123456789abc"),
    ],
)
def test_good_values_are_normalized(kind: str, raw: Any, expected: Any) -> None:
    assert ok(kind, raw) == expected


@pytest.mark.parametrize(
    ("kind", "raw"),
    [
        ("text", 5),
        ("text", "x" * 201),
        ("long_text", "x" * 2001),
        ("number", 1.5),
        ("number", "abc"),
        ("number", True),
        ("decimal", "1.1234567"),
        ("decimal", "NaN"),
        ("date", "2030-02-30"),
        ("date", "28/02/2030"),
        ("date", 20300228),
        ("yes_no", "yes"),
        ("email", "not an email"),
        ("phone", "01712345678"),
        ("url", "ftp://example.com"),
        ("url", "javascript:alert(1)"),
        ("country", "ZZ"),
        ("file", "not-a-uuid"),
    ],
)
def test_bad_values_are_refused(kind: str, raw: Any) -> None:
    assert bad(kind, raw)


@pytest.mark.parametrize("empty", [None, "", "   ", []])
def test_an_empty_value_clears_the_field(empty: Any) -> None:
    for kind in ("text", "number", "date", "yes_no", "single_choice", "multi_choice", "country"):
        assert ok(kind, empty, options=CHOICES) is None


def test_limits_apply() -> None:
    assert bad("text", "ab", limits={"min_length": 3}) == "TOO_SHORT"
    assert bad("text", "abcd", limits={"max_length": 3}) == "TOO_LONG"
    assert bad("number", 4, limits={"min": 5}) == "TOO_SMALL"
    assert bad("decimal", "9.5", limits={"max": 9}) == "TOO_LARGE"
    assert ok("number", 5, limits={"min": 5, "max": 6}) == 5


def test_a_choice_must_be_an_active_option() -> None:
    assert ok("single_choice", "a", options=CHOICES) == "a"
    assert bad("single_choice", "b", options=CHOICES) == "INVALID_CHOICE"  # retired
    assert bad("single_choice", "zzz", options=CHOICES) == "INVALID_CHOICE"
    assert bad("single_choice", ["a"], options=CHOICES) == "INVALID"


def test_a_retired_option_stays_valid_for_the_value_that_already_has_it() -> None:
    assert ok("single_choice", "b", options=CHOICES, current="b") == "b"
    assert ok("multi_choice", ["a", "b"], options=CHOICES, current=["b"]) == ["a", "b"]
    assert bad("multi_choice", ["b"], options=CHOICES, current=["a"]) == "INVALID_CHOICE"


def test_multi_choice_removes_duplicates_and_checks_the_shape() -> None:
    assert ok("multi_choice", ["a", "a"], options=CHOICES) == ["a"]
    assert bad("multi_choice", "a", options=CHOICES) == "INVALID"
    assert bad("multi_choice", [{"x": 1}], options=CHOICES) == "INVALID"


def test_limit_definitions_are_checked() -> None:
    assert fieldtypes.clean_limits("text", {"max_length": 50}) == {"max_length": 50}
    for kind, raw in (
        ("text", {"pattern": ".*"}),  # no free-form patterns
        ("text", {"min_length": 9, "max_length": 3}),
        ("text", {"max_length": 99999}),
        ("number", {"min": 5, "max": 1}),
        ("date", {"min": 1}),
    ):
        with pytest.raises(fieldtypes.FieldProblem):
            fieldtypes.clean_limits(kind, raw)


def test_option_list_rules() -> None:
    assert fieldtypes.clean_option_list([{"value": "x", "label": "X"}])[0]["retired"] is False
    for raw in (
        [],
        [{"value": "X!", "label": "x"}],
        [{"value": "a", "label": "A"}, {"value": "a", "label": "B"}],
        [{"value": "a", "label": "Same"}, {"value": "b", "label": "same"}],
        [{"value": "a", "label": "A", "retired": True}],
    ):
        with pytest.raises(fieldtypes.FieldProblem):
            fieldtypes.clean_option_list(raw)


# --- configuration ---------------------------------------------------------------------------


def section(key: str = "personal") -> HrFieldSection:
    return HrFieldSection.objects.get(key=key)


def make_field(**data: Any) -> HrField:
    body = {"label": "Shoe size", "field_type": "number", "section_id": str(section().pk), **data}
    return config.create_field(body)


def test_the_approved_system_fields_are_seeded() -> None:
    keys = set(HrField.objects.filter(is_system=True).values_list("key", flat=True))
    assert keys == {
        "date_of_birth",
        "gender",
        "marital_status",
        "nationality",
        "national_id",
        "present_address",
        "permanent_address",
        "emergency_contact_name",
        "emergency_contact_relation",
        "emergency_contact_phone",
        "employment_type",
        "probation_end_date",
        "confirmation_date",
    }
    by_key = {f.key: f for f in HrField.objects.all()}
    assert by_key["date_of_birth"].private and by_key["national_id"].private
    assert by_key["emergency_contact_phone"].private
    assert [o["value"] for o in by_key["gender"].options] == [
        "female",
        "male",
        "other",
        "prefer_not_to_say",
    ]
    assert by_key["employment_type"].section.key == "employment"
    assert by_key["nationality"].field_type == "country"
    assert not any(f.required for f in by_key.values())


def test_a_field_gets_a_key_and_the_key_never_changes(hw: HrWorld) -> None:
    field = make_field(label="Favourite colour", field_type="text")
    assert field.key == "favourite_colour"
    with pytest.raises(ValidationFailed) as caught:
        config.update_field(field.pk, {"key": "other"})
    assert caught.value.details[0]["code"] == "IMMUTABLE"
    assert config.update_field(field.pk, {"key": "favourite_colour", "label": "Colour"}).label


def test_invalid_definitions_are_refused(hw: HrWorld) -> None:
    for data in (
        {"label": ""},
        {"field_type": "nonsense"},
        {"section_id": "00000000-0000-0000-0000-000000000000"},
        {"key": "Bad Key"},
        {"required": "yes"},
        {"field_type": "single_choice"},  # needs options
        {"field_type": "text", "options": [{"value": "a", "label": "A"}]},
        {"field_type": "text", "validation": {"pattern": "x"}},
        {"field_type": "file", "employee_can_edit": True},
        {"surprise": 1},
    ):
        with pytest.raises(ValidationFailed):
            make_field(**data)


def test_labels_and_keys_are_unique(hw: HrWorld) -> None:
    make_field(label="Hobby", field_type="text")
    with pytest.raises(Conflict):
        make_field(label="hobby", field_type="text")


def test_a_system_field_keeps_its_type_and_cannot_be_deleted(hw: HrWorld) -> None:
    gender = HrField.objects.get(key="gender")
    with pytest.raises(ValidationFailed) as caught:
        config.update_field(gender.pk, {"field_type": "text"})
    assert caught.value.details[0]["code"] == "IMMUTABLE"
    with pytest.raises(DependencyViolation):
        config.delete_field(gender.pk)
    changed = config.update_field(
        gender.pk,
        {
            "label": "Sex",
            "required": True,
            "on_onboarding": False,
            "private": True,
            "is_active": True,
        },
    )
    assert (changed.label, changed.required, changed.private) == ("Sex", True, True)


def test_a_field_with_values_is_deactivated_not_deleted(hw: HrWorld) -> None:
    field = make_field(label="Locker", field_type="text")
    set_values(hw.emp("bob").pk, {"locker": "12"}, rights=Rights(update=True))
    with pytest.raises(DependencyViolation):
        config.delete_field(field.pk)
    config.update_field(field.pk, {"is_active": False})
    assert field.values.count() == 1  # the value is kept
    empty = make_field(label="Unused", field_type="text")
    config.delete_field(empty.pk)
    assert not HrField.objects.filter(pk=empty.pk).exists()


def test_the_type_of_a_custom_field_changes_only_without_values(hw: HrWorld) -> None:
    field = make_field(label="Badge", field_type="text")
    assert config.update_field(field.pk, {"field_type": "number"}).field_type == "number"
    set_values(hw.emp("bob").pk, {"badge": 5}, rights=Rights(update=True))
    with pytest.raises(ValidationFailed) as caught:
        config.update_field(field.pk, {"field_type": "text"})
    assert caught.value.details[0]["code"] == "IN_USE"


def test_options_are_relabelled_added_retired_and_never_dropped_while_used(hw: HrWorld) -> None:
    field = make_field(
        label="Shirt",
        field_type="single_choice",
        options=[{"value": "s", "label": "Small"}, {"value": "m", "label": "Medium"}],
    )
    set_values(hw.emp("bob").pk, {"shirt": "m"}, rights=Rights(update=True))
    with pytest.raises(DependencyViolation):  # "m" is in use
        config.update_field(field.pk, {"options": [{"value": "s", "label": "Small"}]})
    changed = config.update_field(
        field.pk,
        {
            "options": [
                {"value": "s", "label": "Small!"},
                {"value": "m", "label": "Medium", "retired": True},
                {"value": "l", "label": "Large"},
            ]
        },
    )
    assert [(o["value"], o["retired"]) for o in changed.options] == [
        ("s", False),
        ("m", True),
        ("l", False),
    ]
    # Unused options can be dropped.
    dropped = config.update_field(
        field.pk,
        {
            "options": [
                {"value": "m", "label": "Medium", "retired": True},
                {"value": "l", "label": "L"},
            ]
        },
    )
    assert {o["value"] for o in dropped.options} == {"m", "l"}


def test_sections_are_added_renamed_ordered_and_deleted_when_empty(hw: HrWorld) -> None:
    extra = config.create_section({"name": "Skills"})
    assert extra.key == "skills" and not extra.is_system
    assert config.update_section(extra.pk, {"name": "Abilities"}).name == "Abilities"
    with pytest.raises(Conflict):
        config.create_section({"name": "personal"})
    ids = [str(s.pk) for s in HrFieldSection.objects.order_by("order")]
    config.reorder_sections(list(reversed(ids)))
    assert [str(s.pk) for s in HrFieldSection.objects.order_by("order")] == list(reversed(ids))
    with pytest.raises(Conflict):
        config.reorder_sections(ids[:-1])  # the list changed
    with pytest.raises(DependencyViolation):
        config.delete_section(section().pk)  # built in
    config.delete_section(extra.pk)


def test_fields_are_reordered_and_moved(hw: HrWorld) -> None:
    other = config.create_section({"name": "Extras"})
    a = make_field(label="A field", field_type="text")
    b = make_field(label="B field", field_type="text")
    ids = [str(f.pk) for f in HrField.objects.filter(section=section()).order_by("order", "label")]
    config.reorder_fields(section().pk, list(reversed(ids)))
    first = HrField.objects.filter(section=section()).order_by("order", "label").first()
    assert first is not None and str(first.pk) == ids[-1]
    moved = config.update_field(a.pk, {"section_id": str(other.pk)})
    assert moved.section_id == other.pk and b.section_id == section().pk
    with pytest.raises(DependencyViolation):
        config.delete_section(other.pk)


def test_document_types_are_managed(hw: HrWorld) -> None:
    kind = config.create_document_type({"name": "Passport", "private": True})
    assert kind.private
    with pytest.raises(Conflict):
        config.create_document_type({"name": "passport"})
    assert config.update_document_type(kind.pk, {"requires_expiry": True}).requires_expiry
    config.delete_document_type(kind.pk)


def test_changes_to_the_configuration_are_audited(hw: HrWorld) -> None:
    from orgflow.modules.audit.models import AuditEntry

    field = make_field(label="Pet name", field_type="text")
    config.update_field(field.pk, {"private": True})
    actions = list(
        AuditEntry.objects.filter(entity_id=str(field.pk)).values_list("action", flat=True)
    )
    assert sorted(actions) == ["hr_field.create", "hr_field.update"]
