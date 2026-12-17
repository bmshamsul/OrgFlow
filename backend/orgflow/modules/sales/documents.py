"""What quotations and invoices share: the header fields, the lines and their totals."""

import datetime as dt
import uuid
from collections.abc import Mapping, Sequence
from decimal import Decimal
from typing import Any

from orgflow.common.errors import PermissionDenied, ValidationFailed
from orgflow.modules.accounts.interface import resolve
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.sales import base, calc
from orgflow.modules.sales.models import Item, Party, PartyContact, TaxRate

MAX_LINES = 200
LINE_KEYS = {
    "id",
    "item_id",
    "description",
    "quantity",
    "unit",
    "unit_price",
    "discount_type",
    "discount_value",
    "tax_rate_id",
}
HEADER_KEYS = {
    "party_id",
    "contact_id",
    "owner_id",
    "currency",
    "notes",
    "terms",
    "discount_type",
    "discount_value",
    "lines",
}


def _uuid(raw: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(raw))
    except ValueError:
        return None


def own_employee(user: Any) -> Any:
    found = find_employee(getattr(user, "employee_id", None) or uuid.uuid4())
    return found


def resolve_owner(user: Any, raw: Any, permission: str, *, current: Any = None) -> Any:
    """The salesperson of a document: the person named, else the caller (or, when a draft is
    changed, the person it already has). Must be an active employee the caller's ``permission``
    reaches, so nobody makes documents for people outside their scope."""
    if resolve(user, permission).empty:
        raise PermissionDenied()
    if raw in (None, ""):
        found = current if current is not None else own_employee(user)
        if found is None:
            raise base.fail(
                "owner_id", "REQUIRED", "Choose the salesperson: your account has no employee."
            )
    else:
        key = _uuid(raw)
        found = find_employee(key) if key else None
        if found is None:
            raise base.fail("owner_id", "INVALID", "Choose an active employee.")
    if current is not None and found.pk == current.pk:
        return found
    if not resolve(user, permission).contains_employee(found):
        raise base.fail("owner_id", "INVALID", "Choose an employee in your scope.")
    return found


def resolve_party(raw: Any, *, current: Party | None = None, customer: bool = True) -> Party:
    key = _uuid(raw)
    found = Party.objects.filter(pk=key).first() if key else None
    if found is None or (not found.is_active and (current is None or current.pk != found.pk)):
        raise base.fail("party_id", "INVALID", "Choose an active customer.")
    if customer and not found.is_customer:
        raise base.fail("party_id", "INVALID", "This record is not a customer.")
    return found


def resolve_contact(raw: Any, party: Party) -> PartyContact | None:
    if raw in (None, ""):
        return None
    key = _uuid(raw)
    found = PartyContact.objects.filter(pk=key, party=party).first() if key else None
    if found is None:
        raise base.fail("contact_id", "INVALID", "Choose a contact of this customer.")
    return found


def document_currency(raw: Any, party: Party) -> str:
    if raw not in (None, ""):
        return base.currency_of(raw)
    found = party.default_currency or base.base_currency()
    if not found:
        raise base.fail(
            "currency",
            "NO_CURRENCY",
            "Set the organization's currency in Organization settings first.",
        )
    return found


def discount_fields(
    data: Mapping[str, Any], current: tuple[str, Decimal] | None = None
) -> tuple[str, Decimal]:
    """The discount type and value of a request; what the request leaves out stays as it is."""
    kind = data.get("discount_type", current[0] if current else "amount")
    if kind not in calc_types():
        raise base.fail("discount_type", "INVALID", "Choose percent or amount.")
    value = base.decimal(data.get("discount_value", current[1] if current else 0), "discount_value")
    if kind == "percent" and value > Decimal("100"):
        raise base.fail("discount_value", "INVALID", "A percentage is between 0 and 100.")
    return kind, value


def calc_types() -> tuple[str, ...]:
    return ("percent", "amount")


def parse_lines(
    raw: Any, *, keep_items: frozenset[Any] = frozenset(), keep_taxes: frozenset[Any] = frozenset()
) -> list[dict[str, Any]]:
    """Validated line inputs. An item fills in what the line leaves out (its name, unit, price and
    default tax); a retired item or tax rate stays usable on a line that already has it."""
    if not isinstance(raw, Sequence) or isinstance(raw, (str, bytes)) or not raw:
        raise base.fail("lines", "REQUIRED", "Add at least one line.")
    if len(raw) > MAX_LINES:
        raise base.fail("lines", "TOO_MANY", f"Use at most {MAX_LINES} lines.")
    errors: list[dict[str, str]] = []
    parsed: list[dict[str, Any]] = []
    for n, line in enumerate(raw):
        prefix = f"lines[{n}]"
        if not isinstance(line, Mapping):
            errors.append(base.error(prefix, "INVALID", "Each line is an object."))
            continue
        try:
            parsed.append(_line(line, prefix, keep_items, keep_taxes))
        except ValidationFailed as exc:
            errors.extend(exc.details)
    if errors:
        raise ValidationFailed(details=errors)
    return parsed


def _line(
    line: Mapping[str, Any], prefix: str, keep_items: frozenset[Any], keep_taxes: frozenset[Any]
) -> dict[str, Any]:
    def put(name: str, action: Any) -> Any:
        try:
            return action()
        except ValidationFailed as exc:
            for d in exc.details:
                d["field"] = f"{prefix}.{name}"
            raise

    unknown = sorted(set(line) - LINE_KEYS)
    if unknown:
        raise base.fail(f"{prefix}.{unknown[0]}", "UNKNOWN_FIELD", "This field does not exist.")
    item: Item | None = None
    if line.get("item_id") not in (None, ""):
        key = _uuid(line["item_id"])
        item = Item.objects.filter(pk=key).select_related("default_tax").first() if key else None
        if item is None or (not item.is_active and item.pk not in keep_items):
            raise base.fail(f"{prefix}.item_id", "INVALID", "Choose an active item.")
    description = base.text(line, "description", limit=300) or (item.name if item else "")
    if not description:
        raise base.fail(f"{prefix}.description", "REQUIRED", "Describe the line.")
    if "unit_price" in line and line["unit_price"] not in (None, ""):
        unit_price = put("unit_price", lambda: base.decimal(line["unit_price"], "unit_price"))
    elif item is not None:
        unit_price = item.unit_price
    else:
        raise base.fail(f"{prefix}.unit_price", "REQUIRED", "Enter a price.")
    quantity = put(
        "quantity",
        lambda: base.decimal(
            line.get("quantity", 1),
            "quantity",
            places=3,
            above_zero=True,
            maximum=Decimal("999999999.999"),
        ),
    )
    kind = line.get("discount_type", "amount")
    if kind not in calc_types():
        raise base.fail(f"{prefix}.discount_type", "INVALID", "Choose percent or amount.")
    value = put(
        "discount_value", lambda: base.decimal(line.get("discount_value", 0), "discount_value")
    )
    tax: TaxRate | None = None
    if "tax_rate_id" in line:
        if line["tax_rate_id"] not in (None, ""):
            key = _uuid(line["tax_rate_id"])
            tax = TaxRate.objects.filter(pk=key).first() if key else None
            if tax is None or (not tax.is_active and tax.pk not in keep_taxes):
                raise base.fail(f"{prefix}.tax_rate_id", "INVALID", "Choose an active tax rate.")
    elif item is not None and item.default_tax is not None and item.default_tax.is_active:
        tax = item.default_tax
    unit = base.text(line, "unit", limit=20).lower() or (item.unit if item else "")
    return {
        "item_id": item.pk if item else None,
        "description": description,
        "quantity": quantity,
        "unit": unit,
        "unit_price": unit_price,
        "discount_type": kind,
        "discount_value": value,
        "tax_rate_id": tax.pk if tax else None,
        "tax_name": tax.name if tax else "",
        "tax_percent": tax.percent if tax else Decimal("0.00"),
    }


def totals_of(
    inputs: Sequence[Mapping[str, Any]], discount_type: str, discount_value: Decimal
) -> calc.Totals:
    try:
        return calc.compute(
            [
                calc.LineIn(
                    quantity=i["quantity"],
                    unit_price=i["unit_price"],
                    discount_type=i["discount_type"],
                    discount_value=i["discount_value"],
                    tax_percent=i["tax_percent"],
                )
                for i in inputs
            ],
            discount_type,
            discount_value,
        )
    except calc.CalcError as exc:
        name = f"lines[{exc.index}].{exc.field}" if exc.index is not None else exc.field
        raise base.fail(name, "INVALID", exc.message) from None


def apply_totals(doc: Any, totals: calc.Totals, kind: str, value: Decimal) -> None:
    doc.discount_type, doc.discount_value = kind, value
    doc.subtotal = totals.subtotal
    doc.discount_total = totals.discount_total
    doc.document_discount = totals.document_discount
    doc.tax_total = totals.tax_total
    doc.total = totals.total


def replace_lines(
    model: Any, owner_field: str, doc: Any, inputs: Sequence[Mapping[str, Any]], totals: calc.Totals
) -> None:
    model.objects.filter(**{owner_field: doc}).delete()
    model.objects.bulk_create(
        [
            model(
                **{owner_field: doc},
                position=n,
                item_id=i["item_id"],
                description=i["description"],
                quantity=i["quantity"],
                unit=i["unit"],
                unit_price=i["unit_price"],
                discount_type=i["discount_type"],
                discount_value=i["discount_value"],
                tax_rate_id=i["tax_rate_id"],
                tax_name=i["tax_name"],
                tax_percent=i["tax_percent"],
                gross=out.gross,
                discount_amount=out.discount_amount,
                net=out.net,
                document_discount_share=out.document_discount_share,
                tax_amount=out.tax_amount,
                total=out.total,
            )
            for n, (i, out) in enumerate(zip(inputs, totals.lines, strict=True), 1)
        ]
    )


def inputs_of(lines: Sequence[Any]) -> list[dict[str, Any]]:
    """Line inputs rebuilt from saved lines (to copy a document or to recompute it)."""
    return [
        {
            "item_id": line.item_id,
            "description": line.description,
            "quantity": line.quantity,
            "unit": line.unit,
            "unit_price": line.unit_price,
            "discount_type": line.discount_type,
            "discount_value": line.discount_value,
            "tax_rate_id": line.tax_rate_id,
            "tax_name": line.tax_name,
            "tax_percent": line.tax_percent,
        }
        for line in sorted(lines, key=lambda x: (x.position, str(x.pk)))
    ]


def placement(owner: Any) -> tuple[Any, Any]:
    return owner.department_id, owner.branch_id


def check_unknown(data: Mapping[str, Any], extra: set[str]) -> None:
    unknown = sorted(set(data) - HEADER_KEYS - extra)
    if unknown:
        raise base.fail(unknown[0], "UNKNOWN_FIELD", "This field does not exist.")


def valid_until_after(issue: dt.date, until: dt.date) -> None:
    if until < issue:
        raise base.fail("valid_until", "INVALID", "Valid until cannot be before the issue date.")
